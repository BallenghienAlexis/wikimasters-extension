import { describe, expect, it } from 'vitest'
import type { Carte } from '../../src/lib/collection'
import { bilanGardees, changementsGardees, groupeDeGarde, noterInstantane, oublierInstantane, reevaluerEtComparer } from '../../src/lib/reevaluationGardees'
import { verdictsDesCartes } from '../../src/lib/selectionLot'
import { preferencesParDefaut } from '../../src/lib/tri'

const carte = (id: string, extra: Partial<Carte> = {}): Carte => ({
  id, titre: 'Berger allemand', description: 'race de chien', rarete: 'commune', quantite: 1, url: null, favori: false,
  idsSite: [`ex-${id}-1`, `ex-${id}-2`], etiquettesSite: [], prixCible: null, note: '', ami: null, valeurMarchande: 100, ...extra,
})

describe('réévaluation des cartes gardées', () => {
  const prefs = preferencesParDefaut()

  it('classe favoris et thèmes gardés « pour moi », amis, et le reste « autre »', () => {
    const cartes = [carte('a', { favori: true }), carte('b', { ami: 'Quentin' }), carte('c', { idsSite: null }), carte('d')]
    const v = verdictsDesCartes(cartes, prefs)
    expect(groupeDeGarde(v.get('a'))).toBe('moi')
    expect(groupeDeGarde(v.get('b'))).toBe('ami')
    expect(groupeDeGarde(v.get('c'))).toBe('autre')
    expect(groupeDeGarde(v.get('d'))).toBeNull()
    const bilan = bilanGardees(v)
    expect(bilan.groupes).toEqual({ moi: 1, ami: 1, autre: 1 })
    expect(bilan.parAmi).toEqual({ Quentin: 1 })
    expect(bilan.autres).toEqual({ 'Non reliée au site': 1 })
  })

  it('un favori posé fait passer la carte de « autre » à « moi » et la comparaison le voit', () => {
    const avant = bilanGardees(verdictsDesCartes([carte('a', { idsSite: null })], prefs)).instantane
    const apres = bilanGardees(verdictsDesCartes([carte('a', { favori: true }), carte('e', { favori: true })], prefs)).instantane
    expect(changementsGardees(avant, apres)).toEqual({ nouvelles: 1, sorties: 0, deplacees: 1 })
    expect(changementsGardees(apres, {})).toEqual({ nouvelles: 0, sorties: 2, deplacees: 0 })
    expect(changementsGardees(null, apres)).toEqual({ nouvelles: 0, sorties: 0, deplacees: 0 })
  })

  it('garde le dernier instantané entre deux réévaluations (survit au démontage de l’onglet)', () => {
    oublierInstantane()
    const avant = bilanGardees(verdictsDesCartes([carte('a', { idsSite: null })], prefs)).instantane
    noterInstantane(avant)
    const apres = bilanGardees(verdictsDesCartes([carte('a', { favori: true })], prefs)).instantane
    expect(reevaluerEtComparer(apres)).toEqual({ nouvelles: 0, sorties: 0, deplacees: 1 })
    expect(reevaluerEtComparer(apres)).toEqual({ nouvelles: 0, sorties: 0, deplacees: 0 })
  })
})
