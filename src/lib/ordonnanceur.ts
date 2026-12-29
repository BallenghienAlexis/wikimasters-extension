/**
 * Ordonnanceur incrémental de la synchronisation automatique (lecture seule).
 *
 * Logique pure : horloge, transport, bail, enregistrement et journal sont **injectés**.
 * Aucun accès à `chrome.*`, aucun `fetch`, aucun jeton, aucun en-tête. Le transport reçoit un
 * chemin relatif (`GET` même origine) et ne renvoie que le statut et le JSON.
 *
 * Plan incrémental : `stats` → pages de `my-collection` (seulement si quelque chose a changé)
 * → prix du marché (`price-history`, relevée le 2026-11-21 ; plus de `sales?scope=summary`). Intervalle minimal
 * (constantes de `file.ts`) allongé par un délai variable injecté, une requête en vol.
 *
 * Le module ne modifie jamais les champs d’édition d’une carte (statut, prix cible, note, ami,
 * `decidePar`) ; il met à jour les faits du site (quantité, favori, identifiants, étiquettes) et,
 * au prix, `valeurMarchande` — sans écraser une valeur saisie à la main.
 */
import { PAUSE_LOTS_MS } from './reprise';
import { CODE_VERIFICATION_HUMAINE } from './actions';
import { PAS_ATTENTE_MS } from './ventes';
import { CODES_ARRET, INTERVALLE_MS, type Horloge } from './file';
import { VERSION_SCHEMA, aEditionLocale, aValeurSaisie, avecImageLue, type Carte, type Collection } from './collection';
import { FRAICHEUR_SANS_PRIX_MS } from './selectionLot';
import { absenceDeVenteProuvee, absenceDeVenteRecente, analyserPage, analyserPrix, analyserTendance, type TendancePrix, sensDuPrix, type SensPrix, decrireForme, diagnosticStats, analyserStats, analyserVentes, type CarteLue, type StatsLues } from './lectureApi';

/** Aucune reprise automatique avant ce délai après un arrêt (401, 403 ou 429 des pages et stats). Même durée que la pause des lots (`PAUSE_LOTS_MS`). */
export const PAUSE_APRES_ARRET_MS = PAUSE_LOTS_MS;
/** Une carte passée par le joueur est redemandée dans 1 jour. */
export const REPORT_CARTE_PASSEE_MS = 86_400_000;
/** Un prix du marché relevé (valeur ou absence de vente constatée) est périmé après 30 jours et re-relevé (Alexis, 2026-12-07, avant : 7 jours). */
export const ancienneteMaxPrixMs = 30 * 86_400_000;
/** Une carte sans route de prix (404) ou sans relevé exploitable n’est pas redemandée avant 30 jours. */
/** Prix relevés au plus par passage de l'étape Prix quand l'appelant n'impose rien (Alexis, 2026-11-26) ; le reste attend la synchro suivante. */
export const MAX_PRIX_PAR_PASSAGE = 100;
export const memoireSansRoutePrixMs = 30 * 86_400_000;
/** Durée de validité d’un relevé : 30 jours pour tous (valeur, absence de vente, 404, carte passée ; Alexis, 2026-12-07). */
export function peremptionPrixMs(r: Pick<PrixReleve, 'valeur' | 'sansVente' | 'sansRoute'> | undefined): number {
  if (r === undefined) return ancienneteMaxPrixMs;
  if (r.sansRoute === true) return memoireSansRoutePrixMs;
  return r.valeur === null && r.sansVente !== true ? memoireSansRoutePrixMs : ancienneteMaxPrixMs;
}
/**
 * Prix « non relevé » (Alexis, 2026-12-28 : « un bouton pour lire uniquement les prix non relevés ») : carte sans valeur connue,
 * jamais saisie à la main, dont le site n'a pas confirmé l'absence de vente depuis moins de 7 jours (`FRAICHEUR_SANS_PRIX_MS`, la
 * fraîcheur qu'exige la défausse) ni l'absence de route de prix (404, 30 jours). Ce sont les cartes « sans valeur connue » qui ne
 * peuvent être ni vendues ni défaussées faute de relevé utile.
 */
export function prixNonReleve(carte: Carte, releve: PrixReleve | undefined, maintenant: number): boolean {
  if (aValeurSaisie(carte) || carte.valeurMarchande !== null) return false;
  if (releve === undefined) return true;
  if (releve.valeur !== null) return false;
  const age = maintenant - releve.releveLe;
  if (releve.sansRoute === true && age <= memoireSansRoutePrixMs) return false;
  return !(releve.sansVente === true && age <= FRAICHEUR_SANS_PRIX_MS);
}

/** Cartes possédées dont le prix n'est pas relevé (décompte du bouton « Lire les prix non relevés »). */
export function compterPrixNonReleves(cartes: readonly Carte[], etat: Pick<EtatOrdonnanceur, 'prix' | 'cardIds'> | null, maintenant: number): number {
  let n = 0;
  for (const c of cartes) {
    if (!c.rarete || c.idsSite === null || c.idsSite.length === 0 || c.quantite <= 0) continue;
    if (etat !== null && etat.cardIds[c.id] === undefined) continue;
    if (prixNonReleve(c, etat?.prix[c.id], maintenant)) n += 1;
  }
  return n;
}

/** Durée d’un bail ; renouvelé avant chaque requête. */
export const DUREE_BAIL_MS = 2 * 60_000;
/** Petite pause ajoutée avant chaque demande de prix (en plus de l’intervalle et de la gigue). */
export const PAUSE_PRIX_MS = 1_200;
/**
 * Prix : après une erreur (403, 429, 401, réponse vide, réseau, vérification anti-bot…), pause de 5 s au moins, puis 5 s de plus
 * à chaque nouvel échec de la même carte, sans plafond, jusqu’à ce que la requête réussisse (Alexis, 2026-11-16).
 * Aucun arrêt automatique : seul le joueur arrête.
 */
export const PAS_ATTENTE_PRIX_MS = PAS_ATTENTE_MS;
/** Après ce nombre d’échecs de la même carte, un avertissement propose au joueur de la passer (Alexis, 2026-11-16) ; jamais de passage automatique. */
export const SEUIL_AVERTISSEMENT_PRIX = 5;
/** Ralentissement supplémentaire maximal entre deux demandes de prix, appris des échecs (réduit de moitié à chaque prix lu). */
export const RALENTISSEMENT_PRIX_MAX_MS = 2_000;
const PREMIERE_PAGE = 0;
const CARTES_PAR_PAGE = 50;
/** Lignes de journal détaillées au plus quand des valeurs automatiques sont remises sur leur relevé. */
const MAX_LIGNES_ALIGNEMENT = 20;
/** Retrait automatique des cartes disparues : au plus ce nombre, ou 10 % de la collection si plus. */
const MAX_RETRAITS_MIN = 10;
/** Part des cartes lues déjà connues ici pour prouver l'état du site sans `totalUnique` (retrait au-delà de la garde des 10 %). */
export const PART_CONNUES_PREUVE = 0.9;
/** Plafond de pages quand `total` est inconnu (stats illisibles) : 400 pages = 20 000 exemplaires. */
export const MAX_PAGES_SANS_TOTAL = 400;
/** Passes de lecture au plus quand la collection bouge pendant la lecture. */
export const MAX_PASSES = 3;

export interface ReponseApi {
  statut: number;
  json: unknown;
  /** Début du corps brut (200 caractères au plus, espaces réduits), seulement quand il n’est pas du JSON (page HTML, réponse vide) : diagnostic des stats. */
  extrait?: string;
}

export interface PrixReleve {
  /** null : le site n’a pas de valeur pour cette rareté. */
  valeur: number | null;
  releveLe: number;
  /** Tendance sur 4 semaines (price-history), absente si le site n’en donne pas. */
  tendance?: TendancePrix;
  /** Aucune vente prouvée par `price-history` (Alexis, 2026-11-23) : posé seulement sur une absence prouvée, jamais sur 404, carte passée ou erreur. */
  sansVente?: boolean;
  /** Carte sans route de prix (404) : redemandée après 30 jours même si une valeur précédente est gardée (2026-11-24). */
  sansRoute?: boolean;
  /** Avec `sansVente` : plus haut prix moyen d'une semaine plus ancienne que les 4 dernières (2026-11-24) ; absent si aucune vente jamais lue. */
  ancienMax?: number;
  /** 2 : relevé fait avec la règle du 2026-11-24 ; une valeur nulle sans cette marque est redemandée une fois. */
  v?: 2;
}

/** État conservé entre deux exécutions (à persister par l’appelant ; ne contient aucun secret). */
export interface EtatOrdonnanceur {
  version: 1;
  total: number | null;
  totalUnique: number | null;
  signatureEtiquettes: string | null;
  /** Horodatage de la dernière lecture complète réussie. */
  derniereComplete: number | null;
  /** Aucune reprise automatique avant cet horodatage. */
  arretJusqua: number | null;
  /** Débuts des dernières requêtes (budget commun aux trois synchros). */
  requetes: number[];
  /** Identifiant local → `card_id` du site, nécessaire à la route des prix. */
  cardIds: Record<string, string>;
  /** Dernier relevé de prix par identifiant local. */
  prix: Record<string, PrixReleve>;
  /** Enchères du joueur lues sur le site (`marketplace/mine`), pour les places libres. */
  ventesSite?: { enCours: number; max: number; releveLe: number } | null;
}

export const etatInitial = (): EtatOrdonnanceur => ({
  version: 1,
  total: null,
  totalUnique: null,
  signatureEtiquettes: null,
  derniereComplete: null,
  arretJusqua: null,
  requetes: [],
  cardIds: {},
  prix: {},
});

export interface Bail {
  lire: () => Promise<number | null>;
  ecrire: (expiration: number | null) => Promise<void>;
}

export interface DependancesSynchro {
  horloge: Horloge;
  transport: (chemin: string) => Promise<ReponseApi>;
  collection: Collection;
  etat: EtatOrdonnanceur;
  bail: Bail;
  /** Appelé après chaque page et chaque prix. Références vivantes : à sérialiser tout de suite. */
  enregistrer: (collection: Collection, etat: EtatOrdonnanceur) => Promise<void>;
  journal: (message: string) => void;
  /** Arrêt demandé par le joueur, vérifié avant chaque requête. */
  arretDemande?: () => boolean;
  /** Relance explicite du joueur : ignore la pause de 30 min après un arrêt (le bail et les arrêts automatiques restent). */
  forcer?: boolean;
  /** Plafond de prix par exécution (défaut : aucun, toutes les cartes sans prix sont interrogées). */
  maxPrix?: number;
  /**
   * Demande du joueur « Lire les prix non relevés » (2026-12-28) : l'étape Prix ne lit que les cartes de `prixNonReleve`, jamais
   * relevées d'abord puis les plus anciens relevés, sans le plafond de 100 par passage (le joueur peut arrêter). Même cadence,
   * pause de prix, gigue, attentes et arrêts que l'étape Prix ordinaire.
   */
  prixNonReleves?: boolean;
  /** Annonce, une fois avant la boucle de prix, le nombre de prix qui seront demandés (sans effet sur le plan). */
  annoncerPrix?: (n: number) => void;
  /** Annonce l’attente en cours d’une demande de prix (fin de la pause, code HTTP, vérification anti-bot), ou `null` quand elle réussit. */
  annoncerAttente?: (attente: AttentePrix | null) => void;
  /** Appelé quand une carte est terminée (prix lu ou carte sans marché), jamais à chaque essai. */
  prixTermine?: () => void;
  /** Le joueur a demandé de passer la carte en attente : renvoie `true` une seule fois par demande. */
  passerCarteDemandee?: () => boolean;
  /** Millisecondes ajoutées à l’intervalle minimal entre deux requêtes (délai variable). Absent : 0. */
  gigue?: () => number;
  /** Durée réelle d’une page lue ou d’un prix relevé (estimations de temps) ; sans effet sur le plan. */
  mesurer?: (categorie: 'lecture' | 'prix', ms: number) => void;
}

/** Attente de la phase Prix après une erreur : seul le joueur peut l’arrêter. */
export interface AttentePrix {
  jusqua: number;
  /** Titre de la carte en attente (pour l’avertissement). */
  titre: string;
  codeHttp: number | null;
  verification: boolean;
  essai: number;
}

export type RaisonArretSynchro = 'manuel' | 'code-http' | 'echecs';

export interface SignalementPrix {
  idCarte: string;
  saisie: number;
  site: number;
}

export interface ResultatSynchro {
  issue: 'termine' | 'arret' | 'bail-occupe' | 'repos';
  raison: RaisonArretSynchro | null;
  codeHttp: number | null;
  /** Vrai si la collection a été lue en entier (ou jugée inchangée) sans échec. */
  complete: boolean;
  /** Cause exacte d’une lecture non propre (sans échec ni arrêt) ; `null` si complète. */
  causeIncomplete: string | null;
  /** Éléments (pages, prix…) sautés sur erreur pendant l’exécution. */
  sautes: number;
  collection: Collection;
  etat: EtatOrdonnanceur;
  requetes: number;
  pagesLues: number;
  prixReleves: number;
  ignorees: number;
  signalements: SignalementPrix[];
}

// Seuls chemins émis. Aucun autre n’est constructible depuis ce module.
// Tri « added » (date d’ajout, plus récent d’abord) : permet l’arrêt anticipé. Repli : tri « rarity », lecture complète.
type TriSite = 'added' | 'rarity';
const cheminStats = (): string => '/api/my-collection/stats?sort=added';
const cheminPage = (n: number, tri: TriSite): string => `/api/my-collection?sort=${tri}&page=${n}&stats=0`;
const cheminVentes = (): string => '/api/marketplace/mine';
const cheminPrix = (cardId: string): string => `/api/marketplace/cards/${encodeURIComponent(cardId)}/price-history`;

const signatureTete = (cartes: readonly CarteLue[]): string =>
  cartes.map((c) => `${c.idsSite.join('+')}:${c.quantite}:${c.favori ? 1 : 0}:${[...c.etiquettesSite].sort().join('|')}`).join(';');

const memesStats = (a: StatsLues, b: StatsLues): boolean =>
  a.total === b.total && a.totalUnique === b.totalUnique && signature(a) === signature(b);

const signature = (stats: StatsLues): string =>
  stats.etiquettes
    .map((e) => `${e.id}:${e.nbCartes}`)
    .sort()
    .join(',');

const memeEnsemble = (a: readonly string[] | null, b: readonly string[] | null): boolean =>
  a !== null && b !== null && a.length === b.length && a.every((x) => b.includes(x));

const identique = (locale: Carte | undefined, lue: CarteLue): boolean =>
  locale !== undefined &&
  locale.quantite === lue.quantite &&
  locale.favori === lue.favori &&
  (locale.image ?? null) === lue.image &&
  (locale.description.trim() !== '' || lue.categorie === null) &&
  memeEnsemble(locale.idsSite, lue.idsSite) &&
  memeEnsemble(locale.etiquettesSite, lue.etiquettesSite);

function nouvelleCarte(lue: CarteLue): Carte {
  return {
    id: lue.id,
    titre: lue.titre,
    rarete: lue.rarete,
    description: lue.categorie ?? '',
    quantite: lue.quantite,
    url: null,
    ...(lue.image ? { image: lue.image } : {}),
    favori: lue.favori,
    idsSite: lue.idsSite,
    etiquettesSite: lue.etiquettesSite,
    prixCible: null,
    note: '',
    ami: null,
    valeurMarchande: null,
  };
}

// Un synchro à la fois dans ce contexte JS ; le bail couvre les autres onglets.
let enCours = false;

/** Fin de l’exécution demandée par une cause connue. */
class Interruption extends Error {
  constructor(
    readonly raison: RaisonArretSynchro,
    readonly codeHttp: number | null,
  ) {
    super(raison);
  }
}

export async function synchroniser(deps: DependancesSynchro): Promise<ResultatSynchro> {
  const { horloge, journal } = deps;
  const etat: EtatOrdonnanceur = { ...deps.etat, requetes: [...deps.etat.requetes], cardIds: { ...deps.etat.cardIds }, prix: { ...deps.etat.prix } };
  const parId = new Map<string, Carte>(deps.collection.cartes.map((c) => [c.id, c]));
  // Cartes connues avant la lecture : preuve d'un retrait massif quand le site ne donne pas `totalUnique` (`retirerDisparues`).
  const idsAuDepart = new Set(parId.keys());
  const instantane = (): Collection => ({ version: VERSION_SCHEMA, cartes: [...parId.values()] });

  const resultat: ResultatSynchro = {
    issue: 'termine',
    raison: null,
    codeHttp: null,
    complete: false,
    causeIncomplete: null,
    sautes: 0,
    collection: deps.collection,
    etat,
    requetes: 0,
    pagesLues: 0,
    prixReleves: 0,
    ignorees: 0,
    signalements: [],
  };

  /** Échecs d’affilée (remis à zéro par une lecture réussie) : 3 de suite arrêtent la synchro. */
  let echecs = 0;
  /** Échecs sautés sur toute l’exécution : la synchro n’est pas déclarée complète s’il y en a. */
  let echecsTotal = 0;
  /** Cartes vues sur le site pendant la dernière passe de lecture de cette synchro (les prix ne sont demandés que pour elles). */
  let luesCetteSynchro = new Set<string>();
  /** Ralentissement appris des réponses vides (ms), réduit de moitié à chaque prix lu. */
  let ralentissementPrix = 0;

  if (!deps.forcer && etat.arretJusqua !== null && horloge.now() < etat.arretJusqua) {
    journal('Synchronisation en pause après un arrêt : pas de reprise avant la fin du délai.');
    resultat.issue = 'repos';
    return resultat;
  }
  if (enCours) {
    resultat.issue = 'bail-occupe';
    return resultat;
  }
  enCours = true;
  try {
    const tenu = await deps.bail.lire();
    if (tenu !== null && tenu > horloge.now()) {
      journal('Une autre synchronisation est en cours (bail tenu).');
      resultat.issue = 'bail-occupe';
      return resultat;
    }
    etat.arretJusqua = null;
    await deps.bail.ecrire(horloge.now() + DUREE_BAIL_MS);
    try {
      await executer();
    } finally {
      await deps.bail.ecrire(null);
    }
  } finally {
    enCours = false;
  }
  resultat.collection = instantane();
  return resultat;

  // ---------------------------------------------------------------------------------------------

  function gigue(): number {
    const g = deps.gigue?.() ?? 0;
    return Number.isFinite(g) ? Math.max(0, g) : 0;
  }

  /** Cadence commune : attend l’échéance, puis envoie. `null` = erreur réseau. */
  async function envoyer(chemin: string, supplement: number): Promise<ReponseApi | { erreur: string }> {
    if (deps.arretDemande?.()) throw new Interruption('manuel', null);
    // Cadence : 0,2 s depuis la dernière requête (budget commun), sans plafond par minute.
    const t = horloge.now();
    const derniere = etat.requetes.length === 0 ? undefined : Math.max(...etat.requetes);
    const echeance = derniere === undefined ? t : Math.max(t, derniere + INTERVALLE_MS + supplement + gigue());
    await horloge.attendreJusqua(echeance);
    if (deps.arretDemande?.()) throw new Interruption('manuel', null);

    const debut = horloge.now();
    etat.requetes = [...etat.requetes, debut].slice(-20);
    await deps.bail.ecrire(debut + DUREE_BAIL_MS);
    resultat.requetes += 1;
    try {
      return await deps.transport(chemin);
    } catch (e) {
      return { erreur: e instanceof Error ? e.name : 'erreur inconnue' };
    }
  }

  async function requete(chemin: string, tolerant = false, supplement = 0): Promise<ReponseApi | null> {
    const reponse = await envoyer(chemin, supplement);
    if ('erreur' in reponse) return tolerant ? null : echec(`Requête impossible (réseau : ${reponse.erreur}).`);
    if (reponse.statut === 403 && estVerificationHumaine(reponse.json)) {
      journal('Vérification anti-bot du site requise : la synchro s’arrête (résous-la à la main sur wiki-masters.com).');
      throw new Interruption('code-http', 403);
    }
    if (CODES_ARRET.includes(reponse.statut)) {
      journal(`Arrêt : le site a répondu ${reponse.statut}.`);
      throw new Interruption('code-http', reponse.statut);
    }
    if (reponse.statut !== 200) return tolerant ? null : echec(`Réponse ${reponse.statut} inattendue (forme : ${decrireForme(reponse.json)}).`);
    return reponse;
  }

  /**
   * Prix d’une carte : réessaie sans fin jusqu’à une réponse exploitable (5 s, 10 s, 15 s… d’attente), sans jamais arrêter la
   * synchro (Alexis, 2026-11-16). Seul un 404 (carte sans route de prix) la sort de la boucle : `null`. L’arrêt du joueur
   * interrompt les pauses. La vérification anti-bot n’est jamais contournée : la phase attend que le joueur la franchisse à la main.
   */
  async function requetePrix(chemin: string, titre: string, rarete: string): Promise<{ reponse: ReponseApi; sens: SensPrix } | 'passee' | null> {
    deps.passerCarteDemandee?.(); // une demande ancienne ne vaut pas pour cette carte
    for (let essai = 1; ; essai++) {
      const reponse = await envoyer(chemin, PAUSE_PRIX_MS + ralentissementPrix + 4 * gigue());
      let codeHttp: number | null = null;
      let verification = false;
      let motif: string;
      if ('erreur' in reponse) {
        motif = `erreur réseau (${reponse.erreur})`;
      } else if (reponse.statut === 200) {
        const sens = sensDuPrix(reponse.json, rarete, horloge.now());
        if (sens !== 'vide') {
          deps.annoncerAttente?.(null);
          return { reponse, sens };
        }
        motif = 'réponse vide (rythme trop rapide ?)';
      } else if (reponse.statut === 404) {
        deps.annoncerAttente?.(null);
        journal(`Prix indisponible (réponse 404) pour « ${titre} » : carte sans marché, ignorée.`);
        return null;
      } else {
        codeHttp = reponse.statut;
        verification = reponse.statut === 403 && estVerificationHumaine(reponse.json);
        motif = verification
          ? 'vérification anti-bot du site requise : franchis-la à la main sur wiki-masters.com'
          : reponse.statut === 429
            ? 'le site demande de ralentir (429)'
            : reponse.statut === 401
              ? 'session refusée (401) : reconnecte-toi à WikiMasters'
              : `réponse ${reponse.statut}`;
      }
      const pause = PAS_ATTENTE_PRIX_MS * essai;
      ralentissementPrix = Math.min(RALENTISSEMENT_PRIX_MAX_MS, ralentissementPrix + 500);
      journal(`Prix : ${motif} pour « ${titre} » ; en attente, nouvel essai dans ${pause / 1000} s (essai ${essai}). Le joueur peut arrêter.`);
      deps.annoncerAttente?.({ jusqua: horloge.now() + pause, titre: titre.slice(0, 200), codeHttp, verification, essai });
      // Un clic arrivé avant l’affichage de l’avertissement de cette carte est périmé : il est écarté (jamais gardé pour plus tard).
      if (essai <= SEUIL_AVERTISSEMENT_PRIX) deps.passerCarteDemandee?.();
      if (await pauseInterruptible(pause, essai >= SEUIL_AVERTISSEMENT_PRIX)) {
        journal(`Prix : carte « ${titre} » passée à la demande du joueur après ${essai} échecs.`);
        deps.annoncerAttente?.(null);
        return 'passee';
      }
    }
  }

  function estVerificationHumaine(json: unknown): boolean {
    return typeof json === 'object' && json !== null && (json as { code?: unknown }).code === CODE_VERIFICATION_HUMAINE;
  }

  /** Attente par tranches d’une seconde : un arrêt manuel n’attend pas la fin de la pause. */
  async function pauseInterruptible(ms: number, passable = false): Promise<boolean> {
    const fin = horloge.now() + ms;
    while (horloge.now() < fin) {
      if (deps.arretDemande?.()) throw new Interruption('manuel', null);
      if (passable && deps.passerCarteDemandee?.()) return true;
      // Le bail reste pris pendant toute la pause : aucune autre exécution ne démarre pendant qu’on ralentit.
      await deps.bail.ecrire(horloge.now() + DUREE_BAIL_MS);
      await horloge.attendreJusqua(Math.min(fin, horloge.now() + 1000));
    }
    if (deps.arretDemande?.()) throw new Interruption('manuel', null);
    return passable && (deps.passerCarteDemandee?.() ?? false);
  }

  function echec(message: string): null {
    echecs += 1;
    echecsTotal += 1;
    journal(`Échec (${echecs} d’affilée) : ${message} Élément sauté, la synchronisation continue (aucun arrêt sur les échecs).`);
    return null;
  }

  async function executer(): Promise<void> {
    try {
      let complet = true;
      let stats = await lireStats();
      if (stats === null) complet = false;
      // Toutes les cartes sont relues à chaque synchro (Alexis, 2026-11-14) : ni saut « rien n’a changé », ni arrêt anticipé.
      // Lecture robuste aux changements pendant la lecture : les stats sont relues après chaque passe ; si le total, le
      // nombre de cartes distinctes ou les comptes par étiquette ont bougé, ou si les exemplaires lus ne correspondent pas
      // au total, la passe est refaite (3 au plus). Aucun retrait local tant qu’une passe n’est pas propre.
      let propre = false;
      let cause: string | null = null;
      let lecture: { ok: boolean; vus: Set<string> | null; tete?: string | null; lus?: number } = { ok: true, vus: null };
      for (let passe = 1; passe <= MAX_PASSES; passe++) {
        lecture = await lirePages(stats?.total ?? null, null);
        if (!lecture.ok) {
          if (echecsTotal === 0) cause = 'la lecture des pages n’a pas abouti (plafond de pages atteint)';
          break;
        }
        if (stats === null) break;
        const fin = await lireStats();
        if (fin === null) {
          cause = 'relecture des statistiques impossible (requête en échec)';
          break;
        }
        // Contrôle de la tête (plus récents d’abord) : une carte ajoutée ou un favori basculé sur la première page pendant la
        // lecture, à total égal (remplacement), passe sinon inaperçu.
        const teteFin = lecture.tete == null ? null : await lireTete();
        // Contrôle impossible (requête en échec) : abandon sans nouvelle passe ni retrait local.
        if (lecture.tete != null && teteFin === null) {
          cause = 'contrôle de la première page impossible (requête en échec)';
          stats = fin;
          break;
        }
        const teteStable = lecture.tete == null || teteFin === lecture.tete;
        const stable = teteStable && memesStats(stats, fin);
        if (lecture.vus !== null && stable) {
          propre = true;
          cause = null;
          stats = fin;
          break;
        }
        // Une lecture non propre est relue (3 passes au plus), jamais un arrêt : cause exacte gardée pour le journal.
        cause = !stable
          ? 'la collection a changé pendant la lecture'
          : `${lecture.lus ?? 0} exemplaire(s) lu(s) pour ${stats.total} annoncé(s) par le site`;
        // Rien n’a bougé côté site : une nouvelle passe n’y changerait rien, la cause exacte est gardée sans relire.
        const derniere = passe === MAX_PASSES || stable;
        journal(`Lecture non propre (passe ${passe}/${MAX_PASSES}) : ${cause} ; ${derniere ? 'abandon, aucun retrait local.' : 'nouvelle lecture.'}`);
        stats = fin;
        if (derniere) break;
      }
      complet = lecture.ok && complet && (stats === null || propre);
      if (propre && lecture.vus !== null && echecsTotal === 0 && resultat.ignorees === 0) retirerDisparues(lecture.vus, stats?.totalUnique ?? null);
      if (complet && stats !== null) {
        etat.total = stats.total;
        etat.totalUnique = stats.totalUnique;
        etat.signatureEtiquettes = signature(stats);
        etat.derniereComplete = horloge.now();
      }
      // Lecture incomplète : la date de la dernière lecture complète est gardée (audit du 2026-12-06). L'effacer faisait passer ce PC
      // pour « jamais lu » dans la synchro entre PC (un fichier plus ancien pouvait alors y remettre des cartes disparues du site).
      resultat.complete = complet && echecsTotal === 0;
      resultat.sautes = echecsTotal;
      resultat.causeIncomplete = resultat.complete ? null : cause;
      if (!resultat.complete) journal(`Synchro incomplète : ${echecsTotal} élément(s) sauté(s) sur erreur${cause !== null ? ` (${cause})` : ''}.`);
      await deps.enregistrer(instantane(), etat);
      // Prix seulement après une lecture des pages menée à terme : sinon rien ne garantit que les cartes sont encore présentes.
      if (lecture.ok) await relevePrix();
      await releveVentes();
    } catch (e) {
      if (!(e instanceof Interruption)) throw e;
      resultat.issue = 'arret';
      resultat.raison = e.raison;
      resultat.codeHttp = e.codeHttp;
      resultat.complete = false;
      if (e.raison !== 'manuel') etat.arretJusqua = horloge.now() + PAUSE_APRES_ARRET_MS;
      await deps.enregistrer(instantane(), etat);
    }
  }

  /** Signature de la première page (ordre « plus récent d’abord ») : identifiants d’exemplaires, favoris et étiquettes. */
  async function lireTete(): Promise<string | null> {
    const r = await requete(cheminPage(PREMIERE_PAGE, 'added'));
    if (r === null) return null;
    const lue = analyserPage(r.json);
    return lue === null ? echec('Page de contrôle de forme inattendue.') : signatureTete(lue.cartes);
  }

  async function lireStats(): Promise<StatsLues | null> {
    // Réponse « stats » inexploitable (vide, HTML, forme changée) : souvent un rythme trop rapide. Pauses de 5 s puis 10 s et
    // jusqu’à 3 essais ; si elle reste inexploitable, l’élément est sauté et les pages sont lues quand même (jamais d’arrêt).
    for (let essai = 1; ; essai++) {
      const r = await requete(cheminStats(), false, essai === 1 ? 0 : PAS_ATTENTE_MS * (essai - 1));
      if (r === null) return null;
      const stats = analyserStats(r.json);
      if (stats !== null) return stats;
      const corps = r.extrait === undefined || r.extrait === '' ? '' : ` Début du corps : « ${r.extrait} ».`;
      if (essai >= 3) return echec(`Réponse « stats » de forme inattendue (${diagnosticStats(r.json)}).${corps}`);
      journal(`Échec de lecture des stats (essai ${essai}/3) : ${diagnosticStats(r.json)}.${corps} Nouvel essai après une pause.`);
    }
  }

  /**
   * Cartes locales absentes d’une lecture complète et cohérente avec `total` : vendues, défaussées ou échangées
   * depuis la dernière synchro. On les retire pour ne plus leur poser d’étiquettes (le site répond 403).
   */
  function retirerDisparues(vus: ReadonlySet<string>, totalUnique: number | null): void {
    const absentes = [...parId.values()].filter((c) => !vus.has(c.id));
    // Garde-fou : un écart énorme vient plutôt d’un changement de forme des données que de ventes. Sauf si la lecture
    // prouve l’état du site : autant de cartes distinctes lues que le site en annonce (`totalUnique`), en plus du total
    // d’exemplaires déjà vérifié. Alors les cartes absentes ne sont plus sur le site (défausses massives, vieille
    // sauvegarde reprise d’un autre PC) et le retrait n’est pas limité à 10 %.
    // Le site renvoie `totalUnique: null` (relevé du 2026-12-06) : la preuve se fait alors par les identifiants. La lecture est déjà
    // propre (exemplaires distincts lus = total annoncé, stats et première page inchangées) ; il reste un garde-fou contre un changement
    // de forme des identifiants : au moins 90 % des cartes lues doivent déjà être connues ici. Il retarde le retrait d'une synchro, sans
    // l'empêcher (les cartes à la nouvelle forme sont alors connues) ; les cartes éditées restent gardées, le reste se relit.
    const connues = [...vus].filter((id) => idsAuDepart.has(id)).length;
    const etatProuve = totalUnique !== null ? vus.size === totalUnique : vus.size > 0 && connues >= PART_CONNUES_PREUVE * vus.size;
    if (!etatProuve && absentes.length > Math.max(MAX_RETRAITS_MIN, Math.floor(parId.size * 0.1))) {
      journal(`${absentes.length} carte(s) absente(s) du site : trop pour un retrait automatique, collection locale inchangée.`);
      return;
    }
    let retirees = 0;
    let marquees = 0;
    for (const c of absentes) {
      delete etat.cardIds[c.id];
      delete etat.prix[c.id];
      if (aEditionLocale(c)) {
        // Décision ou note du joueur : la carte reste, mais n’est plus reliée au site (plus aucune écriture).
        if (c.idsSite !== null || c.etiquettesSite.length > 0) marquees += 1;
        parId.set(c.id, { ...c, idsSite: null, etiquettesSite: [] });
      } else {
        parId.delete(c.id);
        retirees += 1;
      }
    }
    if (retirees + marquees > 0) journal(`Cartes absentes du site (vendues ou cédées) : ${retirees} retirée(s), ${marquees} gardée(s) sans lien avec le site.`);
  }

  /**
   * `ok` : toutes les pages lues sans échec. `vus` : identifiants lus, seulement si la lecture est allée
   * jusqu’au bout (aucun arrêt anticipé) et que le nombre d’exemplaires lus égale `total` ; sinon null.
   */
  async function lirePages(
    total: number | null,
    gain: { exemplaires: number; cartes: number } | null,
  ): Promise<{ ok: boolean; vus: Set<string> | null; tete: string | null; lus: number }> {
    let ok = true;
    let tete: string | null = null;
    const vus = new Set<string>();
    luesCetteSynchro = vus;
    let exemplairesLus = 0;
    // Identifiants d’exemplaires déjà comptés : un décalage de pagination peut répéter une ligne.
    const idsComptes = new Set<string>();
    // Hôtes d’images refusés déjà signalés pendant cette lecture : une ligne de journal par hôte, pas par page.
    const hotesImageSignales = new Set<string>();
    const fini = (): { ok: boolean; vus: Set<string> | null; tete: string | null; lus: number } => ({ ok, vus: ok && total !== null && exemplairesLus === total ? vus : null, tete, lus: exemplairesLus });
    let tri: TriSite = 'added';
    // Tant que l’ordre « plus récent d’abord » n’est pas confirmé par la page 0, aucun arrêt anticipé.
    let ordreConfirme = false;
    // Exemplaires et cartes gagnés par rapport au local, cumulés page après page.
    let exemplairesGagnes = 0;
    let cartesGagnees = 0;
    // Plafond : pages attendues + marge ; au-delà, arrêt propre (lecture jugée incomplète).
    const maxPages = total === null ? MAX_PAGES_SANS_TOTAL : Math.max(1, Math.ceil(total / CARTES_PAR_PAGE));
    for (let page = PREMIERE_PAGE; ; page++) {
      if (page - PREMIERE_PAGE >= maxPages) {
        journal(total === null ? `Arrêt de la lecture : plus de ${maxPages} pages (total inconnu).` : `Arrêt de la lecture : plus de ${maxPages} pages pour ${total} exemplaires.`);
        return { ok: false, vus: null, tete: null, lus: exemplairesLus };
      }
      const debutPage = horloge.now();
      const r = await requete(cheminPage(page, tri));
      if (r === null) {
        ok = false;
        continue;
      }
      const lue = analyserPage(r.json);
      if (lue === null) {
        echec(`Page ${page} de forme inattendue (forme : ${decrireForme(r.json)}).`);
        ok = false;
        continue;
      }
      if (lue.fin) return fini();
      if (page === PREMIERE_PAGE && tri === 'added') {
        if (lue.recentDabord) ordreConfirme = true;
        else {
          // Tri par date non confirmé : repli sur la relecture complète par rareté, depuis la page 0.
          journal('Tri par date d’ajout non confirmé : relecture complète par rareté.');
          tri = 'rarity';
          page = PREMIERE_PAGE - 1;
          continue;
        }
      }
      if (page === PREMIERE_PAGE && tri === 'added') tete = signatureTete(lue.cartes);
      resultat.pagesLues += 1;
      echecs = 0;
      exemplairesLus += lue.ignorees;
      if (lue.ignorees > 0) {
        resultat.ignorees += lue.ignorees;
        journal(`${lue.ignorees} carte(s) de forme inattendue ignorée(s) (page ${page}).`);
      }
      for (const hote of lue.hotesImageRefuses) {
        if (hotesImageSignales.has(hote) || hotesImageSignales.size >= 3) continue;
        hotesImageSignales.add(hote);
        journal(`Images de cartes non affichées : hôte « ${hote} » hors de la liste autorisée (src/config/images.ts).`);
      }
      const toutIdentique = lue.cartes.length > 0 && lue.cartes.every((c) => identique(parId.get(c.id), c));
      for (const c of lue.cartes) {
        // Même carte déjà lue sur une page précédente de cette lecture : les exemplaires s’additionnent (le site les
        // répartit sur plusieurs pages), sans quoi la dernière page écraserait la quantité et aucun doublon n’apparaîtrait.
        const dejaLue = vus.has(c.id);
        vus.add(c.id);
        const nouveaux = c.idsSite.filter((id) => !idsComptes.has(id));
        for (const id of nouveaux) idsComptes.add(id);
        const ajout = nouveaux.length === c.idsSite.length ? c.quantite : Math.round((c.quantite * nouveaux.length) / c.idsSite.length);
        exemplairesLus += ajout;
        etat.cardIds[c.id] = c.cardId;
        const locale = parId.get(c.id);
        if (!locale) {
          exemplairesGagnes += c.quantite;
          cartesGagnees += 1;
          parId.set(c.id, nouvelleCarte(c));
          continue;
        }
        if (dejaLue) {
          exemplairesGagnes += ajout;
          const idsSite = [...(locale.idsSite ?? [])];
          for (const id of nouveaux) if (!idsSite.includes(id)) idsSite.push(id);
          const etiquettesSite = [...locale.etiquettesSite];
          for (const nom of c.etiquettesSite) if (!etiquettesSite.includes(nom)) etiquettesSite.push(nom);
          parId.set(c.id, { ...locale, ...(locale.image ? {} : c.image ? { image: c.image } : {}), quantite: locale.quantite + ajout, favori: locale.favori || c.favori, idsSite, etiquettesSite });
          continue;
        }
        exemplairesGagnes += c.quantite - locale.quantite;
        // Faits du site seulement : l’édition locale (dont `decidePar`) n’est jamais touchée. L’image lue fait foi :
        // masquée (`hide_image`), retirée ou refusée, l’ancienne adresse est oubliée.
        // Le descripteur du site (`category`) ne sert que de description de départ : jamais au-dessus d'un texte déjà là (résumé, saisie).
        const description = locale.description.trim() === '' && c.categorie !== null ? c.categorie : locale.description;
        parId.set(c.id, { ...avecImageLue(locale, c.image), description, quantite: c.quantite, favori: c.favori, idsSite: c.idsSite, etiquettesSite: c.etiquettesSite });
      }
      await deps.enregistrer(instantane(), etat);
      deps.mesurer?.('lecture', horloge.now() - debutPage);
      // Une page identique au local ne suffit pas : tout l’écart de total doit être expliqué par ce qui a été lu.
      if (gain !== null && ordreConfirme && toutIdentique && exemplairesGagnes === gain.exemplaires && cartesGagnees === gain.cartes) return { ok, vus: null, tete, lus: exemplairesLus };
      // Fin atteinte sans demander la page suivante (le site la refuse parfois en 403) : page incomplète,
      // ou tous les exemplaires annoncés par `stats` sont lus.
      if (lue.lignes < CARTES_PAR_PAGE) {
        if (total !== null && exemplairesLus < total && resultat.ignorees === 0) {
          journal(`Lecture incomplète : ${exemplairesLus} exemplaire(s) lu(s) pour ${total} annoncé(s).`);
        }
        return fini();
      }
      if (total !== null && exemplairesLus > total) {
        journal(`Lecture incohérente : ${exemplairesLus} exemplaire(s) lu(s) pour ${total} annoncé(s).`);
        return fini();
      }
      if (total !== null && exemplairesLus === total) return fini();
    }
  }

  function candidatsPrix(): Carte[] {
    const maintenant = horloge.now();
    const fraiche = (r: PrixReleve | undefined): r is PrixReleve => r !== undefined && maintenant - r.releveLe <= peremptionPrixMs(r);
    // Ordre (Alexis, 2026-12-07) : 1) cartes jamais relevées, 2) relevés périmés (les plus anciens d'abord), 3) relevés d'ancien format
    // sans valeur (`v` absent), relus une fois. Une carte qui a déjà un relevé à jour, même sans vente, n'est jamais relue.
    const nouvelles: Carte[] = [];
    const perimees: Carte[] = [];
    const ancienFormat: Carte[] = [];
    const anciennete = (c: Carte): number => etat.prix[c.id]?.releveLe ?? 0;
    if (deps.prixNonReleves === true) {
      for (const c of parId.values()) {
        if (!luesCetteSynchro.has(c.id) || !c.rarete || !etat.cardIds[c.id]) continue;
        if (!prixNonReleve(c, etat.prix[c.id], maintenant)) continue;
        (etat.prix[c.id] === undefined ? nouvelles : perimees).push(c);
      }
      perimees.sort((a, b) => anciennete(a) - anciennete(b));
      return [...nouvelles, ...perimees];
    }
    for (const c of parId.values()) {
      // Une carte absente de la lecture du jour (vendue, défaussée) n’a plus de route de prix : le site répondrait 403.
      if (!luesCetteSynchro.has(c.id)) continue;
      if (!c.rarete || !etat.cardIds[c.id]) continue;
      const rec = etat.prix[c.id];
      // Une valeur saisie à la main n'est jamais redemandée ; une valeur automatique suit son relevé (`alignerValeursAutomatiques`).
      if (aValeurSaisie(c)) continue;
      if (rec === undefined) nouvelles.push(c);
      else if (!fraiche(rec)) perimees.push(c);
      else if (rec.valeur === null && rec.v !== 2 && c.valeurMarchande === null) ancienFormat.push(c);
    }
    perimees.sort((a, b) => anciennete(a) - anciennete(b));
    return [...nouvelles, ...perimees, ...ancienFormat];
  }

  /** Enchères en cours sur le site : une requête, sans effet sur le compteur d'échecs. */
  async function releveVentes(): Promise<void> {
    const r = await requete(cheminVentes(), true);
    if (r === null) {
      journal('Ventes : lecture ignorée (réponse non exploitable), la synchro continue.');
      return;
    }
    const lues = analyserVentes(r.json);
    if (lues === null) {
      journal('Ventes : forme de réponse inattendue, ignorée, la synchro continue.');
      return;
    }
    etat.ventesSite = { ...lues, releveLe: horloge.now() };
    await deps.enregistrer(instantane(), etat);
  }

  /**
   * Valeurs automatiques remises sur leur dernier relevé (audit du 2026-12-06) : une valeur sans marque de saisie à la main suit le
   * prix du marché, `null` compris. Rattrape les valeurs figées par l'ancienne règle (valeur d'un vieux relevé gardée après « aucune
   * vente récente », puis prise pour une saisie). Aucune requête ; une carte sans relevé garde sa valeur.
   */
  function alignerValeursAutomatiques(): number {
    let alignees = 0;
    for (const [id, c] of parId) {
      const r = etat.prix[id];
      if (r === undefined || aValeurSaisie(c) || c.valeurMarchande === r.valeur) continue;
      parId.set(id, { ...c, valeurMarchande: r.valeur });
      alignees += 1;
      // Une ligne par carte (20 au plus) : une valeur tapée avant la marque de saisie peut ainsi être retrouvée et retapée.
      if (alignees <= MAX_LIGNES_ALIGNEMENT) journal(`Valeur marchande de « ${c.titre} » remise sur le dernier prix relevé : ${c.valeurMarchande ?? 'inconnue'} → ${r.valeur ?? 'inconnue'}.`);
    }
    return alignees;
  }

  async function relevePrix(): Promise<void> {
    const alignees = alignerValeursAutomatiques();
    if (alignees > 0) {
      const suite = alignees > MAX_LIGNES_ALIGNEMENT ? ` (${MAX_LIGNES_ALIGNEMENT} détaillées au journal, et ${alignees - MAX_LIGNES_ALIGNEMENT} autre(s))` : '';
      journal(`${alignees} valeur(s) marchande(s) automatique(s) remise(s) sur le dernier prix relevé${suite}. Une valeur saisie à la main se retape dans la Collection.`);
      await deps.enregistrer(instantane(), etat);
    }
    // Cartes sans prix (ou périmé) : 100 au plus par passage (Alexis, 2026-11-26, avant : sans plafond depuis le 2026-11-15).
    const plafond = deps.maxPrix ?? (deps.prixNonReleves === true ? Number.POSITIVE_INFINITY : MAX_PRIX_PAR_PASSAGE);
    const retenues = candidatsPrix().slice(0, Math.max(0, plafond));
    deps.annoncerPrix?.(retenues.length);
    for (const carte of retenues) {
      const cardId = etat.cardIds[carte.id];
      if (cardId === undefined) continue;
      // Réessaie sans fin (5 s, 10 s, 15 s…) jusqu’à une réponse exploitable ; seul un 404 (sans marché) renvoie `null`.
      const debutPrix = horloge.now();
      const obtenu = await requetePrix(cheminPrix(cardId), carte.titre, carte.rarete as string);
      if (obtenu === 'passee') {
        // Passée par le joueur : valeur précédente gardée, redemandée dans un jour.
        const precedente = etat.prix[carte.id];
        // Une carte passée perd `sansVente` : la durée se calcule sur le nouveau relevé, pour qu’elle soit bien redemandée dans 1 jour.
        // Sans relevé précédent, la valeur de la carte est notée : l'alignement des valeurs automatiques ne l'efface pas.
        const passee: PrixReleve = { valeur: precedente === undefined ? (parId.get(carte.id)?.valeurMarchande ?? null) : precedente.valeur, releveLe: 0, v: 2 };
        passee.releveLe = horloge.now() - peremptionPrixMs(passee) + REPORT_CARTE_PASSEE_MS;
        etat.prix[carte.id] = passee;
        deps.prixTermine?.();
        continue;
      }
      if (obtenu === null) {
        // Carte sans route de prix : ignorée, valeur précédente gardée, pas redemandée avant 30 jours.
        const precedente = etat.prix[carte.id];
        etat.prix[carte.id] = { valeur: precedente === undefined ? (parId.get(carte.id)?.valeurMarchande ?? null) : precedente.valeur, releveLe: horloge.now(), v: 2, sansRoute: true };
        deps.prixTermine?.();
        continue;
      }
      const { reponse: r, sens } = obtenu;
      ralentissementPrix = Math.floor(ralentissementPrix / 2);
      if (sens === 'aucune-vente') journal(`Aucune vente enregistrée pour « ${carte.titre} » : prix inconnu (ce n’est pas une erreur).`);
      echecs = 0;
      deps.prixTermine?.();
      const valeur = analyserPrix(r.json, carte.rarete as string, horloge.now());
      const tendance = analyserTendance(r.json, carte.rarete as string, horloge.now());
      const courante = parId.get(carte.id) as Carte;
      // Saisie à la main : seulement la valeur marquée par le joueur (2026-12-06). Avant, toute valeur différente du dernier relevé
      // passait pour une saisie : une valeur restée d'un ancien relevé après « aucune vente récente » était figée pour toujours.
      const saisieMain = aValeurSaisie(courante);
      const prouvee = valeur === null && sens === 'aucune-vente' && absenceDeVenteProuvee(r.json, carte.rarete as string);
      const recente = valeur === null && sens === 'aucune-vente' && !prouvee ? absenceDeVenteRecente(r.json, carte.rarete as string, horloge.now()) : undefined;
      const sansVente = prouvee || recente !== undefined;
      const ancienMax = recente?.ancienMax ?? null;
      etat.prix[carte.id] = { valeur, releveLe: horloge.now(), v: 2, ...(tendance ? { tendance } : {}), ...(sansVente ? { sansVente: true } : {}), ...(ancienMax !== null ? { ancienMax } : {}) };
      if (valeur === null) {
        if (sens !== 'aucune-vente') journal(`Pas de valeur marchande pour « ${carte.titre} ».`);
        // Plus de prix du marché : une valeur automatique devient inconnue (la carte passe « sans prix » si l'absence est prouvée).
        if (!saisieMain && courante.valeurMarchande !== null) parId.set(carte.id, { ...courante, valeurMarchande: null });
      } else if (saisieMain) {
        if (valeur !== courante.valeurMarchande) {
          resultat.signalements.push({ idCarte: carte.id, saisie: courante.valeurMarchande as number, site: valeur });
          journal(`Valeur saisie à la main conservée pour « ${carte.titre} » (site : ${valeur}).`);
        }
      } else {
        parId.set(carte.id, { ...courante, valeurMarchande: valeur });
      }
      resultat.prixReleves += 1;
      await deps.enregistrer(instantane(), etat);
      // Un prix lu sans attente d’erreur : une carte qui a attendu (réessais) n’est pas représentative et est écartée par la médiane.
      deps.mesurer?.('prix', horloge.now() - debutPrix);
    }
  }
}
