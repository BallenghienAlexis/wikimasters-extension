// Mesure du 2026-12-02 sur les 277 cartes réelles du banc, déduction locale seule (règles, sans Wikipédia ni Wikidata, non
// rejouables hors ligne). La « description » du banc est le descripteur court relevé sur les pages du site (« handballeuse
// norvégienne »), du même format que `card.category` (« pilote automobile turc »), que la synchro range maintenant dans
// `description` : ce banc mesure donc l'apport de la **catégorie**, pas celui du résumé. Le résumé est mesuré avec de vrais textes par `benchmark-resume-reel.test.ts` (opt-in, textes non versionnés).
import { describe, expect, it } from 'vitest'
import { evaluer } from '../benchmark-themes/scoring'
import { themesPrincipaux } from '../../src/lib/themes'

const OPTIONS = { source: 'reelle', fiabiliteMin: 'moyenne' } as const

describe('banc : apport de la catégorie du site (`card.category`)', () => {
  it('A (titre seul) < C (catégorie en repli) ≤ B (catégorie dans le process global) en rappel, sans perte de précision', async () => {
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
