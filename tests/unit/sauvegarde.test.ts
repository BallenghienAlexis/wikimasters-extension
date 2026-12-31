import { describe, expect, it } from 'vitest';
import { appliquerImport, apercuImport, creerSauvegarde, lireSauvegarde, nomFichierSauvegarde, serialiserSauvegarde, type Donnees } from '../../src/lib/sauvegarde';
import type { Carte } from '../../src/lib/collection';

const carte = (id: string, plus: Partial<Carte> = {}): Carte => ({
  id,
  titre: `Carte ${id}`,
  rarete: null,
  description: '',
  quantite: 1,
  url: null,
  favori: false,
  idsSite: ['secret-id'],
  etiquettesSite: ['Étiquette'],
  prixCible: null,
  note: '',
  ami: null,
  valeurMarchande: null,
  ...plus,
});

const donnees = (cartes: Carte[], plus: Partial<Donnees> = {}): Donnees => ({
  collection: { version: 4, cartes },
  preferences: { version: 2, mesThemes: ['barrage'], amis: [{ nom: 'Ami1', themes: ['tibet'] }] },
  syncAuto: true,
  ventes: [{ type: 'debut', at: 1000 }],
  ...plus,
});

const MAINTENANT = new Date('2026-01-02T03:04:05Z');
const ecrire = (d: Donnees): string => serialiserSauvegarde(creerSauvegarde(d, MAINTENANT));
const lire = (texte: string) => {
  const r = lireSauvegarde(texte);
  if (!r.ok) throw new Error(r.erreur);
  return r.sauvegarde;
};

describe('export', () => {
  it('n’écrit que la liste blanche : ni identifiants du site, ni étiquettes, ni secret', () => {
    const texte = ecrire(donnees([carte('a', { note: 'ma note' })]));
    expect(texte).not.toContain('secret-id');
    expect(texte).not.toContain('idsSite');
    expect(texte).not.toContain('etiquettesSite');
    expect(texte).not.toMatch(/token|cookie|jwt|apikey|authorization/i);
    expect(texte).toContain('ma note');
  });

  it('exclut les relevés du site des ventes et nomme le fichier par date', () => {
    const s = creerSauvegarde(donnees([], { ventes: [{ type: 'site', at: 5 }, { type: 'fin', at: 6 }] }), MAINTENANT);
    expect(s.ventes).toEqual([{ type: 'fin', at: 6 }]);
    expect(nomFichierSauvegarde(MAINTENANT)).toBe('wm-sauvegarde-2026-01-02.json');
  });

  it('fait un aller-retour sans perte', () => {
    const d = donnees([carte('a', { prixCible: 3, note: 'n', ami: 'Ami1', valeurMarchande: 4, favori: true })]);
    const s = lire(ecrire(d));
    expect(s.cartes[0]).toMatchObject({ id: 'a', prixCible: 3, note: 'n', ami: 'Ami1', valeurMarchande: 4, favori: true });
    expect(s.preferences).toEqual(d.preferences);
    expect(s.syncAuto).toBe(true);
    expect(s.ventes).toEqual(d.ventes);
  });
});

describe('lecture stricte', () => {
  const base = () => JSON.parse(ecrire(donnees([carte('a')]))) as Record<string, unknown>;
  const refuse = (objet: unknown, motif: RegExp) => {
    const r = lireSauvegarde(typeof objet === 'string' ? objet : JSON.stringify(objet));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.erreur).toMatch(motif);
  };

  it('refuse un JSON illisible, un autre format, une autre version', () => {
    refuse('pas du json', /JSON/);
    refuse({ cartes: [] }, /pas une sauvegarde/);
    refuse({ ...base(), version: 2 }, /plus récente/);
    refuse({ ...base(), version: 0 }, /inconnue/);
  });

  it('refuse un fichier trop gros', () => {
    refuse(' '.repeat(21 * 1024 * 1024), /volumineux/);
  });

  it('désigne la carte fautive', () => {
    refuse({ ...base(), cartes: [{ id: 'x', titre: 'T', prixCible: -1 }] }, /Carte n° 1/);
  });

  it('refuse des réglages, ventes ou booléens invalides', () => {
    refuse({ ...base(), preferences: { version: 2, mesThemes: [1], amis: [] } }, /thèmes/);
    refuse({ ...base(), preferences: { version: 2, mesThemes: [], amis: [{ nom: '', themes: [] }] } }, /ami/);
    refuse({ ...base(), syncAuto: 'oui' }, /synchronisation/);
    refuse({ ...base(), ventes: [{ type: 'site', at: 1 }] }, /ventes/);
    refuse({ ...base(), ventes: [{ type: 'debut', at: -1 }] }, /ventes/);
    refuse({ ...base(), creeLe: 'hier' }, /date/);
  });

  it('ignore les champs inconnus, y compris des secrets glissés dans une carte', () => {
    const b = base();
    (b.cartes as Record<string, unknown>[])[0]!.idsSite = ['intrus'];
    (b.cartes as Record<string, unknown>[])[0]!.token = 'xyz';
    b.token = 'xyz';
    const s = lire(JSON.stringify(b));
    expect(JSON.stringify(s)).not.toMatch(/intrus|xyz/);
  });
});

describe('fusion', () => {
  const sauvee = (cartes: Carte[], plus: Partial<Donnees> = {}) => lire(ecrire(donnees(cartes, plus)));

  it('les thèmes quittés d’un ami restent sur ce PC : ni exportés, ni effacés par un import', () => {
    const ici = donnees([], { preferences: { version: 2, mesThemes: [], amis: [{ nom: 'Ami1', themes: ['tibet'], quittes: ['pont'] }] } });
    expect(ecrire(ici)).not.toContain('quittes');
    for (const politique of ['garder-ici', 'remplacer'] as const) {
      const r = appliquerImport(ici, sauvee([]), politique);
      expect(r.ok && r.donnees.preferences.amis).toEqual([{ nom: 'Ami1', themes: ['tibet'], quittes: ['pont'] }]);
    }
  });

  it('PC vide : toutes les cartes arrivent, sans identifiants du site', () => {
    const vide = donnees([], { preferences: { version: 2, mesThemes: [], amis: [] }, ventes: [], syncAuto: false });
    const s = sauvee([carte('a', { })]);
    const r = appliquerImport(vide, s, 'garder-ici');
    expect(r.ok && r.donnees.collection.cartes).toEqual([expect.objectContaining({ id: 'a', idsSite: null, etiquettesSite: [] })]);
    expect(apercuImport(vide, s)).toMatchObject({ cartesNouvelles: 1, themesAjoutes: 1, amisAjoutes: 1, ventesAjoutees: 1 });
  });

  it('complète une édition vierge, garde la locale en conflit (par défaut)', () => {
    const s = sauvee([carte('a', { prixCible: 7 }), carte('b', { note: 'sauvée' }), carte('c', { })]);
    const ici = donnees([carte('a'), carte('b', { prixCible: 9 }), carte('c', { })]);
    expect(apercuImport(ici, s)).toMatchObject({ cartesCompletees: 1, cartesEnConflit: 1, cartesIdentiques: 1, cartesNouvelles: 0 });
    const r = appliquerImport(ici, s, 'garder-ici');
    const cartes = r.ok ? r.donnees.collection.cartes : [];
    expect(cartes.find((c) => c.id === 'a')?.prixCible).toBe(7);
    expect(cartes.find((c) => c.id === 'b')).toMatchObject({ note: '', prixCible: 9 });
  });

  it('« remplacer » prend la sauvegarde en conflit, mais garde favori, quantité et identifiants d’ici', () => {
    const s = sauvee([carte('b', { note: 'sauvée', favori: true, quantite: 9 })]);
    const ici = donnees([carte('b', { idsSite: ['ici'], quantite: 2 })], { syncAuto: false });
    const r = appliquerImport(ici, s, 'remplacer');
    expect(r.ok && r.donnees.collection.cartes[0]).toMatchObject({ note: 'sauvée', favori: false, quantite: 2, idsSite: ['ici'] });
    expect(r.ok && r.donnees.syncAuto).toBe(false);
    expect(r.ok && r.donnees.preferences.amis.map((a) => a.nom)).toEqual(['Ami1']);
  });

  it('complète la valeur marchande absente, sans écraser celle d’ici par défaut', () => {
    const s = sauvee([carte('a', { valeurMarchande: 7 }), carte('b', { valeurMarchande: 7 })]);
    const r = appliquerImport(donnees([carte('a'), carte('b', { valeurMarchande: 3 })]), s, 'garder-ici');
    expect(r.ok && r.donnees.collection.cartes.map((c) => c.valeurMarchande)).toEqual([7, 3]);
  });

  it('la marque de saisie à la main voyage avec la valeur (audit du 2026-12-06)', () => {
    const lue = lireSauvegarde(serialiserSauvegarde(creerSauvegarde(donnees([carte('a', { valeurMarchande: 9, valeurSaisie: true }), carte('b', { valeurMarchande: 4 })]), MAINTENANT)));
    if (!lue.ok) throw new Error(lue.erreur);
    expect(lue.sauvegarde.cartes.map((c) => c.valeurSaisie)).toEqual([true, undefined]);
    // La saisie fait partie de l'édition : celle du fichier remplace une valeur automatique d'ici (sinon les PC divergeraient).
    const r = appliquerImport(donnees([carte('a'), carte('b', { valeurMarchande: 3 })]), sauvee([carte('a', { valeurMarchande: 9, valeurSaisie: true }), carte('b', { valeurMarchande: 8, valeurSaisie: true })]), 'remplacer');
    expect(r.ok && r.donnees.collection.cartes.map((c) => [c.valeurMarchande, c.valeurSaisie])).toEqual([[9, true], [8, true]]);
  });

  it('deux saisies différentes : la politique tranche, comme pour la note (audit du 2026-12-06)', () => {
    const fichier = sauvee([carte('a', { valeurMarchande: 8, valeurSaisie: true })]);
    const ici = donnees([carte('a', { valeurMarchande: 30, valeurSaisie: true })]);
    const garder = appliquerImport(ici, fichier, 'garder-ici');
    expect(garder.ok && [garder.donnees.collection.cartes[0]?.valeurMarchande, garder.donnees.collection.cartes[0]?.valeurSaisie]).toEqual([30, true]);
    const remplacer = appliquerImport(ici, fichier, 'remplacer');
    expect(remplacer.ok && [remplacer.donnees.collection.cartes[0]?.valeurMarchande, remplacer.donnees.collection.cartes[0]?.valeurSaisie]).toEqual([8, true]);
    // Le fichier l'emporte sans saisie : celle d'ici est abandonnée, la valeur redevient automatique (celle du fichier).
    const sansSaisie = appliquerImport(ici, sauvee([carte('a', { valeurMarchande: 5, note: 'n' })]), 'remplacer');
    expect(sansSaisie.ok && [sansSaisie.donnees.collection.cartes[0]?.valeurMarchande, sansSaisie.donnees.collection.cartes[0]?.valeurSaisie]).toEqual([5, undefined]);
  });

  it('« remplacer » ne touche jamais à la valeur marchande d’ici', () => {
    const s = sauvee([carte('a', { valeurMarchande: 3 })]);
    const r = appliquerImport(donnees([carte('a', { valeurMarchande: 50 })]), s, 'remplacer');
    expect(r.ok && r.donnees.collection.cartes[0]?.valeurMarchande).toBe(50);
  });

  it('réunit thèmes, amis et ventes sans doublon ; garde les cartes absentes de la sauvegarde', () => {
    const s = sauvee([], { preferences: { version: 2, mesThemes: ['ukraine', 'barrage'], amis: [{ nom: 'ami1', themes: ['ukraine'] }, { nom: 'Nouveau', themes: [] }] }, ventes: [{ type: 'debut', at: 1000 }, { type: 'fin', at: 2000 }] });
    const ici = donnees([carte('seule')]);
    const r = appliquerImport(ici, s, 'garder-ici');
    if (!r.ok) throw new Error(r.erreur);
    expect(r.donnees.collection.cartes.map((c) => c.id)).toEqual(['seule']);
    expect(r.donnees.preferences.mesThemes).toEqual(['barrage', 'ukraine']);
    expect(r.donnees.preferences.amis).toEqual([{ nom: 'Ami1', themes: ['tibet', 'ukraine'] }, { nom: 'Nouveau', themes: [] }]);
    expect(r.donnees.ventes).toEqual([{ type: 'debut', at: 1000 }, { type: 'fin', at: 2000 }]);
    expect(apercuImport(ici, s)).toMatchObject({ themesAjoutes: 1, amisAjoutes: 1, ventesAjoutees: 1 });
  });

  it('transporte le plafond de défausse : valide, sinon refusé ; celui d’ici prime', () => {
    const avec = (plafondDefausse: number) => donnees([], { preferences: { version: 2, mesThemes: [], amis: [], plafondDefausse } });
    const s = lire(ecrire(avec(12)));
    expect(s.preferences.plafondDefausse).toBe(12);
    const sans = donnees([]);
    const r = appliquerImport(sans, s, 'garder-ici');
    expect(r.ok && r.donnees.preferences.plafondDefausse).toBe(12);
    expect(apercuImport(sans, s).plafondRepris).toBe(12);
    expect(apercuImport(avec(7), s).plafondRepris).toBeNull();
    const r2 = appliquerImport(avec(7), s, 'garder-ici');
    expect(r2.ok && r2.donnees.preferences.plafondDefausse).toBe(7);
    const mauvais = JSON.parse(ecrire(avec(12))) as { preferences: { plafondDefausse: number } };
    mauvais.preferences.plafondDefausse = 99;
    expect(lireSauvegarde(JSON.stringify(mauvais)).ok).toBe(false);
  });

  it('transporte la baisse après une non-vente (0 compris) ; celle d’ici prime, une valeur illisible est ignorée', () => {
    const avec = (baisseNonVente: number) => donnees([], { preferences: { version: 2, mesThemes: [], amis: [], baisseNonVente } });
    const s = lire(ecrire(avec(0)));
    expect(s.preferences.baisseNonVente).toBe(0);
    const r = appliquerImport(donnees([]), s, 'garder-ici');
    expect(r.ok && r.donnees.preferences.baisseNonVente).toBe(0);
    const r2 = appliquerImport(avec(30), s, 'garder-ici');
    expect(r2.ok && r2.donnees.preferences.baisseNonVente).toBe(30);
    expect(lire(ecrire(avec(100))).preferences.baisseNonVente).toBeUndefined();
  });

  it('est idempotente', () => {
    const d = donnees([carte('a', { })]);
    const s = lire(ecrire(d));
    const r = appliquerImport(d, s, 'garder-ici');
    expect(r.ok && r.donnees).toEqual(d);
  });
});
