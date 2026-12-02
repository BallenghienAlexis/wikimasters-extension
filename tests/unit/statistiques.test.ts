import type { EvenementVente } from '../../src/lib/affluence'
import { describe, expect, it } from 'vitest'
import type { Carte } from '../../src/lib/collection'
import { dureeCourte, priorites, statistiquesCollection, statistiquesVentes, type EntreePriorites } from '../../src/lib/statistiques'
import { suiviVide, type SuiviVentes, type VenteActive, type VenteTerminee } from '../../src/lib/ventes'

// Données fictives uniquement.
const carte = (id: string, extra: Partial<Carte> = {}): Carte => ({
  id,
  titre: `Carte ${id}`,
  rarete: 'C',
  description: '',
  quantite: 1,
  url: null,
  favori: false,
  idsSite: ['ex-1'],
  etiquettesSite: [],
  prixCible: null,
  note: '',
  ami: null,
  valeurMarchande: null,
  ...extra,
})

const MAINTENANT = 1_800_000_000_000
const MIN = 60_000
const HEURE = 60 * MIN

const entree = (extra: Partial<EntreePriorites> = {}): EntreePriorites => ({
  synchro: { activee: true, etat: 'a-jour', derniereTerminee: MAINTENANT - 10 * MIN },
  ecarts: 0,
  sansTheme: 0,
  prixPerimes: 0,
  ignorees: 0,
  encheres: null,
  relanceActive: false,
  maintenant: MAINTENANT,
  ...extra,
})

describe('priorites', () => {
  it('rien à signaler : liste vide', () => {
    expect(priorites(entree())).toEqual([])
  })

  it('une synchro en erreur passe avant tout le reste', () => {
    const l = priorites(entree({ synchro: { activee: true, etat: 'erreur', derniereTerminee: MAINTENANT }, sansTheme: 3, ecarts: 2 }))
    expect(l.map((p) => p.id)).toEqual(['synchro-erreur', 'ecarts', 'sans-theme'])
    expect(l[0]!.niveau).toBe('alerte')
  })

  it('synchro coupée, ou plus d’un jour sans synchro terminée', () => {
    expect(priorites(entree({ synchro: { activee: false, etat: 'arretee', derniereTerminee: MAINTENANT } }))[0]!.id).toBe('synchro-coupee')
    expect(priorites(entree({ synchro: { activee: true, etat: 'a-jour', derniereTerminee: MAINTENANT - 25 * HEURE } }))[0]!.id).toBe('synchro-ancienne')
    expect(priorites(entree({ synchro: { activee: true, etat: 'a-jour', derniereTerminee: null } }))[0]!.texte).toMatch(/Aucune synchro/)
    // Une synchro en cours n’est pas signalée comme ancienne.
    expect(priorites(entree({ synchro: { activee: true, etat: 'en-cours', derniereTerminee: null } }))).toEqual([])
  })

  it('places d’enchère libres et prochaine fin, avec lien vers Mise en vente', () => {
    const l = priorites(entree({ encheres: { enCours: 3, max: 5, prochaineFin: MAINTENANT + 45 * MIN } }))
    const libres = l.find((p) => p.id === 'places-libres')!
    expect(libres.texte).toBe('2\u00a0places d’enchère libres sur 5')
    expect(libres.lien.href).toBe('#mise-en-vente')
    expect(l.find((p) => p.id === 'prochaine-fin')!.texte).toBe('Prochaine fin d’enchère dans 45\u00a0min')
    // Toutes les places prises, maximum inconnu : rien sur les places.
    expect(priorites(entree({ encheres: { enCours: 5, max: 5, prochaineFin: null } }))).toEqual([])
    expect(priorites(entree({ encheres: { enCours: 2, max: null, prochaineFin: null } }))).toEqual([])
  })

  it('relance automatique active : les places libres ne sont qu’une information', () => {
    const l = priorites(entree({ relanceActive: true, sansTheme: 1, encheres: { enCours: 4, max: 5, prochaineFin: null } }))
    const libres = l.find((p) => p.id === 'places-libres')!
    expect(libres).toMatchObject({ niveau: 'info', texte: '1\u00a0place d’enchère libre sur 5 (relance automatique active)' })
    expect(libres.symbole).not.toBe('!')
  })

  it('accorde au singulier et au pluriel, chaque point a un lien d’onglet', () => {
    const l = priorites(entree({ ignorees: 1, prixPerimes: 4, ecarts: 1 }))
    expect(l.find((p) => p.id === 'ignorees')!.texte).toBe('1\u00a0action ignorée jusqu’à la prochaine synchro')
    expect(l.find((p) => p.id === 'prix-perimes')!.texte).toMatch(/^4\u00a0prix à rafraîchir/)
    for (const p of l) expect(p.lien.href).toMatch(/^#[a-z-]+$/)
  })
})

describe('dureeCourte', () => {
  it('minutes, heures, jours', () => {
    expect(dureeCourte(30_000)).toBe('1\u00a0min')
    expect(dureeCourte(59 * MIN)).toBe('59\u00a0min')
    expect(dureeCourte(3 * HEURE + 5 * MIN)).toBe('3\u00a0h\u00a005')
    expect(dureeCourte(50 * HEURE)).toBe('2\u00a0j')
  })
})

describe('statistiquesCollection', () => {
  const cartes = [
    carte('a', { rarete: 'L', valeurMarchande: 500, quantite: 1, favori: true }),
    carte('b', { rarete: 'C', valeurMarchande: 2, quantite: 3 }),
    carte('c', { rarete: 'C', valeurMarchande: null, quantite: 2 }),
    carte('d', { rarete: 'SR', valeurMarchande: 40, quantite: 1 }),
    carte('e', { rarete: null, valeurMarchande: 10, quantite: 1, choixFavori: true }),
  ]
  const s = statistiquesCollection(cartes)

  it('répartit par rareté, de la plus rare à la plus commune, inconnue en dernier', () => {
    expect(s.parRarete.map((l) => l.rarete)).toEqual(['L', 'SR', 'C', '?'])
    const c = s.parRarete.find((l) => l.rarete === 'C')!
    expect(c).toMatchObject({ cartes: 2, exemplaires: 5, valeur: 6 })
    // Total = 500 + 6 + 40 + 10 = 556 : la part de L est 90 %.
    expect(s.parRarete[0]!.partValeur).toBe(90)
  })

  it('cartes les plus chères, moyenne par exemplaire, médiane, concentration', () => {
    expect(s.plusCheres.map((c) => c.id)).toEqual(['a', 'd', 'e', 'b'])
    expect(s.valeurMoyenne).toBe(Math.round(556 / 6))
    expect(s.valeurMediane).toBe(25)
    expect(s.concentrationTop10).toBe(100)
  })

  it('doublons, favoris (choix du joueur compris) et prix connus', () => {
    expect(s.doublons).toEqual({ cartes: 2, exemplairesEnTrop: 3 })
    expect(s.favoris).toBe(2)
    expect(s.prixConnus).toBe(4)
    expect(s.total).toBe(5)
  })

  it('collection vide ou sans prix : jamais NaN', () => {
    const vide = statistiquesCollection([])
    expect(vide).toMatchObject({ parRarete: [], plusCheres: [], valeurMoyenne: null, valeurMediane: null, concentrationTop10: null })
    const sansPrix = statistiquesCollection([carte('x')])
    expect(sansPrix.parRarete[0]).toMatchObject({ valeur: null, partValeur: null })
    expect(sansPrix.valeurMoyenne).toBeNull()
  })
})

describe('statistiquesVentes', () => {
  const active = (id: string, extra: Partial<VenteActive> = {}): VenteActive => ({
    id, idExemplaire: `x-${id}`, titre: id, rarete: 'C', prixDepart: 10, prixActuel: 10, avecMise: false,
    creeLe: MAINTENANT - HEURE, finLe: MAINTENANT + HEURE, finInitiale: MAINTENANT + HEURE, ...extra,
  })
  const terminee = (id: string, extra: Partial<VenteTerminee> = {}): VenteTerminee => ({
    id, titre: id, rarete: 'C', prixDepart: 10, prixFinal: null, creeLe: MAINTENANT - 3 * HEURE, finLe: MAINTENANT - 2 * HEURE, ...extra,
  })
  const suivi = (extra: Partial<SuiviVentes> = {}): SuiviVentes => ({ ...suiviVide(), releveLe: MAINTENANT - MIN, max: null, ...extra })

  it('enchères en cours : terminées ignorées, valeur en jeu, mises, prochaine fin', () => {
    const s = statistiquesVentes(
      suivi({ max: 5, actives: [active('a', { prixActuel: 30, avecMise: true, finLe: MAINTENANT + 10 * MIN }), active('b'), active('c', { finLe: MAINTENANT - MIN })] }),
      MAINTENANT,
    )
    expect(s).toMatchObject({ suiviLu: true, enCours: 2, max: 5, placesLibres: 3, valeurEnCours: 40, avecMise: 1, prochaineFin: MAINTENANT + 10 * MIN })
    expect(s.tauxVente).toBeNull()
    expect(s.meilleure).toBeNull()
  })

  it('bilan des terminées : taux, recette, meilleure vente, annulées à part', () => {
    const s = statistiquesVentes(
      suivi({
        terminees: [
          terminee('v1', { statut: 'vendue', prixFinal: 30 }),
          terminee('v2', { prixFinal: 15 }),
          terminee('n1', { statut: 'non-vendue' }),
          terminee('x1', { statut: 'annulee' }),
        ],
      }),
      MAINTENANT,
    )
    expect(s).toMatchObject({ terminees: 3, vendues: 2, tauxVente: 67, recette: 45, annulees: 1 })
    expect(s.meilleure).toEqual({ titre: 'v1', prixFinal: 30 })
    expect(s.prochaineFin).toBeNull()
  })

  it('cumul : les enchères terminées plus anciennes que l’historique du site comptent aussi (Alexis, 2026-12-02)', () => {
    const cumul: EvenementVente[] = [
      { type: 'resultat', at: 1, poids: 3, depart: 10, final: 200, titre: 'Ancienne rare' },
      { type: 'resultat', at: 2, poids: 0, depart: 10 },
      { type: 'resultat', at: 3, poids: 1, depart: 10, final: 20 },
    ]
    // L’enchère « at: 3 » est aussi dans l’historique courant : comptée une seule fois.
    const s = statistiquesVentes(suivi({ terminees: [terminee('v1', { creeLe: 3, statut: 'vendue', prixFinal: 20 })] }), MAINTENANT, cumul)
    expect(s).toMatchObject({ terminees: 3, vendues: 2, tauxVente: 67, recette: 220 })
    expect(s.meilleure).toEqual({ titre: 'Ancienne rare', prixFinal: 200 })
    // Plus de 50 enchères cumulées : aucune limite.
    const beaucoup: EvenementVente[] = Array.from({ length: 120 }, (_, i) => ({ type: 'resultat', at: 100 + i, poids: 1, depart: 5, final: 6 }))
    expect(statistiquesVentes(suivi(), MAINTENANT, beaucoup)).toMatchObject({ terminees: 120, vendues: 120, recette: 720 })
  })

  it('maximum du site inconnu : places libres inconnues, jamais « toutes prises »', () => {
    const s = statistiquesVentes(suivi({ max: null, actives: [active('a')] }), MAINTENANT)
    expect(s).toMatchObject({ suiviLu: true, enCours: 1, max: null, placesLibres: null })
    // Plus d’enchères listées que le maximum : jamais de nombre négatif.
    expect(statistiquesVentes(suivi({ max: 1, actives: [active('a'), active('b')] }), MAINTENANT).placesLibres).toBe(0)
  })

  it('suivi jamais lu : rien n’est affirmé', () => {
    const s = statistiquesVentes(suiviVide(), MAINTENANT)
    expect(s.suiviLu).toBe(false)
    expect(s.placesLibres).toBeNull()
  })
})
