import { describe, expect, it } from 'vitest'
import type { Registre, TypeAction, TypesDisponibles } from '../../src/lib/actions'
import { TYPES_ACTION } from '../../src/lib/actions'
import type { Carte } from '../../src/lib/collection'
import { collectionVide } from '../../src/lib/collection'
import type { Config } from '../../src/lib/lot'
import { rejouerGardees } from '../../src/lib/rejouerGardees'
import { registreVide } from '../../src/lib/registre'

const TOUS: TypesDisponibles = new Set<TypeAction>(TYPES_ACTION)
const carte = (id: string, extra: Partial<Carte> = {}): Carte => ({
  id, titre: 'Berger allemand', rarete: 'commune', description: 'race de chien', quantite: 1, url: null, favori: false,
  idsSite: [`ex-${id}`], etiquettesSite: [], prixCible: null, note: '', ami: null, valeurMarchande: null, ...extra,
})
const config = (extra: Partial<Config> = {}): Config => ({ maxVentesSimultanees: 5, longueurMaxEtiquette: 50, nomsExistants: [], ...extra })
const registre = (couples: Registre['couples'] = [], etiquettes: Registre['etiquettes'] = {}): Registre => ({ ...registreVide(), couples, etiquettes })

describe('rejouer l’attribution des cartes gardées', () => {
  it('pose « #À échanger » pour l’ami qui suit un thème de la carte, sans rien d’autre que favoris et échanges', () => {
    const b = rejouerGardees({ ...collectionVide(), cartes: [carte('a')] }, registre(), config({ amis: [{ nom: 'Léa', themes: ['animaux'] }], selection: { vendre: ['a'], defausser: {} } }), TOUS)
    expect(b.echangesPoses).toBe(1)
    expect(b.parAmi['Léa']).toEqual({ poses: 1, retraits: 0 })
    expect(b.actions.every((a) => a.type === 'pose-etiquette' || a.type === 'retrait-etiquette' || a.type === 'favori')).toBe(true)
  })

  it('retire l’« #À échanger » quand l’ami a quitté un thème que la carte porte encore, la garde sinon', () => {
    const reg = registre([{ ex: 'ex-a', nom: '#À échanger Léa' }], { '#À échanger Léa': 'e1' })
    const coll = { ...collectionVide(), cartes: [carte('a')] }
    const quitte = rejouerGardees(coll, reg, config({ amis: [{ nom: 'Léa', themes: [], quittes: ['animaux'] }] }), TOUS)
    expect(quitte.echangesRetires).toBe(1)
    const garde = rejouerGardees(coll, reg, config({ amis: [{ nom: 'Léa', themes: [] }] }), TOUS)
    expect(garde.echangesRetires).toBe(0)
  })

  it('met en favori une carte d’un thème gardé, sans relire le réseau', () => {
    const b = rejouerGardees({ ...collectionVide(), cartes: [carte('a')] }, registre(), config({ mesThemes: ['animaux'] }), TOUS)
    expect(b.favorisPoses).toBe(1)
  })
})
