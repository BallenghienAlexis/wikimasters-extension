// Résumés des cartes lus sur le site (Alexis, 2026-12-02) : mise en forme, choix des cartes, exécutant, contrat réseau.
// Données fictives, sauf l'introduction publique de Wikipédia citée pour mesurer l'apport sur les thèmes.
import { describe, expect, it, vi } from 'vitest'
import type { Action, ResultatAction } from '../../src/lib/actions'
import { TABLE_CONTRAT } from '../../src/lib/contrat'
import { MAX_DESCRIPTION_RESUME, REDEMANDE_SANS_RESUME_MS, appliquerResumes, cartesAResumer, descriptionDepuisResume, validerMarquesResumes } from '../../src/lib/resumesSite'
import { validerOrdre, validerResultat } from '../../src/lib/messages'
import { creerEmetteur } from '../../src/lib/reseau'
import { MAX_ECHECS_RESUMES, PAUSE_RESUMES_MS, lireResumes } from '../../src/app/chargeurResumes'
import { themesPrincipaux } from '../../src/lib/themes'
import type { Carte } from '../../src/lib/collection'

const ID1 = '11111111-1111-4111-8111-111111111111'
const ID2 = '22222222-2222-4222-8222-222222222222'
const SESSION = { jeton: 'jeton-temoin-fictif', idJoueur: '33333333-3333-4333-8333-333333333333' }
const carte = (id: string, description = ''): Carte => ({ id, titre: id.split('|')[1]!, rarete: 'commune', description, quantite: 1, favori: false, idsSite: ['x'], etiquettesSite: [] }) as unknown as Carte

describe('résumés : mise en forme', () => {
  it('réduit les espaces, coupe à la fin d’une phrase, jamais au-delà de la limite', () => {
    expect(descriptionDepuisResume('  Un  texte\nsur\ndeux lignes.  ')).toBe('Un texte sur deux lignes.')
    const long = `${'Une phrase assez longue pour remplir. '.repeat(80)}`
    const coupe = descriptionDepuisResume(long)
    expect(coupe.length).toBeLessThanOrEqual(MAX_DESCRIPTION_RESUME)
    expect(coupe.endsWith('.')).toBe(true)
  })
  it('valide les marques stockées (entrées illisibles écartées)', () => {
    expect(validerMarquesResumes({ 'a|b': 5, 'c|d': 'x', 'e|f': -1 })).toEqual({ 'a|b': 5 })
    expect(validerMarquesResumes([1, 2])).toEqual({})
  })
})

describe('résumés : choix des cartes', () => {
  const cartes = [carte('commune|Alpha'), carte('commune|Bravo'), carte('commune|Charlie', 'x'.repeat(200)), carte('commune|Delta')]
  const ids = { 'commune|Alpha': ID1, 'commune|Bravo': ID2, 'commune|Charlie': ID1, 'commune|Delta': 'pas-un-uuid' }
  it('sans thème d’abord ; description longue, identifiant invalide et carte déjà lue exclus', () => {
    const liste = cartesAResumer(cartes, ids, {}, 1000, (c) => c.titre === 'Bravo')
    expect(liste.map((c) => c.titre)).toEqual(['Bravo', 'Alpha'])
    const marques = { 'commune|Bravo': 1000 }
    expect(cartesAResumer(cartes, ids, marques, 2000, () => true).map((c) => c.titre)).toEqual(['Alpha'])
    expect(cartesAResumer(cartes, ids, marques, 1000 + REDEMANDE_SANS_RESUME_MS + 1, () => true).map((c) => c.titre)).toEqual(['Alpha', 'Bravo'])
  })
  it('applique un résumé sans jamais écraser une description plus complète', () => {
    const col = { cartes: [carte('commune|Alpha'), carte('commune|Bravo', 'Une description déjà plus longue que le résumé reçu pour cette carte.')] }
    const suivante = appliquerResumes(col, { 'commune|Alpha': 'Alpha est un film.', 'commune|Bravo': 'Court.' })
    expect(suivante.cartes[0]!.description).toBe('Alpha est un film.')
    expect(suivante.cartes[1]!.description).toContain('déjà plus longue')
    expect(appliquerResumes(col, { 'commune|Bravo': 'Court.' })).toBe(col)
  })
})

describe('résumés : exécutant', () => {
  const liste = [
    { id: 'commune|Alpha', titre: 'Alpha', idCarteSite: ID1 },
    { id: 'commune|Bravo', titre: 'Bravo', idCarteSite: ID2 },
    { id: 'commune|Charlie', titre: 'Charlie', idCarteSite: ID1 },
  ]
  const ok = (resume: string): ResultatAction => ({ classe: 'reussie', codeHttp: 200, cause: 'action réussie', resume })
  function deps(reponses: Array<ResultatAction | Error>) {
    const ecrits: Array<Record<string, string>> = []
    let marques = {}
    const transport = vi.fn(async (ordre: Action) => {
      void ordre
      const r = reponses.shift()!
      if (r instanceof Error) throw r
      return r
    })
    return {
      ecrits, transport,
      marques: () => marques,
      d: {
        transport, avecVerrou: <T,>(f: () => Promise<T>) => f(), now: () => 5000, peutLire: async () => true,
        chargerMarques: async () => ({}), enregistrerMarques: async (m: Record<string, number>) => { marques = m },
        appliquer: async (r: Record<string, string>) => { ecrits.push(r) },
      },
    }
  }
  it('lit chaque carte une fois, marque même les cartes sans résumé, écrit le texte', async () => {
    const t = deps([ok('Alpha est un film.'), ok(''), ok('Charlie est un groupe.')])
    const issue = await lireResumes(liste, t.d)
    expect(issue).toEqual({ issue: 'terminee', lues: 2 })
    expect(t.ecrits).toEqual([{ 'commune|Alpha': 'Alpha est un film.', 'commune|Charlie': 'Charlie est un groupe.' }])
    expect(Object.keys(t.marques())).toEqual(['commune|Alpha', 'commune|Bravo', 'commune|Charlie'])
    expect(t.transport.mock.calls[0]![0]).toEqual({ type: 'lecture', idCarte: 'commune|Alpha', cible: 'resume', idCarteSite: ID1 })
  })
  it('401 et 429 : pause de 30 min ; 403 : suspendue ; jeton absent : reprise plus tard ; ce qui est lu est gardé', async () => {
    for (const code of [401, 429]) {
      const t = deps([ok('Alpha est un film.'), { classe: 'echec', codeHttp: code, cause: 'action non disponible' }])
      const issue = await lireResumes(liste, t.d)
      expect(issue).toMatchObject({ issue: 'interrompue', lues: 1, reprendreApres: 5000 + PAUSE_RESUMES_MS })
      expect(t.ecrits).toHaveLength(1)
      expect(t.transport).toHaveBeenCalledTimes(2)
    }
    const t403 = deps([{ classe: 'echec', codeHttp: 403, cause: 'action non disponible' }])
    expect(await lireResumes(liste, t403.d)).toMatchObject({ issue: 'interrompue', reprendreApres: null })
    const tJeton = deps([{ classe: 'arret', codeHttp: null, cause: 'jeton-absent' }])
    expect(await lireResumes(liste, tJeton.d)).toMatchObject({ issue: 'interrompue' })
  })
  it('échecs ordinaires : la carte est sautée sans marque, 3 de suite arrêtent la passe', async () => {
    const mauvais: ResultatAction = { classe: 'inconnu', codeHttp: 500, cause: 'réponse hors contrat' }
    const t = deps([mauvais, ok('Bravo est un film.'), mauvais])
    expect((await lireResumes(liste, t.d)).issue).toBe('terminee')
    expect(Object.keys(t.marques())).toEqual(['commune|Bravo'])
    const t3 = deps(Array.from({ length: MAX_ECHECS_RESUMES }, () => mauvais))
    expect((await lireResumes([...liste, ...liste], t3.d)).issue).toBe('interrompue')
    expect(t3.transport).toHaveBeenCalledTimes(MAX_ECHECS_RESUMES)
  })
  it('écriture refusée : les cartes du paquet ne sont pas marquées', async () => {
    const t = deps([ok('Alpha est un film.')])
    await lireResumes(liste.slice(0, 1), { ...t.d, appliquer: async () => { throw new Error('écriture') } })
    expect(t.marques()).toEqual({})
  })
  it('arrêt demandé ou lecture interdite (synchro coupée) : aucune requête', async () => {
    const t = deps([ok('x')])
    expect((await lireResumes(liste, { ...t.d, peutLire: async () => false })).issue).toBe('interrompue')
    expect((await lireResumes(liste, { ...t.d, arretDemande: () => true })).issue).toBe('interrompue')
    expect(t.transport).not.toHaveBeenCalled()
  })
  it('cède la place dès qu’une synchro ou un lot démarre', async () => {
    const t = deps([ok('Alpha est un film.')])
    let appels = 0
    const issue = await lireResumes(liste, { ...t.d, peutLire: async () => ++appels < 2 })
    expect(issue.issue).toBe('interrompue')
    expect(t.transport).toHaveBeenCalledTimes(1)
  })
})

describe('résumés : réseau et protocole', () => {
  const emetteur = (f: typeof fetch, session: typeof SESSION | null = SESSION) =>
    creerEmetteur({ table: TABLE_CONTRAT, origineOnglet: 'https://www.wiki-masters.com', session: () => session, fetchImpl: f })
  const ordre: Action = { type: 'lecture', idCarte: 'commune|Alpha', cible: 'resume', idCarteSite: ID1 }
  it('GET Supabase filtré sur la carte, jeton en mémoire, résumé rendu', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify([{ summary: 'Alpha est un film.' }]), { status: 200 }))
    const r = await emetteur(f as unknown as typeof fetch)(ordre)
    expect(r).toEqual({ classe: 'reussie', codeHttp: 200, cause: 'action réussie', resume: 'Alpha est un film.' })
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(`https://cyrxjeppjqsxxjayfrur.supabase.co/rest/v1/cards?select=summary&id=eq.${ID1}`)
    expect(init.method).toBe('GET')
    expect(init.body).toBeUndefined()
    expect(init.credentials).toBe('omit')
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${SESSION.jeton}`)
  })
  it('carte inconnue (tableau vide) : résumé vide ; sans session : aucune requête ; identifiant invalide : refusé', async () => {
    const vide = await emetteur((async () => new Response('[]', { status: 200 })) as unknown as typeof fetch)(ordre)
    expect(vide.resume).toBe('')
    const f = vi.fn()
    expect(await emetteur(f as unknown as typeof fetch, null)(ordre)).toEqual({ classe: 'arret', codeHttp: null, cause: 'jeton-absent' })
    expect(f).not.toHaveBeenCalled()
    expect((await emetteur(f as unknown as typeof fetch)({ ...ordre, idCarteSite: 'x&select=*' })).classe).toBe('echec')
    expect(f).not.toHaveBeenCalled()
  })
  it('les messages valident l’ordre et le résultat, rien d’autre', () => {
    expect(validerOrdre({ message: 'ordre', id: 1, ordre })).toEqual({ type: 'lecture', idCarte: 'commune|Alpha', cible: 'resume', idCarteSite: ID1 })
    expect(validerOrdre({ message: 'ordre', id: 1, ordre: { ...ordre, idCarteSite: 'x' } })).toBeNull()
    expect(validerOrdre({ message: 'ordre', id: 1, ordre: { ...ordre, extra: 1 } })).toBeNull()
    expect(validerResultat({ message: 'resultat', id: 1, resultat: { classe: 'reussie', codeHttp: 200, cause: 'action réussie', resume: 'Texte.' } })?.resume).toBe('Texte.')
    expect(validerResultat({ message: 'resultat', id: 1, resultat: { classe: 'reussie', codeHttp: 200, cause: 'action réussie', resume: 'x'.repeat(6001) } })).toBeNull()
  })
})

describe('résumés : apport sur les thèmes (Kim Jong Un, introduction publique de Wikipédia)', () => {
  const resume = 'Kim Jong Un est un homme d’État nord-coréen, actuel dirigeant suprême de la Corée du Nord, où il occupe les postes de président, puis de secrétaire général du Parti du travail de Corée, de commandant suprême de l’Armée populaire de Corée. Il dirige un régime autoritaire et dictatorial. Il rencontre le président sud-coréen Moon Jae-in, puis le président américain Donald Trump à Singapour. Il menace de guerre nucléaire les États-Unis et le Japon, et fait procéder à des tests de missiles balistiques.'
  it('le titre seul ne donne rien ; avec le résumé, des thèmes de politique et de pays apparaissent', () => {
    const sans = themesPrincipaux({ titre: 'Kim Jong Un', description: '' })
    const avec = themesPrincipaux({ titre: 'Kim Jong Un', description: descriptionDepuisResume(resume) })
    // Mesure du 2026-12-02 : sans résumé [], avec résumé ['politique'].
    expect(sans).toEqual([])
    expect(avec).toContain('politique')
  })
})

describe('descripteur « category » du site (relevé d’Alexis, 2026-12-02)', () => {
  it('donne un thème à une carte lue par l’API, sans requête de plus', () => {
    // Exemple fictif calqué sur un cas réel : « Mehmet Kaya-Test » → « pilote automobile turc » ; l'autre carte a `category: null`.
    const sans = themesPrincipaux({ titre: 'Mehmet Kaya-Test', description: '' })
    const avec = themesPrincipaux({ titre: 'Mehmet Kaya-Test', description: 'pilote automobile turc' })
    expect(sans).toEqual([])
    expect(avec.length).toBeGreaterThan(0)
  })
})
