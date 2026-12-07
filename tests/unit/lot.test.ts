import { describe, expect, it } from 'vitest'
import type { Action, TypeAction, TypesDisponibles } from '../../src/lib/actions'
import { TYPES_ACTION } from '../../src/lib/actions'
import type { Carte, Collection } from '../../src/lib/collection'
import { collectionVide } from '../../src/lib/collection'
import { ETIQUETTE_A_CLASSER, construireLot, echangeGarde, limiterEncheres, type Config } from '../../src/lib/lot'
import type { Registre } from '../../src/lib/actions'
import { registreVide } from '../../src/lib/registre'

const TOUS: TypesDisponibles = new Set<TypeAction>(TYPES_ACTION)

const carte = (id: string, extra: Partial<Carte> = {}): Carte => ({
  id,
  titre: `Carte ${id}`,
  rarete: 'commune',
  description: 'race de chien',
  quantite: 1,
  url: null,
  favori: false,
  idsSite: [`ex-${id}`],
  etiquettesSite: [],
  prixCible: null,
  note: '',
  ami: null,
  valeurMarchande: null,
  ...extra,
})

const coll = (...cartes: Carte[]): Collection => ({ ...collectionVide(), cartes })
const config = (extra: Partial<Config> = {}): Config => ({
  maxVentesSimultanees: 5,
  longueurMaxEtiquette: 50,
  nomsExistants: [],
  ...extra,
})
const registre = (couples: Registre['couples'] = [], etiquettes: Registre['etiquettes'] = {}): Registre => ({
  ...registreVide(),
  couples,
  etiquettes,
})
const types = (...t: TypeAction[]): TypesDisponibles => new Set(t)
const de = (a: Action[], type: TypeAction) => a.filter((x) => x.type === type)
// Les cartes de ces tests ont le thème #Chien (description par défaut).

describe('« #À échanger » déjà posées gardées (réévaluation, consigne du 2026-12-02)', () => {
  const amis = [{ nom: 'Léa', themes: ['musique'] }]
  const posee = registre([{ ex: 'ex-a', nom: '#À échanger Léa' }], { '#À échanger Léa': 'e1' })
  // Thèmes changés : la carte parle maintenant de chiens (#Chien), plus d'un thème suivi par Léa.
  const retraits = (lot: ReturnType<typeof construireLot>) => de(lot.actions, 'retrait-etiquette')

  it('n’est pas retirée quand les thèmes de la carte ne la désignent plus pour cet ami', () => {
    expect(retraits(construireLot(coll(carte('a')), posee, config({ amis }), TOUS))).toEqual([])
  })
  it('est retirée si la carte devient favorite', () => {
    for (const extra of [{ favori: true }, { choixFavori: true }] as const) {
      expect(retraits(construireLot(coll(carte('a', extra)), posee, config({ amis }), TOUS))).toEqual([
        { type: 'retrait-etiquette', idCarte: 'a', idExemplaire: 'ex-a', nomEtiquette: '#À échanger Léa' },
      ])
    }
  })
  it('est retirée si l’ami n’est plus dans la liste, ou en mode « tout retirer »', () => {
    const attendu = [{ type: 'retrait-etiquette', idCarte: 'a', idExemplaire: 'ex-a', nomEtiquette: '#À échanger Léa' }]
    expect(retraits(construireLot(coll(carte('a')), posee, config({ amis: [{ nom: 'Tom', themes: ['musique'] }] }), TOUS))).toEqual(attendu)
    expect(retraits(construireLot(coll(carte('a')), posee, config({ amis, modeEtiquettes: 'retirer-tout' }), TOUS))).toEqual(attendu)
  })
  it('n’est pas retirée quand la carte devient « à classer »', () => {
    expect(retraits(construireLot(coll(carte('a', { description: '' })), posee, config({ amis }), TOUS))).toEqual([])
  })
  it('est retirée quand l’ami ne suit plus un thème que la carte porte encore (Alexis, 2026-12-07)', () => {
    const attendu = [{ type: 'retrait-etiquette', idCarte: 'a', idExemplaire: 'ex-a', nomEtiquette: '#À échanger Léa' }]
    // Léa suivait « animaux » (la carte parle de chiens), le joueur le lui a retiré.
    expect(retraits(construireLot(coll(carte('a')), posee, config({ amis: [{ nom: 'Léa', themes: ['musique'], quittes: ['animaux'] }] }), TOUS))).toEqual(attendu)
  })
  it('reste quand le thème quitté n’est pas sur la carte, quand l’ami le suit de nouveau, ou sans trace du retrait', () => {
    for (const lea of [
      { nom: 'Léa', themes: ['musique'], quittes: ['pont'] },
      { nom: 'Léa', themes: ['musique', 'animaux'], quittes: ['animaux'] },
      { nom: 'Léa', themes: [] },
    ]) {
      // Avec « animaux » suivi de nouveau, la carte la désigne : l’étiquette est attendue, donc jamais retirée.
      expect(retraits(construireLot(coll(carte('a')), posee, config({ amis: [lea] }), TOUS))).toEqual([])
    }
  })
  it('la carte devenue « à classer » garde l’étiquette même si l’ami a quitté un ancien thème', () => {
    const lea = { nom: 'Léa', themes: [], quittes: ['animaux'] }
    expect(retraits(construireLot(coll(carte('a', { description: '' })), posee, config({ amis: [lea] }), TOUS))).toEqual([])
    // « À classer » parce que l’ancienne étiquette est encore posée, alors que la carte parle toujours de chiens.
    expect(retraits(construireLot(coll(carte('a', { etiquettesSite: ['#À classer'] })), posee, config({ amis: [lea] }), TOUS))).not.toContainEqual(
      expect.objectContaining({ nomEtiquette: '#À échanger Léa' }),
    )
  })
  it('une carte attribuée à la main à l’ami garde l’étiquette malgré un thème quitté ; une étiquette du site quittée compte', () => {
    expect(echangeGarde(carte('a', { ami: 'léa' }), '#À échanger Léa', [{ nom: 'Léa', themes: [], quittes: ['animaux'] }])).toBe(true)
    expect(echangeGarde(carte('a', { etiquettesSite: ['Tibet'] }), '#À échanger Léa', [{ nom: 'Léa', themes: [], quittes: ['site:Tibet'] }])).toBe(false)
  })
  it('nom tolérant : sans « # », avec « ## » ou en minuscules', () => {
    for (const nom of ['À échanger Léa', '##À échanger Léa', '#à échanger léa']) {
      expect(echangeGarde(carte('a'), nom, amis)).toBe(true)
    }
    expect(echangeGarde(carte('a'), '#À échanger Tom', amis)).toBe(false)
    expect(echangeGarde(carte('a'), '#Chien', amis)).toBe(false)
  })
  it('les autres étiquettes qui ne sont plus attendues restent retirées', () => {
    const r = registre([{ ex: 'ex-a', nom: '#À échanger Léa' }, { ex: 'ex-a', nom: '#Chat' }], { '#À échanger Léa': 'e1', '#Chat': 'e2' })
    expect(retraits(construireLot(coll(carte('a')), r, config({ amis }), TOUS))).toEqual([
      { type: 'retrait-etiquette', idCarte: 'a', idExemplaire: 'ex-a', nomEtiquette: '#Chat' },
    ])
  })
})

describe('garde-fous (étiquettes du site = vérité, 2026-11-14)', () => {
  it('une carte sans thème reconnu n’a aucune étiquette (jamais « À classer ») et est signalée, favori compris', () => {
    for (const favori of [false, true]) {
      const lot = construireLot(coll(carte('a', { favori, description: '', idsSite: ['x1', 'x2'], quantite: 2 })), registre(), config(), TOUS)
      expect(lot.actions).toEqual([])
      expect(lot.ecartees).toEqual([{ idCarte: 'a', titre: 'Carte a', raison: 'sans-theme-fiable' }])
    }
  })

  it('l’ancienne étiquette « À classer » déjà posée est retirée', () => {
    const r = registre([{ ex: 'x1', nom: ETIQUETTE_A_CLASSER }], { [ETIQUETTE_A_CLASSER]: 'e1' })
    const lot = construireLot(coll(carte('a', { description: '', idsSite: ['x1'] })), r, config(), TOUS)
    expect(lot.actions).toEqual([{ type: 'retrait-etiquette', idCarte: 'a', idExemplaire: 'x1', nomEtiquette: ETIQUETTE_A_CLASSER }])
  })

  it('le lot ne contient jamais d’enchère ni de défausse, quelle que soit la valeur', () => {
    const cartes = [carte('a', { valeurMarchande: 1 }), carte('b', { valeurMarchande: 500, prixCible: 20 }), carte('c', { favori: true })]
    const lot = construireLot(coll(...cartes), registre(), config(), TOUS)
    expect(lot.actions.filter((a) => a.type === 'enchere' || a.type === 'defausse')).toEqual([])
  })

  it('un favori ne reçoit jamais d’étiquette d’échange, une autre carte oui', () => {
    const amis = [{ nom: 'Léa', themes: ['animaux'] }]
    const animal = { titre: 'Loutre', description: 'espèce de mammifères' }
    const favori = construireLot(coll(carte('a', { ...animal, favori: true })), registre(), config({ amis }), TOUS)
    const autre = construireLot(coll(carte('b', animal)), registre(), config({ amis }), TOUS)
    const noms = (a: Action[]): string[] => a.flatMap((x) => ('nomEtiquette' in x ? [x.nomEtiquette] : []))
    expect(noms(favori.actions).some((n) => n.startsWith('#À échanger'))).toBe(false)
    expect(noms(autre.actions)).toContain('#À échanger Léa')
  })

  it('les anciennes étiquettes « Statut · … » de l’extension sont retirées, une seule fois par exemplaire', () => {
    const r = registre([{ ex: 'ex-a', nom: 'Statut · Garder' }], { 'Statut · Garder': 'e1' })
    const lot = construireLot(coll(carte('a')), r, config(), TOUS)
    expect(de(lot.actions, 'retrait-etiquette')).toEqual([
      { type: 'retrait-etiquette', idCarte: 'a', idExemplaire: 'ex-a', nomEtiquette: 'Statut · Garder' },
    ])
  })

  it('ne modifie pas ses entrées', () => {
    const c = coll(carte('a'))
    const r = registre()
    const avant = JSON.stringify([c, r])
    construireLot(c, r, config(), TOUS)
    expect(JSON.stringify([c, r])).toBe(avant)
  })
})

describe('cartes écartées (SC-024, H47)', () => {

  it('une carte non reliée est écartée sans action', () => {
    const lot = construireLot(coll(carte('a', { idsSite: null })), registre(), config(), TOUS)
    expect(lot.actions).toEqual([])
    expect(lot.ecartees).toEqual([{ idCarte: 'a', titre: 'Carte a', raison: 'non-reliee' }])
  })

  it('un identifiant présent dans deux cartes les écarte toutes les deux', () => {
    const lot = construireLot(
      coll(carte('a', { idsSite: ['x', 'y'] }), carte('b', { idsSite: ['y'] }), carte('c')),
      registre(),
      config(),
      TOUS,
    )
    expect(lot.ecartees.map((e) => [e.idCarte, e.raison])).toEqual([
      ['a', 'identifiant-en-conflit'],
      ['b', 'identifiant-en-conflit'],
    ])
    expect(lot.actions.every((a) => a.idCarte === 'c')).toBe(true)
  })
})

describe('étiquettes (SC-007 a à e, H16)', () => {

  it('(c) retire du registre toute étiquette qui n’est plus attendue (anciens Statut et Ami)', () => {
    const r = registre([{ ex: 'ex-a', nom: 'Statut · Vendre' }, { ex: 'ex-a', nom: 'Ami · Léa' }], { 'Statut · Garder': 'e1', 'Statut · Vendre': 'e2', 'Ami · Léa': 'e3' })
    const lot = construireLot(coll(carte('a', { })), r, config(), TOUS)
    expect(de(lot.actions, 'retrait-etiquette')).toEqual([
      { type: 'retrait-etiquette', idCarte: 'a', idExemplaire: 'ex-a', nomEtiquette: 'Statut · Vendre' },
      { type: 'retrait-etiquette', idCarte: 'a', idExemplaire: 'ex-a', nomEtiquette: 'Ami · Léa' },
    ])
  })

  it('(e) aucun retrait pour un couple absent du registre', () => {
    const lot = construireLot(coll(carte('a')), registre([], { 'Statut · Vendre': 'e2' }), config(), TOUS)
    expect(de(lot.actions, 'retrait-etiquette')).toEqual([])
  })

})

describe('types non disponibles', () => {
  it('une carte dont l’action n’est pas disponible est listée « action non disponible »', () => {
    const lot = construireLot(coll(carte('a'), carte('b')), registre(), config(), types())
    expect(lot.actions).toEqual([])
    expect(lot.ecartees.map((e) => [e.idCarte, e.raison])).toEqual([
      ['a', 'action-non-disponible'],
      ['b', 'action-non-disponible'],
    ])
  })

  it('création disponible mais pose non disponible : aucune création', () => {
    const lot = construireLot(coll(carte('a')), registre(), config(), types('creation-etiquette'))
    expect(de(lot.actions, 'creation-etiquette')).toEqual([])
    expect(lot.actions).toEqual([])
    expect(lot.ecartees).toEqual([{ idCarte: 'a', titre: 'Carte a', raison: 'action-non-disponible' }])
  })

})

describe('performance (AC9)', () => {
  it('construit un lot de 5 000 cartes en moins de 500 ms', () => {
    const cartes = Array.from({ length: 5000 }, (_, i) =>
      carte(`c${String(i).padStart(5, '0')}`, { ami: 'Léa', idsSite: [`s${i}a`, `s${i}b`] }),
    )
    // Meilleur de trois mesures : la CI fait tourner 64 fichiers en parallèle, une seule mesure y dépasse 500 ms sans que le code ait changé.
    let meilleur = Number.POSITIVE_INFINITY
    let lot = construireLot(coll(...cartes), registre(), config(), TOUS)
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now()
      lot = construireLot(coll(...cartes), registre(), config(), TOUS)
      meilleur = Math.min(meilleur, performance.now() - t0)
    }
    expect(meilleur).toBeLessThan(500)
    expect(lot.actions.length).toBeGreaterThan(5000)
  })
})

describe('carte sans thème fiable avec un ami désigné (écartée de l’échange)', () => {
  it('ne reçoit aucune étiquette (ni thème ni échange) et reste signalée', () => {
    const lot = construireLot(coll(carte('a', { description: '', ami: 'Zoé' })), registre(), config(), TOUS)
    const poses = de(lot.actions, 'pose-etiquette')
    expect(poses.map((p) => ('nomEtiquette' in p ? p.nomEtiquette : ''))).toEqual([])
    expect(lot.ecartees).toContainEqual({ idCarte: 'a', titre: 'Carte a', raison: 'sans-theme-fiable' })
  })
})

describe('limiterEncheres (Alexis, 2026-11-15)', () => {
  const enchere = (n: number): Action => ({ type: 'enchere', idCarte: `c${n}`, idExemplaire: `e${n}`, prix: 10 })
  const defausse: Action = { type: 'defausse', idCarte: 'd', idExemplaire: 'ed' }
  it('garde les premières enchères dans les places libres et les autres actions', () => {
    const r = limiterEncheres([enchere(1), defausse, enchere(2), enchere(3)], { enCours: 4, max: 5 }, 5)
    expect(r.actions).toEqual([enchere(1), defausse])
    expect(r.ecartees).toBe(2)
    expect(r.retirees).toEqual([enchere(2), enchere(3)])
  })
  it('le plus petit des deux maxima compte ; jamais de nombre négatif', () => {
    expect(limiterEncheres([enchere(1), enchere(2), enchere(3)], { enCours: 0, max: 10 }, 2).actions).toHaveLength(2)
    expect(limiterEncheres([enchere(1)], { enCours: 7, max: 5 }, 5)).toEqual({ actions: [], ecartees: 1, retirees: [enchere(1)] })
  })
})
