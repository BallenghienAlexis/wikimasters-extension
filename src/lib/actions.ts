/**
 * Types partagés de la synchronisation complète : actions, lot, résultats,
 * journal, registre et état d’exécution.
 *
 * Types et constantes seulement : aucune classe, aucun accès à `chrome.*`.
 * Aucun type ne porte de champ pouvant contenir un jeton, un en-tête, un cookie
 * ou un corps de réponse brut (SC-018) : les champs libres sont proscrits.
 */

/** Les six types d’action que le lot peut contenir. */
export const TYPES_ACTION = [
  'lecture',
  'creation-etiquette',
  'retrait-etiquette',
  'pose-etiquette',
  'enchere',
  'defausse',
  'favori',
  'suppression-etiquette',
] as const

export type TypeAction = (typeof TYPES_ACTION)[number]

/** Types d’action dont l’entrée existe dans la table du contrat. */
export type TypesDisponibles = ReadonlySet<TypeAction>

/** Champs communs : une carte est identifiée par son identifiant local `rareté|titre`. */
interface ActionBase {
  idCarte: string
}

export interface ActionLecture extends ActionBase {
  type: 'lecture'
  /**
   * Absente : lecture des enchères (`marketplace/mine`). `etiquettes` : lecture de `my-collection/stats` pour vérifier,
   * avant un lot, que les étiquettes attendues existent encore sur le site (Alexis, 2026-11-23). `tags` : lecture seule de
   * `GET /rest/v1/tags` (hôte Supabase du site) pour retrouver aussi les étiquettes sans carte, que `my-collection/stats` ne
   * liste pas (Alexis, 2026-11-24).
   */
  cible?: 'etiquettes' | 'tags' | 'resume'
  /**
   * Cible `resume` (Alexis, 2026-12-02) : identifiant de la carte du site (`card_id`, UUID) dont on lit le résumé,
   * `GET /rest/v1/cards?select=summary&id=eq.<card_id>` sur l'hôte Supabase du site. `idCarte` reste l'identifiant local.
   */
  idCarteSite?: string
}

export interface ActionCreationEtiquette extends ActionBase {
  type: 'creation-etiquette'
  nomEtiquette: string
}

export interface ActionRetraitEtiquette extends ActionBase {
  type: 'retrait-etiquette'
  idExemplaire: string
  nomEtiquette: string
  /** Identifiant d’étiquette du site, ajouté à l’envoi depuis le registre (absent dans le lot). */
  idEtiquette?: string
}

export interface ActionPoseEtiquette extends ActionBase {
  type: 'pose-etiquette'
  idExemplaire: string
  nomEtiquette: string
  /** Identifiant d’étiquette du site, ajouté à l’envoi depuis le registre (absent dans le lot). */
  idEtiquette?: string
}

export interface ActionEnchere extends ActionBase {
  type: 'enchere'
  idExemplaire: string
  /** Prix de départ estimé à l’aperçu ; recalculé à l’envoi par la tendance relue (sauf `prixFixe`). */
  prix: number
  /** Identifiant de la carte sur le site (`card_id`, route `price-history`) et sa rareté : requis pour relire la tendance. */
  idCarteSite?: string
  rarete?: string
  /** Prix choisi à la main par le joueur (prix cible) : jamais recalculé. */
  prixFixe?: boolean
  /** Nombre de non-ventes de suite : le prix de départ relu est baissé autant de fois (relance automatique). */
  reductions?: number
  /** Baisse à chaque non-vente, en pourcentage entier de 0 à 99 (réglage du joueur) ; absent : 50. */
  baisseNonVente?: number
  /** Part de la valeur moyenne prise comme prix de départ (réglage du joueur) ; absent : 0,75. */
  coefDepart?: number
  /** Durée de l’enchère en minutes (10, 30, 60, 180, 360 ou 720), choisie selon l’affluence à l’envoi ; absente : 60. */
  dureeMinutes?: number
}

export interface ActionDefausse extends ActionBase {
  type: 'defausse'
  idExemplaire: string
}

/**
 * Étoile d’un exemplaire. Règle des thèmes gardés (Alexis, 2026-11-15) : mise en favori seulement (`valeur` absente = true).
 * Choix manuel du joueur dans la Collection (Alexis, 2026-11-17) : `valeur` explicite, true pour cocher, false pour décocher.
 * Une règle ne produit jamais `valeur: false`.
 */
export interface ActionFavori extends ActionBase {
  type: 'favori'
  idExemplaire: string
  valeur?: boolean
}

/**
 * Suppression d’une étiquette du compte (RPC `delete_tag`, relevé du 2026-11-12). Opération hors carte :
 * `idCarte` vaut toujours `ID_CARTE_ETIQUETTES`. L’identifiant d’étiquette est obligatoire.
 */
export const ID_CARTE_ETIQUETTES = 'etiquettes'
export interface ActionSuppressionEtiquette extends ActionBase {
  type: 'suppression-etiquette'
  nomEtiquette: string
  idEtiquette: string
}

/** Action du lot, discriminée par `type`. */
export type Action =
  | ActionLecture
  | ActionCreationEtiquette
  | ActionRetraitEtiquette
  | ActionPoseEtiquette
  | ActionEnchere
  | ActionDefausse
  | ActionFavori
  | ActionSuppressionEtiquette

/** Raison pour laquelle une carte (ou une partie de ses exemplaires) est écartée du lot. */
export type RaisonEcart =
  | 'non-reliee'
  | 'identifiant-en-conflit'
  | 'en-attente-place'
  | 'action-non-disponible'
  | 'prix-invalide'
  | 'prix-superieur-valeur'
  | 'valeur-absente'
  | 'nom-trop-long'
  | 'homonyme'
  | 'exemplaires-non-relies'
  | 'valeur-defausse-elevee'
  | 'en-vente-sur-site'
  | 'sans-etiquette-theme'
  | 'sans-theme-fiable'
  | 'favori-verrouille'
  | 'a-classer'

export interface CarteEcartee {
  idCarte: string
  titre: string
  raison: RaisonEcart
}

/** Lot construit : actions ordonnées et cartes écartées. */
export interface Lot {
  actions: Action[]
  ecartees: CarteEcartee[]
}

/** Code que le site renvoie avec un 403 quand il exige une vérification humaine (anti-bot) avant d’accepter l’action. */
export const CODE_VERIFICATION_HUMAINE = 'human_verification_required'
/** Cause (libellé fixe) d’un refus par vérification anti-bot : ce n’est ni un exemplaire indisponible ni une session refusée. */
export const CAUSE_VERIFICATION_HUMAINE = 'vérification anti-bot requise'
/** Vrai si la ligne de diagnostic d’un refus porte le code de vérification humaine du site. */
export const estVerificationHumaine = (diagnostic: string | null | undefined): boolean =>
  typeof diagnostic === 'string' && diagnostic.includes(CODE_VERIFICATION_HUMAINE)

/** Vrai si la ligne de diagnostic d’un 409 est la limite d’enchères actives du site (« Limite de 5 enchères actives atteinte »). */
export const estLimiteEncheres = (diagnostic: string | null | undefined): boolean =>
  typeof diagnostic === 'string' && /Limite de \d+ enchères? actives?/i.test(diagnostic)

/** Résultat d’une action : classe, code HTTP éventuel et cause en libellé fixe. */
export interface ResultatAction {
  classe: 'reussie' | 'echec' | 'arret' | 'inconnu' | 'passee'
  codeHttp: number | null
  /** Libellé fixe choisi par l’extension, jamais recopié depuis une réponse. */
  cause: string
  /** Identifiant de l’étiquette créée (réponse d’une création), validé avant d’aller au registre. */
  idEtiquette?: string
  /**
   * Ligne de diagnostic d’un refus (méthode, chemin, corps envoyé sans secret, code et message du site tronqués),
   * construite par `reseau.ts` ; jamais de jeton, de cookie ni d’en-tête (Alexis, 2026-11-15).
   */
  diagnostic?: string
  /** Enchères en cours et maximum du site, lus par une action `lecture` (`marketplace/mine`) ; validés avant usage. */
  ventes?: { enCours: number; max: number }
  /** Étiquettes du compte lues par une action `lecture` de cible `etiquettes` (identifiant et nom, validés avant usage). */
  etiquettes?: Array<{ id: string; nom: string; nbCartes: number }>
  /** Prix de départ réellement envoyé d’une enchère (tendance relue juste avant), entier validé. */
  prix?: number
  /** Résumé de la carte lu par une action `lecture` de cible `resume` (texte du site, tronqué à 6 000 caractères) ; `''` si le site n'en a pas. */
  resume?: string
}

/**
 * Entrée du journal local. Aucun identifiant d’exemplaire du site (SC-015).
 * Construite champ par champ à partir de cette liste fermée.
 */
export interface EntreeJournal {
  id: string
  /** Date ISO 8601. */
  horodatage: string
  idCarte: string
  titre: string
  type: TypeAction
  /** Nom d’étiquette ou prix, selon le type ; `null` si sans objet. */
  parametre: string | null
  resultat: 'reussie' | 'echouee' | 'passee' | 'interrompue' | 'inconnu' | 'en-cours'
  codeHttp: number | null
  idLot: string
  /** Rang de l’action dans son lot (à partir de 1) ; `null` pour une entrée v1 ou sans objet. */
  rang?: number | null
  /** Taille du lot de l’action ; `null` si inconnue. */
  total?: number | null
  /** Famille de l’action ; `null` si inconnue. */
  lot?: FamilleLot | null
  /** Cause d’une action passée ou interrompue, en liste fermée ; `null` sinon. */
  cause?: CauseJournal | null
  /** Diagnostic d’un refus (voir `ResultatAction.diagnostic`) ; absent sinon. */
  diagnostic?: string | null
}

/** Familles de lots d’une exécution (v2). */
export const FAMILLES_LOT = ['etiquettes', 'encheres', 'defausses', 'favoris', 'suppressions', 'lectures'] as const
export type FamilleLot = (typeof FAMILLES_LOT)[number]

/** Causes d’un journal v2 : raisons d’arrêt de `file.ts`, plus `sautee` et `ignoree`. */
export const CAUSES_JOURNAL = [
  'manuel', 'echecs', 'code-http', 'resultat', 'ecriture', 'transport', 'verification', 'sautee', 'ignoree',
] as const
export type CauseJournal = (typeof CAUSES_JOURNAL)[number]

/** Registre des étiquettes posées par l’extension (seul à autoriser les retraits). */
export interface Registre {
  version: number
  /** Nom d’étiquette → identifiant d’étiquette sur le site. */
  etiquettes: Record<string, string>
  /** Couples (exemplaire, nom d’étiquette) posés par l’extension. */
  couples: Array<{ ex: string; nom: string }>
  /** Étiquettes retirées à la main par le joueur sur un exemplaire : jamais reposées par l’extension (facultatif, sans migration). */
  refus?: Array<{ ex: string; nom: string }>
}

/** État de l’exécution en cours, persisté pour détecter une interruption. */
export interface EtatExecution {
  version: number
  idLot: string
  etat: 'en-cours' | 'terminee' | 'arretee'
  /** Nombre d’actions déjà traitées dans le lot. */
  traitees: number
  /** Nombre total d’actions du lot. */
  total: number
}

/** Progression d’une famille de lots (v2). */
export interface LotExecution {
  famille: FamilleLot
  total: number
  traitees: number
  sautees: number
}

/**
 * Contexte de l’erreur qui a arrêté l’exécution (v2). Liste fermée : aucun identifiant d’exemplaire du site,
 * aucun corps de réponse (SC-007).
 */
export interface ErreurExecution {
  type: TypeAction
  parametre: string | null
  idCarte: string
  titre: string
  famille: FamilleLot
  indexLot: number
  nbLots: number
  rang: number
  totalLot: number
  codeHttp: number | null
  cause: CauseJournal
  le: number
  reussies: number
  autresEchecsEnVol: number
}

/** État d’exécution v2 : v1 + lots, pause et contexte d’erreur. */
export interface EtatExecutionV2 extends EtatExecution {
  version: 2
  lots: LotExecution[]
  pauseJusqua: number | null
  erreur: ErreurExecution | null
}

/** Cause d'un 409 qui dit que la carte est déjà en vente ou n'est plus possédée (relance : carte écartée un jour). */
export const CAUSE_CARTE_INDISPONIBLE = 'carte déjà en vente ou plus possédée'

/** Cause d'un 409 dont le message parle d'une limite (enchères actives, maximum) : `classerConflit`, `reseau.ts`. */
export const CAUSE_LIMITE_ENCHERES = 'limite d’enchères atteinte'

/** Codes HTTP d’un refus par carte (exemplaire vendu, défaussé ou en vente), tolérés un à un. */
export const CODES_CARTE_INDISPONIBLE: readonly number[] = [403, 404]
