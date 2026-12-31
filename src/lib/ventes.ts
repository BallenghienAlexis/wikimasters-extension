/**
 * Suivi des mises en vente (onglet « Mise en vente », Alexis, 2026-11-17).
 *
 * Logique pure, sans `chrome.*` : lecture validée du listing du marché (`/api/marketplace?...&mine=1`, déjà autorisé pour
 * l’affluence), détection des prolongations, cadence de relecture et mise en forme du décompte. Seuls les champs d’une
 * liste fermée sont retenus : ni nom de joueur, ni mise d’un autre joueur, ni identifiant de joueur.
 *
 * Règle du site rappelée par Alexis : la mise est débitée immédiatement, remboursée si l’on est surenchéri, et une mise dans
 * les 10 dernières secondes prolonge la fin de 60 secondes. La réponse ne donne pas les prolongations : elles se déduisent
 * d’une heure de fin (`end_at`) qui avance d’une relecture à l’autre.
 */
import { estEntier, estObjet, tronquer } from './valider'
import { BAISSE_NON_VENTE_DEFAUT, BAISSE_NON_VENTE_MAX } from '../config/prix'
import { estBaisseNonVente } from './prixTendance'
import { monteesDe, poidsResultat, type EvenementVente, type PointPrix } from './affluence'

export const VERSION_SUIVI = 1

/** Relecture normale. */
export const DELAI_NORMAL_MS = 5 * 60_000
/** Relecture dans la dernière minute d’une enchère. */
export const DELAI_FINAL_MS = 10_000
/** Seuil de la « dernière minute ». */
export const DERNIERE_MINUTE_MS = 60_000
/** Une prolongation vaut 60 s. */
export const PROLONGATION_MS = 60_000
/** Enchère dépassée depuis longtemps mais toujours « active » côté site : relecture plus calme. */
export const DEPASSEE_MS = 2 * 60_000
export const DELAI_DEPASSEE_MS = 30_000
/** Attente de base après un échec de lecture, allongée d’autant à chaque échec de suite, sans plafond. */
export const PAS_ATTENTE_MS = 5_000
export const MAX_TERMINEES = 50
export const MAX_ACTIVES = 20
const MAX_TITRE = 200
const PRIX_MAX = 1_000_000_000

export interface VenteActive {
  /** Identifiant de l’enchère (sert à reconnaître la même enchère d’une lecture à l’autre). */
  id: string
  /** Identifiant de l’exemplaire mis en vente (`card_id` de l’enchère). */
  idExemplaire: string
  titre: string
  rarete: string
  /** Prix de départ. */
  prixDepart: number
  /** Prix actuel (mise la plus haute, ou prix de départ sans mise). */
  prixActuel: number
  /** Une mise a été posée. */
  avecMise: boolean
  /** Mise mise en vente (ms). */
  creeLe: number
  /** Fin actuelle (ms), prolongations comprises. */
  finLe: number
  /** Première fin vue pour cette enchère (ms) : sert à compter les prolongations. */
  finInitiale: number
}

export interface VenteTerminee {
  id: string
  /** Exemplaire mis en vente (`card_id`), quand le site le donne pour l’historique : sert à retenter le même exemplaire. */
  idExemplaire?: string
  titre: string
  rarete: string
  prixDepart: number
  /** Prix final (vente) ; `null` : pas de vente. */
  prixFinal: number | null
  /** Issue annoncée par le site (`status` : settled_sold, settled_unsold, cancelled, relevé le 2026-11-17) ; absent : déduite du prix final. */
  statut?: 'vendue' | 'non-vendue' | 'annulee'
  creeLe: number
  finLe: number
}

export interface SuiviVentes {
  version: typeof VERSION_SUIVI
  /** Dernière lecture réussie (ms). */
  releveLe: number
  /** Maximum d’enchères simultanées annoncé par le site, `null` si absent. */
  max: number | null
  actives: VenteActive[]
  terminees: VenteTerminee[]
  /**
   * Non-ventes de suite par carte (titre → nombre), gardées d’une lecture à l’autre (Alexis, 2026-11-17) : le prix de
   * départ de la prochaine relance est baissé d’autant de fois le pourcentage réglé (50 % par défaut). Une vente remet le compte à zéro.
   */
  nonVentes?: Record<string, number>
  /** Identifiants des enchères terminées déjà comptées (200 au plus) ; absent : jamais lu, l’historique existant n’est pas compté. */
  finsVues?: string[]
  /**
   * File de traitement des fins d’enchère (Alexis, 2026-11-17) : identifiants des enchères terminées vues depuis la dernière
   * lecture et pas encore traitées par la relance (50 au plus). Un identifiant sort de la file une fois la remise en vente
   * lancée (ou jugée impossible) : le traitement est idempotent, une fin n’est jamais traitée deux fois.
   */
  aTraiter?: string[]
  /** Enchères disparues de la liste en cours sans être encore dans l’historique (verdict inconnu) : id → date de disparition. */
  sansVerdict?: Record<string, number>
  /**
   * Trajectoire de chaque enchère suivie (Alexis, 2026-11-30 : relever quand les prix montent) : id → lectures
   * `[instant, valeur captée]`, relevées par les lectures déjà faites par le suivi (aucune requête de plus). Gardée tant que
   * l’enchère est en cours ou dans l’historique lu, pour dater les mises de l’enchère terminée.
   */
  trajectoires?: Record<string, PointPrix[]>
}

/**
 * Enchère terminée telle qu’elle entre dans l’analyse des heures fortes : mise en vente, fin réelle, prix de départ et final,
 * et, si le suivi l’a vue en cours, ses hausses de valeur captée datées (`montees`). Le rendement `poids` reste celui d’avant
 * (compatibilité avec les fichiers des autres PC).
 */
export function resultatDeVente(v: VenteTerminee, trajectoire?: readonly PointPrix[]): EvenementVente {
  const vendue = issueDe(v) === 'vendue'
  const e: EvenementVente = { type: 'resultat', at: v.creeLe, poids: poidsResultat({ ...v, vendue }), depart: v.prixDepart, ...(v.titre !== '' ? { titre: v.titre.slice(0, 120) } : {}) }
  if (vendue && v.prixFinal !== null && v.prixFinal > 0) e.final = v.prixFinal
  if (v.finLe > v.creeLe) {
    e.finLe = v.finLe
    if (trajectoire !== undefined && trajectoire.length > 0) e.montees = monteesDe(trajectoire, v.creeLe, v.finLe)
  }
  return e
}

/** Trajectoires lues du stockage : identifiants et points illisibles écartés, tailles bornées. */
export function validerTrajectoires(brut: unknown): Record<string, PointPrix[]> {
  const sortie: Record<string, PointPrix[]> = {}
  if (!estObjet(brut)) return sortie
  for (const [id, points] of Object.entries(brut)) {
    if (Object.keys(sortie).length >= MAX_TRAJECTOIRES) break
    if (id === '' || id.length > 80 || !Array.isArray(points)) continue
    const lus: PointPrix[] = []
    for (const p of points.slice(-MAX_POINTS_TRAJECTOIRE)) {
      if (!Array.isArray(p) || p.length !== 2) continue
      const [t, valeur] = p as unknown[]
      if (typeof t !== 'number' || !Number.isSafeInteger(t) || t <= 0 || prix(valeur) === null) continue
      if (lus.length > 0 && t < lus[lus.length - 1]![0]) continue
      lus.push([t, prix(valeur)!])
    }
    if (lus.length > 0) sortie[id] = lus
  }
  return sortie
}

/** Lectures gardées par enchère (deux par palier de prix, soit 60 hausses au plus) et enchères suivies (en cours et historique lu). */
export const MAX_POINTS_TRAJECTOIRE = 122
const MAX_TRAJECTOIRES = MAX_ACTIVES + MAX_TERMINEES

/** Valeur captée d’une enchère en cours : 0 sans mise, sinon le prix de la mise la plus haute. */
export const valeurCaptee = (v: Pick<VenteActive, 'avecMise' | 'prixActuel'>): number => (v.avecMise ? v.prixActuel : 0)

/**
 * Trajectoires à jour : la première lecture est la mise en vente (valeur 0), puis chaque palier de valeur captée garde sa
 * première et sa dernière lecture.
 * Une enchère terminée suivie reçoit un dernier point à sa fin : le prix final si elle est vendue (la mise de la dernière
 * minute est ainsi datée entre la dernière lecture et la fin). Les enchères sorties des listes du site sont oubliées.
 */
function fusionnerTrajectoires(precedent: SuiviVentes, lecture: LectureVentes, maintenant: number): Record<string, PointPrix[]> {
  const avant = precedent.trajectoires ?? {}
  const sortie: Record<string, PointPrix[]> = {}
  // Un palier (valeur inchangée) garde sa première et sa dernière lecture : une hausse est ainsi datée entre la dernière
  // lecture sans elle et la première avec elle, à la précision des lectures (5 min, 10 s dans la dernière minute).
  const ajouter = (id: string, points: PointPrix[], t: number, valeur: number): void => {
    const dernier = points[points.length - 1]
    const avantDernier = points[points.length - 2]
    const instant = Math.max(t, dernier?.[0] ?? t)
    if (dernier !== undefined && dernier[1] === valeur && avantDernier !== undefined && avantDernier[1] === valeur) points[points.length - 1] = [instant, valeur]
    else points.push([instant, valeur])
    sortie[id] = points.slice(-MAX_POINTS_TRAJECTOIRE)
  }
  for (const v of lecture.actives) {
    if (Object.keys(sortie).length >= MAX_TRAJECTOIRES) break
    const points: PointPrix[] = Object.hasOwn(avant, v.id) ? [...avant[v.id]!] : [[v.creeLe, 0]]
    ajouter(v.id, points, Math.min(maintenant, v.finLe), valeurCaptee(v))
  }
  for (const v of lecture.terminees) {
    if (Object.keys(sortie).length >= MAX_TRAJECTOIRES) break
    if (!Object.hasOwn(avant, v.id) || Object.hasOwn(sortie, v.id)) continue
    const finale = issueDe(v) === 'vendue' && v.prixFinal !== null ? v.prixFinal : null
    const points = [...avant[v.id]!]
    if (finale === null) sortie[v.id] = points.slice(-MAX_POINTS_TRAJECTOIRE)
    else ajouter(v.id, points, v.finLe, finale)
  }
  // Enchère sortie de la liste en cours sans être encore dans l’historique (« sans verdict ») : sa trajectoire attend son
  // verdict, sinon la mise de la dernière minute ne serait jamais datée. Oubliée après `GARDE_TRAJECTOIRE_MS` sans nouvelle.
  for (const [id, points] of Object.entries(avant)) {
    if (Object.keys(sortie).length >= MAX_TRAJECTOIRES) break
    if (Object.hasOwn(sortie, id)) continue
    const derniere = points[points.length - 1]
    if (derniere !== undefined && maintenant - derniere[0] <= GARDE_TRAJECTOIRE_MS) sortie[id] = points
  }
  return sortie
}

/** Temps pendant lequel la trajectoire d’une enchère disparue des listes attend son verdict (l’historique peut tarder). */
export const GARDE_TRAJECTOIRE_MS = 2 * 60 * 60_000

/** Attente du verdict d’une enchère disparue avant de repartir sans lui (la relance ne s’arrête jamais pour autant). */
export const VERDICT_ATTENTE_MS = 2 * 60_000
const MAX_A_TRAITER = 50

export const suiviVide = (): SuiviVentes => ({ version: VERSION_SUIVI, releveLe: 0, max: null, actives: [], terminees: [] })

/**
 * Plancher du prix de départ ajusté : 1 wikibidou, le plus petit prix de la matrice. Le minimum exact du site n’est pas
 * relevé (non vérifié) ; un prix refusé suivrait le traitement habituel d’un échec d’écriture.
 */
export const PRIX_DEPART_PLANCHER = 1
const MAX_FINS_VUES = 200
const MAX_NON_VENTES = 500

/** Part du prix gardée après `nonVentes` non-ventes de suite (baisse invalide : 50 %). */
const partGardee = (nonVentes: number, baisse: number): number =>
  ((100 - (estBaisseNonVente(baisse) ? baisse : BAISSE_NON_VENTE_DEFAUT)) / 100) ** Math.min(nonVentes, 30)

/**
 * Prix de départ baissé de `baisse` % à chaque non-vente de suite (baisses composées), arrondi par défaut une seule fois,
 * jamais sous le plancher. À 50 % : l'ancienne division par deux. L'epsilon évite de perdre 1 sur un produit exact (100 × 0,7²).
 */
export function prixDepartAjuste(base: number, nonVentes: number, baisse: number = BAISSE_NON_VENTE_DEFAUT): number {
  if (!Number.isFinite(base) || base <= PRIX_DEPART_PLANCHER || nonVentes <= 0) return base
  return Math.max(PRIX_DEPART_PLANCHER, Math.floor(base * partGardee(nonVentes, baisse) + 1e-6))
}

/** Baisse cumulée affichée, en pourcentage entier (99 au plus : le prix ne tombe jamais à zéro). */
export const baisseCumulee = (nonVentes: number, baisse: number): number =>
  Math.min(BAISSE_NON_VENTE_MAX, Math.round((1 - partGardee(nonVentes, baisse)) * 100))

/** Compte des non-ventes de suite pour une carte (0 si aucune). */
export const nonVentesDe = (suivi: Pick<SuiviVentes, 'nonVentes'>, cle: string): number =>
  suivi.nonVentes !== undefined && Object.hasOwn(suivi.nonVentes, cle) ? suivi.nonVentes[cle]! : 0

/** Clé d’une carte pour les non-ventes : rareté et titre (identité de la carte sur le site). */
export const cleNonVente = (rarete: string, titre: string): string => `${rarete}|${titre}`

function compterNonVentes(precedent: SuiviVentes, terminees: readonly VenteTerminee[]): Pick<SuiviVentes, 'nonVentes' | 'finsVues'> {
  const vues = precedent.finsVues
  const nouvelles = terminees.map((v) => v.id)
  if (vues === undefined) return { nonVentes: precedent.nonVentes ?? {}, finsVues: nouvelles.slice(0, MAX_FINS_VUES) }
  const connues = new Set(vues)
  const comptes = { ...(precedent.nonVentes ?? {}) }
  // Les plus anciennes d’abord : une vente remet le compte à zéro, une non-vente l’augmente.
  for (const v of terminees.filter((t) => !connues.has(t.id)).sort((a, b) => a.finLe - b.finLe)) {
    const cle = cleNonVente(v.rarete, v.titre)
    const n = Object.hasOwn(comptes, cle) ? comptes[cle]! : 0
    const issue = issueDe(v)
    if (issue === 'annulee') continue
    delete comptes[cle]
    // Réinséré en dernier : si la limite est atteinte, ce sont les cartes les moins récentes qui sont oubliées.
    if (issue === 'non-vendue') comptes[cle] = n + 1
  }
  const garde = Object.entries(comptes).slice(-MAX_NON_VENTES)
  return { nonVentes: Object.fromEntries(garde), finsVues: [...nouvelles, ...vues.filter((i) => !nouvelles.includes(i))].slice(0, MAX_FINS_VUES) }
}

const dateMs = (v: unknown): number | null => {
  if (typeof v !== 'string') return null
  const t = Date.parse(v)
  return Number.isFinite(t) && t > Date.UTC(2020, 0, 1) ? t : null
}

const prix = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= PRIX_MAX ? Math.round(v) : null)

const titreDe = (o: Record<string, unknown>): string => {
  const carte = o.card
  if (estObjet(carte)) {
    const t = carte.wikipedia_title
    if (typeof t === 'string' && t.trim() !== '') return tronquer(t.trim(), MAX_TITRE)
  }
  return 'Carte inconnue'
}

const texteCourt = (v: unknown): string => (typeof v === 'string' ? tronquer(v, 40) : '')

/** Lit une enchère de `selling` ; `null` si un champ indispensable manque. */
function lireActive(brut: unknown): Omit<VenteActive, 'finInitiale'> | null {
  if (!estObjet(brut)) return null
  const { id, card_id: idExemplaire } = brut
  if (typeof id !== 'string' || id === '' || id.length > 80 || typeof idExemplaire !== 'string' || idExemplaire === '' || idExemplaire.length > 80) return null
  const prixDepart = prix(brut.base_amount)
  const creeLe = dateMs(brut.created_at)
  const finLe = dateMs(brut.end_at)
  if (prixDepart === null || creeLe === null || finLe === null) return null
  const mise = prix(brut.current_bid)
  const effectif = prix(brut.effective_bid)
  const actuel = Math.max(prixDepart, effectif ?? 0, mise ?? 0)
  return { id, idExemplaire, titre: titreDe(brut), rarete: texteCourt(brut.snapshot_rarity), prixDepart, prixActuel: actuel, avecMise: mise !== null && mise > 0, creeLe, finLe }
}

const statutDe = (v: unknown): { statut?: 'vendue' | 'non-vendue' | 'annulee' } =>
  v === 'settled_sold' ? { statut: 'vendue' } : v === 'settled_unsold' ? { statut: 'non-vendue' } : v === 'cancelled' ? { statut: 'annulee' } : {}

/** Issue d’une enchère terminée : statut explicite du site, sinon prix final positif = vendue. */
export const issueDe = (v: Pick<VenteTerminee, 'statut' | 'prixFinal'>): 'vendue' | 'non-vendue' | 'annulee' =>
  v.statut ?? (v.prixFinal !== null && v.prixFinal > 0 ? 'vendue' : 'non-vendue')

function lireTerminee(brut: unknown): VenteTerminee | null {
  if (!estObjet(brut)) return null
  const { id } = brut
  if (typeof id !== 'string' || id === '' || id.length > 80) return null
  const prixDepart = prix(brut.base_amount)
  const creeLe = dateMs(brut.created_at)
  const finLe = dateMs(brut.settled_at) ?? dateMs(brut.end_at)
  if (prixDepart === null || creeLe === null || finLe === null) return null
  const exemplaire = typeof brut.card_id === 'string' && brut.card_id !== '' && brut.card_id.length <= 80 ? { idExemplaire: brut.card_id } : {}
  return { id, ...exemplaire, titre: titreDe(brut), rarete: texteCourt(brut.snapshot_rarity), prixDepart, prixFinal: prix(brut.final_price), ...statutDe(brut.status), creeLe, finLe }
}

export interface LectureVentes {
  actives: Array<Omit<VenteActive, 'finInitiale'>>
  terminees: VenteTerminee[]
  max: number | null
}

/**
 * Lit la réponse du listing (`selling` = enchères du joueur en cours, `history` = terminées). `null` si la forme est
 * inattendue (ni `selling` ni `history` sous forme de liste) : rien n’est deviné.
 */
export function analyserListeVentes(json: unknown): LectureVentes | null {
  if (!estObjet(json) || !Array.isArray(json.selling)) return null
  const actives = json.selling.slice(0, MAX_ACTIVES).map(lireActive).filter((v): v is NonNullable<typeof v> => v !== null)
  const historique = Array.isArray(json.history) ? json.history : []
  const terminees = historique
    .slice(0, 200)
    .map(lireTerminee)
    .filter((v): v is VenteTerminee => v !== null)
    .sort((a, b) => b.finLe - a.finLe)
    .slice(0, MAX_TERMINEES)
  const max = estEntier(json.maxConcurrentAuctions) ? json.maxConcurrentAuctions : null
  return { actives, terminees, max }
}

/** Nouveau suivi à partir d’une lecture : la première fin vue de chaque enchère est conservée d’une lecture à l’autre. */
export function fusionnerSuivi(precedent: SuiviVentes, lecture: LectureVentes, maintenant: number): SuiviVentes {
  const anciennes = new Map(precedent.actives.map((v) => [v.id, v]))
  const actives: VenteActive[] = lecture.actives.map((v) => ({ ...v, finInitiale: anciennes.get(v.id)?.finInitiale ?? v.finLe }))
  return {
    version: VERSION_SUIVI,
    releveLe: maintenant,
    max: lecture.max ?? precedent.max,
    actives,
    terminees: lecture.terminees,
    ...compterNonVentes(precedent, lecture.terminees),
    ...fileDesFins(precedent, lecture, maintenant),
    trajectoires: fusionnerTrajectoires(precedent, lecture, maintenant),
  }
}

/**
 * File des fins d’enchère à traiter. Une fin entre dans la file quand elle apparaît dans l’historique alors que la lecture
 * précédente ne la connaissait pas (la première lecture ne compte pas l’historique existant) ; elle y reste tant que la
 * relance ne l’a pas traitée. Une enchère qui disparaît de la liste en cours sans être dans l’historique est « sans verdict » :
 * on attend son statut (vendue, non vendue, annulée) avant de décider de la suite.
 */
function fileDesFins(precedent: SuiviVentes, lecture: LectureVentes, maintenant: number): Pick<SuiviVentes, 'aTraiter' | 'sansVerdict'> {
  const presentes = new Set(lecture.terminees.map((v) => v.id))
  const vues = precedent.finsVues === undefined ? null : new Set(precedent.finsVues)
  const nouvelles = vues === null ? [] : lecture.terminees.filter((v) => !vues.has(v.id)).sort((a, b) => a.finLe - b.finLe).map((v) => v.id)
  const file = [...(precedent.aTraiter ?? []).filter((id) => presentes.has(id)), ...nouvelles.filter((id) => !(precedent.aTraiter ?? []).includes(id))].slice(-MAX_A_TRAITER)
  const encore = new Set(lecture.actives.map((v) => v.id))
  const sansVerdict: Record<string, number> = {}
  for (const [id, le] of Object.entries(precedent.sansVerdict ?? {})) if (!presentes.has(id) && !encore.has(id) && le <= maintenant && maintenant - le < VERDICT_ATTENTE_MS && Object.keys(sansVerdict).length < MAX_A_TRAITER) sansVerdict[id] = le
  for (const v of precedent.actives) if (!encore.has(v.id) && !presentes.has(v.id) && sansVerdict[v.id] === undefined) sansVerdict[v.id] = maintenant
  return { aTraiter: file, sansVerdict }
}

/** Vrai tant qu’une enchère disparue attend son verdict : la relance patiente (10 s) au lieu de choisir à l’aveugle. */
export const verdictEnAttente = (suivi: Pick<SuiviVentes, 'sansVerdict'>, maintenant: number): boolean =>
  Object.values(suivi.sansVerdict ?? {}).some((le) => le <= maintenant && maintenant - le < VERDICT_ATTENTE_MS)

/** Nombre de prolongations de 60 s déjà subies (0 si aucune). */
export const prolongations = (v: Pick<VenteActive, 'finLe' | 'finInitiale'>): number => Math.max(0, Math.round((v.finLe - v.finInitiale) / PROLONGATION_MS))

/**
 * Enchères réellement en cours : celles dont la fin n’est pas dépassée. Le site garde parfois une enchère terminée dans `selling`
 * jusqu’à son règlement : elle ne compte plus comme occupant une place et n’est plus affichée (Alexis, 2026-11-21).
 */
export const encheresEnCours = <T extends Pick<VenteActive, 'finLe'>>(actives: readonly T[], maintenant: number): T[] => actives.filter((v) => v.finLe > maintenant)

/** Millisecondes avant la fin (négatif : dépassée). */
export const resteMs = (v: Pick<VenteActive, 'finLe'>, maintenant: number): number => v.finLe - maintenant

/**
 * Délai avant la prochaine lecture réussie : 5 min, ramenées pour tomber au début de la dernière minute de l’enchère la
 * plus proche ; puis toutes les 10 s dans la dernière minute (et tant qu’une enchère terminée n’a pas disparu de la liste,
 * toutes les 30 s au-delà de 2 min de retard).
 */
export function delaiSuivant(actives: ReadonlyArray<Pick<VenteActive, 'finLe'>>, maintenant: number, verdictAttendu = false): number {
  if (verdictAttendu) return DELAI_FINAL_MS
  if (actives.length === 0) return DELAI_NORMAL_MS
  const reste = Math.min(...actives.map((v) => v.finLe - maintenant))
  if (reste <= -DEPASSEE_MS) return DELAI_DEPASSEE_MS
  if (reste <= DERNIERE_MINUTE_MS) return DELAI_FINAL_MS
  return Math.min(DELAI_NORMAL_MS, reste - DERNIERE_MINUTE_MS)
}

/** Attente après `echecs` échecs de lecture de suite : 5 s, 10 s, 15 s… sans plafond (Alexis : aucun arrêt automatique). */
export const attenteApresEchec = (echecs: number): number => PAS_ATTENTE_MS * Math.max(1, echecs)

/** Décompte « 12 min 05 s », « 45 s », « terminée ». */
export function formaterDecompte(reste: number): string {
  if (reste <= 0) return 'terminée'
  const s = Math.ceil(reste / 1000)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  if (h > 0) return `${h} h ${String(m).padStart(2, '0')} min`
  if (m > 0) return `${m} min ${String(sec).padStart(2, '0')} s`
  return `${sec} s`
}

/** Journal des mises en vente lancées par l’extension (relance automatique). */
export interface LancementVente {
  le: number
  source: 'auto'
  titre: string
  prix: number
  resultat: 'reussie' | 'echec'
  /** Cause en libellé fixe, jamais un corps de réponse. */
  cause: string | null
  /** Issue de l’enchère terminée qui a déclenché ce traitement (journal par enchère, 2026-11-17) ; absent : place libre sans fin à traiter. */
  issue?: 'vendue' | 'non-vendue' | 'annulee'
}

export const MAX_LANCEMENTS = 100

export function validerLancements(brut: unknown): LancementVente[] {
  if (!Array.isArray(brut)) return []
  const sortie: LancementVente[] = []
  for (const e of brut) {
    if (!estObjet(e)) continue
    const { le, source, titre, resultat, cause } = e
    const p = e.prix
    if (typeof le !== 'number' || !Number.isSafeInteger(le) || le < 0 || source !== 'auto') continue
    if (typeof titre !== 'string' || typeof p !== 'number' || !Number.isSafeInteger(p) || p < 0) continue
    if (resultat !== 'reussie' && resultat !== 'echec') continue
    const issue: Pick<LancementVente, 'issue'> = e.issue === 'vendue' ? { issue: 'vendue' } : e.issue === 'non-vendue' ? { issue: 'non-vendue' } : e.issue === 'annulee' ? { issue: 'annulee' } : {}
    sortie.push({ le, source: 'auto', titre: tronquer(titre, MAX_TITRE), prix: p, resultat, cause: typeof cause === 'string' ? tronquer(cause, 120) : null, ...issue })
  }
  return sortie.slice(-MAX_LANCEMENTS)
}

/** Origine d’une enchère : lancement automatique, lot (journal), ou inconnue (mise à la main sur le site). */
export type Origine = { type: 'auto' } | { type: 'lot'; idLot: string } | { type: 'inconnue' }

const ECART_ORIGINE_MS = 3 * 60_000

/** Rapproche une enchère d’un lancement de l’extension : même titre, à moins de 3 min de la mise en vente. */
export function origineDe(
  v: Pick<VenteActive, 'titre' | 'creeLe'> | Pick<VenteTerminee, 'titre' | 'creeLe'>,
  lancements: readonly LancementVente[],
  lots: ReadonlyArray<{ titre: string; at: number; idLot: string }>,
): Origine {
  const proche = (at: number): boolean => Math.abs(at - v.creeLe) <= ECART_ORIGINE_MS
  if (lancements.some((l) => l.resultat === 'reussie' && l.titre === v.titre && proche(l.le))) return { type: 'auto' }
  const lot = lots.find((l) => l.titre === v.titre && proche(l.at))
  return lot ? { type: 'lot', idLot: lot.idLot } : { type: 'inconnue' }
}

/** Avertissement à partir de ce nombre de relances automatiques d’une même carte (depuis le dernier « Continuer »). */
export const SEUIL_AVERTISSEMENT_RELANCES = 3
/** Une carte non vendue est dite « relancée » si l’extension l’a remise en vente dans l’heure qui suit sa fin. */
const FENETRE_RELANCE_MS = 60 * 60_000

export const clePasserCarte = (titre: string): string => `carte:${titre}`
export const cleVuCarte = (titre: string): string => `vu:${titre}`

/** Lancements automatiques réussis d’une carte. */
export const nombreRelances = (lancements: readonly LancementVente[], titre: string): number =>
  lancements.filter((l) => l.resultat === 'reussie' && l.titre === titre).length

/**
 * Cartes remises en vente au moins `SEUIL` fois après une enchère terminée non vendue, depuis le dernier choix du joueur :
 * avertissement et choix, jamais d’arrêt caché. Seules comptent les remises qui suivent une fin sans vente.
 */
export function cartesAAvertir(
  lancements: readonly LancementVente[],
  ecartes: Readonly<Record<string, number>>,
  terminees: readonly VenteTerminee[],
): Array<{ titre: string; relances: number }> {
  const comptes = new Map<string, number>()
  for (const v of terminees) if (etatTerminee(v, lancements) === 'non-vendue-relancee') comptes.set(v.titre, (comptes.get(v.titre) ?? 0) + 1)
  const sortie: Array<{ titre: string; relances: number }> = []
  for (const [titre, n] of comptes) {
    if (ecartes[clePasserCarte(titre)] !== undefined) continue
    if (n - (ecartes[cleVuCarte(titre)] ?? 0) >= SEUIL_AVERTISSEMENT_RELANCES) sortie.push({ titre, relances: n })
  }
  return sortie.sort((a, b) => b.relances - a.relances)
}

export type EtatTerminee = 'vendue' | 'non-vendue-relancee' | 'non-vendue' | 'annulee'

/** Vendue (prix final connu), non vendue puis relancée par l’extension, ou non vendue. */
export function etatTerminee(v: VenteTerminee, lancements: readonly LancementVente[]): EtatTerminee {
  const issue = issueDe(v)
  if (issue !== 'non-vendue') return issue
  const relancee = lancements.some((l) => l.resultat === 'reussie' && l.titre === v.titre && l.le >= v.finLe - 60_000 && l.le <= v.finLe + FENETRE_RELANCE_MS)
  return relancee ? 'non-vendue-relancee' : 'non-vendue'
}

/** Retire les écarts d’exemplaire échus ; les choix du joueur (`carte:`, `vu:`, `attend:`) restent. */
export const purgerEcartes = (e: Record<string, number>, maintenant: number): Record<string, number> =>
  Object.fromEntries(Object.entries(e).filter(([cle, t]) => /^(carte|vu|attend):/.test(cle) || t > maintenant))
