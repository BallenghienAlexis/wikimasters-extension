// Mesure du 2026-12-02 (Alexis : comparer le système sans résumé, le résumé dans le process global, le résumé seulement en recherche
// approfondie) sur les 277 cartes réelles du banc. La description du site (courte) sert de substitut au résumé, plus long : l'apport
// du résumé est donc au moins celui mesuré ici. Production = déduction locale (règles), sans Wikipédia ni Wikidata (non rejouables hors ligne).
import { describe, expect, it } from 'vitest'
import { evaluer } from '../benchmark-themes/scoring'
import { themesPrincipaux } from '../../src/lib/themes'

const OPTIONS = { source: 'reelle', fiabiliteMin: 'moyenne' } as const

describe('banc : apport du résumé du site', () => {
  it('A (titre seul) < C (résumé en repli) ≤ B (résumé dans le process global) en rappel, sans perte de précision notable', async () => {
    const A = await evaluer(async ({ titre }) => themesPrincipaux({ titre, description: '' }), OPTIONS)
    const B = await evaluer(async ({ titre, description }) => themesPrincipaux({ titre, description }), OPTIONS)
    const C = await evaluer(async ({ titre, description }) => {
      const sans = themesPrincipaux({ titre, description: '' })
      return sans.length > 0 ? sans : themesPrincipaux({ titre, description })
    }, OPTIONS)
    // Mesuré : A F1 21,5 % (rappel 12,3 %), B F1 64,8 % (rappel 49,2 %, précision 94,9 %), C F1 63,0 % (rappel 47,5 %).
    expect(B.global.rappel).toBeGreaterThan(A.global.rappel + 0.3)
    expect(C.global.rappel).toBeGreaterThan(A.global.rappel + 0.3)
    expect(B.global.precision).toBeGreaterThanOrEqual(A.global.precision)
    expect(B.global.f1).toBeGreaterThanOrEqual(C.global.f1)
  })
})
