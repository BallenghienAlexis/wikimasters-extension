import { afterEach, describe, expect, it } from 'vitest'
import { TYPES_ACTION, type TypeAction, type TypesDisponibles } from '../../src/lib/actions'
import { appliquerImport, cacheIAVide, exporterEnFichiers, lireImportThemes, marquerExportes, titresPassesIA, validerCacheIA } from '../../src/lib/classificationIA'
import { collectionVide, type Carte } from '../../src/lib/collection'
import { construireLot } from '../../src/lib/lot'
import { reverifierAction } from '../../src/lib/revision'
import { registreVide } from '../../src/lib/registre'
import { estProposable, estProposablePourDefausse, verdictCarte, versSelection } from '../../src/lib/selectionLot'
import { definirSignauxWikipedia, definirThemesIA, definirTitresLusWikipedia, epuiseeDeThemes } from '../../src/lib/themes'
import { preferencesParDefaut } from '../../src/lib/tri'
import { cacheVide, ajouterEntree, titresLusParWikipedia } from '../../src/lib/wikipedia'

const TOUS: TypesDisponibles = new Set<TypeAction>(TYPES_ACTION)
// `resume: ''` : le résumé du site a été demandé (le site n'en a pas), étape exigée avant toute carte épuisée (2026-12-02).
const carte = (id: string, extra: Partial<Carte> = {}): Carte => ({
  id, titre: 'Zqxv Wplk', description: '', resume: '', rarete: 'commune', quantite: 1, url: null, favori: false,
  idsSite: [`ex-${id}-1`], etiquettesSite: [], prixCible: null, note: '', ami: null, valeurMarchande: 2, ...extra,
})
const prefs = preferencesParDefaut()
const sans = new Set<string>()

afterEach(() => {
  definirThemesIA(new Map())
  definirTitresLusWikipedia(new Set())
  definirSignauxWikipedia(new Map())
})

const epuiser = (titre = 'Zqxv Wplk'): void => {
  definirTitresLusWikipedia(new Set([titre]))
  definirThemesIA(new Map(), new Set([titre]))
}

describe('revérification d’une carte épuisée', () => {
  const cfg = { maxVentesSimultanees: 5, longueurMaxEtiquette: 50, nomsExistants: [] }
  const defausse = (id: string) => ({ type: 'defausse', idCarte: id, idExemplaire: `ex-${id}-1` }) as const
  const enchere = (id: string) => ({ type: 'enchere', idCarte: id, idExemplaire: `ex-${id}-1`, prix: 1 }) as const
  it('épuisée sous le plafond : défausse acceptée ; au-dessus : passée ; non épuisée : passée', () => {
    const coll = { ...collectionVide(), cartes: [carte('a'), carte('b', { valeurMarchande: 80 })] }
    expect(reverifierAction(defausse('a'), coll, registreVide(), cfg)).toBe('passee')
    epuiser()
    expect(reverifierAction(defausse('a'), coll, registreVide(), cfg)).toBe('ok')
    expect(reverifierAction(defausse('b'), coll, registreVide(), cfg)).toBe('passee')
    expect(reverifierAction(enchere('b'), coll, registreVide(), cfg)).toBe('ok')
  })
})

describe('carte épuisée : toutes les étapes de thèmes faites (2026-12-02)', () => {
  it('sans passage par l’IA ou sans lecture Wikipédia à jour, la carte reste à classer', () => {
    expect(epuiseeDeThemes(carte('a'))).toBe(false)
    definirTitresLusWikipedia(new Set(['Zqxv Wplk']))
    expect(epuiseeDeThemes(carte('a'))).toBe(false)
    definirTitresLusWikipedia(new Set())
    definirThemesIA(new Map(), new Set(['Zqxv Wplk']))
    expect(epuiseeDeThemes(carte('a'))).toBe(false)
    const v = verdictCarte(carte('a'), prefs, sans)
    expect(v).toMatchObject({ action: 'garder', code: 'a-classer' })
  })

  it('tant que le résumé du site n’a pas été demandé, la carte n’est jamais épuisée', () => {
    epuiser()
    const jamaisLue = carte('a')
    delete jamaisLue.resume
    expect(epuiseeDeThemes(jamaisLue)).toBe(false)
    expect(verdictCarte(jamaisLue, prefs, sans)).toMatchObject({ action: 'garder', code: 'a-classer' })
    expect(epuiseeDeThemes(carte('a'))).toBe(true)
  })

  it('un résumé du site qui donne un thème empêche la défausse', () => {
    epuiser()
    expect(epuiseeDeThemes(carte('a', { resume: 'Zqxv Wplk est un groupe français de metalcore.' }))).toBe(false)
  })

  it('après Wikipédia et l’IA, sans thème : défausse proposée sous le plafond', () => {
    epuiser()
    expect(epuiseeDeThemes(carte('a'))).toBe(true)
    expect(verdictCarte(carte('a'), prefs, sans)).toMatchObject({ action: 'defausser', code: 'defausse-sans-theme' })
    expect(estProposable(carte('a'))).toBe(false)
    expect(estProposablePourDefausse(carte('a'))).toBe(true)
  })

  it('un thème trouvé par l’IA empêche la défausse', () => {
    definirTitresLusWikipedia(new Set(['Zqxv Wplk']))
    definirThemesIA(new Map([['Zqxv Wplk', ['moto']]]), new Set(['Zqxv Wplk']))
    expect(epuiseeDeThemes(carte('a'))).toBe(false)
    expect(verdictCarte(carte('a'), prefs, sans).code).not.toBe('defausse-sans-theme')
  })

  it('garde les règles de valeur : prix inconnu, ami, favori ; au-dessus du plafond, à vendre', () => {
    epuiser()
    expect(verdictCarte(carte('a', { valeurMarchande: null }), prefs, sans)).toMatchObject({ action: 'garder', code: 'valeur-inconnue' })
    expect(verdictCarte(carte('a', { valeurMarchande: null }), prefs, new Set(['a']))).toMatchObject({ action: 'defausser', code: 'defausse-sans-theme' })
    expect(verdictCarte(carte('a', { valeurMarchande: 80 }), prefs, sans)).toMatchObject({ action: 'vendre', code: 'enchere' })
    expect(verdictCarte(carte('a', { ami: 'Quentin' }), prefs, sans)).toMatchObject({ action: 'garder', code: 'ami' })
    expect(verdictCarte(carte('a', { favori: true }), prefs, sans)).toMatchObject({ action: 'garder', code: 'favori' })
    expect(verdictCarte(carte('a', { idsSite: null }), prefs, sans).code).toBe('non-reliee')
  })

  it('le lot défausse ou met en vente une carte épuisée', () => {
    epuiser()
    const cfg = { maxVentesSimultanees: 5, longueurMaxEtiquette: 50, nomsExistants: [], lienCardId: true }
    const c = [carte('a')]
    const defausse = construireLot({ ...collectionVide(), cartes: c }, registreVide(), { ...cfg, selection: { vendre: [], defausser: { a: 1 } } }, TOUS)
    expect(defausse.actions.filter((x) => x.type === 'defausse')).toHaveLength(1)
    const vente = construireLot({ ...collectionVide(), cartes: c }, registreVide(), { ...cfg, selection: { vendre: ['a'], defausser: {} } }, TOUS)
    expect(vente.actions.filter((x) => x.type === 'enchere').length + vente.ecartees.length).toBeGreaterThan(0)
    expect(vente.ecartees.some((e) => e.raison === 'a-classer')).toBe(false)
    expect(versSelection(c, new Map([['a', { choix: 'vendre', exemplaires: 1 }]]))).toEqual({ vendre: ['a'], defausser: {} })
    expect(versSelection(c, new Map([['a', { choix: 'defausser', exemplaires: 1 }]]))).toEqual({ vendre: [], defausser: { a: 1 } })
  })

  it('une carte non épuisée n’est pas défaussée par le lot', () => {
    const cfg = { maxVentesSimultanees: 5, longueurMaxEtiquette: 50, nomsExistants: [], lienCardId: true }
    const l = construireLot({ ...collectionVide(), cartes: [carte('a')] }, registreVide(), { ...cfg, selection: { vendre: [], defausser: { a: 1 } } }, TOUS)
    expect(l.actions.filter((x) => x.type === 'defausse')).toHaveLength(0)
  })
})

describe('état « passé par l’export IA »', () => {
  const cartes = [{ titre: 'A', description: '' }, { titre: 'B', description: '' }, { titre: 'C', description: '' }, { titre: 'D', description: '' }]
  const reponse = '{"A":["moto"],"B":["moto"]}'
  const tous = new Set(['A', 'B', 'C', 'D'])

  it('un export note ses titres ; l’import note ceux que l’IA a omis', () => {
    const exporte = marquerExportes(cacheIAVide(), exporterEnFichiers(cartes, 4), 'm')
    expect(Object.keys(exporte.exportes ?? {}).sort()).toEqual(['A', 'B', 'C', 'D'])
    const lu = lireImportThemes(reponse, tous)
    if (lu.type !== 'ok') throw new Error('import invalide')
    expect(lu.tronque).toBe(false)
    const apres = appliquerImport(exporte, lu.resultats, lu.tronque)
    expect(apres.entrees).toEqual({ A: ['moto'], B: ['moto'], C: [], D: [] })
    expect(apres.exportes).toBeUndefined()
    expect([...titresPassesIA(apres)].sort()).toEqual(['A', 'B', 'C', 'D'])
  })

  it('un fichier jamais répondu n’est pas noté', () => {
    const exporte = marquerExportes(cacheIAVide(), exporterEnFichiers(cartes, 2), 'm') // [A,B] et [C,D]
    const lu = lireImportThemes(reponse, tous)
    if (lu.type !== 'ok') throw new Error('import invalide')
    const apres = appliquerImport(exporte, lu.resultats, lu.tronque)
    expect(apres.entrees).toEqual({ A: ['moto'], B: ['moto'] })
    expect(apres.exportes).toEqual({ C: 'm-2', D: 'm-2' })
  })

  it('une réponse coupée ne note aucune carte omise', () => {
    const exporte = marquerExportes(cacheIAVide(), exporterEnFichiers(cartes, 4), 'm')
    const lu = lireImportThemes('{"A":["moto"],"B":["moto"]} {"C":["mo', tous)
    if (lu.type !== 'ok') throw new Error('import invalide')
    expect(lu.tronque).toBe(true)
    expect(appliquerImport(exporte, lu.resultats, lu.tronque).entrees).toEqual({ A: ['moto'], B: ['moto'] })
  })

  it('une entrée rejetée (thème hors catalogue) ne fait noter aucune carte omise', () => {
    const exporte = marquerExportes(cacheIAVide(), exporterEnFichiers(cartes, 4), 'm')
    const lu = lireImportThemes('{"A":["moto"],"B":["moto"],"C":["theme-inexistant"]}', tous)
    if (lu.type !== 'ok') throw new Error('import invalide')
    expect(lu.tronque).toBe(true)
    const apres = appliquerImport(exporte, lu.resultats, lu.tronque)
    expect(apres.entrees).toEqual({ A: ['moto'], B: ['moto'] })
  })

  it('une réponse qui couvre moins de la moitié du fichier ne note rien', () => {
    const exporte = marquerExportes(cacheIAVide(), exporterEnFichiers(cartes, 4), 'm')
    const lu = lireImportThemes('{"A":["moto"]}', tous)
    if (lu.type !== 'ok') throw new Error('import invalide')
    expect(appliquerImport(exporte, lu.resultats, lu.tronque).entrees).toEqual({ A: ['moto'] })
  })

  it('le cache valide garde les exports en attente', () => {
    const c = marquerExportes(cacheIAVide(), exporterEnFichiers(cartes, 4), 'm')
    expect(validerCacheIA(JSON.parse(JSON.stringify(c)))?.exportes).toEqual({ A: 'm-1', B: 'm-1', C: 'm-1', D: 'm-1' })
    expect(validerCacheIA({ version: 1, modele: 'x', entrees: {}, exportes: { A: 3 } })?.exportes).toBeUndefined()
  })
})

describe('lecture Wikipédia à jour', () => {
  it('seules les entrées complètes comptent', () => {
    const c = ajouterEntree(cacheVide(), 'Zqxv Wplk', [], 1000, true, { fortes: [], faibles: [], genre: 'autre' })
    expect(titresLusParWikipedia(c).has('Zqxv Wplk')).toBe(true)
    expect(titresLusParWikipedia(cacheVide()).size).toBe(0)
  })
})

describe('relance automatique', () => {
  it('peut choisir une carte épuisée au-dessus du plafond, jamais une non épuisée', async () => {
    const { choisirProchaineEnchere } = await import('../../src/lib/relanceVentes')
    const entree = (cartes: Carte[]) => ({
      collection: { ...collectionVide(), cartes }, preferences: prefs, enCours: 0, max: 5,
      exemplairesEnVente: new Set<string>(), exemplairesEcartes: new Set<string>(),
    })
    const c = carte('a', { valeurMarchande: 80, prixCible: 10 })
    expect(choisirProchaineEnchere(entree([c]))).toBeNull()
    epuiser()
    expect(choisirProchaineEnchere(entree([c]))?.action.idCarte).toBe('a')
    expect(choisirProchaineEnchere(entree([carte('b', { valeurMarchande: 2 })]))).toBeNull()
  })
})
