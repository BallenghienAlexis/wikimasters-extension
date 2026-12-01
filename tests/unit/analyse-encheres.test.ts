import { describe, expect, it } from 'vitest'
import {
  contributionsParCreneau,
  estHeureForte,
  monteesDe,
  niveauAffluence,
  rendementParCreneau,
  validerEvenements,
  type EvenementVente,
} from '../../src/lib/affluence'
import { dureeNominale, meilleursCreneaux, monteeDansLEnchere, resultatsParDuree, statsEncheres } from '../../src/lib/analyseEncheres'
import { profilAffluence } from '../../src/lib/graphiquesTableauDeBord'
import { analyserListeVentes, fusionnerSuivi, resultatDeVente, suiviVide, validerTrajectoires, type VenteTerminee } from '../../src/lib/ventes'
import { fusionnerSynchro, type DonneesSynchro } from '../../src/lib/sauvegardeSynchro'
import { cacheVide } from '../../src/lib/wikipedia'
import { cacheIAVide } from '../../src/lib/classificationIA'
import { etatApprisVide } from '../../src/lib/themesAppris'

const H = 3_600_000
const M = 60_000
/** Heure locale d’un jour de novembre 2026 (lundi 2 = semaine). */
const le = (jour: number, heure: number, minute = 0): number => new Date(2026, 10, jour, heure, minute).getTime()

/** Enchère terminée suivie en détail. */
const detaillee = (debut: number, minutes: number, depart: number, montees: Array<[number, number, number]>): EvenementVente => {
  const total = montees.reduce((n, [, , g]) => n + g, 0)
  return { type: 'resultat', at: debut, poids: 0, finLe: debut + minutes * M, depart, ...(total > 0 ? { final: total } : {}), montees }
}

describe('modèle : valeur captée par heure d’enchère exposée (2026-11-30)', () => {
  it('une enchère de 3 h lancée à 14 h dont la mise tombe à 16 h 50 compte à 16 h, pas à 14 h', () => {
    const e = detaillee(le(3, 14), 180, 10, [[le(3, 16, 45), le(3, 16, 55), 10]])
    const c = contributionsParCreneau([e])
    expect(c[0]![14]!.exposition).toBeCloseTo(1)
    expect(c[0]![14]!.gain).toBe(0)
    expect(c[0]![16]!.gain).toBeCloseTo(1) // une vente au prix de départ vaut 1
    expect(c[0]![16]!.mises).toBeCloseTo(1)
  })

  it('une mise datée entre deux lectures à cheval sur deux heures est partagée au prorata', () => {
    const e = detaillee(le(3, 14), 180, 10, [[le(3, 14, 50), le(3, 15, 10), 20]])
    const c = contributionsParCreneau([e])
    expect(c[0]![14]!.gain).toBeCloseTo(1)
    expect(c[0]![15]!.gain).toBeCloseTo(1)
  })

  it('une enchère non vendue compte son temps sans rien capter : le créneau baisse (taux lissé vers la moyenne, ici égale)', () => {
    const vendue = detaillee(le(3, 20), 60, 10, [[le(3, 20, 50), le(3, 20, 55), 30]])
    const invendue = detaillee(le(4, 20), 60, 10, [])
    const r = rendementParCreneau([vendue, invendue, { ...invendue, at: le(5, 20), finLe: le(5, 21) }])
    expect(r[0]![20]).toBeCloseTo(3 / 3)
  })

  it('sans mises datées, le prix final est réparti sur toute la durée', () => {
    const e: EvenementVente = { type: 'resultat', at: le(3, 9), poids: 0.5, finLe: le(3, 15), depart: 10, final: 60 }
    const c = contributionsParCreneau([e])
    for (let h = 9; h < 15; h++) expect(c[0]![h]!.gain).toBeCloseTo(1)
    expect(c[0]![15]!.exposition).toBe(0)
    expect(c[0]![9]!.mises).toBe(0) // le rythme des mises ne vient que des enchères suivies
  })

  it('ancien évènement sans durée : même résultat qu’avant (rendement à l’heure de mise en vente)', () => {
    const r = rendementParCreneau([
      { type: 'resultat', at: le(3, 19), poids: 4 },
      { type: 'resultat', at: le(4, 19), poids: 2 },
    ])
    expect(r[0]![19]).toBeCloseTo(3)
    expect(r[0]![20]).toBeNull()
  })

  it('le multiple d’une enchère est plafonné à 20, même découpé en plusieurs hausses', () => {
    const e = detaillee(le(3, 10), 60, 1, [[le(3, 10, 0), le(3, 10, 30), 30], [le(3, 10, 30), le(3, 11, 0), 30]])
    expect(contributionsParCreneau([e])[0]![10]!.gain).toBeCloseTo(20)
  })

  it('les heures fortes suivent les heures où les prix montent, même pour des enchères lancées ailleurs', () => {
    const ev: EvenementVente[] = []
    // 20 enchères de 6 h lancées à 12 h : les mises tombent toutes entre 17 h et 18 h.
    for (let j = 2; j < 22; j++) if (new Date(2026, 10, j).getDay() % 6 !== 0) ev.push(detaillee(le(j, 12), 360, 10, [[le(j, 17, 10), le(j, 17, 40), 25]]))
    expect(ev.length).toBeGreaterThanOrEqual(14)
    while (ev.length < 20) ev.push(detaillee(le(9, 12), 360, 10, [[le(9, 17, 10), le(9, 17, 40), 25]]))
    expect(estHeureForte(le(10, 17, 30), ev)).toBe(true)
    expect(estHeureForte(le(10, 12, 30), ev)).toBe(false) // heure de mise en vente, rien n’y a monté
    expect(niveauAffluence(le(10, 13, 30), ev)).toBe('creux-profond') // exposé, sans aucune mise
  })

  it('un tableau modifié sur place après un premier calcul est recalculé', () => {
    const ev: EvenementVente[] = []
    for (let j = 2; j < 7; j++) for (let k = 0; k < 4; k++) ev.push(detaillee(le(j, 18) + k, 60, 10, [[le(j, 18, 40), le(j, 18, 45), 20]]))
    expect(estHeureForte(le(9, 10, 30), ev)).toBe(false)
    for (let j = 2; j < 7; j++) for (let k = 0; k < 4; k++) ev.push(detaillee(le(j, 10) + k, 60, 10, [[le(j, 10, 40), le(j, 10, 45), 90]]))
    expect(estHeureForte(le(9, 10, 30), ev)).toBe(true)
  })

  it('lissage : une seule mise chanceuse sur peu de temps d’enchère ne passe pas devant un créneau régulier', () => {
    const ev: EvenementVente[] = []
    for (let j = 2; j < 7; j++) for (let k = 0; k < 4; k++) ev.push(detaillee(le(j, 18) + k, 60, 10, [[le(j, 18, 40), le(j, 18, 45), 20]]))
    // 10 h : 2 h d’enchère tout juste, une vente à ×4.
    ev.push(detaillee(le(3, 10), 60, 10, [[le(3, 10, 50), le(3, 10, 55), 40]]), detaillee(le(4, 10), 60, 10, []))
    const r = rendementParCreneau(ev)
    expect(r[0]![10]! < r[0]![18]!).toBe(true)
    expect(estHeureForte(le(9, 18, 30), ev)).toBe(true)
  })
})

describe('relevé des mises par le suivi (aucune requête de plus)', () => {
  const T0 = Date.parse('2026-11-17T10:00:00Z')
  const iso = (ms: number): string => new Date(ms).toISOString()
  const vente = (extra: Record<string, unknown> = {}) => ({
    id: 'a', card_id: 'ex-a', base_amount: 100, current_bid: null, effective_bid: 100, created_at: iso(T0), end_at: iso(T0 + H), status: 'active',
    snapshot_rarity: 'rare', card: { wikipedia_title: 'Carte a' }, ...extra,
  })
  const lire = (selling: unknown[], history: unknown[] = []) => analyserListeVentes({ selling, history, maxConcurrentAuctions: 5 })!

  it('date chaque mise entre deux lectures et ajoute la vente finale à la fin', () => {
    let s = fusionnerSuivi(suiviVide(), lire([vente()]), T0 + 5 * M)
    expect(s.trajectoires).toEqual({ a: [[T0, 0], [T0 + 5 * M, 0]] })
    s = fusionnerSuivi(s, lire([vente()]), T0 + 10 * M) // rien n’a bougé : la fin du palier avance
    s = fusionnerSuivi(s, lire([vente({ current_bid: 100 })]), T0 + 15 * M) // première mise, au prix de départ
    s = fusionnerSuivi(s, lire([vente({ current_bid: 140, effective_bid: 140 })]), T0 + 59 * M)
    expect(s.trajectoires!.a).toEqual([[T0, 0], [T0 + 10 * M, 0], [T0 + 15 * M, 100], [T0 + 59 * M, 140]])
    const fin = vente({ status: 'settled_sold', final_price: 180, settled_at: iso(T0 + H + M) })
    s = fusionnerSuivi(s, lire([], [fin]), T0 + 62 * M)
    expect(s.trajectoires!.a!.at(-1)).toEqual([T0 + H + M, 180])
    const e = resultatDeVente(s.terminees[0]!, s.trajectoires!.a)
    expect(e).toMatchObject({ type: 'resultat', at: T0, finLe: T0 + 61 * M, depart: 100, final: 180 })
    expect(e.montees).toEqual([[T0 + 10 * M, T0 + 15 * M, 100], [T0 + 15 * M, T0 + 59 * M, 40], [T0 + 59 * M, T0 + 61 * M, 40]])
    expect(e.montees!.reduce((n, [, , g]) => n + g, 0)).toBe(180)
  })

  it('une enchère vue seulement dans l’historique n’a pas de mises datées', () => {
    const t: VenteTerminee = { id: 'z', titre: 'Z', rarete: 'r', prixDepart: 10, prixFinal: 30, statut: 'vendue', creeLe: T0, finLe: T0 + H }
    const e = resultatDeVente(t)
    expect(e.montees).toBeUndefined()
    expect(e).toMatchObject({ finLe: T0 + H, depart: 10, final: 30, poids: 3 })
    expect(resultatDeVente({ ...t, statut: 'non-vendue', prixFinal: null }).final).toBeUndefined()
  })

  it('garde la trajectoire d’une enchère sortie de la liste en cours en attendant son verdict', () => {
    let s = fusionnerSuivi(suiviVide(), lire([vente()]), T0 + 50 * M)
    s = fusionnerSuivi(s, lire([vente({ current_bid: 100 })]), T0 + 59 * M)
    s = fusionnerSuivi(s, lire([]), T0 + 61 * M) // plus en cours, pas encore dans l’historique
    expect(s.trajectoires!.a).toEqual([[T0, 0], [T0 + 50 * M, 0], [T0 + 59 * M, 100]])
    const fin = vente({ status: 'settled_sold', final_price: 150, settled_at: iso(T0 + H + 30_000) })
    s = fusionnerSuivi(s, lire([], [fin]), T0 + 62 * M)
    expect(resultatDeVente(s.terminees[0]!, s.trajectoires!.a).montees).toEqual([[T0 + 50 * M, T0 + 59 * M, 100], [T0 + 59 * M, T0 + H + 30_000, 50]])
  })

  it('oublie les enchères sorties des listes du site et valide le stockage', () => {
    let s = fusionnerSuivi(suiviVide(), lire([vente()]), T0 + M)
    s = fusionnerSuivi(s, lire([]), T0 + 2 * M)
    expect(Object.keys(s.trajectoires!)).toEqual(['a']) // en attente de verdict
    s = fusionnerSuivi(s, lire([]), T0 + 3 * H)
    expect(s.trajectoires).toEqual({})
    expect(validerTrajectoires({ a: [[T0, 0], [T0 + M, 50], ['x', 2], [T0, 70]], '': [[T0, 1]], b: 'non' })).toEqual({ a: [[T0, 0], [T0 + M, 50]] })
  })

  it('monteesDe ignore les baisses et borne à la durée de l’enchère', () => {
    expect(monteesDe([[0, 0], [100, 50], [200, 40], [300, 60]], 0, 250)).toEqual([[0, 100, 50], [200, 250, 20]])
  })
})

describe('validation et fusion entre PC des enchères détaillées', () => {
  it('garde le détail valide, écarte le reste sans rejeter l’enchère', () => {
    const at = le(3, 10)
    const [e] = validerEvenements([{ type: 'resultat', at, poids: 1, finLe: at + H, depart: 10, final: 20, montees: [[at, at + M, 20], [at - 1, at, 5], [at, at + 2 * H, 3], 'x'] }])
    expect(e).toEqual({ type: 'resultat', at, poids: 1, finLe: at + H, depart: 10, final: 20, montees: [[at, at + M, 20]] })
    const [f] = validerEvenements([{ type: 'resultat', at, poids: 1, finLe: at - 1, depart: -3, montees: [] }])
    expect(f).toEqual({ type: 'resultat', at, poids: 1 })
  })

  it('une fin au-delà des dates représentables est écartée et le calcul ne lève pas d’erreur', () => {
    const at = 8.64e15 - 1000
    const [e] = validerEvenements([{ type: 'resultat', at, poids: 1, finLe: at + 2 * H, depart: 10 }])
    expect(e!.finLe).toBeUndefined()
    expect(() => contributionsParCreneau([{ type: 'resultat', at, poids: 1, finLe: at + 2 * H, depart: 10, final: 10 }])).not.toThrow()
  })

  it('la version la plus détaillée d’une même enchère gagne à la fusion', () => {
    const base = (): DonneesSynchro => ({ derniereSynchro: null, etat: null, wikipedia: cacheVide(), classementIA: cacheIAVide(), themesAppris: etatApprisVide(), grapheWikidata: {} })
    const at = le(3, 10)
    const simple: EvenementVente = { type: 'resultat', at, poids: 1 }
    const riche: EvenementVente = { type: 'resultat', at, poids: 1, finLe: at + H, depart: 10, final: 10, montees: [[at, at + M, 10]] }
    const sauvegarde = { derniereSynchro: null, etat: null, wikipedia: cacheVide(), classementIA: cacheIAVide(), themesAppris: etatApprisVide(), grapheWikidata: {}, resultatsVentes: [riche] }
    const f = fusionnerSynchro({ ...base(), resultatsVentes: [simple] }, sauvegarde as never, [])
    expect(f.resultatsVentes).toEqual([riche])
  })
})

describe('graphiques et plan', () => {
  const ev: EvenementVente[] = [
    detaillee(le(3, 16), 60, 10, [[le(3, 16, 55), le(3, 17, 0), 10]]),
    detaillee(le(4, 16), 60, 10, [[le(4, 16, 50), le(4, 16, 55), 10], [le(4, 16, 55), le(4, 17, 0), 20]]),
    detaillee(le(5, 9), 180, 20, []),
    { type: 'resultat', at: le(6, 13), poids: 2, finLe: le(6, 13) + 61 * M, depart: 5, final: 10 },
    { type: 'resultat', at: le(7, 13), poids: 1 },
  ]

  it('statistiques : taux de vente, multiple moyen, durée médiane, mises par vente', () => {
    const s = statsEncheres(ev)
    expect(s).toMatchObject({ terminees: 5, vendues: 4, avecDuree: 4, detaillees: 3, ventesDetaillees: 2, dureeMedianeMinutes: 60.5 })
    expect(s.tauxVente).toBeCloseTo(0.8)
    expect(s.multipleMoyen).toBeCloseTo((1 + 3 + 2) / 3)
    expect(s.misesParVente).toBeCloseTo(1.5)
    expect(statsEncheres([]).tauxVente).toBeNull()
  })

  it('moment de la montée : la valeur tombe dans le dernier dixième', () => {
    const m = monteeDansLEnchere(ev)
    expect(m.encheres).toBe(2)
    expect(m.parts[9]).toBeCloseTo(3.2 / 4) // 1 + 2 entières, et 1/5 de la mise datée 16 h 50–16 h 55
    expect(m.parts[8]).toBeCloseTo(0.8 / 4)
    expect(m.parts.reduce((a, b) => a + b, 0)).toBeCloseTo(1)
  })

  it('résultats par durée du site (prolongations comprises)', () => {
    expect(dureeNominale(61)).toBe(60)
    expect(dureeNominale(5)).toBe(10)
    const l = resultatsParDuree(ev)
    expect(l.map((x) => x.minutes)).toEqual([60, 180])
    expect(l[0]).toMatchObject({ encheres: 3, vendues: 3 })
    expect(l[1]).toMatchObject({ encheres: 1, vendues: 0, valeurParHeure: 0 })
  })

  it('meilleurs créneaux : vide sous le seuil, puis classés par valeur par heure', () => {
    expect(meilleursCreneaux(ev)).toEqual([])
    const beaucoup = Array.from({ length: 20 }, (_, i) => detaillee(le(2 + (i % 5), 16), 60, 10, [[le(2 + (i % 5), 16, 50), le(2 + (i % 5), 16, 55), 30]]))
    const c = meilleursCreneaux([...beaucoup, ...Array.from({ length: 4 }, (_, i) => detaillee(le(2 + i, 9), 60, 10, [[le(2 + i, 9, 10), le(2 + i, 9, 20), 10]]))])
    expect(c[0]).toMatchObject({ weekend: false, heure: 16, forte: true })
    // Lissé vers la moyenne générale (64 ÷ 24) : (60 + 2 × 64/24) ÷ (20 + 2).
    expect(c[0]!.valeurParHeure).toBeCloseTo((60 + (2 * 64) / 24) / 22)
    expect(c[1]).toMatchObject({ heure: 9 })
  })

  it('profil hebdomadaire : valeur et mises là où le prix a monté', () => {
    const beaucoup = Array.from({ length: 20 }, (_, i) => detaillee(le(2 + (i % 5), 14), 180, 10, [[le(2 + (i % 5), 16, 50), le(2 + (i % 5), 16, 55), 10]]))
    const p = profilAffluence(beaucoup)
    expect(p.source).toBe('resultats')
    expect(p.detaillees).toBe(20)
    const lundi = p.jours[0]!
    // Lundi 16 h : 4 ventes au prix de départ en 4 h d’enchères, lissé vers la moyenne de la semaine (20 ÷ 60 h).
    expect(lundi[16]!.valeur).toBeCloseTo((4 + 2 / 3) / 6)
    expect(lundi[16]!.mesuree).toBe(true)
    expect(lundi[17]!.mesuree).toBe(false)
    expect(lundi[16]!.mises).toBeCloseTo(4)
    expect(lundi[14]!.valeur).toBe(0) // aucune mise : case vide malgré le lissage
    expect(lundi[14]!.mesuree).toBe(true)
    expect(lundi[14]!.valeur < lundi[16]!.valeur).toBe(true)
    expect(lundi[14]!.exposition).toBeCloseTo(4)
    expect(lundi[16]!.forte).toBe(true)
    expect(lundi[14]!.forte).toBe(false)
  })
})
