// Résumés des cartes lus sur le site (Alexis, 2026-12-02 : `GET /rest/v1/cards?select=summary&id=eq.<card_id>`).
// Logique pure, sans `chrome.*` ni réseau : choix des cartes à lire, mise en forme du texte, marques de lecture.
//
// Process retenu (mesure du 2026-12-02, `specs/poc-themes/rapport-resume-2026-12-02.md`) : le descripteur court du site
// (`card.category`, lu sans requête de plus avec la collection) va dans `description` ; le résumé (introduction de l'article) est
// gardé à part (`resume`) et ne sert qu'en **repli**, pour les cartes que le titre, la catégorie, Wikipédia et Wikidata laissent sans
// thème. Il n'est donc demandé que pour elles, une fois leur lecture Wikipédia faite.
import { meilleurResume, type Carte } from './collection';

/** Longueur maximale du texte gardé dans `resume` (limite d'un champ de carte : 2 000). */
export const MAX_DESCRIPTION_RESUME = 1500;
/** Un résumé plus court que ceci n'apporte rien : la carte est marquée et ne sera redemandée qu'après `REDEMANDE_SANS_RESUME_MS`. */
export const SEUIL_DESCRIPTION_COURTE = 80;
/** Une carte dont le site n'a renvoyé aucun résumé (ou un résumé trop court) n'est pas redemandée avant ce délai. */
export const REDEMANDE_SANS_RESUME_MS = 30 * 24 * 3_600_000;
/** Une carte dont la lecture a échoué (réponse hors contrat, erreur réseau) est retentée après ce délai, pas à chaque passe. */
export const REDEMANDE_APRES_ECHEC_MS = 24 * 3_600_000;
/** Nombre maximal de marques gardées (une par carte, les plus récentes). */
export const MAX_MARQUES_RESUMES = 5000;

/**
 * Marques de lecture : identifiant local de la carte → date de la lecture. Seules les cartes dont le site n'a pas de résumé
 * utile (absent ou trop court) sont marquées : une carte qui a reçu son résumé est reconnue à son champ `resume` long, si bien
 * qu'une écriture perdue (fusion entre PC, synchro concurrente) se rattrape à la passe suivante au lieu d'attendre 30 jours.
 * Une carte jamais lue (`resume` absent) n'est marquée qu'après un échec de lecture : elle est retentée le lendemain.
 */
export type MarquesResumes = Record<string, number>;

/** État durable de la lecture de fond (clé `resumesSite`) : marques et pause demandée par le site (401, 429), commune aux pages. */
export interface EtatResumes {
  marques: MarquesResumes;
  /** Pas de lecture avant cette date (0 : aucune pause). */
  pauseJusqua: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const estObjetSimple = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Validation des marques : toute entrée illisible est écartée ; au-delà de la limite, les plus récentes sont gardées. */
export function validerMarquesResumes(brut: unknown): MarquesResumes {
  if (!estObjetSimple(brut)) return {};
  const lisibles: Array<[string, number]> = [];
  for (const [id, date] of Object.entries(brut)) {
    if (id.length === 0 || id.length > 300 || typeof date !== 'number' || !Number.isSafeInteger(date) || date < 0) continue;
    lisibles.push([id, date]);
  }
  if (lisibles.length > MAX_MARQUES_RESUMES) lisibles.sort((a, b) => b[1] - a[1]).splice(MAX_MARQUES_RESUMES);
  return Object.fromEntries(lisibles);
}

/** Validation de l'état stocké ; absent ou illisible : aucune marque, aucune pause (tout se reconstruit). */
export function validerEtatResumes(brut: unknown): EtatResumes {
  if (!estObjetSimple(brut)) return { marques: {}, pauseJusqua: 0 };
  const pause = brut.pauseJusqua;
  return {
    marques: validerMarquesResumes(brut.marques),
    pauseJusqua: typeof pause === 'number' && Number.isSafeInteger(pause) && pause > 0 ? pause : 0,
  };
}

const nettoyer = (texte: string): string => texte.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const cle = (texte: string): string => texte.normalize('NFC').toLocaleLowerCase('fr-FR');

/** Longueur utile d'un résumé (après nettoyage) : sous `SEUIL_DESCRIPTION_COURTE`, la carte est marquée pour ne pas être relue tout de suite. */
export const longueurResume = (resume: string): number => nettoyer(resume).length;

/**
 * Texte du résumé tel que gardé dans `resume` et lu par les règles de thèmes : le descripteur déjà connu (`category` du site, court) **suivi** du résumé, sauf si le résumé le
 * contient déjà ; espaces et sauts de ligne réduits à un espace ; coupé à la fin d'une phrase quand une phrase finit après la
 * moitié de la longueur permise, sinon à un mot. Le descripteur reste en tête : il est court, précis et pèse comme une définition.
 * Résumé vide : chaîne vide (la description existante est gardée par l'appelant).
 */
export function descriptionDepuisResume(resume: string, existante = ''): string {
  const texte = nettoyer(resume);
  if (texte === '') return '';
  const tete = nettoyer(existante).replace(/[\s.;:,]+$/, '');
  const net = tete !== '' && !cle(texte).includes(cle(tete)) ? `${tete}. ${texte}` : texte;
  if (net.length <= MAX_DESCRIPTION_RESUME) return net;
  const coupe = net.slice(0, MAX_DESCRIPTION_RESUME);
  const fin = Math.max(coupe.lastIndexOf('. '), coupe.lastIndexOf('! '), coupe.lastIndexOf('? '));
  if (fin >= MAX_DESCRIPTION_RESUME / 2) return coupe.slice(0, fin + 1);
  const mot = coupe.lastIndexOf(' ');
  return `${(mot > 0 ? coupe.slice(0, mot) : coupe).trimEnd()}…`;
}

export interface CarteAResumer {
  id: string;
  titre: string;
  idCarteSite: string;
  /** Vrai si la carte a déjà été lue (résumé court ou absent, relu après 30 jours) ; absent = jamais lue. */
  dejaLu?: boolean;
}

const estPossedee = (c: Carte): boolean => c.idsSite !== null && c.idsSite.length > 0 && c.quantite > 0;

/**
 * Cartes dont le résumé reste à lire : carte possédée (reliée au site, au moins un exemplaire), `card_id` connu, retenue par
 * `eligible` (en production : sans thème fiable, déjà lue sur Wikipédia, sans thème donné par l'IA), et soit jamais lue (`resume`
 * absent ; après un échec, retentée au bout de `REDEMANDE_APRES_ECHEC_MS`), soit lue sans résumé utile il y a plus de
 * `REDEMANDE_SANS_RESUME_MS` (ou sans marque). Ordre stable.
 */
export function cartesAResumer(
  cartes: readonly Carte[],
  idsCartesSite: Readonly<Record<string, string>>,
  marques: Readonly<MarquesResumes>,
  maintenant: number,
  eligible: (carte: Carte) => boolean,
): CarteAResumer[] {
  const liste: CarteAResumer[] = [];
  for (const c of cartes) {
    if (!estPossedee(c)) continue;
    const idCarteSite = idsCartesSite[c.id];
    if (idCarteSite === undefined || !UUID.test(idCarteSite)) continue;
    const marque = marques[c.id];
    if (c.resume === undefined) {
      if (marque !== undefined && maintenant - marque < REDEMANDE_APRES_ECHEC_MS) continue;
    } else {
      if (c.resume.length >= SEUIL_DESCRIPTION_COURTE) continue;
      if (marque !== undefined && maintenant - marque < REDEMANDE_SANS_RESUME_MS) continue;
    }
    if (!eligible(c)) continue;
    liste.push({ id: c.id, titre: c.titre, idCarteSite, ...(c.resume === undefined ? {} : { dejaLu: true }) });
  }
  return liste;
}

/**
 * Applique des résumés lus (identifiant local → texte brut du site) à la collection, dans le champ `resume` (jamais dans
 * `description`) : texte nettoyé et coupé ; `''` note une carte lue sans résumé. Le plus long l'emporte, comme à la fusion entre PC.
 * Rend la collection inchangée (même objet) s'il n'y a rien à changer.
 */
export function appliquerResumes<T extends { cartes: Carte[] }>(collection: T, resumes: Readonly<Record<string, string>>): T {
  let change = false;
  const cartes = collection.cartes.map((c) => {
    const texte = resumes[c.id];
    if (texte === undefined) return c;
    const garde = meilleurResume(c.resume, descriptionDepuisResume(texte));
    if (garde === c.resume) return c;
    change = true;
    return { ...c, resume: garde! };
  });
  return change ? { ...collection, cartes } : collection;
}

/**
 * Marques des résumés reçus d'ailleurs (sauvegarde, autre PC) : une carte possédée qui a un `resume` court ou vide sans marque ici
 * a été lue sur un autre PC ; elle est marquée maintenant, pour ne pas être relue avant 30 jours. `null` : rien à ajouter.
 */
export function marquerResumesRecus(cartes: readonly Carte[], marques: Readonly<MarquesResumes>, maintenant: number): MarquesResumes | null {
  let suivantes: MarquesResumes | null = null;
  for (const c of cartes) {
    if (!estPossedee(c) || c.resume === undefined || c.resume.length >= SEUIL_DESCRIPTION_COURTE || marques[c.id] !== undefined) continue;
    suivantes ??= { ...marques };
    suivantes[c.id] = maintenant;
  }
  return suivantes;
}
