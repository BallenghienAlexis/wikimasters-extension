/**
 * Réévaluation des cartes gardées (Alexis, 2026-12-06 : « réexaminer les thèmes déjà placés et les favoris pour reclasser
 * correctement mes cartes gardées, celles de mes amis et les autres »). Logique pure, sans réseau, sans route ni écriture :
 * elle regroupe les verdicts `garder` déjà calculés par `verdictCarte` (thèmes existants, favoris, amis) et compare avec
 * la réévaluation précédente de la session. Aucune règle de garde n’est modifiée ici.
 */
import { correspondAuFiltreGarde, FILTRE_GARDE_MOI, type Verdict } from './selectionLot'

export type GroupeGarde = 'moi' | 'ami' | 'autre'

export const LIBELLES_GROUPE_GARDE: Readonly<Record<GroupeGarde, string>> = {
  moi: 'Gardées pour moi',
  ami: 'Gardées pour mes amis',
  autre: 'Gardées pour une autre raison',
}

/** Groupe d’une carte gardée, ou `null` si son verdict n’est pas « garder ». */
export function groupeDeGarde(v: Verdict | undefined): GroupeGarde | null {
  if (!v || v.action !== 'garder') return null
  // Même règle que le filtre de la Collection (`correspondAuFiltreGarde`) : une seule définition de « pour moi ».
  if (correspondAuFiltreGarde(v, FILTRE_GARDE_MOI)) return 'moi'
  if (v.code === 'ami') return 'ami'
  return 'autre'
}

/**
 * Dernier instantané de la session, gardé en mémoire du module (jamais stocké) : il survit au démontage de l’onglet Lots,
 * donc on peut changer un favori ou un thème ailleurs, revenir, et voir ce qui a bougé.
 */
let dernierInstantane: Readonly<Record<string, GroupeGarde>> | null = null

/** Compare le bilan courant au dernier instantané de la session, puis le remplace. */
export function reevaluerEtComparer(courant: Readonly<Record<string, GroupeGarde>>): Changements {
  const c = changementsGardees(dernierInstantane, courant)
  dernierInstantane = courant
  return c
}

/** Mémorise un instantané sans comparer (première ouverture de la vue). */
export function noterInstantane(courant: Readonly<Record<string, GroupeGarde>>): void {
  if (dernierInstantane === null) dernierInstantane = courant
}

/** Remise à zéro (tests). */
export function oublierInstantane(): void {
  dernierInstantane = null
}

export interface BilanGardees {
  /** Nombre de cartes gardées par groupe. */
  groupes: Record<GroupeGarde, number>
  /** Nombre de cartes gardées pour chaque ami (une carte suivie par deux amis compte pour chacun). */
  parAmi: Record<string, number>
  /** Motifs du groupe « autre » (à classer, non reliée, valeur inconnue…), avec leur nombre. */
  autres: Record<string, number>
  /** Groupe de chaque carte gardée (instantané pour comparer à la prochaine réévaluation). */
  instantane: Record<string, GroupeGarde>
}

export function bilanGardees(verdicts: ReadonlyMap<string, Verdict>): BilanGardees {
  const bilan: BilanGardees = { groupes: { moi: 0, ami: 0, autre: 0 }, parAmi: {}, autres: {}, instantane: {} }
  for (const [id, v] of verdicts) {
    const g = groupeDeGarde(v)
    if (g === null) continue
    bilan.groupes[g]++
    bilan.instantane[id] = g
    if (g === 'ami') for (const nom of v.amis) bilan.parAmi[nom] = (bilan.parAmi[nom] ?? 0) + 1
    if (g === 'autre') bilan.autres[v.court] = (bilan.autres[v.court] ?? 0) + 1
  }
  return bilan
}

export interface Changements {
  /** Cartes devenues gardées depuis la réévaluation précédente. */
  nouvelles: number
  /** Cartes qui ne sont plus gardées (défausse, enchère ou carte disparue). */
  sorties: number
  /** Cartes qui ont changé de groupe (par exemple « autre » vers « moi » après un thème ajouté). */
  deplacees: number
}

/** Écarts entre deux instantanés ; sans instantané précédent, tout est nul (première réévaluation). */
export function changementsGardees(avant: Readonly<Record<string, GroupeGarde>> | null, apres: Readonly<Record<string, GroupeGarde>>): Changements {
  if (avant === null) return { nouvelles: 0, sorties: 0, deplacees: 0 }
  let nouvelles = 0
  let deplacees = 0
  for (const [id, g] of Object.entries(apres)) {
    const precedent = avant[id]
    if (precedent === undefined) nouvelles++
    else if (precedent !== g) deplacees++
  }
  let sorties = 0
  for (const id of Object.keys(avant)) if (apres[id] === undefined) sorties++
  return { nouvelles, sorties, deplacees }
}
