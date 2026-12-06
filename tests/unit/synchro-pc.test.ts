import { describe, expect, it } from 'vitest';
import { appliquerEdition, type Carte } from '../../src/lib/collection';
import type { Donnees } from '../../src/lib/sauvegarde';
import { cacheVide } from '../../src/lib/wikipedia';
import { cacheIAVide } from '../../src/lib/classificationIA';
import { etatApprisVide } from '../../src/lib/themesAppris';
import { etatInitial } from '../../src/lib/ordonnanceur';
import type { DonneesSynchro } from '../../src/lib/sauvegardeSynchro';
import { dateEtatIci, sourceParDefaut, sourcesDisponibles, aDesSaisies, empreinte, empreinteEdition, fusionnerFichiersPc, genererNomPc, instantane, nomFichierPc, nomPcDeFichier, nomPcValide, suivreDerniereSaisie } from '../../src/lib/synchroPc';

const carte = (id: string, plus: Partial<Carte> = {}): Carte => ({
  id, titre: `Carte ${id}`, rarete: null, description: '', quantite: 1, url: null, favori: false,
  idsSite: ['secret-id'], etiquettesSite: [], prixCible: null, note: '', ami: null, valeurMarchande: null, ...plus,
});
const donnees = (cartes: Carte[]): Donnees => ({
  collection: { version: 4, cartes },
  preferences: { version: 2, mesThemes: [], amis: [] },
  syncAuto: true,
  ventes: [],
});
const T1 = new Date('2026-01-01T10:00:00Z');
const T2 = new Date('2026-01-01T11:00:00Z');
const T3 = new Date('2026-01-01T12:00:00Z');

describe('noms de fichiers', () => {
  it('reconnaît seulement wm-sync-<pc>.json (ni temporaire ni copie de conflit)', () => {
    expect(nomFichierPc('pc-bureau')).toBe('wm-sync-pc-bureau.json');
    expect(nomPcDeFichier('wm-sync-pc-bureau.json')).toBe('pc-bureau');
    expect(nomPcDeFichier('wm-sync-pc-bureau.json.crswap')).toBeNull();
    expect(nomPcDeFichier('wm-sync-pc-bureau (1).json')).toBeNull();
    expect(nomPcDeFichier('wm-sauvegarde-2026-01-02.json')).toBeNull();
  });
  it('génère un nom valide', () => {
    expect(nomPcValide(genererNomPc())).toBe(true);
    expect(nomPcValide('Bureau Alexis')).toBe(false);
  });
});

describe('instantané', () => {
  it('ne contient aucun secret ni identifiant du site (SC-003)', () => {
    const texte = instantane(donnees([carte('a', { note: 'n' })]), T1);
    expect(texte).not.toContain('secret-id');
    expect(texte).not.toMatch(/token|cookie|jwt|apikey|authorization/i);
  });
  it('a la même empreinte à la date près', () => {
    const d = donnees([carte('a')]);
    expect(empreinte(instantane(d, T1))).toBe(empreinte(instantane(d, T2)));
  });
});

describe('fusion des fichiers des autres PC', () => {
  it('le fichier plus récent que mon dernier envoi gagne sur une carte en conflit (SC-001)', () => {
    const locales = donnees([carte('a', { note: 'ici' })]);
    const autre = instantane(donnees([carte('a', { note: 'là-bas' })]), T3);
    const r = fusionnerFichiersPc(locales, [{ nom: 'pc-autre', texte: autre }], 'pc-moi', {}, T2.toISOString());
    expect(r.donnees.collection.cartes[0]!.note).toBe('là-bas');
    expect(r.fusionnes).toEqual(['pc-autre']);
    expect(r.changements).toBe(true);
  });
  it('un fichier plus ancien laisse l’édition locale et n’ajoute aucune carte (SC-002)', () => {
    const locales = donnees([carte('a', { note: 'ici' })]);
    const autre = instantane(donnees([carte('a', { note: 'là-bas' }), carte('b')]), T1);
    const r = fusionnerFichiersPc(locales, [{ nom: 'pc-autre', texte: autre }], 'pc-moi', {}, T2.toISOString());
    expect(r.donnees.collection.cartes.find((c) => c.id === 'a')!.note).toBe('ici');
    expect(r.donnees.collection.cartes.map((c) => c.id)).toEqual(['a']);
  });
  it('un PC sans modification locale connue (neuf) prend la valeur de l’autre PC', () => {
    const locales = donnees([carte('a', { note: 'périmée' })]);
    const autre = instantane(donnees([carte('a', { note: 'récente' })]), T1);
    const r = fusionnerFichiersPc(locales, [{ nom: 'pc-autre', texte: autre }], 'pc-moi', {}, null);
    expect(r.donnees.collection.cartes[0]!.note).toBe('récente');
  });
  it('aller-retour : la note changée sur A arrive sur B et ne revient pas en arrière sur A', () => {
    const a1 = donnees([carte('x', { note: 'new' })]);
    const fichierA = instantane(a1, T2); // A a modifié à T1 et écrit à T2
    const b = donnees([carte('x', { note: 'old' })]);
    const surB = fusionnerFichiersPc(b, [{ nom: 'pc-a', texte: fichierA }], 'pc-b', {}, T1.toISOString()); // B n'a rien modifié depuis T1
    expect(surB.donnees.collection.cartes[0]!.note).toBe('new');
    const fichierB = instantane(surB.donnees, T3);
    const surA = fusionnerFichiersPc(a1, [{ nom: 'pc-b', texte: fichierB }], 'pc-a', {}, T1.toISOString()); // A a modifié à T1, B écrit à T3
    expect(surA.donnees.collection.cartes[0]!.note).toBe('new');
  });
  it('un PC qui réécrit son fichier sans rien saisir ne fait pas perdre la saisie de l’autre', () => {
    const a = donnees([carte('x', { note: 'new' })]); // A a saisi à T1
    const fichierB = instantane(donnees([carte('x', { note: 'old' })]), T2, T1.toISOString().replace('10:00', '09:00')); // B réécrit à T2, sa dernière saisie date d'avant
    const surA = fusionnerFichiersPc(a, [{ nom: 'pc-b', texte: fichierB }], 'pc-a', {}, T1.toISOString());
    expect(surA.donnees.collection.cartes[0]!.note).toBe('new');
  });
  it('un PC dont la saisie est plus récente l’emporte, quelle que soit la date d’écriture', () => {
    const surA = fusionnerFichiersPc(donnees([carte('x', { note: 'old' })]), [{ nom: 'pc-b', texte: instantane(donnees([carte('x', { note: 'new' })]), T2, T2.toISOString()) }], 'pc-a', {}, T1.toISOString());
    expect(surA.donnees.collection.cartes[0]!.note).toBe('new');
  });
  it('détecte les saisies existantes', () => {
    expect(aDesSaisies(donnees([carte('a')]))).toBe(false);
    expect(aDesSaisies(donnees([carte('a', { note: 'n' })]))).toBe(true);
  });
  it('empreinte d’édition : insensible aux relevés du site, sensible à une note', () => {
    const base = donnees([carte('a')]);
    expect(empreinteEdition(donnees([carte('a', { valeurMarchande: 9, quantite: 3 })]))).toBe(empreinteEdition(base));
    expect(empreinteEdition(donnees([carte('a', { note: 'n' })]))).not.toBe(empreinteEdition(base));
  });
  it('ignore mon propre fichier, un fichier déjà lu, et ne change rien (idempotent)', () => {
    const locales = donnees([carte('a')]);
    const autre = instantane(donnees([carte('a', { note: 'x' })]), T3);
    const premier = fusionnerFichiersPc(locales, [{ nom: 'pc-moi', texte: autre }, { nom: 'pc-autre', texte: autre }], 'pc-moi', {}, T1.toISOString());
    expect(premier.fusionnes).toEqual(['pc-autre']);
    const second = fusionnerFichiersPc(premier.donnees, [{ nom: 'pc-autre', texte: autre }], 'pc-moi', premier.lus, T2.toISOString());
    expect(second.fusionnes).toEqual([]);
    expect(second.changements).toBe(false);
  });
  it('ignore un fichier illisible ou d’un format inconnu sans rien modifier (SC-002)', () => {
    const locales = donnees([carte('a', { note: 'ici' })]);
    const r = fusionnerFichiersPc(locales, [{ nom: 'pc-x', texte: '{ pas du json' }, { nom: 'pc-y', texte: '{"format":"autre"}' }], 'pc-moi', {}, null);
    expect(r.ignores.map((i) => i.nom)).toEqual(['pc-x', 'pc-y']);
    expect(r.donnees).toBe(locales);
    expect(r.changements).toBe(false);
  });
  it('est indépendante de l’ordre de lecture pour deux PC plus récents (SC-001)', () => {
    const locales = donnees([carte('a')]);
    const f1 = { nom: 'pc-1', texte: instantane(donnees([carte('a', { note: 'un' })]), T2) };
    const f2 = { nom: 'pc-2', texte: instantane(donnees([carte('a', { note: 'deux' })]), T3) };
    const r1 = fusionnerFichiersPc(locales, [f1, f2], 'pc-moi', {}, T1.toISOString());
    const r2 = fusionnerFichiersPc(locales, [f2, f1], 'pc-moi', {}, T1.toISOString());
    expect(r1.donnees.collection.cartes[0]!.note).toBe('deux');
    expect(r2.donnees.collection.cartes[0]!.note).toBe('deux');
  });
});

describe('défausses propagées entre PC', () => {
  const lecture = (t: number): DonneesSynchro => ({
    derniereSynchro: t, etat: { ...etatInitial(), derniereComplete: t }, wikipedia: cacheVide(), classementIA: cacheIAVide(), themesAppris: etatApprisVide(), grapheWikidata: {},
  });
  const avecLecture = (cartes: Carte[], t: number): Donnees => ({ ...donnees(cartes), synchro: lecture(t) });
  const tous = Array.from({ length: 12 }, (_, i) => `c${i}`);

  it('une carte absente d’un fichier dont la lecture du site est plus récente disparaît ici', () => {
    const locales = avecLecture(tous.map((id) => carte(id)), Date.parse('2026-01-01T09:00:00Z'));
    const autre = instantane(avecLecture(tous.filter((id) => id !== 'c3').map((id) => carte(id)), Date.parse('2026-01-01T09:30:00Z')), T3);
    const r = fusionnerFichiersPc(locales, [{ nom: 'pc-autre', texte: autre }], 'pc-moi', {}, T2.toISOString());
    expect(r.donnees.collection.cartes.map((c) => c.id)).not.toContain('c3');
    expect(r.donnees.collection.cartes).toHaveLength(11);
  });
  it('une carte avec saisie locale reste, déliée du site', () => {
    const locales = avecLecture(tous.map((id) => carte(id, id === 'c3' ? { note: 'à moi' } : {})), Date.parse('2026-01-01T09:00:00Z'));
    const autre = instantane(avecLecture(tous.filter((id) => id !== 'c3').map((id) => carte(id)), Date.parse('2026-01-01T09:30:00Z')), T3);
    const r = fusionnerFichiersPc(locales, [{ nom: 'pc-autre', texte: autre }], 'pc-moi', {}, T2.toISOString());
    const c = r.donnees.collection.cartes.find((x) => x.id === 'c3')!;
    expect(c.note).toBe('à moi');
    expect(c.idsSite).toBeNull();
  });
  it('un fichier plus ancien côté site ne retire rien et n’en ressuscite aucune, même avec des saisies plus récentes', () => {
    const locales = avecLecture(tous.filter((id) => id !== 'c3').map((id) => carte(id)), Date.parse('2026-01-01T09:30:00Z'));
    const autre = instantane(avecLecture(tous.map((id) => carte(id)), Date.parse('2026-01-01T09:00:00Z')), T3);
    const r = fusionnerFichiersPc(locales, [{ nom: 'pc-autre', texte: autre }], 'pc-moi', {}, T2.toISOString());
    expect(r.donnees.collection.cartes.map((c) => c.id)).not.toContain('c3');
  });
  it('une date de lecture future dans un fichier ne le rend pas plus frais que maintenant', () => {
    // Ici la lecture locale est elle-même dans le futur : sans plafonnement, le fichier (plus loin encore) passerait pour plus frais.
    const locales = avecLecture(tous.map((id) => carte(id)), Date.now() + 3_600_000);
    const autre = instantane(avecLecture(tous.filter((id) => id !== 'c3').map((id) => carte(id)), Date.now() + 10 * 3_600_000), T3);
    const r = fusionnerFichiersPc(locales, [{ nom: 'pc-autre', texte: autre }], 'pc-moi', {}, T2.toISOString());
    expect(r.donnees.collection.cartes.map((c) => c.id)).toContain('c3');
  });
  it('trop de cartes absentes : rien n’est retiré', () => {
    const locales = avecLecture(tous.map((id) => carte(id)), Date.parse('2026-01-01T09:00:00Z'));
    const autre = instantane(avecLecture([carte('c0')], Date.parse('2026-01-01T09:30:00Z')), T3);
    const r = fusionnerFichiersPc(locales, [{ nom: 'pc-autre', texte: autre }], 'pc-moi', {}, T2.toISOString());
    expect(r.donnees.collection.cartes).toHaveLength(12);
  });
});

describe('relance et fusion entre PC', () => {
  it('synchroPcAJour : vrai sans dossier, faux si la dernière lecture est périmée', async () => {
    const { vi } = await import('vitest');
    let memoire: Record<string, unknown> | null = null;
    vi.stubGlobal('chrome', { storage: { local: { get: async () => ({ synchroPc: memoire }) } } });
    const { synchroPcAJour } = await import('../../src/lib/stockage');
    expect(await synchroPcAJour(1_000_000)).toBe(true);
    memoire = { actif: false };
    expect(await synchroPcAJour(1_000_000)).toBe(true);
    memoire = { actif: true, derniereLectureLe: 1_000_000 - 60_000 };
    expect(await synchroPcAJour(1_000_000)).toBe(true);
    memoire = { actif: true, derniereLectureLe: 1_000_000 - 11 * 60_000 };
    expect(await synchroPcAJour(1_000_000)).toBe(false);
    memoire = { actif: true };
    expect(await synchroPcAJour(1_000_000)).toBe(false);
    vi.unstubAllGlobals();
  });
});

describe('prix repris d’un autre PC (2026-11-25)', () => {
  const synchroAvec = (prix: Record<string, { valeur: number | null; releveLe: number }>, derniereComplete: number): DonneesSynchro => ({
    derniereSynchro: derniereComplete,
    etat: { ...etatInitial(), derniereComplete, prix },
    wikipedia: cacheVide(), classementIA: cacheIAVide(), themesAppris: etatApprisVide(), grapheWikidata: {},
  });
  it('un prix plus récent d’un autre PC est repris même si la valeur d’ici était un ancien relevé', () => {
    const ici: Donnees = { ...donnees([carte('a', { valeurMarchande: 10 })]), synchro: synchroAvec({ a: { valeur: 10, releveLe: 1000 } }, 1000) };
    const la: Donnees = { ...donnees([carte('a', { valeurMarchande: 25 })]), synchro: synchroAvec({ a: { valeur: 25, releveLe: Date.now() - 1000 } }, Date.now() - 1000) };
    const r = fusionnerFichiersPc(ici, [{ nom: 'pc-autre', texte: instantane(la, T3) }], 'pc-moi', {}, null);
    expect(r.donnees.synchro?.etat?.prix.a?.valeur).toBe(25);
    expect(r.donnees.collection.cartes[0]!.valeurMarchande).toBe(25);
  });
  it('une absence de vente plus récente d’un autre PC rend inconnue la valeur automatique d’ici (audit du 2026-12-06)', () => {
    const ici: Donnees = { ...donnees([carte('a', { valeurMarchande: 10 })]), synchro: synchroAvec({ a: { valeur: 10, releveLe: 1000 } }, 1000) };
    const la: Donnees = { ...donnees([carte('a')]), synchro: synchroAvec({ a: { valeur: null, releveLe: Date.now() - 1000 } }, Date.now() - 1000) };
    const r = fusionnerFichiersPc(ici, [{ nom: 'pc-autre', texte: instantane(la, T3) }], 'pc-moi', {}, null);
    expect(r.donnees.collection.cartes[0]!.valeurMarchande).toBeNull();
    expect(r.donnees.synchro?.etat?.prix.a?.valeur).toBeNull();
  });
  it('une valeur saisie à la main ici n’est pas écrasée', () => {
    const ici: Donnees = { ...donnees([carte('a', { valeurMarchande: 99, valeurSaisie: true })]), synchro: synchroAvec({ a: { valeur: 10, releveLe: 1000 } }, 1000) };
    const la: Donnees = { ...donnees([carte('a', { valeurMarchande: 25 })]), synchro: synchroAvec({ a: { valeur: 25, releveLe: Date.now() - 1000 } }, Date.now() - 1000) };
    // Saisie d'ici plus récente que celle du fichier : elle est gardée, et le prix plus frais du fichier ne la remplace pas.
    const r = fusionnerFichiersPc(ici, [{ nom: 'pc-autre', texte: instantane(la, T3) }], 'pc-moi', {}, '2099-01-01T00:00:00.000Z');
    expect(r.donnees.collection.cartes[0]).toMatchObject({ valeurMarchande: 99, valeurSaisie: true });
  });
  it('une valeur saisie sur l’autre PC, plus récente, remplace la valeur automatique d’ici (audit du 2026-12-06)', () => {
    const ici: Donnees = { ...donnees([carte('a', { valeurMarchande: 3 })]), synchro: synchroAvec({ a: { valeur: 3, releveLe: 1000 } }, 1000) };
    const la: Donnees = { ...donnees([carte('a', { valeurMarchande: 30, valeurSaisie: true })]), synchro: synchroAvec({ a: { valeur: 3, releveLe: 1000 } }, 1000) };
    const r = fusionnerFichiersPc(ici, [{ nom: 'pc-autre', texte: instantane(la, T3) }], 'pc-moi', {}, null);
    expect(r.donnees.collection.cartes[0]).toMatchObject({ valeurMarchande: 30, valeurSaisie: true });
  });
  it('un PC neuf reprend les prix du fichier sans rien redemander', () => {
    const ici: Donnees = { ...donnees([carte('a')]), synchro: synchroAvec({}, 0) };
    const la: Donnees = { ...donnees([carte('a', { valeurMarchande: 7 })]), synchro: synchroAvec({ a: { valeur: 7, releveLe: Date.now() - 1000 } }, Date.now() - 1000) };
    const r = fusionnerFichiersPc(ici, [{ nom: 'pc-autre', texte: instantane(la, T3) }], 'pc-moi', {}, null);
    expect(r.donnees.synchro?.etat?.prix.a?.valeur).toBe(7);
  });
});

describe('valeur saisie à la main entre PC (revue du 2026-12-06)', () => {
  /** Un PC tel que le tient le hook de la synchro entre PC : ses données, l'empreinte d'édition du tour précédent et la date de sa dernière saisie. */
  interface Pc {
    nom: string;
    donnees: Donnees;
    edition: string | null;
    modifieLe: string | null;
  }
  const pc = (nom: string, cartes: Carte[]): Pc => ({ nom, donnees: donnees(cartes), edition: null, modifieLe: null });
  /** Un tour d'envoi : date la saisie si l'empreinte a changé, puis écrit le fichier du PC. */
  const envoyer = (p: Pc, maintenant: Date): string => {
    const suivi = suivreDerniereSaisie(p.edition, p.modifieLe, p.donnees, maintenant);
    p.edition = suivi.edition;
    p.modifieLe = suivi.modifieLe;
    return instantane(p.donnees, maintenant, p.modifieLe);
  };
  /** Un tour de lecture : fusionne le fichier de l'autre PC, comme le hook (l'empreinte suit la fusion sans dater de saisie). */
  const lire = (p: Pc, nomAutre: string, texte: string): void => {
    const r = fusionnerFichiersPc(p.donnees, [{ nom: nomAutre, texte }], p.nom, {}, p.modifieLe);
    p.donnees = r.donnees;
    p.edition = suivreDerniereSaisie(null, p.modifieLe, p.donnees, new Date(0)).edition;
  };
  const taper = (p: Pc, id: string, valeur: number | null): void => {
    p.donnees = { ...p.donnees, collection: appliquerEdition(p.donnees.collection, id, { valeurMarchande: valeur }) };
  };
  const carteDe = (p: Pc, id: string): Carte => p.donnees.collection.cartes.find((c) => c.id === id)!;

  it('détecte une valeur saisie comme une saisie, jamais une valeur automatique', () => {
    expect(aDesSaisies(donnees([carte('a', { valeurMarchande: 9 })]))).toBe(false);
    expect(aDesSaisies(donnees([carte('a', { valeurMarchande: 9, valeurSaisie: true })]))).toBe(true);
  });
  it('empreinte d’édition : une valeur tapée la change, une valeur automatique non, et une carte sans saisie garde l’empreinte d’avant la 1.7.3', () => {
    const d = donnees([carte('a', { valeurMarchande: 4 }), carte('b')]);
    const tapee: Donnees = { ...d, collection: appliquerEdition(d.collection, 'a', { valeurMarchande: 30 }) };
    expect(empreinteEdition(tapee)).not.toBe(empreinteEdition(d));
    // Relevé automatique différent : rien ne change.
    expect(empreinteEdition(donnees([carte('a', { valeurMarchande: 12 }), carte('b')]))).toBe(empreinteEdition(d));
    // Une autre valeur tapée change encore l'empreinte.
    expect(empreinteEdition({ ...tapee, collection: appliquerEdition(tapee.collection, 'a', { valeurMarchande: 31 }) })).not.toBe(empreinteEdition(tapee));
    // Format d'avant pour les cartes sans saisie : la mise à jour ne date aucune saisie sur les PC.
    const cartes = (JSON.parse(empreinteEdition(tapee)) as { cartes: unknown[][] }).cartes;
    expect(cartes[1]).toEqual(['b', null, '', null, null, null]);
    expect(cartes[0]).toHaveLength(7);
  });
  it('garde « saisie pendant la lecture » : une valeur tapée pendant la fusion change l’empreinte comparée, donc la fusion est reportée', () => {
    const avant = donnees([carte('a', { valeurMarchande: 4 })]);
    const edition = empreinteEdition(avant);
    const relu: Donnees = { ...avant, collection: appliquerEdition(avant.collection, 'a', { valeurMarchande: 60 }) };
    expect(empreinteEdition(relu) !== edition).toBe(true);
  });
  it('taper une valeur date la saisie de ce PC', () => {
    const a = pc('pc-a', [carte('x', { note: 'n' })]);
    envoyer(a, T1);
    expect(a.modifieLe).toBe(T1.toISOString());
    envoyer(a, T2);
    expect(a.modifieLe).toBe(T1.toISOString());
    taper(a, 'x', 60);
    envoyer(a, T3);
    expect(a.modifieLe).toBe(T3.toISOString());
  });
  it('une saisie faite sur A après la dernière édition de B survit à la lecture d’un fichier de B réécrit ensuite', () => {
    const h = (heure: number): Date => new Date(Date.UTC(2026, 0, 1, heure));
    const a = pc('pc-a', [carte('x', { choixFavori: true }), carte('y')]);
    const b = pc('pc-b', [carte('x', { choixFavori: true }), carte('y')]);
    envoyer(a, h(9));
    envoyer(b, h(9));
    // 10 h, B : une étoile sur Y ; A lit le fichier de B.
    b.donnees = { ...b.donnees, collection: appliquerEdition(b.donnees.collection, 'y', { choixFavori: true }) };
    lire(a, 'pc-b', envoyer(b, h(10)));
    // 11 h, A : 30 tapé sur X ; B lit le fichier de A.
    taper(a, 'x', 30);
    lire(b, 'pc-a', envoyer(a, h(11)));
    expect(carteDe(b, 'x')).toMatchObject({ valeurMarchande: 30, valeurSaisie: true });
    // 12 h, B réécrit son fichier après un relevé automatique ; A le lit.
    b.donnees = { ...b.donnees, collection: { ...b.donnees.collection, cartes: b.donnees.collection.cartes.map((c) => (c.id === 'y' ? { ...c, valeurMarchande: 7 } : c)) } };
    lire(a, 'pc-b', envoyer(b, h(12)));
    expect(b.modifieLe).toBe(h(10).toISOString());
    expect(carteDe(a, 'x')).toMatchObject({ valeurMarchande: 30, valeurSaisie: true });
    expect(carteDe(a, 'y').choixFavori).toBe(true);
    expect(carteDe(b, 'y').choixFavori).toBe(true);
  });
  it('une saisie du jour sur A n’est pas écrasée par un PC dont la dernière édition est plus ancienne', () => {
    const jour = (j: number): Date => new Date(Date.UTC(2026, 0, j, 12));
    const a = pc('pc-a', [carte('x', { note: 'n' })]);
    envoyer(a, jour(1));
    taper(a, 'x', 60);
    envoyer(a, jour(3));
    const b = pc('pc-b', [carte('x', { note: 'n', valeurMarchande: 5 })]);
    lire(a, 'pc-b', envoyer(b, jour(2)));
    expect(carteDe(a, 'x')).toMatchObject({ valeurMarchande: 60, valeurSaisie: true });
  });
});

describe('choix de la source au démarrage (2026-11-25)', () => {
  const fichier = (nom: string, note: string, date: Date, modifieLe?: string) => ({ nom, texte: instantane(donnees([carte('a', { note })]), date, modifieLe ?? null) });
  it('liste les autres PC, le plus récent d’abord, et propose le prioritaire s’il est présent', () => {
    const sources = sourcesDisponibles([fichier('pc-5e2o', 'x', T1), fichier('pc-pxj8', 'y', T3), fichier('pc-moi', 'z', T2)], 'pc-moi');
    expect(sources.map((s) => s.nom)).toEqual(['pc-pxj8', 'pc-5e2o']);
    expect(sourceParDefaut(sources, 'pc-5e2o')).toBe('pc-5e2o');
    expect(sourceParDefaut(sources, null)).toBe('pc-pxj8');
    expect(sourceParDefaut(sources, 'pc-absent')).toBe('pc-pxj8');
    expect(sourceParDefaut([], 'pc-5e2o')).toBeNull();
  });
  it('ne propose jamais par défaut une sauvegarde plus ancienne que l’état de ce PC, même le prioritaire (2026-12-06)', () => {
    const sources = sourcesDisponibles([fichier('pc-5e2o', 'x', T1), fichier('pc-autre', 'y', T2)], 'pc-moi');
    // Ce PC a écrit sa dernière sauvegarde après les deux autres : rien n’est repris par défaut.
    expect(sourceParDefaut(sources, 'pc-5e2o', T3.toISOString())).toBeNull();
    expect(sourceParDefaut(sources, null, T3.toISOString())).toBeNull();
    // Égalité : l’autre PC n’est pas plus récent.
    expect(sourceParDefaut(sources, null, T2.toISOString())).toBeNull();
  });
  it('propose la plus récente des sauvegardes plus récentes que ce PC, le prioritaire seulement s’il l’est aussi', () => {
    const sources = sourcesDisponibles([fichier('pc-5e2o', 'x', T1), fichier('pc-autre', 'y', T3)], 'pc-moi');
    expect(sourceParDefaut(sources, null, T2.toISOString())).toBe('pc-autre');
    // Prioritaire plus ancien que ce PC : la source plus récente est proposée à sa place.
    expect(sourceParDefaut(sources, 'pc-5e2o', T2.toISOString())).toBe('pc-autre');
    // Prioritaire plus récent que ce PC : il reste proposé (une seule fois, géré par l’appelant).
    expect(sourceParDefaut(sources, 'pc-5e2o', new Date(T1.getTime() - 1000).toISOString())).toBe('pc-5e2o');
  });
  it('un PC qui n’a jamais écrit sa sauvegarde garde le choix d’avant (prioritaire, sinon le plus récent)', () => {
    const sources = sourcesDisponibles([fichier('pc-5e2o', 'x', T1), fichier('pc-autre', 'y', T3)], 'pc-moi');
    expect(sourceParDefaut(sources, 'pc-5e2o', null)).toBe('pc-5e2o');
    expect(sourceParDefaut(sources, null, null)).toBe('pc-autre');
  });
  it('date de l’état de ce PC : la plus récente de sa mémoire et de son propre fichier du dossier', () => {
    const fichiers = [fichier('pc-moi', 'z', T2), fichier('pc-autre', 'y', T3)];
    // Mémoire effacée ou perdue : le fichier de ce PC dans le dossier fait foi (jamais celui d’un autre PC).
    expect(dateEtatIci(null, fichiers, 'pc-moi')).toBe(T2.toISOString());
    expect(dateEtatIci(T1.toISOString(), fichiers, 'pc-moi')).toBe(T2.toISOString());
    expect(dateEtatIci(T3.toISOString(), fichiers, 'pc-moi')).toBe(T3.toISOString());
    // Date illisible dans la mémoire : ignorée.
    expect(dateEtatIci('pas une date', fichiers, 'pc-moi')).toBe(T2.toISOString());
    // Aucun fichier de ce PC ni mémoire : PC neuf.
    expect(dateEtatIci(null, [fichier('pc-autre', 'y', T3)], 'pc-moi')).toBeNull();
    expect(dateEtatIci('pas une date', [], 'pc-moi')).toBeNull();
  });
  it('mémoire de ce PC effacée mais son fichier plus récent dans le dossier : rien n’est repris par défaut', () => {
    const fichiers = [fichier('pc-5e2o', 'x', T1), fichier('pc-moi', 'z', T3)];
    const sources = sourcesDisponibles(fichiers, 'pc-moi');
    expect(sourceParDefaut(sources, null, dateEtatIci(null, fichiers, 'pc-moi'))).toBeNull();
  });
  it('la source qui fait foi l’emporte même si les saisies d’ici sont plus récentes', () => {
    const locales = donnees([carte('a', { note: 'ici' })]);
    const r = fusionnerFichiersPc(locales, [fichier('pc-5e2o', 'référence', T1)], 'pc-moi', {}, T3.toISOString(), true);
    expect(r.donnees.collection.cartes[0]!.note).toBe('référence');
  });
  it('la source qui fait foi remplace une vieille collection d’ici, sans la garde de 10 %', () => {
    const locales = donnees(Array.from({ length: 40 }, (_, i) => carte(`vieille${i}`)));
    const f = { nom: 'pc-5e2o', texte: instantane(donnees([carte('a'), carte('b')]), T1, null) };
    const r = fusionnerFichiersPc(locales, [f], 'pc-moi', {}, null, true);
    expect(r.donnees.collection.cartes.map((c) => c.id).sort()).toEqual(['a', 'b']);
  });
  it('sans faire foi, les saisies plus récentes d’ici restent', () => {
    const locales = donnees([carte('a', { note: 'ici' })]);
    const r = fusionnerFichiersPc(locales, [fichier('pc-5e2o', 'référence', T1)], 'pc-moi', {}, T3.toISOString());
    expect(r.donnees.collection.cartes[0]!.note).toBe('ici');
  });
});
