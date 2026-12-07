import { describe, expect, it } from 'vitest'
import type { TypesDisponibles } from '../../src/lib/actions'
import type { Carte } from '../../src/lib/collection'
import type { TendancePrix } from '../../src/lib/lectureApi'
import { construireEncheres, type Config } from '../../src/lib/lot'

const carte = (id: string, valeur: number): Carte => ({
  id, titre: `Carte ${id}`, rarete: 'commune', description: '', quantite: 1, url: null, favori: false,
  idsSite: [`ex-${id}`], etiquettesSite: [], prixCible: null, note: '', ami: null, valeurMarchande: valeur,
})
const tend = (ventes4: number): TendancePrix => ({ variationPct: 0, min4: 1, max4: 500, ventes4 })
const dispo: TypesDisponibles = new Set(['enchere'])
const config = (extra: Partial<Config> = {}): Config => ({ maxVentesSimultanees: 5, longueurMaxEtiquette: null, nomsExistants: [], lienCardId: true, ...extra })
const ids = (r: ReturnType<typeof construireEncheres>) => r.actions.map((a) => (a.type === 'enchere' ? a.idCarte : '?'))

describe('priorité des mises en vente (2026-12-07)', () => {
  it('trie par fréquence de ventes du marché, puis par prix le plus haut', () => {
    const cartes = [carte('rare', 400), carte('frequente', 50), carte('moyenne', 200), carte('moyenne2', 300)]
    const tendances = { rare: tend(1), frequente: tend(20), moyenne: tend(5), moyenne2: tend(5) }
    expect(ids(construireEncheres(cartes, 0, config({ tendances }), dispo))).toEqual(['frequente', 'moyenne2', 'moyenne', 'rare'])
  })
  it('fréquence inconnue (aucune tendance) = 0 : passe après les cartes au marché actif, par prix décroissant', () => {
    const cartes = [carte('inconnue1', 500), carte('inconnue2', 100), carte('active', 20)]
    expect(ids(construireEncheres(cartes, 0, config({ tendances: { active: tend(3) } }), dispo))).toEqual(['active', 'inconnue1', 'inconnue2'])
  })
  it('prix de départ à 75 % par défaut, coefficient réglé reporté dans l’action', () => {
    const [a] = construireEncheres([carte('a', 100)], 0, config(), dispo).actions
    expect(a).toMatchObject({ prix: 75 })
    const [b] = construireEncheres([carte('a', 100)], 0, config({ coefDepart: 0.5 }), dispo).actions
    expect(b).toMatchObject({ prix: 50, coefDepart: 0.5 })
  })
  it('à fréquence égale : plus chères d’abord en heure forte, moins chères d’abord en temps libre', () => {
    const cartes = [carte('a', 100), carte('b', 300), carte('c', 200)]
    const tendances = { a: tend(4), b: tend(4), c: tend(4) }
    expect(ids(construireEncheres(cartes, 0, config({ tendances, heureForte: true }), dispo))).toEqual(['b', 'c', 'a'])
    expect(ids(construireEncheres(cartes, 0, config({ tendances, heureForte: false }), dispo))).toEqual(['a', 'c', 'b'])
  })
  it('en temps libre, la fréquence reste le critère principal', () => {
    const cartes = [carte('chere', 300), carte('frequente', 100)]
    expect(ids(construireEncheres(cartes, 0, config({ tendances: { chere: tend(1), frequente: tend(9) }, heureForte: false }), dispo))).toEqual(['frequente', 'chere'])
  })
})
