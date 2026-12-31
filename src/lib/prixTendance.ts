/**
 * Prix de départ d'une mise aux enchères selon la tendance du marché (Alexis, 2026-11-21). Logique pure : aucune requête,
 * aucun accès à `chrome.*`. La tendance vient de `price-history` (voir `lectureApi.ts`) et est relue juste avant chaque mise
 * en vente par `reseau.ts` ; l'aperçu d'un lot n'en donne qu'une estimation fondée sur la dernière tendance mémorisée.
 */
import { BAISSE_NON_VENTE_MAX, BAISSE_NON_VENTE_MIN, COEF_DEPART_MAX, COEF_DEPART_MIN, REGLE_PRIX } from '../config/prix'
import type { TendancePrix } from './lectureApi'

/** Coefficient réglé s’il est valide, sinon celui par défaut (75 %). */
export function coefValide(c: unknown): number {
  return typeof c === 'number' && Number.isFinite(c) && c >= COEF_DEPART_MIN && c <= COEF_DEPART_MAX ? c : REGLE_PRIX.coefDepart
}

/** Vrai pour une baisse réglable valide : pourcentage entier de 0 à 99 (`prixDepartAjuste`, `ventes.ts`). */
export const estBaisseNonVente = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= BAISSE_NON_VENTE_MIN && v <= BAISSE_NON_VENTE_MAX

export type MotifPrix = 'normal' | 'hausse' | 'baisse' | 'peu-de-ventes'

export interface PrixDepart {
  prix: number
  motif: MotifPrix
}

/**
 * `valeur` : prix moyen de la dernière semaine. `tendance` : absente (jamais relevée) = règle de base sans ajustement.
 * `null` : valeur sous le minimum de vente, ou prix qui ne tiendrait pas sous la valeur du marché.
 */
export function prixDepartSelonTendance(valeur: number, tendance: TendancePrix | null | undefined, coefReglé?: number): PrixDepart | null {
  if (!Number.isFinite(valeur) || valeur < REGLE_PRIX.valeurMinVente) return null
  let reference = valeur
  const base = coefValide(coefReglé)
  let coef: number = base
  let motif: MotifPrix = 'normal'
  if (tendance) {
    if (tendance.ventes4 < REGLE_PRIX.minVentes) {
      reference = Math.min(reference, Math.round((tendance.min4 + reference) / 2))
      motif = 'peu-de-ventes'
    }
    const v = tendance.variationPct
    if (v !== null) {
      if (v >= REGLE_PRIX.seuilVariation) {
        const precedente = valeur / (1 + v / 100)
        reference = Math.min(reference, Math.round((valeur + precedente) / 2))
        motif = 'hausse'
      } else if (v <= -REGLE_PRIX.seuilVariation) {
        coef = base * REGLE_PRIX.rapportBaisse
        motif = 'baisse'
      }
    }
  }
  const prix = Math.max(1, Math.floor(reference * coef + 1e-9))
  if (!Number.isSafeInteger(prix) || prix >= valeur) return null
  return { prix, motif }
}
