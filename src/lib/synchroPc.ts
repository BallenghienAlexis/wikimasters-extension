// Synchro entre PC par dossier partagé (spec `specs/synchro-pc/spec.md`). Logique pure, sans `chrome.*` ni système de fichiers :
// chaque PC écrit son seul fichier `wm-sync-<pc>.json` (une sauvegarde complète) et fusionne ceux des autres.
import { aEditionLocale, aValeurSaisie } from './collection';
import { appliquerImport, creerSauvegarde, lireSauvegarde, serialiserSauvegarde, type Donnees, type PolitiqueConflit } from './sauvegarde';

/** Écriture et lecture des autres PC au plus toutes les 15 s (Alexis, 2026-11-24 : « instantanément entre les différents PC ») ; rien n'est écrit si le contenu n'a pas changé. */
export const INTERVALLE_ECRITURE_MS = 15_000;
export const INTERVALLE_LECTURE_MS = 15_000;
/** Marque d'un fichier trop gros : il est signalé sans être lu ni chargé en mémoire. */
export const FICHIER_TROP_GROS = '\u0000trop-gros';
/** Un fichier plus gros est ignoré (la sauvegarde manuelle accepte 20 Mo). */
export const TAILLE_MAX_FICHIER_PC = 20 * 1024 * 1024;

const MOTIF_NOM = /^[a-z0-9-]{3,24}$/;
const MOTIF_FICHIER = /^wm-sync-([a-z0-9-]{3,24})\.json$/;

export const nomPcValide = (nom: string): boolean => MOTIF_NOM.test(nom);

/** Nom par défaut, sans donnée personnelle : `pc-` plus 4 caractères. `alea` renvoie un nombre dans [0, 1[. */
export function genererNomPc(alea: () => number = Math.random): string {
  const lettres = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let suffixe = '';
  for (let i = 0; i < 4; i += 1) suffixe += lettres[Math.floor(alea() * lettres.length) % lettres.length];
  return `pc-${suffixe}`;
}

export const nomFichierPc = (nom: string): string => `wm-sync-${nom}.json`;
/** Nom de PC d'un fichier du dossier, ou `null` si ce n'est pas un fichier de la synchro (fichiers temporaires et copies de conflit exclus). */
export const nomPcDeFichier = (fichier: string): string | null => MOTIF_FICHIER.exec(fichier)?.[1] ?? null;

/**
 * Texte du fichier de ce PC à `maintenant`. `modifieLe` (dernière saisie faite sur ce PC) est écrit à côté de la sauvegarde :
 * c'est lui, et non l'heure d'écriture, que les autres PC comparent (un PC qui réécrit son fichier sans rien saisir ne gagne pas).
 */
export function instantane(donnees: Donnees, maintenant: Date, modifieLe: string | null = null): string {
  const s = creerSauvegarde(donnees, maintenant);
  return serialiserSauvegarde(modifieLe === null ? s : ({ ...s, modifieLe } as typeof s));
}

/** Date de dernière saisie annoncée par un fichier (texte ISO), ou `null` si absente ou illisible. */
export function modifieLeDuFichier(texte: string): string | null {
  try {
    const v = (JSON.parse(texte) as { modifieLe?: unknown }).modifieLe;
    return typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null;
  } catch {
    return null;
  }
}

/** Le joueur a-t-il déjà saisi quelque chose ici (note, prix cible, ami, favori, thèmes choisis ou valeur marchande saisie à la main) ? */
export const aDesSaisies = (donnees: Donnees): boolean =>
  donnees.collection.cartes.some(
    (c) => c.note !== '' || c.prixCible !== null || c.ami !== null || c.choixFavori != null || c.themesChoisis != null || aValeurSaisie(c),
  );

/** Contenu sans la date : deux instantanés identiques à la date près ne justifient pas une écriture (évite les va-et-vient entre PC). */
export function empreinte(texte: string): string {
  const lu = lireSauvegarde(texte);
  return lu.ok ? JSON.stringify({ ...lu.sauvegarde, creeLe: '' }) : texte;
}

/**
 * Ce que le joueur a saisi (cartes éditées, réglages, ventes), sans les relevés du site ni la mémoire de synchro : un changement ici date une modification locale.
 * La valeur marchande n'y entre que saisie à la main (`valeurSaisie`), et seulement pour ces cartes : une valeur automatique qui suit un relevé ne date rien,
 * et l'empreinte (gardée dans la mémoire `synchroPc`) des cartes sans saisie reste celle d'avant la marque `valeurSaisie`, donc la mise à jour ne date rien non plus.
 */
export function empreinteEdition(donnees: Donnees): string {
  return JSON.stringify({
    cartes: donnees.collection.cartes.map((c) => {
      const edition = [c.id, c.prixCible, c.note, c.ami, c.choixFavori ?? null, c.themesChoisis ?? null];
      return aValeurSaisie(c) ? [...edition, c.valeurMarchande] : edition;
    }),
    preferences: donnees.preferences,
    ventes: donnees.ventes.filter((e) => e.type !== 'site'),
  });
}

/**
 * Date de la dernière saisie de ce PC après un tour de la synchro entre PC : maintenant si l'empreinte d'édition a changé depuis le tour précédent
 * (ou, au tout premier tour, si des saisies existent sans date connue), sinon la date d'avant. C'est elle qui départage deux PC sur une carte en conflit.
 */
export function suivreDerniereSaisie(
  editionPrecedente: string | null,
  modifieLe: string | null,
  donnees: Donnees,
  maintenant: Date,
): { edition: string; modifieLe: string | null } {
  const edition = empreinteEdition(donnees);
  const saisie = editionPrecedente !== null ? edition !== editionPrecedente : modifieLe === null && aDesSaisies(donnees);
  return { edition, modifieLe: saisie ? maintenant.toISOString() : modifieLe };
}

export interface FichierPc {
  nom: string;
  texte: string;
}

export interface FichierIgnore {
  nom: string;
  raison: string;
}

export interface RapportFusion {
  donnees: Donnees;
  /** PC dont le fichier a été fusionné, du plus ancien au plus récent. */
  fusionnes: string[];
  ignores: FichierIgnore[];
  /** Date du dernier instantané lu de chaque PC (à rendre à l'appel suivant). */
  lus: Record<string, string>;
  changements: boolean;
}

/**
 * Fusionne les fichiers des autres PC dans les données locales, du plus ancien au plus récent.
 * Règle « le plus récent gagne » : un fichier dont la dernière saisie (`modifieLe` écrit dedans, sinon sa date d'écriture) est plus récente que `modifieLe` d'ici (`null` = jamais, par exemple PC neuf)
 * l'emporte sur les cartes en conflit. Un fichier plus ancien laisse l'édition locale et n'ajoute aucune carte
 * (une carte vendue ou défaussée ici ne ressuscite pas) ; thèmes, amis et ventes sont toujours réunis (voir `appliquerImport`).
 * Un fichier illisible, d'un format inconnu ou déjà lu est ignoré sans rien modifier.
 */
export function fusionnerFichiersPc(locales: Donnees, fichiers: FichierPc[], monNom: string, dejaLus: Record<string, string>, modifieLe: string | null, faireFoi = false): RapportFusion {
  const ignores: FichierIgnore[] = [];
  const lus = { ...dejaLus };
  const texteDe = new Map(fichiers.map((f) => [f.nom, f.texte]));
  const valides: { nom: string; creeLe: string; sauvegarde: NonNullable<ReturnType<typeof lireOk>> }[] = [];
  for (const f of fichiers) {
    if (f.nom === monNom) continue;
    if (f.texte === FICHIER_TROP_GROS || f.texte.length > TAILLE_MAX_FICHIER_PC) {
      ignores.push({ nom: f.nom, raison: 'fichier trop volumineux' });
      continue;
    }
    const s = lireOk(f.texte);
    if (!s) {
      const brut = lireSauvegarde(f.texte);
      ignores.push({ nom: f.nom, raison: brut.ok ? 'illisible' : brut.erreur });
      continue;
    }
    if (dejaLus[f.nom] !== undefined && s.creeLe <= dejaLus[f.nom]!) continue;
    valides.push({ nom: f.nom, creeLe: s.creeLe, sauvegarde: s });
  }
  valides.sort((a, b) => (a.creeLe < b.creeLe ? -1 : a.creeLe > b.creeLe ? 1 : a.nom.localeCompare(b.nom, 'fr')));

  let courantes = locales;
  // Garde 10 cartes et 10 % calculée une fois sur la collection d'avant fusion, cumulée sur tous les fichiers du cycle.
  // Source choisie par le joueur au démarrage (`faireFoi`) : elle fait foi, la garde de 10 % ne s'applique pas (une vieille collection d'ici est remplacée).
  let budgetRetraits = faireFoi ? Number.POSITIVE_INFINITY : Math.max(MAX_RETRAITS_MIN, Math.floor(locales.collection.cartes.length * 0.1));
  const fusionnes: string[] = [];
  for (const v of valides) {
    const sienne = modifieLeDuFichier(texteDe.get(v.nom) ?? '') ?? v.creeLe;
    // `faireFoi` : source choisie par le joueur au démarrage, elle l'emporte sur les saisies, les cartes et la dernière lecture du site d'ici.
    const plusRecent = faireFoi || modifieLe === null || sienne > modifieLe;
    const politique: PolitiqueConflit = plusRecent ? 'remplacer' : 'garder-ici';
    const locales_ = new Set(courantes.collection.cartes.map((c) => c.id));
    // Dernière lecture complète du site de chaque côté : la plus récente fait foi sur les cartes présentes ou absentes.
    // Fichier plus frais : une carte d'ici absente du fichier a disparu du site (défaussée, vendue) ; fichier plus ancien :
    // une carte absente d'ici ne ressuscite pas, même si ses saisies sont plus récentes.
    const brute = v.sauvegarde.synchro?.etat?.derniereComplete ?? null;
    // Une date future (horloge d'un autre PC, fichier abîmé) ne rend pas un fichier plus frais que maintenant.
    const lectureFichier = brute === null ? null : Math.min(brute, Date.now());
    const lectureIci = courantes.synchro?.etat?.derniereComplete ?? null;
    const fichierPlusFrais = faireFoi || (lectureFichier !== null && (lectureIci === null || lectureFichier > lectureIci));
    const iciPlusFrais = !faireFoi && lectureIci !== null && (lectureFichier === null || lectureIci > lectureFichier);
    const nouvellesCartes = plusRecent && !iciPlusFrais;
    const sauvegarde = nouvellesCartes ? v.sauvegarde : { ...v.sauvegarde, cartes: v.sauvegarde.cartes.filter((c) => locales_.has(c.id)) };
    const avant = fichierPlusFrais ? retirerAbsentes(courantes, new Set(v.sauvegarde.cartes.map((c) => c.id)), budgetRetraits) : courantes;
    if (fichierPlusFrais) budgetRetraits = Math.max(0, budgetRetraits - (courantes.collection.cartes.length - avant.collection.cartes.length) - nbDelies(courantes, avant));
    const r = appliquerImport(avant, sauvegarde, politique);
    if (!r.ok) {
      ignores.push({ nom: v.nom, raison: r.erreur });
      continue;
    }
    courantes = r.donnees;
    fusionnes.push(v.nom);
    lus[v.nom] = v.creeLe;
  }
  const date = new Date(0);
  const changements = empreinte(instantane(courantes, date)) !== empreinte(instantane(locales, date));
  return { donnees: courantes, fusionnes, ignores, lus, changements };
}

/** Plus de cartes absentes que ce seuil (10 et 10 %) : l'écart vient plutôt d'un changement de forme que de défausses, rien n'est retiré. */
const MAX_RETRAITS_MIN = 10;

/**
 * Cartes d'ici absentes d'un fichier dont la lecture du site est plus récente : défaussées ou vendues ailleurs.
 * Sans édition locale la carte disparaît ; sinon elle reste, déliée du site (comme `retirerDisparues` de la synchro). Aucune requête.
 */
export function retirerAbsentes(donnees: Donnees, presentes: ReadonlySet<string>, budget: number): Donnees {
  const absentes = donnees.collection.cartes.filter((c) => !presentes.has(c.id));
  if (absentes.length === 0 || absentes.length > budget) return donnees;
  const ids = new Set(absentes.map((c) => c.id));
  const cartes = donnees.collection.cartes
    .filter((c) => !ids.has(c.id) || aEditionLocale(c))
    .map((c) => (ids.has(c.id) ? { ...c, idsSite: null, etiquettesSite: [] } : c));
  return { ...donnees, collection: { ...donnees.collection, cartes } };
}

/** Cartes d'ici déliées du site (gardées pour leur saisie) entre deux états. */
function nbDelies(avant: Donnees, apres: Donnees): number {
  const ids = new Map(avant.collection.cartes.map((c) => [c.id, c.idsSite]));
  return apres.collection.cartes.filter((c) => ids.get(c.id) !== undefined && ids.get(c.id) !== null && c.idsSite === null).length;
}

function lireOk(texte: string) {
  const r = lireSauvegarde(texte);
  return r.ok ? r.sauvegarde : null;
}

export interface SourcePc {
  nom: string;
  /** Écriture du fichier (ISO) et dernière saisie annoncée (ISO), `null` si absente. */
  creeLe: string;
  modifieLe: string | null;
  derniereComplete: number | null;
  cartes: number;
}

/** PC proposés comme source au démarrage : fichiers lisibles des autres PC, le plus récent d'abord. */
export function sourcesDisponibles(fichiers: FichierPc[], monNom: string): SourcePc[] {
  const sources: SourcePc[] = [];
  for (const f of fichiers) {
    if (f.nom === monNom || f.texte === FICHIER_TROP_GROS || f.texte.length > TAILLE_MAX_FICHIER_PC) continue;
    const s = lireOk(f.texte);
    if (!s) continue;
    sources.push({ nom: f.nom, creeLe: s.creeLe, modifieLe: modifieLeDuFichier(f.texte), derniereComplete: s.synchro?.etat?.derniereComplete ?? null, cartes: s.cartes.length });
  }
  return sources.sort((a, b) => (a.creeLe < b.creeLe ? 1 : a.creeLe > b.creeLe ? -1 : a.nom.localeCompare(b.nom, 'fr')));
}

/**
 * Date de l'état de ce PC pour le choix de la source au démarrage (2026-12-06) : la plus récente de la dernière sauvegarde notée
 * dans sa mémoire (`dernierEnvoi`, une date illisible est ignorée) et de la date de son propre fichier dans le dossier (celui d'un
 * autre PC ne compte jamais). Le fichier couvre une mémoire effacée ou une écriture de la mémoire perdue. `null` : ce PC n'a jamais
 * écrit de sauvegarde lisible.
 */
export function dateEtatIci(dernierEnvoi: string | null, fichiers: FichierPc[], monNom: string): string | null {
  const dates: number[] = [];
  if (dernierEnvoi !== null && !Number.isNaN(Date.parse(dernierEnvoi))) dates.push(Date.parse(dernierEnvoi));
  for (const f of fichiers) {
    if (f.nom !== monNom || f.texte === FICHIER_TROP_GROS || f.texte.length > TAILLE_MAX_FICHIER_PC) continue;
    const s = lireOk(f.texte);
    if (s && !Number.isNaN(Date.parse(s.creeLe))) dates.push(Date.parse(s.creeLe));
  }
  return dates.length === 0 ? null : new Date(Math.max(...dates)).toISOString();
}

/**
 * PC proposé par défaut : le prioritaire s'il est présent (une seule fois), sinon le plus récent.
 * `ici` : date de la dernière sauvegarde écrite par ce PC (`dateEtatIci` ; `null` s'il n'en a jamais écrit, une date illisible vaut `null`). Depuis le 2026-12-06 (audit des
 * process), une sauvegarde qui n'est pas plus récente que celle de ce PC n'est jamais proposée, prioritaire compris : la source
 * fait foi et la reprise est automatique au bout de 20 s, si bien qu'un vieux fichier d'un PC qui ne tourne plus remplaçait la
 * collection à chaque démarrage (cartes vendues depuis remises, retrait des cartes disparues empêché). Rien de plus récent : `null`
 * (ne rien reprendre).
 */
export function sourceParDefaut(sources: SourcePc[], prioritaire: string | null, ici: string | null = null): string | null {
  const seuil = ici === null ? Number.NaN : Date.parse(ici);
  const candidates = Number.isNaN(seuil) ? sources : sources.filter((s) => Date.parse(s.creeLe) > seuil);
  if (prioritaire !== null && candidates.some((s) => s.nom === prioritaire)) return prioritaire;
  return candidates[0]?.nom ?? null;
}
