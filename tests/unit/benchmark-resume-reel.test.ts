// Banc du résumé avec de vrais textes (2026-12-02). La mesure précédente prenait la « description » du banc pour un résumé, alors
// que c'est le descripteur court du site, du format de `card.category`. Ici, le résumé est remplacé par l'introduction publique de
// l'article Wikipédia (`/api/rest_v1/page/summary/<titre>`, champ `extract`, plus court que le `summary` du site, qui va jusqu'à
// 2 000 caractères). Deux cadres : règles locales seules, puis avec la définition Wikipédia que la production lit déjà (deux
// premières phrases de l'introduction, sans les catégories ni Wikidata, non rejouables ici).
// Les textes ne sont pas versionnés (cartes réelles) : le banc ne tourne que si `WM_EXTRAITS` désigne un fichier JSON
// `{ titre Wikipédia: texte }` : `WM_EXTRAITS=/chemin/extraits.json npx vitest run tests/unit/benchmark-resume-reel.test.ts --silent=false`
import { existsSync, readFileSync } from 'node:fs'
import { afterAll, describe, expect, it } from 'vitest'
import { evaluer, type Mesures } from '../benchmark-themes/scoring'
import { CARTES_REELLES } from '../benchmark-themes/cartes-reelles'
import { definirSignauxWikipedia, themesPrincipaux } from '../../src/lib/themes'
import { signauxWikipedia } from '../../src/lib/wikipedia'
import { descriptionDepuisResume } from '../../src/lib/resumesSite'

const chemin = process.env.WM_EXTRAITS
const extraits: Record<string, string> = chemin !== undefined && existsSync(chemin) ? (JSON.parse(readFileSync(chemin, 'utf8')) as Record<string, string>) : {}
const extrait = (wikipedia: string | undefined): string => (wikipedia !== undefined ? (extraits[wikipedia] ?? '') : '')
const deuxPhrases = (t: string): string => (t.match(/[^.!?]+[.!?]+(\s|$)/g) ?? [t]).slice(0, 2).join('').trim()

type Entree = { titre: string; description: string; wikipedia?: string }
const OPTIONS: Record<string, (c: Entree) => string[]> = {
  'A  titre seul': ({ titre }) => themesPrincipaux({ titre, description: '' }),
  'A’ + catégorie': ({ titre, description }) => themesPrincipaux({ titre, description }),
  'R  résumé seul': ({ titre, description, wikipedia }) => themesPrincipaux({ titre, description: descriptionDepuisResume(extrait(wikipedia)) || description }),
  'B  catégorie + résumé (global)': ({ titre, description, wikipedia }) => themesPrincipaux({ titre, description: descriptionDepuisResume(extrait(wikipedia), description) || description }),
  'C  résumé en repli (production)': ({ titre, description, wikipedia }) => themesPrincipaux({ titre, description, resume: descriptionDepuisResume(extrait(wikipedia)) }),
}

afterAll(() => definirSignauxWikipedia(new Map()))

describe.skipIf(Object.keys(extraits).length === 0)('banc : résumé réel (introduction Wikipédia)', () => {
  it('compare A, A’, R, B et C, sans puis avec la définition Wikipédia', async () => {
    const pct = (x: number) => `${(x * 100).toFixed(1)} %`
    const ligne = (nom: string, m: Mesures) =>
      `${nom.padEnd(32)} | préc. ${pct(m.precision)} | rappel ${pct(m.rappel)} | F1 ${pct(m.f1)} | sans thème à tort ${pct(m.tauxSansThemeATort)} | cartes avec faux thème ${pct(m.tauxCartesAvecFauxTheme)}`
    const cartes = CARTES_REELLES.filter((c) => c.fiabilite !== 'a-verifier')
    const signaux = new Map(cartes.filter((c) => extrait(c.wikipedia) !== '').map((c) => [c.titre, signauxWikipedia([], deuxPhrases(extrait(c.wikipedia)))]))
    const resultats: Record<string, Mesures> = {}
    for (const avecWikipedia of [false, true]) {
      definirSignauxWikipedia(avecWikipedia ? signaux : new Map())
      for (const [jeu, liste] of [['toutes', cartes], ['catégorie muette (fiabilité moyenne)', cartes.filter((c) => c.fiabilite === 'moyenne')]] as const) {
        const lignes: string[] = []
        for (const [nom, f] of Object.entries(OPTIONS)) {
          const debut = performance.now()
          const m = (await evaluer(async (c) => f(c), { cartes: liste })).global
          resultats[`${avecWikipedia}|${jeu}|${nom}`] = m
          lignes.push(`${ligne(nom, m)} | ${((performance.now() - debut) / liste.length).toFixed(2)} ms/carte`)
        }
        console.log(`\n${avecWikipedia ? 'Avec' : 'Sans'} définition Wikipédia, ${jeu} (${liste.length} cartes, ${liste.filter((c) => extrait(c.wikipedia) !== '').length} avec introduction)\n${lignes.join('\n')}`)
      }
    }
    // Le repli (production) ne perd jamais face au process global, et bat le titre seul.
    for (const w of [false, true]) {
      const c = resultats[`${w}|toutes|C  résumé en repli (production)`]!
      expect(c.f1).toBeGreaterThanOrEqual(resultats[`${w}|toutes|B  catégorie + résumé (global)`]!.f1)
      expect(c.f1).toBeGreaterThan(resultats[`${w}|toutes|A’ + catégorie`]!.f1)
    }
  })
})
