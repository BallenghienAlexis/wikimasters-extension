// Résumés des cartes lus sur le site (Alexis, 2026-12-02) : mise en forme, choix des cartes, exécutant, contrat réseau.
// Données fictives (titres, identifiants et résumés inventés).
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Action, ResultatAction } from '../../src/lib/actions'
import { TABLE_CONTRAT } from '../../src/lib/contrat'
import { MAX_DESCRIPTION_RESUME, MAX_MARQUES_RESUMES, REDEMANDE_APRES_ECHEC_MS, REDEMANDE_SANS_RESUME_MS, appliquerResumes, cartesAResumer, descriptionDepuisResume, marquerResumesRecus, validerEtatResumes, validerMarquesResumes } from '../../src/lib/resumesSite'
import { validerOrdre, validerResultat } from '../../src/lib/messages'
import { creerEmetteur } from '../../src/lib/reseau'
import { MAX_ECHECS_RESUMES, MAX_RESUMES_PAR_PASSE, PAUSE_RESUMES_MS, lireResumes } from '../../src/app/chargeurResumes'
import { meilleureDescription, meilleurResume, VERSION_SCHEMA } from '../../src/lib/collection'
import { appliquerImport, creerSauvegarde, lireSauvegarde, serialiserSauvegarde, type Donnees } from '../../src/lib/sauvegarde'
import { preferencesParDefaut } from '../../src/lib/tri'
import { aThemesIA, definirThemesIA, sansThemeAvantResume, sansThemeLocal, themesDeCarte, themesPrincipaux } from '../../src/lib/themes'
import { cacheIAVide, cartesAClasser } from '../../src/lib/classificationIA'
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
  it('garde le descripteur court du site en tête du résumé, sauf s’il y figure déjà', () => {
    expect(descriptionDepuisResume('Alpha est un groupe de rock.', 'groupe de metalcore français.')).toBe('groupe de metalcore français. Alpha est un groupe de rock.')
    expect(descriptionDepuisResume('Alpha est un Pilote automobile turc né en 1990.', 'pilote automobile turc')).toBe('Alpha est un Pilote automobile turc né en 1990.')
    expect(descriptionDepuisResume('', 'pilote automobile turc')).toBe('')
    expect(descriptionDepuisResume('   ', 'pilote automobile turc')).toBe('')
  })
  it('valide les marques et l’état stockés (entrées illisibles écartées, les plus récentes gardées)', () => {
    expect(validerMarquesResumes({ 'a|b': 5, 'c|d': 'x', 'e|f': -1, '': 3 })).toEqual({ 'a|b': 5 })
    expect(validerMarquesResumes([1, 2])).toEqual({})
    const beaucoup = Object.fromEntries(Array.from({ length: MAX_MARQUES_RESUMES + 2 }, (_, i) => [`c|${i}`, i + 1]))
    const gardees = validerMarquesResumes(beaucoup)
    expect(Object.keys(gardees)).toHaveLength(MAX_MARQUES_RESUMES)
    expect(gardees['c|0']).toBeUndefined()
    expect(gardees[`c|${MAX_MARQUES_RESUMES + 1}`]).toBe(MAX_MARQUES_RESUMES + 2)
    expect(validerEtatResumes({ marques: { 'a|b': 5 }, pauseJusqua: 99 })).toEqual({ marques: { 'a|b': 5 }, pauseJusqua: 99 })
    expect(validerEtatResumes({ marques: 'x', pauseJusqua: -4 })).toEqual({ marques: {}, pauseJusqua: 0 })
    expect(validerEtatResumes(null)).toEqual({ marques: {}, pauseJusqua: 0 })
  })
  it('fusion de deux descriptions : la plus longue l’emporte, dans les deux sens (deux PC convergent)', () => {
    const courte = 'pilote automobile turc'
    const longue = 'pilote automobile turc. Alpha est un pilote automobile né en 1990.'
    expect(meilleureDescription(longue, courte)).toBe(longue)
    expect(meilleureDescription(courte, longue)).toBe(longue)
    expect(meilleureDescription(longue, '')).toBe(longue)
    expect(meilleureDescription('', courte)).toBe(courte)
    expect(meilleureDescription(courte, undefined)).toBe(courte)
  })
})

describe('résumés : choix des cartes', () => {
  const vendue = { ...carte('commune|Echo'), idsSite: null, quantite: 0 } as unknown as Carte
  const lueSans = { ...carte('commune|Foxtrot'), resume: '' } as Carte
  const lueAvec = { ...carte('commune|Golf'), resume: 'Golf est un film. '.repeat(10) } as Carte
  const cartes = [carte('commune|Alpha'), carte('commune|Bravo'), carte('commune|Charlie'), carte('commune|Delta'), vendue, lueSans, lueAvec]
  const ids = { 'commune|Alpha': ID1, 'commune|Bravo': ID2, 'commune|Charlie': ID1, 'commune|Delta': 'pas-un-uuid', 'commune|Echo': ID2, 'commune|Foxtrot': ID1, 'commune|Golf': ID2 }
  it('seulement les cartes éligibles (sans thème après Wikipédia), possédées, reliées, jamais lues ou lues sans résumé depuis 30 jours', () => {
    const eligibles = (c: Carte) => c.titre !== 'Charlie'
    expect(cartesAResumer(cartes, ids, {}, 1000, eligibles).map((c) => c.titre)).toEqual(['Alpha', 'Bravo', 'Foxtrot'])
    const marques = { 'commune|Foxtrot': 1000 }
    expect(cartesAResumer(cartes, ids, marques, 2000, eligibles).map((c) => c.titre)).toEqual(['Alpha', 'Bravo'])
    expect(cartesAResumer(cartes, ids, marques, 1000 + REDEMANDE_SANS_RESUME_MS + 1, eligibles).map((c) => c.titre)).toEqual(['Alpha', 'Bravo', 'Foxtrot'])
  })
  it('range le résumé à part (jamais dans la description), note une carte lue sans résumé, garde le plus long', () => {
    const col = { cartes: [carte('commune|Alpha', 'film japonais'), { ...carte('commune|Bravo'), resume: 'Un résumé déjà bien plus long que celui reçu.' } as Carte] }
    const suivante = appliquerResumes(col, { 'commune|Alpha': 'Alpha est un  film\nd’animation.', 'commune|Bravo': 'Court.' })
    expect(suivante.cartes[0]).toMatchObject({ description: 'film japonais', resume: 'Alpha est un film d’animation.' })
    expect(suivante.cartes[1]!.resume).toBe('Un résumé déjà bien plus long que celui reçu.')
    expect(appliquerResumes(col, { 'commune|Bravo': 'Court.' })).toBe(col)
    expect(appliquerResumes({ cartes: [carte('commune|Alpha')] }, { 'commune|Alpha': '' }).cartes[0]!.resume).toBe('')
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
  const long = (debut: string) => `${debut} ${'Une phrase de plus pour dépasser le seuil des descriptions courtes. '.repeat(2)}`
  it('lit chaque carte une fois, ne marque que les cartes sans résumé utile, écrit le texte', async () => {
    const t = deps([ok(long('Alpha est un film.')), ok(''), ok('Charlie est un groupe.')])
    const issue = await lireResumes(liste, t.d)
    expect(issue).toEqual({ issue: 'terminee', lues: 2 })
    // Même vide, le résultat est écrit : la carte est notée « lue » (`resume: ''`).
    expect(t.ecrits).toEqual([{ 'commune|Alpha': long('Alpha est un film.'), 'commune|Bravo': '', 'commune|Charlie': 'Charlie est un groupe.' }])
    // Alpha a un résumé long : sa description le prouve, pas de marque (une écriture perdue sera relue).
    expect(Object.keys(t.marques())).toEqual(['commune|Bravo', 'commune|Charlie'])
    expect(t.transport.mock.calls[0]![0]).toEqual({ type: 'lecture', idCarte: 'commune|Alpha', cible: 'resume', idCarteSite: ID1 })
  })
  it('401 et 429 : pause de 30 min ; 403 : suspendue (et partagée) ; jeton absent : reprise plus tard ; ce qui est lu est gardé', async () => {
    for (const code of [401, 429]) {
      const t = deps([ok('Alpha est un film.'), { classe: 'echec', codeHttp: code, cause: 'action non disponible' }])
      const issue = await lireResumes(liste, t.d)
      expect(issue).toMatchObject({ issue: 'interrompue', lues: 1, reprendreApres: 5000 + PAUSE_RESUMES_MS, pauseSite: true })
      expect(t.ecrits).toHaveLength(1)
      expect(t.transport).toHaveBeenCalledTimes(2)
    }
    const t403 = deps([{ classe: 'echec', codeHttp: 403, cause: 'action non disponible' }])
    expect(await lireResumes(liste, t403.d)).toMatchObject({ issue: 'interrompue', reprendreApres: null, pauseSite: true })
    const tJeton = deps([{ classe: 'arret', codeHttp: null, cause: 'jeton-absent' }])
    expect(await lireResumes(liste, tJeton.d)).toMatchObject({ issue: 'interrompue' })
  })
  it('échecs ordinaires : la carte est sautée et marquée pour le lendemain, 3 de suite arrêtent la passe', async () => {
    const mauvais: ResultatAction = { classe: 'inconnu', codeHttp: 500, cause: 'réponse hors contrat' }
    const t = deps([mauvais, ok('Bravo est un film.'), mauvais])
    expect((await lireResumes(liste, t.d)).issue).toBe('terminee')
    // Alpha et Charlie ont échoué : marqués, ils ne bloquent plus la tête de liste à la passe suivante.
    expect(t.marques()).toEqual({ 'commune|Alpha': 5000, 'commune|Bravo': 5000, 'commune|Charlie': 5000 })
    const t3 = deps(Array.from({ length: MAX_ECHECS_RESUMES }, () => mauvais))
    expect((await lireResumes([...liste, ...liste], t3.d)).issue).toBe('interrompue')
    expect(t3.transport).toHaveBeenCalledTimes(MAX_ECHECS_RESUMES)
  })
  it('au plus 100 cartes par passe, puis la main est rendue', async () => {
    const beaucoup = Array.from({ length: MAX_RESUMES_PAR_PASSE + 5 }, (_, i) => ({ id: `commune|C${i}`, titre: `C${i}`, idCarteSite: ID1 }))
    const t = deps(beaucoup.map(() => ok('')))
    expect((await lireResumes(beaucoup, t.d)).issue).toBe('terminee')
    expect(t.transport).toHaveBeenCalledTimes(MAX_RESUMES_PAR_PASSE)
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

describe('résumés : échecs et résumés reçus d’ailleurs', () => {
  const JOUR = 24 * 3_600_000
  const maintenant = 100 * JOUR
  it('une carte jamais lue qui a échoué est retentée le lendemain ; une carte déjà lue garde aussi un jour', async () => {
    const jamais = carte('commune|Alpha')
    const dejaLue = { ...carte('commune|Bravo'), resume: '' } as Carte
    const ids = { 'commune|Alpha': ID1, 'commune|Bravo': ID2 }
    const tous = () => true
    // Liste : la carte déjà lue porte `dejaLu`.
    expect(cartesAResumer([jamais, dejaLue], ids, {}, maintenant, tous)).toEqual([
      { id: 'commune|Alpha', titre: 'Alpha', idCarteSite: ID1 },
      { id: 'commune|Bravo', titre: 'Bravo', idCarteSite: ID2, dejaLu: true },
    ])
    let marques: Record<string, number> = {}
    const mauvais: ResultatAction = { classe: 'inconnu', codeHttp: 500, cause: 'réponse hors contrat' }
    await lireResumes(cartesAResumer([jamais, dejaLue], ids, {}, maintenant, tous), {
      transport: async () => mauvais, avecVerrou: (f) => f(), now: () => maintenant, peutLire: async () => true,
      chargerMarques: async () => ({}), enregistrerMarques: async (m) => { marques = m }, appliquer: async () => undefined,
    })
    expect(cartesAResumer([jamais, dejaLue], ids, marques, maintenant + JOUR - 1, tous)).toEqual([])
    expect(cartesAResumer([jamais, dejaLue], ids, marques, maintenant + JOUR, tous).map((c) => c.titre)).toEqual(['Alpha', 'Bravo'])
    expect(REDEMANDE_APRES_ECHEC_MS).toBe(JOUR)
  })
  it('un résumé court reçu d’un autre PC est marqué ici, donc pas relu ; rien à faire sinon', () => {
    const recue = { ...carte('commune|Alpha'), resume: '' } as Carte
    const longue = { ...carte('commune|Bravo'), resume: 'Bravo est un film. '.repeat(10) } as Carte
    const vendue = { ...carte('commune|Charlie'), resume: '', idsSite: null, quantite: 0 } as unknown as Carte
    const marques = marquerResumesRecus([recue, longue, vendue, carte('commune|Delta')], {}, maintenant)
    expect(marques).toEqual({ 'commune|Alpha': maintenant })
    expect(cartesAResumer([recue], { 'commune|Alpha': ID1 }, marques!, maintenant + JOUR, () => true)).toEqual([])
    expect(marquerResumesRecus([recue], { 'commune|Alpha': 1 }, maintenant)).toBeNull()
  })
})

describe('résumés : apport sur les thèmes (dirigeant fictif, introduction de forme Wikipédia)', () => {
  const resume = 'Ardo Velkan-Test est un homme d’État velkanien, actuel dirigeant suprême de la République de Velkanie, où il occupe les postes de président, puis de secrétaire général du Parti du peuple velkanien, de commandant suprême de l’Armée populaire. Il dirige un régime autoritaire et dictatorial. Il rencontre le président de la Morvanie voisine, puis le président d’Ostrelie lors d’un sommet. Il menace de guerre ses voisins et fait procéder à des tests de missiles balistiques.'
  it('le titre seul ne donne rien ; avec le résumé, des thèmes de politique et de pays apparaissent', () => {
    const sans = themesPrincipaux({ titre: 'Ardo Velkan-Test', description: '' })
    const avec = themesPrincipaux({ titre: 'Ardo Velkan-Test', description: descriptionDepuisResume(resume) })
    // Mesure du 2026-12-02 : sans résumé [], avec résumé ['politique'].
    expect(sans).toEqual([])
    expect(avec).toContain('politique')
    // Même résultat par le champ `resume`, utilisé en repli par le moteur de thèmes.
    expect(themesPrincipaux({ titre: 'Ardo Velkan-Test', description: '', resume: descriptionDepuisResume(resume) })).toEqual(avec)
  })
  it('repli seulement : une carte déjà classée par sa catégorie garde ses thèmes, le résumé n’y ajoute rien', () => {
    const parCategorie = themesPrincipaux({ titre: 'Mehmet Kaya-Test', description: 'pilote automobile turc' })
    expect(parCategorie.length).toBeGreaterThan(0)
    expect(themesPrincipaux({ titre: 'Mehmet Kaya-Test', description: 'pilote automobile turc', resume: descriptionDepuisResume(resume) })).toEqual(parCategorie)
  })
  describe('l’IA passe avant le résumé', () => {
    afterEach(() => definirThemesIA(new Map(), new Set()))
    const c = { titre: 'Ardo Velkan-Test', description: '', resume: descriptionDepuisResume(resume) }
    it('un classement déjà donné par l’IA n’est jamais remplacé par le résumé', () => {
      definirThemesIA(new Map([['Ardo Velkan-Test', ['cinema']]]), new Set(['Ardo Velkan-Test']))
      expect(themesPrincipaux(c)).toEqual(['cinema'])
      expect(themesDeCarte(c)).toContain('cinema')
      expect(themesDeCarte(c)).not.toContain('politique')
      // La lecture de fond ne demande pas le résumé d'une carte classée par l'IA.
      expect(aThemesIA('Ardo Velkan-Test')).toBe(true)
    })
    it('une carte passée par l’IA sans thème (liste vide) est classée par son résumé', () => {
      definirThemesIA(new Map([['Ardo Velkan-Test', []]]), new Set(['Ardo Velkan-Test']))
      expect(aThemesIA('Ardo Velkan-Test')).toBe(false)
      expect(themesPrincipaux(c)).toContain('politique')
      expect(themesDeCarte(c)).toContain('politique')
    })
    it('classée par son résumé, la carte n’est plus « sans thème » pour l’IA, mais reste à lire par Wikipédia', () => {
      expect(sansThemeLocal(c)).toBe(false)
      expect(sansThemeAvantResume(c)).toBe(true)
    })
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

describe('résumé : sauvegarde et synchro entre PC', () => {
  const avec = (id: string, extra: Partial<Carte>): Carte => ({ id, titre: id.split('|')[1]!, rarete: 'commune', description: '', quantite: 1, url: null, favori: false, idsSite: ['x'], etiquettesSite: [], prixCible: null, note: '', ami: null, valeurMarchande: null, ...extra })
  const donnees = (cartes: Carte[]): Donnees => ({ collection: { version: VERSION_SCHEMA, cartes }, preferences: preferencesParDefaut(), syncAuto: true, ventes: [] })
  it('voyage avec la carte et la fusion garde le plus long, dans les deux sens', () => {
    const long = 'Alpha est un groupe français de metalcore formé en 2013.'
    const fichier = lireSauvegarde(serialiserSauvegarde(creerSauvegarde(donnees([avec('commune|Alpha', { resume: long }), avec('commune|Bravo', { resume: '' })]), new Date(0))))
    if (!fichier.ok) throw new Error(fichier.erreur)
    expect(fichier.sauvegarde.cartes.map((c) => c.resume)).toEqual([long, ''])
    const ici = donnees([avec('commune|Alpha', {}), avec('commune|Bravo', { resume: 'Bravo est un film.' })])
    const r = appliquerImport(ici, fichier.sauvegarde, 'remplacer')
    if (!r.ok) throw new Error(r.erreur)
    expect(r.donnees.collection.cartes.map((c) => c.resume)).toEqual([long, 'Bravo est un film.'])
    expect(meilleurResume(undefined, '')).toBe('')
    expect(meilleurResume('', undefined)).toBe('')
    expect(meilleurResume(undefined, undefined)).toBeUndefined()
  })
})

describe('résumé : export vers une IA', () => {
  it('la description envoyée est le descripteur du site complété du début du résumé', () => {
    const c = { ...carte('commune|Alpha', 'film japonais'), resume: 'Alpha est un film d’animation de 1988.' } as Carte
    expect(cartesAClasser([c, carte('commune|Bravo', 'roman')], cacheIAVide(), () => true)).toEqual([
      { titre: 'Alpha', description: 'film japonais. Alpha est un film d’animation de 1988.' },
      { titre: 'Bravo', description: 'roman' },
    ])
  })
})
