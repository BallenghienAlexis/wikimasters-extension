import { describe, expect, it } from 'vitest'
import type { Carte } from '../../src/lib/collection'
import { calculerEcarts } from '../../src/lib/ecarts'

// Données fictives uniquement.
const carte = (id: string, extra: Partial<Carte> = {}): Carte => ({
  id,
  titre: `Carte ${id}`,
  rarete: 'commune',
  description: '',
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

const CHIEN = { titre: 'Berger allemand', description: 'race de chien' }

describe('calculerEcarts', () => {
  it('signale une étiquette attendue absente du site', () => {
    const c = carte('a', { ...CHIEN, etiquettesSite: [] })
    const e = calculerEcarts([c])[0]!
    expect(e.idCarte).toBe('a')
    expect(e.manquantes).toEqual(['#Chien'])
    expect(e.enTrop).toEqual([])
  })

  it('signale une étiquette présente sur le site mais non attendue', () => {
    const c = carte('b', { ...CHIEN, etiquettesSite: ['#Chien', 'Statut · Vendre'] })
    const e = calculerEcarts([c])[0]!
    expect(e.enTrop).toEqual(['Statut · Vendre'])
    expect(e.manquantes).toEqual([])
  })

  it('ne renvoie rien quand les étiquettes correspondent', () => {
    const c = carte('c', { ...CHIEN, etiquettesSite: ['#Chien'] })
    expect(calculerEcarts([c])).toEqual([])
  })

  it('traite les étiquettes d’échange avec les amis fournis', () => {
    const c = carte('d', { ...CHIEN, })
    const e = calculerEcarts([c], { amis: [{ nom: 'Léa', themes: ['animaux'] }] })[0]!
    expect(e.manquantes).toContain('#À échanger Léa')
  })

  it('ignore une carte non reliée et n’écrit rien', () => {
    const c = carte('e', { idsSite: null, etiquettesSite: ['X'] })
    const avant = JSON.stringify(c)
    expect(calculerEcarts([c])).toEqual([])
    expect(JSON.stringify(c)).toBe(avant)
  })

  it('un favori n’attend que ses thèmes : une ancienne étiquette de statut ou d’échange est en trop', () => {
    const c = carte('f', { ...CHIEN, favori: true, etiquettesSite: ['Statut · Garder', '#À échanger Léa'] })
    const e = calculerEcarts([c], { amis: [{ nom: 'Léa', themes: ['animaux'] }] })[0]!
    expect(e.enTrop).toEqual(['Statut · Garder', '#À échanger Léa'])
    expect(e.manquantes).toEqual(['#Chien'])
  })
})

describe('« #À échanger » déjà posées (réévaluation, consigne du 2026-12-02)', () => {
  const amis = [{ nom: 'Léa', themes: ['musique'] }]
  it('une « #À échanger » d’un ami de la liste n’est pas un écart, même si les thèmes ne la désignent plus', () => {
    const c = carte('a', { ...CHIEN, etiquettesSite: ['#Chien', '##À échanger Léa'] })
    expect(calculerEcarts([c], { amis })).toEqual([])
  })
  it('elle reste un écart pour un favori ou un ami retiré de la liste', () => {
    const c = carte('a', { ...CHIEN, etiquettesSite: ['#Chien', '#À échanger Léa'] })
    expect(calculerEcarts([{ ...c, favori: true }], { amis })[0]?.enTrop).toEqual(['#À échanger Léa'])
    expect(calculerEcarts([c], { amis: [] })[0]?.enTrop).toEqual(['#À échanger Léa'])
  })
  it('elle redevient un écart quand l’ami ne suit plus un thème que la carte porte encore (Alexis, 2026-12-07)', () => {
    const c = carte('a', { ...CHIEN, etiquettesSite: ['#Chien', '#À échanger Léa'] })
    expect(calculerEcarts([c], { amis: [{ nom: 'Léa', themes: ['musique'], quittes: ['animaux'] }] })[0]?.enTrop).toEqual(['#À échanger Léa'])
    expect(calculerEcarts([c], { amis: [{ nom: 'Léa', themes: ['musique'], quittes: ['pont'] }] })).toEqual([])
  })
})
