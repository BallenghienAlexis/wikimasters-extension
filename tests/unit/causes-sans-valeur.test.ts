import { describe, expect, it } from 'vitest'
import type { Carte } from '../../src/lib/collection'
import { preferencesParDefaut } from '../../src/lib/tri'
import { causesSansValeur, FRAICHEUR_SANS_PRIX_MS } from '../../src/lib/selectionLot'

const JOUR = 86_400_000
const MAINTENANT = 100 * JOUR
const carte = (id: string, extra: Partial<Carte> = {}): Carte => ({
  id, titre: 'Berger allemand', description: 'race de chien', rarete: 'commune', quantite: 1, url: null, favori: false,
  idsSite: [`ex-${id}`], etiquettesSite: [], prixCible: null, note: '', ami: null, valeurMarchande: null, ...extra,
})
const prefs = { ...preferencesParDefaut(), plafondDefausse: 20 }
const causes = (cartes: Carte[], prix: Parameters<typeof causesSansValeur>[1], sansPrix: ReadonlySet<string> = new Set()) =>
  causesSansValeur(cartes, prix, prefs, sansPrix, MAINTENANT, FRAICHEUR_SANS_PRIX_MS)

describe('causes des cartes gardées faute de valeur connue (2026-12-27)', () => {
  it('range chaque carte dans sa cause', () => {
    const r = causes(
      [carte('ancienne'), carte('vieilles-ventes'), carte('sans-preuve'), carte('jamais')],
      {
        ancienne: { valeur: null, releveLe: MAINTENANT - 12 * JOUR, sansVente: true },
        'vieilles-ventes': { valeur: null, releveLe: MAINTENANT - 2 * JOUR, sansVente: true, ancienMax: 40 },
        'sans-preuve': { valeur: null, releveLe: MAINTENANT - 3 * JOUR },
      },
    )
    expect(r).toEqual({ total: 4, preuveAncienne: 1, anciennesVentes: 1, sansPreuve: 1, jamaisRelevees: 1 })
  })

  it('ne compte ni les cartes défaussables, ni celles qui ont une valeur, ni celles gardées par une autre règle', () => {
    const r = causes(
      [carte('defaussable'), carte('valeur', { valeurMarchande: 3 }), carte('favori', { favori: true, choixFavori: true }), carte('ami', { ami: 'Quentin' }), carte('non-reliee', { idsSite: null })],
      { defaussable: { valeur: null, releveLe: MAINTENANT - JOUR, sansVente: true } },
      new Set(['defaussable']),
    )
    expect(r.total).toBe(0)
  })

  it('une carte au thème gardé n’est pas comptée', () => {
    const r = causes([carte('garde')], {}, new Set())
    const avecTheme = causesSansValeur([carte('garde')], {}, { ...prefs, mesThemes: ['animaux'] }, new Set(), MAINTENANT, FRAICHEUR_SANS_PRIX_MS)
    expect(r.total).toBe(1)
    expect(avecTheme.total).toBe(0)
  })
})
