/**
 * Rejouer l'attribution des cartes gardées (Alexis, 2026-12-07 : « juste depuis la collection refaire jouer l'attribution des cartes
 * gardées suivant les thèmes qu'elles ont déjà et les thèmes mis à jour des amis »). Logique pure, sans réseau ni écriture :
 * elle recalcule instantanément, à partir des thèmes déjà connus (cache Wikipédia, IA, résumés compris, rien n'est relu) et des
 * thèmes courants des amis, les actions du lot qui concernent seulement les favoris (règle des thèmes gardés, choix manuels) et les
 * étiquettes « #À échanger <ami> » (poses et retraits). Aucune règle n'est modifiée : c'est `construireLot`, filtré.
 * Rien ne part sans l'aperçu du lot puis « Lancer ».
 */
import type { Action, Registre, TypesDisponibles } from './actions'
import type { Collection } from './collection'
import { construireLot, type Config } from './lot'
import { cleNomEtiquette } from './registre'

const PREFIXE_ECHANGE = '#À échanger '

/** Étiquette d'échange (nom tolérant : 0 à 2 « # » de tête, casse). */
export const estEtiquetteEchange = (nom: string): boolean => /^#{0,2}\s*à échanger\s+\S/iu.test(nom.normalize('NFC'))

/** Nom de l'ami d'une étiquette d'échange. */
export function amiDeEtiquette(nom: string): string {
  return /^#{0,2}\s*à échanger\s+(.+)$/iu.exec(nom.normalize('NFC'))?.[1]?.trim() ?? nom
}

export interface LigneRejeu {
  idCarte: string
  /** Ami concerné (étiquette d'échange), ou `null` pour un favori. */
  ami: string | null
  sens: 'pose' | 'retrait'
}

export interface BilanRejeu {
  /** Actions du lot gardées : favoris et étiquettes d'échange seulement. */
  actions: Action[]
  favorisPoses: number
  favorisRetires: number
  echangesPoses: number
  echangesRetires: number
  /** Par ami : poses et retraits d'« #À échanger ». */
  parAmi: Record<string, { poses: number; retraits: number }>
  /** Cartes distinctes touchées. */
  cartes: number
}

/** Actions qui relèvent de l'attribution des cartes gardées. */
export function estActionGardee(a: Action): boolean {
  if (a.type === 'favori') return true
  if (a.type === 'pose-etiquette' || a.type === 'retrait-etiquette') return estEtiquetteEchange(a.nomEtiquette)
  return false
}

/**
 * Rejoue l'attribution : construit le lot avec la configuration courante (sans sélection de vente ni de défausse, pour ne rien
 * proposer d'autre), ne garde que les favoris et les étiquettes d'échange, et en fait le bilan. Les créations d'étiquettes ne sont
 * pas gardées ici (une « #À échanger » absente du site se crée à l'aperçu complet, qui relit la liste du site).
 */
export function rejouerGardees(collection: Collection, registre: Registre, config: Config, disponibles: TypesDisponibles): BilanRejeu {
  const lot = construireLot(collection, registre, { ...config, selection: { vendre: [], defausser: {} } }, disponibles)
  const actions = lot.actions.filter(estActionGardee)
  const bilan: BilanRejeu = { actions, favorisPoses: 0, favorisRetires: 0, echangesPoses: 0, echangesRetires: 0, parAmi: {}, cartes: 0 }
  const cartes = new Set<string>()
  for (const a of actions) {
    cartes.add(a.idCarte)
    if (a.type === 'favori') {
      if (a.valeur === false) bilan.favorisRetires++
      else bilan.favorisPoses++
      continue
    }
    if (a.type !== 'pose-etiquette' && a.type !== 'retrait-etiquette') continue
    const ami = amiDeEtiquette(a.nomEtiquette)
    const ligne = (bilan.parAmi[ami] ??= { poses: 0, retraits: 0 })
    if (a.type === 'pose-etiquette') {
      bilan.echangesPoses++
      ligne.poses++
    } else {
      bilan.echangesRetires++
      ligne.retraits++
    }
  }
  bilan.cartes = cartes.size
  return bilan
}

export { PREFIXE_ECHANGE, cleNomEtiquette }
