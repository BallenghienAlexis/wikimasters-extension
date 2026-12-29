import { describe, expect, it } from 'vitest';
import { INTERVALLE_MS, type Horloge } from '../../src/lib/file';
import type { Carte, Collection } from '../../src/lib/collection';
import { VERSION_SCHEMA, resumer } from '../../src/lib/collection';
import {
  MAX_PAGES_SANS_TOTAL,
  PAUSE_APRES_ARRET_MS,
  PAUSE_PRIX_MS,
  SEUIL_AVERTISSEMENT_PRIX,
  ancienneteMaxPrixMs,
  peremptionPrixMs,
  etatInitial,
  synchroniser,
  type DependancesSynchro,
  type EtatOrdonnanceur,
  type ReponseApi,
  compterPrixNonReleves,
  prixNonReleve,
} from '../../src/lib/ordonnanceur';

// Toutes les données sont fictives : aucun contenu du compte réel.
const T0 = 10_000_000_000;
const JOUR = 86_400_000;

function horlogeSimulee(): Horloge & { t: number } {
  const h = {
    t: T0,
    now: () => h.t,
    attendreJusqua: (echeance: number) => {
      if (echeance > h.t) h.t = echeance;
      return Promise.resolve();
    },
  };
  return h;
}

const exemplaire = (n: number, extra: { tags?: string[]; count?: number; starred?: boolean } = {}) => ({
  id: `ex-${n}`,
  card_id: `card-${n}`,
  obtained_at: new Date(Date.UTC(2026, 0, 1) - n * 60_000).toISOString(),
  count: extra.count ?? 1,
  starred: extra.starred ?? false,
  tags: (extra.tags ?? []).map((nom, i) => ({ id: `t${i}`, name: nom })),
  card: { rarity: 'R', wikipedia_title: `Carte ${n}` },
});

const idCarte = (n: number) => `R|Carte ${n}`;

const carteLocale = (n: number, surcharge: Partial<Carte> = {}): Carte => ({
  id: idCarte(n),
  titre: `Carte ${n}`,
  rarete: 'R',
  description: '',
  quantite: 1,
  url: null,
  favori: false,
  idsSite: [`ex-${n}`],
  etiquettesSite: [],
  prixCible: null,
  note: '',
  ami: null,
  valeurMarchande: null,
  ...surcharge,
});

const collectionDe = (cartes: Carte[]): Collection => ({ version: VERSION_SCHEMA, cartes });

const statsJson = (total: number, unique = total, tags: Array<[string, number]> = []) => ({
  total,
  totalUnique: unique,
  tagOptions: tags.map(([nom, n], i) => ({ id: `tag-${i}`, name: nom, color: '#abcdef', cardCount: n })),
});

/** Site fictif : pages de 50 exemplaires, comme le site, prix fixes par carte. */
function siteFictif(nCartes: number, options: { prix?: (n: number) => number | null; tags?: Array<[string, number]> } = {}) {
  const exemplaires = Array.from({ length: nCartes }, (_, i) => exemplaire(i + 1));
  return (chemin: string): ReponseApi => {
    if (chemin.startsWith('/api/my-collection/stats')) return { statut: 200, json: statsJson(nCartes, nCartes, options.tags) };
    const page = /\/api\/my-collection\?.*page=(\d+)/.exec(chemin);
    if (page) {
      const p = Number(page[1]);
      return { statut: 200, json: { collection: exemplaires.slice(p * 50, (p + 1) * 50) } };
    }
    const vente = /\/api\/marketplace\/cards\/card-(\d+)\/price-history$/.exec(chemin);
    if (vente) {
      const valeur = (options.prix ?? ((n) => 100 + n))(Number(vente[1]));
      return { statut: 200, json: { by_rarity: valeur === null ? {} : { R: { weekly: [{ start: '1970-04-20', avg: valeur, min: 1, max: 500, count: 3 }], monthly: [] } } } };
    }
    return { statut: 404, json: null };
  };
}

interface Banc {
  deps: DependancesSynchro;
  horloge: Horloge & { t: number };
  departs: Array<{ t: number; chemin: string }>;
  journal: string[];
  bail: { valeur: number | null; ecritures: Array<number | null> };
  enregistrements: Array<{ collection: Collection; etat: EtatOrdonnanceur }>;
  enVolMax: () => number;
}

function banc(
  reponse: (chemin: string, n: number) => ReponseApi | Promise<ReponseApi>,
  collection: Collection = collectionDe([]),
  etat: EtatOrdonnanceur = etatInitial(),
  surcharge: Partial<DependancesSynchro> = {},
): Banc {
  const horloge = horlogeSimulee();
  const departs: Banc['departs'] = [];
  const bail = { valeur: null as number | null, ecritures: [] as Array<number | null> };
  const enregistrements: Banc['enregistrements'] = [];
  let enVol = 0;
  let enVolMax = 0;
  const deps: DependancesSynchro = {
    horloge,
    transport: async (chemin) => {
      enVol += 1;
      enVolMax = Math.max(enVolMax, enVol);
      departs.push({ t: horloge.now(), chemin });
      try {
        await Promise.resolve();
        return await reponse(chemin, departs.length);
      } finally {
        enVol -= 1;
      }
    },
    collection,
    etat,
    bail: {
      lire: async () => bail.valeur,
      ecrire: async (v) => {
        bail.valeur = v;
        bail.ecritures.push(v);
      },
    },
    enregistrer: async (c, e) => {
      enregistrements.push({ collection: c, etat: e });
    },
    journal: () => undefined,
    ...surcharge,
  };
  const journal: string[] = [];
  deps.journal = (m) => journal.push(m);
  return { deps, horloge, departs, journal, bail, enregistrements, enVolMax: () => enVolMax };
}

describe('ordonnanceur — critère 1 : total inchangé, la collection est relue en entier', () => {
  it('relit toutes les pages même quand total, doublons et étiquettes sont inchangés (2026-11-14)', async () => {
    const site = siteFictif(4);
    const premier = banc(site);
    const r1 = await synchroniser(premier.deps);
    expect(r1.issue).toBe('termine');
    expect(r1.complete).toBe(true);
    expect(r1.collection.cartes).toHaveLength(4);

    const second = banc(site, r1.collection, r1.etat);
    second.horloge.t = T0 + 1000 * 60 * 60;
    const r2 = await synchroniser({ ...second.deps, maxPrix: 0 });
    expect(r2.issue).toBe('termine');
    expect(second.departs.map((d) => d.chemin)).toEqual([
      '/api/my-collection/stats?sort=added',
      '/api/my-collection?sort=added&page=0&stats=0',
      '/api/my-collection/stats?sort=added',
      '/api/my-collection?sort=added&page=0&stats=0',
      '/api/marketplace/mine',
    ]);
  });

  it('relit les pages si une étiquette change de effectif malgré un total identique', async () => {
    const premier = banc(siteFictif(2, { tags: [['Garder', 1]] }));
    const r1 = await synchroniser({ ...premier.deps, maxPrix: 0 });
    const second = banc(siteFictif(2, { tags: [['Garder', 2]] }), r1.collection, r1.etat);
    await synchroniser({ ...second.deps, maxPrix: 0 });
    expect(second.departs.length).toBeGreaterThan(1);
  });

  it('relit les pages tant qu’aucune synchro complète n’a eu lieu', async () => {
    const b = banc(siteFictif(2));
    await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(b.departs.length).toBe(1 + 1 + 1 + 1 + 1); // stats, page 0, stats de contrôle, page 0 de contrôle, marketplace/mine
  });
});

describe('ordonnanceur — catégorie du site comme description initiale', () => {
  const avecCategorie = (n: number) => ({ ...exemplaire(n), card: { rarity: 'R', wikipedia_title: `Carte ${n}`, category: 'pilote automobile turc' } });
  const siteAvec = (exemplaires: ReturnType<typeof avecCategorie>[], locale: Collection = collectionDe([])) =>
    banc((chemin) => {
      if (chemin.includes('/stats')) return { statut: 200, json: statsJson(exemplaires.length) };
      const p = Number(/page=(\d+)/.exec(chemin)![1]);
      return { statut: 200, json: { collection: exemplaires.slice(p * 50, (p + 1) * 50) } };
    }, locale);

  it('remplit la description vide avec la catégorie', async () => {
    const b = siteAvec([avecCategorie(1)]);
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.collection.cartes.find((c) => c.id === idCarte(1))!.description).toBe('pilote automobile turc');
  });

  it('ne remplace jamais une description existante', async () => {
    const b = siteAvec([avecCategorie(1)], collectionDe([carteLocale(1, { description: 'Un long résumé déjà lu sur le site.' })]));
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.collection.cartes.find((c) => c.id === idCarte(1))!.description).toBe('Un long résumé déjà lu sur le site.');
  });
});

describe('ordonnanceur — critère 2 : pages dans l’ordre jusqu’à la dernière page', () => {
  it('lit les pages 0, 1, … dans l’ordre sans demander de page au-delà de la fin, et enregistre étiquettes et favoris', async () => {
    const exemplaires = [exemplaire(1, { tags: ['Garder'] }), exemplaire(2, { starred: true }), exemplaire(3)];
    const b = banc((chemin) => {
      if (chemin.includes('/stats')) return { statut: 200, json: statsJson(3) };
      const p = Number(/page=(\d+)/.exec(chemin)![1]);
      return { statut: 200, json: { collection: exemplaires.slice(p * 50, (p + 1) * 50) } };
    });
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    const pages = b.departs.map((d) => d.chemin).filter((c) => c.includes('page='));
    expect(pages.map((c) => /page=(\d+)/.exec(c)![1])).toEqual(['0', '0']); // lecture + contrôle de tête
    expect(pages.every((c) => c.includes('stats=0'))).toBe(true);
    const c1 = r.collection.cartes.find((c) => c.id === idCarte(1))!;
    expect(c1.etiquettesSite).toEqual(['Garder']);
    expect(c1.idsSite).toEqual(['ex-1']);
    expect(r.collection.cartes.find((c) => c.id === idCarte(2))!.favori).toBe(true);
    expect(r.etat.derniereComplete).not.toBeNull();
  });

  /** Site dont les exemplaires sont déjà dans l’ordre « plus récent d’abord ». */
  const siteTrie = (exemplaires: Array<ReturnType<typeof exemplaire>>, total: number, unique: number) => (chemin: string): ReponseApi => {
    if (chemin.startsWith('/api/my-collection/stats')) return { statut: 200, json: statsJson(total, unique) };
    const p = Number(/page=(\d+)/.exec(chemin)![1]);
    const datees = exemplaires.map((e, i) => ({ ...e, obtained_at: new Date(Date.UTC(2026, 5, 1) - i * 60_000).toISOString() }));
    return { statut: 200, json: { collection: datees.slice(p * 50, (p + 1) * 50) } };
  };
  const cheminsPages = (b: { departs: Array<{ chemin: string }> }) => b.departs.filter((d) => d.chemin.includes('page=')).map((d) => d.chemin);

  it('20 nouvelles cartes en tête, mêmes étiquettes : plus d’arrêt anticipé, toutes les pages sont relues', async () => {
    const connus = Array.from({ length: 200 }, (_, i) => exemplaire(i + 1));
    const r1 = await synchroniser({ ...banc(siteTrie(connus, 200, 200)).deps, maxPrix: 0 });
    const recents = Array.from({ length: 20 }, (_, i) => exemplaire(1000 + i));
    const b = banc(siteTrie([...recents, ...connus], 220, 220), r1.collection, r1.etat);
    await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(cheminsPages(b).length).toBe(6); // 220 exemplaires : 5 pages + contrôle de tête
  });

  it('total en baisse, étiquettes inchangées : lecture complète', async () => {
    const connus = Array.from({ length: 200 }, (_, i) => exemplaire(i + 1));
    const r1 = await synchroniser({ ...banc(siteTrie(connus, 200, 200)).deps, maxPrix: 0 });
    const b = banc(siteTrie(connus.slice(5), 195, 195), r1.collection, r1.etat);
    await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(cheminsPages(b).length).toBe(5); // 4 pages + contrôle de tête, aucune page au-delà de la fin
  });

  it('doublon par count sur une carte ancienne : pas d’arrêt anticipé, quantité corrigée', async () => {
    const connus = Array.from({ length: 200 }, (_, i) => exemplaire(i + 1));
    const r1 = await synchroniser({ ...banc(siteTrie(connus, 200, 200)).deps, maxPrix: 0 });
    const modifie = connus.map((e, i) => (i === 150 ? { ...e, count: 2 } : e));
    const b = banc(siteTrie(modifie, 201, 200), r1.collection, r1.etat);
    const r2 = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(cheminsPages(b).length).toBe(5);
    expect(r2.collection.cartes.find((c) => c.id === idCarte(151))!.quantite).toBe(2);
  });

  it('étiquettes modifiées : pas d’arrêt anticipé, lecture complète', async () => {
    const premier = banc(siteFictif(120));
    const r1 = await synchroniser({ ...premier.deps, maxPrix: 0 });
    const b = banc(siteFictif(120, { tags: [['Nouvelle', 3]] }), r1.collection, { ...r1.etat, total: 119 });
    await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(b.departs.filter((d) => d.chemin.includes('page=')).length).toBe(4);
  });

  it('tri par date non confirmé : repli sur la lecture complète par rareté', async () => {
    const base = siteFictif(120);
    const sansDates = (chemin: string): ReponseApi => {
      const r = base(chemin);
      if (chemin.includes('page=')) {
        const j = r.json as { collection: Array<Record<string, unknown>> };
        j.collection = j.collection.map((e) => ({ ...e, obtained_at: undefined }));
      }
      return r;
    };
    const premier = banc(siteFictif(120));
    const r1 = await synchroniser({ ...premier.deps, maxPrix: 0 });
    const b = banc(sansDates, r1.collection, { ...r1.etat, total: 119 });
    await synchroniser({ ...b.deps, maxPrix: 0 });
    const pages = b.departs.filter((d) => d.chemin.includes('page=')).map((d) => d.chemin);
    expect(pages[0]).toBe('/api/my-collection?sort=added&page=0&stats=0');
    expect(pages[1]).toBe('/api/my-collection?sort=rarity&page=0&stats=0');
    expect(pages.length).toBe(4); // page 0 par date, puis 3 pages par rareté
    expect(b.journal.join('\n')).toMatch(/non confirmé/);
  });

  it('ignore une carte de forme inattendue, continue et le note au journal', async () => {
    const b = banc((chemin) => {
      if (chemin.includes('/stats')) return { statut: 200, json: statsJson(2) };
      const p = Number(/page=(\d+)/.exec(chemin)![1]);
      return { statut: 200, json: { collection: p === 0 ? [exemplaire(1), { id: 'x' }] : [] } };
    });
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.collection.cartes).toHaveLength(1);
    expect(r.ignorees).toBe(1);
    expect(b.journal.join('\n')).toMatch(/ignorée/);
  });
});

describe('ordonnanceur — pages : départ à 0 et plafond', () => {
  it('demande la page 0 en premier', async () => {
    const b = banc(siteFictif(2));
    await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(b.departs[1]?.chemin).toBe('/api/my-collection?sort=added&page=0&stats=0');
  });

  it('ne demande jamais la page suivante quand tous les exemplaires annoncés sont lus (le site la refuse en 403)', async () => {
    const base = siteFictif(100);
    const b = banc((chemin) => (/page=([2-9])/.test(chemin) ? { statut: 403, json: null } : base(chemin)));
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(b.departs.filter((d) => d.chemin.includes('page=')).map((d) => /page=(\d+)/.exec(d.chemin)![1])).toEqual(['0', '1', '0']);
    expect(r.issue).toBe('termine');
    expect(r.raison).toBeNull();
    expect(r.complete).toBe(true);
    expect(r.etat.arretJusqua).toBeNull();
  });

  it('une page courte est la dernière : pas de requête supplémentaire', async () => {
    const b = banc(siteFictif(120));
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(b.departs.filter((d) => d.chemin.includes('page=')).length).toBe(4);
    expect(r.complete).toBe(true);
  });

  it('page courte avec moins d’exemplaires que le total annoncé : lecture incomplète, sans échec ni arrêt', async () => {
    const b = banc((chemin) =>
      chemin.includes('/stats') ? { statut: 200, json: statsJson(100) } : { statut: 200, json: { collection: [exemplaire(1)] } },
    );
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    // Rien n’a bougé côté site : pas de relecture inutile (lecture + contrôle de tête), abandon sans arrêt.
    expect(b.departs.filter((d) => d.chemin.includes('page=')).length).toBe(2);
    expect(r.issue).toBe('termine');
    expect(r.complete).toBe(false);
    expect(r.causeIncomplete).toBe('1 exemplaire(s) lu(s) pour 100 annoncé(s) par le site');
    expect(r.etat.derniereComplete).toBeNull();
  });
});

describe('ordonnanceur — cartes disparues du site (vendues, défaussées)', () => {
  const sansEdition = (n: number) => carteLocale(n, { });

  it('retire les cartes absentes sans édition locale, garde les éditées sans lien au site', async () => {
    const locales = [
      sansEdition(1),
      sansEdition(2),
      sansEdition(3),
      sansEdition(4),
      carteLocale(5, { note: 'à garder' }),
    ];
    const b = banc(siteFictif(3), collectionDe(locales), etatInitial());
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.collection.cartes.map((c) => c.id)).toEqual([idCarte(1), idCarte(2), idCarte(3), idCarte(5)]);
    const editee = r.collection.cartes.find((c) => c.id === idCarte(5))!;
    expect(editee.idsSite).toBeNull();
    expect(editee.note).toBe('à garder');
    expect(b.journal.join('\n')).toMatch(/1 retirée\(s\), 1 gardée\(s\)/);
  });

  it('garde, sans lien au site, une carte absente dont la valeur marchande a été saisie à la main (audit du 2026-12-06)', async () => {
    const locales = [sansEdition(1), sansEdition(2), sansEdition(3), carteLocale(4, { valeurMarchande: 30, valeurSaisie: true }), carteLocale(5, { valeurMarchande: 30 })];
    const b = banc(siteFictif(3), collectionDe(locales), etatInitial());
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.collection.cartes.map((c) => c.id)).toEqual([idCarte(1), idCarte(2), idCarte(3), idCarte(4)]);
    expect(r.collection.cartes.find((c) => c.id === idCarte(4))).toMatchObject({ idsSite: null, valeurMarchande: 30, valeurSaisie: true });
    expect(b.journal.join('\n')).toMatch(/1 retirée\(s\), 1 gardée\(s\)/);
  });

  it('ne retire rien au-delà de 10 cartes et de 10 % de la collection (changement de forme probable)', async () => {
    const locales = Array.from({ length: 40 }, (_, i) => sansEdition(i + 1));
    // Le site annonce plus de cartes distinctes qu'il n'en a été lu : l'état n'est pas prouvé, la garde s'applique.
    const base = siteFictif(5);
    const b = banc((chemin) => (chemin.startsWith('/api/my-collection/stats') ? { statut: 200, json: statsJson(5, 9) } : base(chemin)), collectionDe(locales), etatInitial());
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.collection.cartes).toHaveLength(40);
    expect(b.journal.join('\n')).toMatch(/trop pour un retrait automatique/);
  });

  it('retire plus de 10 % des cartes quand la lecture prouve l\u2019état du site (total et cartes distinctes égaux)', async () => {
    const locales = Array.from({ length: 40 }, (_, i) => sansEdition(i + 1));
    const b = banc(siteFictif(5), collectionDe(locales), etatInitial());
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.collection.cartes).toHaveLength(5);
  });

  // Audit du 2026-12-06 : le site renvoie `totalUnique: null` ; la preuve par les cartes distinctes ne s'appliquait donc jamais
  // et une collection gonflée (centaines de cartes vendues ou défaussées) n'était jamais nettoyée.
  const sansTotalUnique = (base: (chemin: string) => ReponseApi, total: number) => (chemin: string): ReponseApi =>
    chemin.startsWith('/api/my-collection/stats') ? { statut: 200, json: { total, totalUnique: null, tagOptions: [] } } : base(chemin);

  it('site sans « totalUnique » : retire plus de 10 % quand les cartes lues sont presque toutes connues ici', async () => {
    const locales = [...Array.from({ length: 40 }, (_, i) => sansEdition(i + 1)), carteLocale(41, { note: 'gardée' })];
    const b = banc(sansTotalUnique(siteFictif(5), 5), collectionDe(locales), etatInitial());
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.complete).toBe(true);
    expect(r.collection.cartes.map((c) => c.id)).toEqual([1, 2, 3, 4, 5, 41].map(idCarte));
    expect(r.collection.cartes.find((c) => c.id === idCarte(41))?.idsSite).toBeNull();
    expect(b.journal.join('\n')).toMatch(/35 retirée\(s\), 1 gardée\(s\)/);
  });

  it('site sans « totalUnique » : aucune carte lue connue ici (changement de forme probable), la garde des 10 % reste', async () => {
    const locales = Array.from({ length: 40 }, (_, i) => sansEdition(i + 101));
    const b = banc(sansTotalUnique(siteFictif(5), 5), collectionDe(locales), etatInitial());
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.collection.cartes).toHaveLength(45);
    expect(b.journal.join('\n')).toMatch(/40 carte\(s\) absente\(s\) du site : trop pour un retrait automatique/);
  });

  it('site sans « totalUnique » : 9 cartes lues sur 10 connues ici (90 % pile) suffisent à la preuve', async () => {
    const locales = [...Array.from({ length: 9 }, (_, i) => sansEdition(i + 1)), ...Array.from({ length: 30 }, (_, i) => sansEdition(i + 101))];
    const b = banc(sansTotalUnique(siteFictif(10), 10), collectionDe(locales), etatInitial());
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.collection.cartes).toHaveLength(10);
  });

  it('site sans « totalUnique » : moins de 90 % des cartes lues connues ici, la garde des 10 % reste', async () => {
    // 10 cartes lues dont 8 connues (80 %) ; 30 cartes locales absentes.
    const locales = [...Array.from({ length: 8 }, (_, i) => sansEdition(i + 1)), ...Array.from({ length: 30 }, (_, i) => sansEdition(i + 101))];
    const b = banc(sansTotalUnique(siteFictif(10), 10), collectionDe(locales), etatInitial());
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.collection.cartes).toHaveLength(40);
    expect(b.journal.join('\n')).toMatch(/trop pour un retrait automatique/);
  });

  it('un décalage de pagination (ligne répétée) ne fait rien retirer ni conclure trop tôt', async () => {
    // 100 exemplaires annoncés ; la page 1 répète la dernière ligne de la page 0 puis s’arrête avant la fin réelle.
    const tous = Array.from({ length: 100 }, (_, i) => exemplaire(i + 1));
    const b = banc((chemin) => {
      if (chemin.includes('/stats')) return { statut: 200, json: statsJson(100) };
      const p = Number(/page=(\d+)/.exec(chemin)![1]);
      const lignes = p === 0 ? tous.slice(0, 50) : p === 1 ? tous.slice(49, 98) : tous.slice(98);
      return { statut: 200, json: { collection: lignes } };
    }, collectionDe([sansEdition(100), sansEdition(99)]));
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.collection.cartes.some((c) => c.id === idCarte(100) && c.idsSite !== null)).toBe(true);
    expect(r.collection.cartes.some((c) => c.id === idCarte(99))).toBe(true);
  });

  it('collection vidée sur le site (total 0) : lecture complète, cartes non éditées retirées', async () => {
    const b = banc(siteFictif(0), collectionDe([sansEdition(1), sansEdition(2)]), etatInitial());
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.complete).toBe(true);
    expect(r.collection.cartes).toHaveLength(0);
  });

  it('prix et identifiants d’une carte retirée sont nettoyés', async () => {
    const etat = etatInitial();
    etat.cardIds[idCarte(9)] = 'card-9';
    etat.prix[idCarte(9)] = { valeur: 10, releveLe: T0 };
    const b = banc(siteFictif(2), collectionDe([sansEdition(9)]), etat);
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.etat.cardIds[idCarte(9)]).toBeUndefined();
    expect(r.etat.prix[idCarte(9)]).toBeUndefined();
  });

  it('retire aussi une carte dont l’exemplaire a été vendu quand le total baisse', async () => {
    const premier = banc(siteFictif(4));
    const r1 = await synchroniser({ ...premier.deps, maxPrix: 0 });
    const b = banc(siteFictif(3), r1.collection, r1.etat);
    const r2 = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r2.collection.cartes.map((c) => c.id)).toEqual([idCarte(1), idCarte(2), idCarte(3)]);
  });

  it('ne retire rien si le nombre d’exemplaires lus ne correspond pas au total annoncé', async () => {
    const locales = [1, 2, 3].map((n) => carteLocale(n));
    const b = banc((chemin) =>
      chemin.includes('/stats') ? { statut: 200, json: statsJson(5) } : { statut: 200, json: { collection: [exemplaire(1)] } },
    collectionDe(locales));
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.collection.cartes).toHaveLength(3);
  });

  it('ne retire rien si une carte de forme inattendue a été ignorée', async () => {
    const locales = [1, 2, 3].map((n) => carteLocale(n));
    const b = banc((chemin) =>
      chemin.includes('/stats') ? { statut: 200, json: statsJson(2) } : { statut: 200, json: { collection: [exemplaire(1), { id: 'x' }] } },
    collectionDe(locales));
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.collection.cartes).toHaveLength(3);
  });

  it('ne retire rien lors d’un arrêt anticipé (seules de nouvelles cartes en tête)', async () => {
    const siteTrie = (exemplaires: Array<ReturnType<typeof exemplaire>>, total: number) => (chemin: string): ReponseApi => {
      if (chemin.startsWith('/api/my-collection/stats')) return { statut: 200, json: statsJson(total) };
      const p = Number(/page=(\d+)/.exec(chemin)![1]);
      return { statut: 200, json: { collection: exemplaires.slice(p * 50, (p + 1) * 50) } };
    };
    const connus = Array.from({ length: 200 }, (_, i) => exemplaire(i + 1));
    const r1 = await synchroniser({ ...banc(siteTrie(connus, 200)).deps, maxPrix: 0 });
    const recents = Array.from({ length: 20 }, (_, i) => exemplaire(1000 + i));
    const r2 = await synchroniser({ ...banc(siteTrie([...recents, ...connus], 220), r1.collection, r1.etat).deps, maxPrix: 0 });
    expect(r2.collection.cartes).toHaveLength(220);
  });
});

describe('ordonnanceur — plafond sans total', () => {
  it('s\'arrête à MAX_PAGES_SANS_TOTAL pages si les stats sont illisibles et que le site ne finit jamais', async () => {
    const b = banc(
      (chemin) =>
        chemin.includes('/stats') ? { statut: 200, json: { forme: 'inattendue' } } : { statut: 200, json: { collection: Array.from({ length: 50 }, () => exemplaire(1)) } },
      collectionDe([]),
      etatInitial(),
      { maxPrix: 0 },
    );
    const r = await synchroniser(b.deps);
    expect(b.departs.filter((d) => d.chemin.includes('page=')).length).toBe(MAX_PAGES_SANS_TOTAL);
    expect(r.complete).toBe(false);
    expect(r.etat.derniereComplete).toBeNull();
  });
});

describe('ordonnanceur — critère 3 : prix', () => {
  const etatLu = (collection: Collection, ids: Record<string, string>): EtatOrdonnanceur => ({
    ...etatInitial(),
    total: collection.cartes.length,
    totalUnique: collection.cartes.length,
    signatureEtiquettes: '',
    derniereComplete: T0 - 1,
    cardIds: ids,
  });

  const cheminsPrix = (b: Banc) => b.departs.map((d) => d.chemin).filter((c) => c.includes("/price-history"));

  it('relève d’abord les valeurs absentes, puis périmées', async () => {
    const cartes = [
      carteLocale(1, { valeurMarchande: 50 }), // périmée (relevée il y a 40 j)
      carteLocale(2, { }), // absente
      carteLocale(3, { }), // absente
      carteLocale(4, { valeurMarchande: 60 }), // fraîche : à ne pas relever
    ];
    const collection = collectionDe(cartes);
    const ids = Object.fromEntries(cartes.map((c, i) => [c.id, `card-${i + 1}`]));
    const etat = etatLu(collection, ids);
    etat.prix[idCarte(1)] = { valeur: 50, releveLe: T0 - 40 * JOUR };
    etat.prix[idCarte(4)] = { valeur: 60, releveLe: T0 - 2 * JOUR };
    const b = banc(siteFictif(4), collection, etat);
    const r = await synchroniser(b.deps);
    expect(cheminsPrix(b).map((c) => /card-(\d)/.exec(c)![1])).toEqual(['2', '3', '1']);
    expect(r.collection.cartes.find((c) => c.id === idCarte(3))!.valeurMarchande).toBe(103);
    expect(r.collection.cartes.find((c) => c.id === idCarte(4))!.valeurMarchande).toBe(60);
    expect(r.prixReleves).toBe(3);
  });

  it('ne demande jamais le prix d’une carte absente de la lecture du jour (403 évité)', async () => {
    // Le site n’a que 2 cartes ; la carte locale n° 9 (déjà reliée, avec une édition locale) n’y est plus.
    const cartes = [carteLocale(1, {}), carteLocale(2, {}), carteLocale(9, { note: 'garder' })];
    const collection = collectionDe(cartes);
    const ids = Object.fromEntries(cartes.map((c) => [c.id, `card-${c.id.slice(-1)}`]));
    const b = banc(siteFictif(2), collection, etatLu(collection, ids));
    await synchroniser(b.deps);
    const demandes = cheminsPrix(b).map((c) => /card-(\d)/.exec(c)![1]);
    expect(demandes).not.toContain('9');
    expect(demandes.length).toBeGreaterThan(0);
  });

  it('la périodicité est de 30 jours', () => {
    expect(ancienneteMaxPrixMs).toBe(30 * JOUR);
  });

  it('rafraîchit les prix de plus de 30 jours, les plus anciens d’abord, et laisse les récents', async () => {
    const cartes = [1, 2, 3, 4].map((n) => carteLocale(n, { valeurMarchande: 50 + n }));
    const collection = collectionDe(cartes);
    const ids = Object.fromEntries(cartes.map((c, i) => [c.id, `card-${i + 1}`]));
    const etat = etatLu(collection, ids);
    etat.prix[idCarte(1)] = { valeur: 51, releveLe: T0 - 35 * JOUR };
    etat.prix[idCarte(2)] = { valeur: 52, releveLe: T0 - 50 * JOUR };
    etat.prix[idCarte(3)] = { valeur: 53, releveLe: T0 - 20 * JOUR }; // 20 jours : encore frais
    etat.prix[idCarte(4)] = { valeur: 54, releveLe: T0 - 1 * JOUR };
    const b = banc(siteFictif(4), collection, etat);
    const r = await synchroniser(b.deps);
    expect(cheminsPrix(b).map((c) => /card-(\d)/.exec(c)![1])).toEqual(['2', '1']);
    expect(r.etat.prix[idCarte(2)]?.releveLe).toBeGreaterThanOrEqual(T0);
    expect(r.etat.prix[idCarte(3)]?.releveLe).toBe(T0 - 20 * JOUR);
  });

  it('file des prix : les relevés d\u2019ancien format passent en dernier, et la limite par passage les coupe', async () => {
    const cartes = [1, 2, 3].map((n) => carteLocale(n, n === 3 ? {} : { valeurMarchande: 50 + n }));
    const collection = collectionDe(cartes);
    const ids = Object.fromEntries(cartes.map((c, i) => [c.id, `card-${i + 1}`]));
    const etat = etatLu(collection, ids);
    etat.prix[idCarte(3)] = { valeur: null, releveLe: T0 - 2 * JOUR }; // ancien format (sans v), valeur inconnue
    etat.prix[idCarte(1)] = { valeur: 51, releveLe: T0 - 40 * JOUR, v: 2 }; // périmé
    // carte 2 : jamais relevée
    const b = banc(siteFictif(3), collection, etat);
    await synchroniser(b.deps);
    expect(cheminsPrix(b).map((c) => /card-(\d)/.exec(c)![1])).toEqual(['2', '1', '3']);
    const b2 = banc(siteFictif(3), collection, etat);
    await synchroniser({ ...b2.deps, maxPrix: 2 });
    expect(cheminsPrix(b2).map((c) => /card-(\d)/.exec(c)![1])).toEqual(['2', '1']);
  });

  it('une carte sans route de prix (404) reste mémorisée 30 jours', async () => {
    const cartes = [carteLocale(1, {})];
    const collection = collectionDe(cartes);
    const etat = etatLu(collection, { [idCarte(1)]: 'card-1' });
    etat.prix[idCarte(1)] = { valeur: null, releveLe: T0 - 10 * JOUR, v: 2 };
    const b = banc(siteFictif(1), collection, etat);
    await synchroniser(b.deps);
    expect(cheminsPrix(b)).toEqual([]);
  });

  it('file des prix : cartes jamais relevées, puis relevés périmés ; une carte déjà relevée sans vente n’est pas relue (Alexis, 2026-12-07)', async () => {
    const cartes = [1, 2, 3, 4].map((n) => carteLocale(n, n === 4 ? {} : { valeurMarchande: 50 + n }));
    const collection = collectionDe(cartes);
    const ids = Object.fromEntries(cartes.map((c, i) => [c.id, `card-${i + 1}`]));
    const etat = etatLu(collection, ids);
    etat.prix[idCarte(1)] = { valeur: 51, releveLe: T0 - 40 * JOUR, v: 2 }; // périmé
    // carte 2 : jamais relevée (valeur connue, aucun relevé)
    etat.prix[idCarte(4)] = { valeur: null, releveLe: T0 - 5 * JOUR, v: 2 }; // déjà relevée sans vente : pas relue
    etat.prix[idCarte(3)] = { valeur: 53, releveLe: T0 - 45 * JOUR, v: 2 }; // périmé, plus ancien
    const b = banc(siteFictif(4), collection, etat);
    await synchroniser(b.deps);
    expect(cheminsPrix(b).map((c) => /card-(\d)/.exec(c)![1])).toEqual(['2', '3', '1']);
  });

  it('« Lire les prix non relevés » : seules les cartes sans valeur ni absence de vente confirmée depuis moins de 7 jours, sans plafond (2026-12-28)', async () => {
    const cartes = [1, 2, 3, 4, 5, 6].map((n) => carteLocale(n, n === 1 ? { valeurMarchande: 51 } : {}));
    const collection = collectionDe(cartes);
    const ids = Object.fromEntries(cartes.map((c, i) => [c.id, `card-${i + 1}`]));
    const etat = etatLu(collection, ids);
    etat.prix[idCarte(1)] = { valeur: 51, releveLe: T0 - 40 * JOUR, v: 2 }; // valeur connue (même périmée) : pas lue
    // carte 2 : jamais relevée
    etat.prix[idCarte(3)] = { valeur: null, releveLe: T0 - 2 * JOUR, v: 2, sansVente: true }; // confirmée récemment : pas lue
    etat.prix[idCarte(4)] = { valeur: null, releveLe: T0 - 10 * JOUR, v: 2, sansVente: true }; // confirmée il y a plus de 7 jours : lue
    etat.prix[idCarte(5)] = { valeur: null, releveLe: T0 - 20 * JOUR, v: 2 }; // relevé sans preuve (fusion entre PC) : lue, plus ancien
    etat.prix[idCarte(6)] = { valeur: null, releveLe: T0 - 3 * JOUR, v: 2, sansRoute: true }; // 404 récent : pas lue
    const b = banc(siteFictif(6), collection, etat);
    await synchroniser({ ...b.deps, prixNonReleves: true });
    expect(cheminsPrix(b).map((c) => /card-(\d)/.exec(c)![1])).toEqual(['2', '5', '4']);
  });

  it('prixNonReleve : une valeur connue (saisie à la main comprise) n’est jamais relue ; compterPrixNonReleves ne compte que les cartes possédées', () => {
    const saisie = carteLocale(1, { valeurMarchande: 4, valeurSaisie: true });
    expect(prixNonReleve(saisie, { valeur: null, releveLe: T0 - 40 * JOUR, v: 2 }, T0)).toBe(false);
    const libre = carteLocale(2, {});
    expect(prixNonReleve(libre, undefined, T0)).toBe(true);
    const nonReliee = { ...carteLocale(3, {}), idsSite: null };
    expect(compterPrixNonReleves([libre, nonReliee], { prix: {}, cardIds: { [libre.id]: 'card-2', [nonReliee.id]: 'card-3' } }, T0)).toBe(1);
  });

  it.each([
    ['avec une valeur précédente', { valeur: 52, releveLe: T0 - 40 * JOUR, v: 2 as const }],
    ['avec une absence de vente constatée', { valeur: null, releveLe: T0 - 40 * JOUR, v: 2 as const, sansVente: true }],
  ])('prix : une carte passée %s est redemandée dans 1 jour', async (_nom, precedent) => {
    const cartes = [carteLocale(1, precedent.valeur === null ? {} : { valeurMarchande: precedent.valeur })];
    const collection = collectionDe(cartes);
    const etat = etatLu(collection, { [idCarte(1)]: 'card-1' });
    etat.prix[idCarte(1)] = precedent;
    let demande = false;
    const b = banc((chemin) => (chemin.includes('card-1/price-history') ? { statut: 403, json: null } : siteFictif(1)(chemin)), collection, etat);
    const r = await synchroniser({
      ...b.deps,
      annoncerAttente: (a) => {
        if (a !== null && a.essai > SEUIL_AVERTISSEMENT_PRIX) demande = true;
      },
      passerCarteDemandee: () => {
        const d = demande;
        demande = false;
        return d;
      },
    });
    const rec = r.etat.prix[idCarte(1)]!;
    const echeance = rec.releveLe + peremptionPrixMs(rec);
    expect(Math.abs(echeance - (T0 + JOUR))).toBeLessThan(JOUR / 2 + 6 * 3_600_000);
    expect(echeance - r.etat.derniereComplete!).toBeGreaterThan(0);
  });

  it('une carte en 404 gardant une valeur précédente reste mémorisée 30 jours', async () => {
    const cartes = [carteLocale(1, { valeurMarchande: 50 })];
    const collection = collectionDe(cartes);
    const etat = etatLu(collection, { [idCarte(1)]: 'card-1' });
    etat.prix[idCarte(1)] = { valeur: 50, releveLe: T0 - 40 * JOUR, v: 2 };
    const b = banc((chemin) => (chemin.includes('/price-history') ? { statut: 404, json: null } : siteFictif(1)(chemin)), collection, etat);
    const r = await synchroniser(b.deps);
    expect(r.etat.prix[idCarte(1)]?.sansRoute).toBe(true);
    expect(peremptionPrixMs(r.etat.prix[idCarte(1)])).toBe(30 * JOUR);
    const b2 = banc(siteFictif(1), r.collection, { ...r.etat, derniereComplete: T0 - 1 });
    await synchroniser(b2.deps);
    expect(cheminsPrix(b2)).toEqual([]);
  });

  it('une absence de vente constatée est re-relevée après 30 jours', async () => {
    const cartes = [carteLocale(1, {})];
    const collection = collectionDe(cartes);
    const etat = etatLu(collection, { [idCarte(1)]: 'card-1' });
    etat.prix[idCarte(1)] = { valeur: null, releveLe: T0 - 31 * JOUR, v: 2, sansVente: true };
    const b = banc(siteFictif(1), collection, etat);
    await synchroniser(b.deps);
    expect(cheminsPrix(b).length).toBe(1);
  });

  it('ne relève pas et ne réécrit pas une valeur saisie à la main', async () => {
    const cartes = [carteLocale(1, { valeurMarchande: 999, valeurSaisie: true })];
    const etat = etatLu(collectionDe(cartes), { [idCarte(1)]: 'card-1' });
    const b = banc(siteFictif(1), collectionDe(cartes), etat);
    const r = await synchroniser(b.deps);
    expect(cheminsPrix(b)).toEqual([]);
    expect(r.collection.cartes[0]?.valeurMarchande).toBe(999);
  });

  it('écrase une valeur qu’elle avait elle-même relevée, sans signalement', async () => {
    const cartes = [carteLocale(1, { valeurMarchande: 50 })];
    const etat = etatLu(collectionDe(cartes), { [idCarte(1)]: 'card-1' });
    etat.prix[idCarte(1)] = { valeur: 50, releveLe: T0 - 40 * JOUR };
    const b = banc(siteFictif(1), collectionDe(cartes), etat);
    const r = await synchroniser(b.deps);
    expect(r.collection.cartes[0]?.valeurMarchande).toBe(101);
    expect(r.signalements).toEqual([]);
  });

  it('une valeur automatique sans plus aucune vente récente devient inconnue (audit du 2026-12-06)', async () => {
    const cartes = [carteLocale(1, { valeurMarchande: 50 })];
    const etat = etatLu(collectionDe(cartes), { [idCarte(1)]: 'card-1' });
    etat.prix[idCarte(1)] = { valeur: 50, releveLe: T0 - 40 * JOUR, v: 2 };
    const b = banc(siteFictif(1, { prix: () => null }), collectionDe(cartes), etat);
    const r = await synchroniser(b.deps);
    expect(r.etat.prix[idCarte(1)]).toMatchObject({ valeur: null, sansVente: true });
    expect(r.collection.cartes[0]?.valeurMarchande).toBeNull();
  });

  it('une valeur saisie à la main reste quand le site n’a plus de vente récente', async () => {
    const cartes = [carteLocale(1, { valeurMarchande: 50, valeurSaisie: true })];
    const etat = etatLu(collectionDe(cartes), { [idCarte(1)]: 'card-1' });
    const b = banc(siteFictif(1, { prix: () => null }), collectionDe(cartes), etat);
    const r = await synchroniser(b.deps);
    expect(cheminsPrix(b)).toEqual([]);
    expect(r.collection.cartes[0]).toMatchObject({ valeurMarchande: 50, valeurSaisie: true });
  });

  it('remet sur son dernier relevé une valeur figée par l’ancienne règle, sans requête de plus (audit du 2026-12-06)', async () => {
    // Ancienne règle : une valeur restée d'un vieux relevé après « aucune vente récente » passait ensuite pour une saisie à la main.
    const cartes = [carteLocale(1, { valeurMarchande: 22 }), carteLocale(2, { valeurMarchande: 30 })];
    const etat = etatLu(collectionDe(cartes), { [idCarte(1)]: 'card-1', [idCarte(2)]: 'card-2' });
    etat.prix[idCarte(1)] = { valeur: null, releveLe: T0 - JOUR, v: 2, sansVente: true, ancienMax: 55 };
    etat.prix[idCarte(2)] = { valeur: 25, releveLe: T0 - JOUR, v: 2 };
    const b = banc(siteFictif(2), collectionDe(cartes), etat);
    const r = await synchroniser(b.deps);
    expect(cheminsPrix(b)).toEqual([]);
    expect(r.collection.cartes.map((c) => c.valeurMarchande)).toEqual([null, 25]);
    expect(r.signalements).toEqual([]);
    expect(b.journal.join('\n')).toMatch(/2 valeur\(s\) marchande\(s\) automatique\(s\) remise\(s\) sur le dernier prix relevé/);
    // Une ligne par carte : une valeur tapée avant la marque de saisie peut être retrouvée et retapée.
    expect(b.journal.join('\n')).toMatch(/Valeur marchande de « Carte 1 » remise sur le dernier prix relevé : 22 → inconnue/);
    expect(b.journal.join('\n')).toMatch(/Valeur marchande de « Carte 2 » remise sur le dernier prix relevé : 30 → 25/);
  });

  it('une carte à valeur sans relevé, passée en 404, garde sa valeur (pas d’alignement sur un relevé vide)', async () => {
    const cartes = [carteLocale(1, { valeurMarchande: 40 })];
    const etat = etatLu(collectionDe(cartes), { [idCarte(1)]: 'card-1' });
    const b = banc((chemin) => (chemin.includes('/price-history') ? { statut: 404, json: null } : siteFictif(1)(chemin)), collectionDe(cartes), etat);
    const r = await synchroniser(b.deps);
    expect(r.etat.prix[idCarte(1)]).toMatchObject({ valeur: 40, sansRoute: true });
    const b2 = banc(siteFictif(1), r.collection, { ...r.etat, derniereComplete: T0 - 1 });
    const r2 = await synchroniser(b2.deps);
    expect(r2.collection.cartes[0]?.valeurMarchande).toBe(40);
  });

  it('pose la valeur marchande et la tendance lues dans price-history', async () => {
    const cartes = [1].map((n) => carteLocale(n, { }));
    const b = banc(siteFictif(1), collectionDe(cartes), etatLu(collectionDe(cartes), { [cartes[0]!.id]: 'card-1' }));
    const r = await synchroniser(b.deps);
    expect(r.etat.prix[cartes[0]!.id]?.valeur).toBe(101);
    expect(r.etat.prix[cartes[0]!.id]?.tendance).toEqual({ variationPct: null, min4: 1, max4: 500, ventes4: 3 });
  });

  it('n’emploie que la route /price-history pour les prix', async () => {
    const cartes = [1, 2, 3].map((n) => carteLocale(n, { }));
    const ids = Object.fromEntries(cartes.map((c, i) => [c.id, `card-${i + 1}`]));
    const b = banc(siteFictif(3), collectionDe(cartes), etatLu(collectionDe(cartes), ids));
    await synchroniser(b.deps);
    const ventes = b.departs.map((d) => d.chemin).filter((c) => c.includes("/price-history"));
    expect(ventes.length).toBe(3);
    expect(ventes.every((c) => c.endsWith('/price-history'))).toBe(true);
  });

  it('une rareté absente de la réponse ne compte pas comme un échec et n’est pas redemandée avant 30 jours', async () => {
    const cartes = [carteLocale(1, { })];
    const etat = etatLu(collectionDe(cartes), { [idCarte(1)]: 'card-1' });
    const b = banc(siteFictif(1, { prix: () => null }), collectionDe(cartes), etat);
    const r = await synchroniser(b.deps);
    expect(r.issue).toBe('termine');
    expect(r.collection.cartes[0]?.valeurMarchande).toBeNull();
    const b2 = banc(siteFictif(1, { prix: () => null }), r.collection, r.etat);
    await synchroniser(b2.deps);
    expect(cheminsPrix(b2)).toEqual([]);
  });

  it('plafonne le nombre de prix relevés par exécution', async () => {
    const cartes = [1, 2, 3, 4].map((n) => carteLocale(n, { }));
    const ids = Object.fromEntries(cartes.map((c, i) => [c.id, `card-${i + 1}`]));
    const b = banc(siteFictif(4), collectionDe(cartes), etatLu(collectionDe(cartes), ids));
    const r = await synchroniser({ ...b.deps, maxPrix: 2 });
    expect(r.prixReleves).toBe(2);
  });
});

describe('ordonnanceur — critère 4 : cadence et arrêts', () => {
  it('sépare deux requêtes d’au moins 0,2 s, sans plafond par minute, une seule en vol', async () => {
    const b = banc(siteFictif(8000));
    await synchroniser({ ...b.deps, maxPrix: 0 });
    const t = b.departs.map((d) => d.t);
    expect(t.length).toBeGreaterThan(100);
    for (let i = 1; i < t.length; i++) expect((t[i] ?? 0) - (t[i - 1] ?? 0)).toBeGreaterThanOrEqual(INTERVALLE_MS);
    expect(b.enVolMax()).toBe(1);
  });

  it('attend l’intervalle minimal depuis la dernière requête d’une exécution précédente', async () => {
    const etat = etatInitial();
    etat.requetes = [T0 - 50];
    const b = banc(siteFictif(1), collectionDe([]), etat);
    await synchroniser({ ...b.deps, maxPrix: 0 });
    expect((b.departs[0]?.t ?? 0) - (T0 - 50)).toBeGreaterThanOrEqual(INTERVALLE_MS);
  });

  it('borne l’historique des requêtes conservé dans l’état à 20 entrées', async () => {
    const b = banc(siteFictif(8000));
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(b.departs.length).toBeGreaterThan(20);
    expect(r.etat.requetes.length).toBeLessThanOrEqual(20);
  });

  it('relance explicite (forcer) : passe outre la pause de 30 min, mais un nouvel arrêt rouvre la pause', async () => {
    const b = banc((chemin, n) => (n === 2 ? { statut: 403, json: null } : siteFictif(10)(chemin)));
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.etat.arretJusqua).not.toBeNull();
    const b2 = banc(siteFictif(10), r.collection, r.etat);
    b2.horloge.t = r.etat.arretJusqua! - 60_000;
    const r2 = await synchroniser({ ...b2.deps, maxPrix: 0, forcer: true });
    expect(r2.issue).toBe('termine');
    expect(b2.departs.length).toBeGreaterThan(0);
    // Le site refuse encore : arrêt immédiat et nouvelle pause.
    const b3 = banc(() => ({ statut: 429, json: null }), r.collection, r.etat);
    b3.horloge.t = r.etat.arretJusqua! - 60_000;
    const r3 = await synchroniser({ ...b3.deps, forcer: true });
    expect(r3.issue).toBe('arret');
    expect(b3.departs).toHaveLength(1);
    expect(r3.etat.arretJusqua).toBe(b3.horloge.t + PAUSE_APRES_ARRET_MS);
  });

  it.each([401, 403, 429])('arrêt immédiat sur %i, sans reprise avant 30 min', async (code) => {
    const b = banc((chemin, n) => (n === 2 ? { statut: code, json: null } : siteFictif(10)(chemin)));
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.issue).toBe('arret');
    expect(r.raison).toBe('code-http');
    expect(r.codeHttp).toBe(code);
    expect(b.departs.length).toBe(2);
    expect(r.etat.arretJusqua).toBe(b.horloge.t + PAUSE_APRES_ARRET_MS);
    expect(b.journal.join('\n')).toContain(String(code));

    // 29 min plus tard : aucune requête
    const b2 = banc(siteFictif(10), r.collection, r.etat);
    b2.horloge.t = r.etat.arretJusqua! - 60_000;
    const r2 = await synchroniser(b2.deps);
    expect(r2.issue).toBe('repos');
    expect(b2.departs).toEqual([]);
    // après 30 min : reprise
    const b3 = banc(siteFictif(10), r.collection, r.etat);
    b3.horloge.t = r.etat.arretJusqua!;
    const r3 = await synchroniser({ ...b3.deps, maxPrix: 0 });
    expect(r3.issue).toBe('termine');
  });

  it('prix : une série de 404 ne déclenche aucune pause', async () => {
    const site = siteFictif(8);
    const b = banc((chemin) => (/card-[0-9]+\/price-history/.test(chemin) ? { statut: 404, json: null } : site(chemin)));
    const r = await synchroniser(b.deps);
    expect(r.issue).toBe('termine');
    expect(b.journal.join('\n')).not.toContain('limitation de débit possible');
  })

  it('prix : une erreur 403 attend 5 s puis redemande la même carte, sans arrêt ni plafond', async () => {
    const site = siteFictif(4);
    let refus = 0;
    const b = banc((chemin) => {
      if (chemin.includes('card-2/price-history') && refus < 3) {
        refus += 1;
        return { statut: 403, json: null };
      }
      return site(chemin);
    });
    const r = await synchroniser(b.deps);
    expect(r.issue).toBe('termine');
    expect(r.etat.arretJusqua).toBeNull();
    expect(r.prixReleves).toBe(4);
    const essais = b.departs.filter((d) => d.chemin.includes('card-2/price-history'));
    expect(essais).toHaveLength(4);
    // Attente de 5 s, puis 10 s, puis 15 s : +5 s à chaque nouvel échec de la même carte.
    expect(essais[1]!.t - essais[0]!.t).toBeGreaterThanOrEqual(5_000);
    expect(essais[2]!.t - essais[1]!.t).toBeGreaterThanOrEqual(10_000);
    expect(essais[3]!.t - essais[2]!.t).toBeGreaterThanOrEqual(15_000);
    expect(b.journal.join('\n')).toContain('en attente');
  })

  it('prix : 429 répétés (plus de 5) : aucune limite, la synchro attend jusqu’au succès', async () => {
    const site = siteFictif(3);
    let refus = 0;
    const b = banc((chemin) => (chemin.includes('card-1/price-history') && refus++ < 8 ? { statut: 429, json: null } : site(chemin)));
    const r = await synchroniser(b.deps);
    expect(r.issue).toBe('termine');
    expect(r.prixReleves).toBe(3);
    expect(b.departs.filter((d) => d.chemin.includes('card-1/price-history'))).toHaveLength(9);
  })

  it('prix : la vérification anti-bot met la phase en attente (message clair) et reprend dès que le joueur l’a franchie', async () => {
    const site = siteFictif(3);
    let verif = 2;
    const attentes: Array<{ verification: boolean; codeHttp: number | null } | null> = [];
    const b = banc((chemin) => (chemin.includes('card-2/price-history') && verif-- > 0 ? { statut: 403, json: { code: 'human_verification_required' } } : site(chemin)));
    const r = await synchroniser({ ...b.deps, annoncerAttente: (a) => attentes.push(a === null ? null : { verification: a.verification, codeHttp: a.codeHttp }) });
    expect(r.issue).toBe('termine');
    expect(r.prixReleves).toBe(3);
    expect(attentes.filter((a) => a?.verification === true)).toHaveLength(2);
    expect(attentes.at(-1)).toBeNull();
    expect(b.journal.join('\n')).toContain('anti-bot');
  })

  it('prix : une réponse vide ou une erreur réseau attend aussi 5 s, 10 s… puis redemande', async () => {
    const site = siteFictif(3);
    let n = 0;
    const b = banc((chemin) => {
      if (chemin.includes('card-2/price-history')) {
        n += 1;
        if (n === 1) return { statut: 200, json: null };
        if (n === 2) throw new Error('réseau');
      }
      return site(chemin);
    });
    const r = await synchroniser(b.deps);
    expect(r.issue).toBe('termine');
    const essais = b.departs.filter((d) => d.chemin.includes('card-2/price-history'));
    expect(essais).toHaveLength(3);
    expect(essais[1]!.t - essais[0]!.t).toBeGreaterThanOrEqual(5_000);
    expect(essais[2]!.t - essais[1]!.t).toBeGreaterThanOrEqual(10_000);
    expect(r.etat.prix[idCarte(2)]?.valeur).toBe(102);
  })

  it('prix : seul le joueur arrête une attente (arrêt manuel pendant la pause), sans pause de 30 min', async () => {
    const site = siteFictif(3);
    let arret = false;
    const b = banc((chemin) => {
      if (chemin.includes('card-2/price-history')) {
        arret = true;
        return { statut: 403, json: null };
      }
      return site(chemin);
    });
    const r = await synchroniser({ ...b.deps, arretDemande: () => arret });
    expect(r.issue).toBe('arret');
    expect(r.raison).toBe('manuel');
    expect(r.etat.arretJusqua).toBeNull();
  })

  it('prix : « passer cette carte » : un clic fait avant l’avertissement est périmé, la phase continue d’attendre', async () => {
    const site = siteFictif(3);
    let demande = false;
    let arret = false;
    const b = banc((chemin) => (chemin.includes('card-2/price-history') ? { statut: 403, json: null } : site(chemin)));
    const r = await synchroniser({
      ...b.deps,
      annoncerAttente: (a) => {
        if (a !== null && a.essai === 2) demande = true;
        if (a !== null && a.essai >= SEUIL_AVERTISSEMENT_PRIX + 2) arret = true;
      },
      passerCarteDemandee: () => {
        const d = demande;
        demande = false;
        return d;
      },
      arretDemande: () => arret,
    });
    expect(r.issue).toBe('arret');
    expect(b.journal.join('\n')).not.toContain('passée à la demande du joueur');
    expect(b.departs.filter((d) => d.chemin.includes('card-2/price-history')).length).toBeGreaterThan(SEUIL_AVERTISSEMENT_PRIX);
  })

  it('prix : « passer cette carte » : un clic fait une fois l’avertissement affiché passe la carte (redemandée dans 1 jour)', async () => {
    const site = siteFictif(3);
    let demande = false;
    const b = banc((chemin) => (chemin.includes('card-2/price-history') ? { statut: 403, json: null } : site(chemin)));
    const r = await synchroniser({
      ...b.deps,
      annoncerAttente: (a) => {
        if (a !== null && a.essai > SEUIL_AVERTISSEMENT_PRIX) demande = true;
      },
      passerCarteDemandee: () => {
        const d = demande;
        demande = false;
        return d;
      },
    });
    expect(r.issue).toBe('termine');
    expect(b.journal.join('\n')).toContain('passée à la demande du joueur');
    expect(r.etat.prix[idCarte(2)]?.valeur).toBeNull();
  })

  it('prix : un clic resté levé depuis la carte précédente ne passe pas la carte suivante', async () => {
    const site = siteFictif(4);
    let demande = true; // clic périmé levé avant la carte 2
    let arret = false;
    const b = banc((chemin) => (chemin.includes('card-2/price-history') ? { statut: 403, json: null } : site(chemin)));
    const r = await synchroniser({
      ...b.deps,
      annoncerAttente: (a) => {
        if (a !== null && a.essai >= SEUIL_AVERTISSEMENT_PRIX + 1) arret = true;
      },
      passerCarteDemandee: () => {
        const d = demande;
        demande = false;
        return d;
      },
      arretDemande: () => arret,
    });
    expect(r.issue).toBe('arret');
    expect(b.journal.join('\n')).not.toContain('passée à la demande du joueur');
  })

  it('prix : un 404 isolé (carte sans marché) est ignoré sans attente et mémorisé', async () => {
    const site = siteFictif(4);
    const b = banc((chemin) => (chemin.includes('card-2/price-history') ? { statut: 404, json: null } : site(chemin)));
    const r = await synchroniser(b.deps);
    expect(r.issue).toBe('termine');
    expect(r.prixReleves).toBe(3);
    expect(b.departs.filter((d) => d.chemin.includes('card-2/price-history'))).toHaveLength(1);
    expect(r.etat.prix[idCarte(2)]?.valeur).toBeNull();
  })

  it('prix : deux demandes de prix sont espacées d’au moins l’intervalle et de la pause de prix', async () => {
    const b = banc(siteFictif(5));
    await synchroniser(b.deps);
    const ventes = b.departs.filter((d) => d.chemin.includes("/price-history"));
    const ecarts = ventes.slice(1).map((d, i) => d.t - (ventes[i]?.t ?? 0));
    expect(Math.min(...ecarts)).toBeGreaterThanOrEqual(INTERVALLE_MS + PAUSE_PRIX_MS);
  })

  it('lecture : le nom de l’erreur réseau est journalisé (stats, pages)', async () => {
    const b = banc(() => {
      const e = new Error('hors ligne');
      e.name = 'TypeError';
      throw e;
    });
    await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(b.journal.join('\n')).toContain('réseau : TypeError');
  })

  it('prix : le compteur de prix terminés ne suit pas les essais', async () => {
    const site = siteFictif(3);
    let refus = 2;
    let termines = 0;
    const b = banc((chemin) => (chemin.includes('card-2/price-history') && refus-- > 0 ? { statut: 429, json: null } : site(chemin)));
    await synchroniser({ ...b.deps, prixTermine: () => (termines += 1) });
    expect(termines).toBe(3);
  })

  it('prix : 100 lectures au plus par passage, le reste à la synchro suivante, sans pause', async () => {
    const b = banc(siteFictif(150));
    const r = await synchroniser(b.deps);
    expect(r.issue).toBe('termine');
    const ventes = b.departs.filter((d) => d.chemin.includes("/price-history"));
    expect(ventes).toHaveLength(100);
    const ecarts = ventes.slice(1).map((d, i) => d.t - (ventes[i]?.t ?? 0));
    expect(Math.max(...ecarts)).toBeLessThan(2_000);
    expect(b.journal.some((m) => m.startsWith('Pause de'))).toBe(false);
  })

  it('prix : une vraie absence de vente est notée sans erreur, mémorisée et sans pause', async () => {
    const b = banc(siteFictif(3, { prix: () => null }));
    const r = await synchroniser(b.deps);
    expect(r.issue).toBe('termine');
    expect(b.journal.some((m) => m.startsWith('Aucune vente enregistrée'))).toBe(true);
    expect(b.journal.some((m) => m.includes('réponse vide'))).toBe(false);
    expect(r.etat.prix[idCarte(1)]?.valeur).toBeNull();
  })

  it('prix : sansVente posé seulement sur une absence prouvée (rareté absente), pas sur un 404 ni une forme illisible', async () => {
    const prouvee = await synchroniser(banc(siteFictif(2, { prix: () => null })).deps);
    expect(prouvee.etat.prix[idCarte(1)]?.sansVente).toBe(true);
    const site404 = siteFictif(2);
    const b404 = banc((chemin) => (/price-history/.test(chemin) ? { statut: 404, json: null } : site404(chemin)));
    const r404 = await synchroniser(b404.deps);
    expect(r404.etat.prix[idCarte(1)]?.sansVente).toBeUndefined();
    const avecValeur = await synchroniser(banc(siteFictif(2)).deps);
    expect(avecValeur.etat.prix[idCarte(1)]?.sansVente).toBeUndefined();
  })

  it('prix : une rareté avec des ventes seulement anciennes pose sansVente et le plus haut prix ancien (2026-11-24)', async () => {
    const site = siteFictif(2);
    const b = banc((chemin) => (/price-history/.test(chemin) ? { statut: 200, json: { by_rarity: { R: { weekly: [{ start: '1970-01-05', avg: 40, min: 30, max: 50, count: 2 }, { start: '1970-01-12', avg: 7, min: 7, max: 7, count: 1 }], monthly: [] } } } } : site(chemin)));
    const r = await synchroniser(b.deps);
    expect(r.etat.prix[idCarte(1)]).toMatchObject({ valeur: null, sansVente: true, ancienMax: 40, v: 2 });
  })

  it('prix : un relevé nul d’avant la règle (sans v) est redemandé une fois, pas un 404 marqué', async () => {
    const b = banc(siteFictif(2, { prix: () => null }));
    const premiere = await synchroniser(b.deps);
    const vieux = { ...premiere.etat, prix: { [idCarte(1)]: { valeur: null, releveLe: b.horloge.t }, [idCarte(2)]: { valeur: null, releveLe: b.horloge.t, v: 2 as const } } };
    const b2 = banc(siteFictif(2, { prix: () => null }), b.enregistrements[b.enregistrements.length - 1]!.collection, vieux);
    await synchroniser(b2.deps);
    const redemandes = b2.departs.filter((d) => d.chemin.includes('/price-history'));
    expect(redemandes).toHaveLength(1);
  })

  it('un 429 sur une page ou les stats arrête tout de suite, sans pause ni reprise', async () => {
    const site = siteFictif(4);
    const b = banc((chemin) => (/page=/.test(chemin) ? { statut: 429, json: null } : site(chemin)));
    const r = await synchroniser(b.deps);
    expect(r.issue).toBe('arret');
    expect(r.codeHttp).toBe(429);
    expect(b.departs.filter((d) => /page=/.test(d.chemin))).toHaveLength(1);
  })

  it('la vérification anti-bot sur une page arrête tout de suite', async () => {
    const site = siteFictif(4);
    const b = banc((chemin) => (/page=/.test(chemin) ? { statut: 403, json: { code: 'human_verification_required' } } : site(chemin)));
    const r = await synchroniser(b.deps);
    expect(r.issue).toBe('arret');
    expect(r.codeHttp).toBe(403);
    expect(b.departs.filter((d) => /page=/.test(d.chemin))).toHaveLength(1);
  })

  it('prix : le bail est renouvelé pendant la pause de 429', async () => {
    const site = siteFictif(3);
    let deja = false;
    const b = banc((chemin) => {
      if (chemin.includes('card-2/price-history') && !deja) {
        deja = true;
        return { statut: 429, json: null };
      }
      return site(chemin);
    });
    const ecrits: number[] = [];
    const ecrire = b.deps.bail.ecrire.bind(b.deps.bail);
    b.deps.bail.ecrire = async (v: number | null) => {
      if (v !== null) ecrits.push(v);
      return ecrire(v);
    };
    await synchroniser(b.deps);
    expect(ecrits.filter((v) => v > 0).length).toBeGreaterThan(10);
  })

  it('prix : un arrêt demandé pendant la pause de 429 est pris en compte', async () => {
    const site = siteFictif(4);
    let arret = false;
    const b = banc(
      (chemin) => {
        if (chemin.includes('card-2/price-history')) {
          arret = true;
          return { statut: 429, json: null };
        }
        return site(chemin);
      },
      collectionDe([]),
      etatInitial(),
      { arretDemande: () => arret },
    );
    const r = await synchroniser(b.deps);
    expect(r.issue).toBe('arret');
    expect(r.raison).toBe('manuel');
    expect(b.departs.filter((d) => d.chemin.includes('card-2/price-history'))).toHaveLength(1);
  })

  it('ventes : rien en vente (compteur absent) = 0 vente, sans erreur ni arrêt', async () => {
    const site = siteFictif(2);
    const b = banc((chemin) => (chemin === '/api/marketplace/mine' ? { statut: 200, json: { maxConcurrentAuctions: 5 } } : site(chemin)));
    const r = await synchroniser(b.deps);
    expect(r.issue).toBe('termine');
    expect(r.complete).toBe(true);
    expect(r.etat.ventesSite).toMatchObject({ enCours: 0, max: 5 });
  })

  it('ventes : réponse inexploitable ou 404 = ignorée et journalisée, sans arrêt ni pause', async () => {
    for (const reponse of [{ statut: 404, json: null }, { statut: 200, json: [] }]) {
      const site = siteFictif(2);
      const b = banc((chemin) => (chemin === '/api/marketplace/mine' ? reponse : site(chemin)));
      const r = await synchroniser(b.deps);
      expect(r.issue).toBe('termine');
      expect(r.complete).toBe(true);
      expect(r.etat.arretJusqua).toBeNull();
      expect(b.journal.some((m) => m.startsWith('Ventes :'))).toBe(true);
    }
  })

  it('plusieurs échecs d’affilée (statut 500, transport en erreur, forme inattendue) n’arrêtent plus la synchro', async () => {
    const reponses: Array<() => ReponseApi> = [
      () => ({ statut: 200, json: statsJson(200) }),
      () => ({ statut: 500, json: null }),
      () => {
        throw new Error('réseau');
      },
      () => ({ statut: 200, json: { inattendu: true } }),
      () => ({ statut: 200, json: { collection: [] } }),
    ];
    const b = banc((_c, n) => (reponses[n - 1] ?? (() => ({ statut: 200, json: { collection: [] } })))());
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.issue).toBe('termine');
    expect(r.raison).not.toBe('echecs');
    expect(r.complete).toBe(false);
    expect(r.etat.arretJusqua).toBeNull();
  });

  it('un échec isolé n’arrête pas la synchro mais la rend incomplète', async () => {
    const site = siteFictif(4);
    const b = banc((chemin, n) => (n === 2 ? { statut: 500, json: null } : site(chemin)));
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.issue).toBe('termine');
    expect(r.complete).toBe(false);
    expect(r.etat.derniereComplete).toBeNull();
  });

  it('une lecture incomplète garde la date de la dernière lecture complète (elle ne l’efface plus)', async () => {
    const site = siteFictif(4);
    const etat = { ...etatInitial(), derniereComplete: T0 - JOUR };
    const b = banc((chemin, n) => (n === 2 ? { statut: 500, json: null } : site(chemin)), collectionDe([]), etat);
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.complete).toBe(false);
    expect(r.etat.derniereComplete).toBe(T0 - JOUR);
  });

  it('des échecs sautés, séparés ou non par des lectures réussies, laissent la synchro aller au bout', async () => {
    const site = siteFictif(10);
    const b = banc((chemin, n) => (n === 2 || n === 4 || n === 6 ? { statut: 500, json: null } : site(chemin)));
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.issue).toBe('termine');
    expect(r.raison).not.toBe('echecs');
    expect(r.complete).toBe(false);
  })

  it('s’arrête sur demande manuelle avant la requête suivante', async () => {
    const b = banc(siteFictif(10));
    const r = await synchroniser({ ...b.deps, maxPrix: 0, arretDemande: () => b.departs.length >= 2 });
    expect(r.issue).toBe('arret');
    expect(r.raison).toBe('manuel');
    expect(b.departs.length).toBe(2);
    expect(r.etat.arretJusqua).toBeNull(); // un arrêt voulu n’impose pas de pause de 30 min
  });

  it('n’envoie jamais autre chose qu’un chemin de lecture connu', async () => {
    const cartes = [carteLocale(1, { })];
    const b = banc(siteFictif(5), collectionDe(cartes), { ...etatInitial(), cardIds: { [idCarte(1)]: 'card-1' } });
    await synchroniser(b.deps);
    for (const d of b.departs) {
      expect(d.chemin).toMatch(
        /^\/api\/(my-collection\/stats\?sort=added|my-collection\?sort=(?:added|rarity)&page=\d+&stats=0|marketplace\/mine|marketplace\/cards\/[A-Za-z0-9_-]+\/price-history)$/,
      );
    }
  });
});

describe('ordonnanceur — critère 5 : bail et décisions manuelles', () => {
  it('ne fait rien si un bail non expiré est tenu', async () => {
    const b = banc(siteFictif(2));
    b.bail.valeur = b.horloge.t + 60_000;
    const r = await synchroniser(b.deps);
    expect(r.issue).toBe('bail-occupe');
    expect(b.departs).toEqual([]);
  });

  it('reprend un bail expiré, le renouvelle à chaque requête et le libère à la fin', async () => {
    const b = banc(siteFictif(2));
    b.bail.valeur = b.horloge.t - 1;
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.issue).toBe('termine');
    expect(b.bail.ecritures.length).toBeGreaterThanOrEqual(b.departs.length + 1);
    expect(b.bail.valeur).toBeNull();
  });

  it('libère le bail même après un arrêt', async () => {
    const b = banc(() => ({ statut: 403, json: null }));
    await synchroniser(b.deps);
    expect(b.bail.valeur).toBeNull();
  });

  it('deux synchros simultanées : la seconde est refusée', async () => {
    const b = banc(siteFictif(2));
    const [a, c] = await Promise.all([synchroniser({ ...b.deps, maxPrix: 0 }), synchroniser({ ...b.deps, maxPrix: 0 })]);
    expect([a.issue, c.issue].sort()).toEqual(['bail-occupe', 'termine']);
  });

  it('ne modifie jamais une édition locale (prix cible, note, ami)', async () => {
    const decidee = carteLocale(1, { prixCible: 42, note: 'ma note', ami: 'Léa', quantite: 3, valeurMarchande: 7, valeurSaisie: true });
    const b = banc(siteFictif(2), collectionDe([decidee]), { ...etatInitial(), cardIds: { [idCarte(1)]: 'card-1' } });
    const r = await synchroniser(b.deps);
    const apres = r.collection.cartes.find((c) => c.id === idCarte(1))!;
    expect(apres).toMatchObject({ prixCible: 42, note: 'ma note', ami: 'Léa', valeurMarchande: 7 });
    expect(apres.quantite).toBe(1); // les faits du site sont mis à jour
  });

  it('enregistre après chaque page et chaque prix, sans jeton ni en-tête dans l’état', async () => {
    const cartes = [carteLocale(1, { })];
    const b = banc(siteFictif(2), collectionDe(cartes), { ...etatInitial(), cardIds: { [idCarte(1)]: 'card-1' } });
    const r = await synchroniser(b.deps);
    expect(b.enregistrements.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(r.etat)).not.toMatch(/token|jeton|authorization|cookie/i);
  });
});

describe('ordonnanceur — délai variable et enchères du site', () => {
  it('la gigue allonge l’attente entre deux requêtes, jamais ne la raccourcit', async () => {
    const b = banc(siteFictif(2));
    const gigues = [1500, -50, 4000];
    let i = 0;
    await synchroniser({ ...b.deps, maxPrix: 0, gigue: () => gigues[i++ % gigues.length] ?? 0 });
    const t = b.departs.map((d) => d.t);
    for (let k = 1; k < t.length; k++) expect((t[k] ?? 0) - (t[k - 1] ?? 0)).toBeGreaterThanOrEqual(INTERVALLE_MS);
    expect(new Set(t.slice(1).map((x, k) => x - (t[k] ?? 0))).size).toBeGreaterThan(1);
  });

  it('relève les enchères en cours sur le site (marketplace/mine) sans compter d’échec', async () => {
    const site = siteFictif(1);
    const b = banc((chemin) =>
      chemin === '/api/marketplace/mine' ? { statut: 200, json: { sellingCount: 3, maxConcurrentAuctions: 5 } } : site(chemin),
    );
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.etat.ventesSite).toMatchObject({ enCours: 3, max: 5 });
  });

  it('une réponse 500 ou illisible de marketplace/mine ne compte pas comme échec', async () => {
    const site = siteFictif(1);
    const b = banc((chemin) => (chemin === '/api/marketplace/mine' ? { statut: 500, json: null } : site(chemin)));
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.complete).toBe(true);
    expect(r.etat.ventesSite ?? null).toBeNull();
    expect(b.journal.join('\n')).not.toMatch(/Échec/);
  });
});


describe('ordonnanceur — robustesse aux changements pendant la lecture (Alexis, 2026-11-14)', () => {
  type Ex = ReturnType<typeof exemplaire>;
  /** Site mobile : `avant(page, monde)` peut modifier la collection juste avant de servir une page. */
  function siteMobile(n: number, avant: (page: number, monde: Ex[]) => void) {
    const monde: Ex[] = Array.from({ length: n }, (_, i) => exemplaire(i + 1));
    const nbPassesPage0 = { v: 0 };
    return {
      monde,
      reponse: (chemin: string): ReponseApi => {
        if (chemin.startsWith('/api/my-collection/stats')) return { statut: 200, json: statsJson(monde.length) };
        const page = /\/api\/my-collection\?.*page=(\d+)/.exec(chemin);
        if (page) {
          const p = Number(page[1]);
          if (p === 0) nbPassesPage0.v += 1;
          avant(p, monde);
          return { statut: 200, json: { collection: monde.slice(p * 50, (p + 1) * 50) } };
        }
        return { statut: 404, json: {} };
      },
      nbPassesPage0,
    };
  }
  const pagesDemandees = (b: Banc): number => b.departs.filter((d) => /page=0/.test(d.chemin)).length;

  it('carte ajoutée pendant la lecture : nouvelle passe, toutes les cartes sont là', async () => {
    let fait = false;
    const site = siteMobile(120, (p, monde) => {
      if (p === 1 && !fait) {
        fait = true;
        monde.unshift(exemplaire(500));
      }
    });
    const b = banc(site.reponse);
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.collection.cartes).toHaveLength(121);
    expect(r.collection.cartes.some((c) => c.id === idCarte(500))).toBe(true);
    expect(r.complete).toBe(true);
    expect(site.nbPassesPage0.v).toBeGreaterThanOrEqual(3); // passe 1, contrôle de tête, passe 2
    expect(pagesDemandees(b)).toBeGreaterThanOrEqual(3);
  });

  it('carte retirée pendant la lecture : nouvelle passe, la carte disparue est retirée du local', async () => {
    let fait = false;
    const site = siteMobile(120, (p, monde) => {
      if (p === 1 && !fait) {
        fait = true;
        monde.splice(0, 1); // la carte 1 (déjà lue) disparaît : les pages suivantes se décalent
      }
    });
    const b = banc(site.reponse);
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.collection.cartes).toHaveLength(119);
    expect(r.collection.cartes.some((c) => c.id === idCarte(1))).toBe(false);
    expect(r.complete).toBe(true);
  });

  it('favori basculé pendant la lecture sur une page pas encore lue : pris en compte', async () => {
    const site = siteMobile(120, (p, monde) => {
      if (p === 0) monde[80] = exemplaire(81, { starred: true });
    });
    const b = banc(site.reponse);
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.collection.cartes.find((c) => c.id === idCarte(81))?.favori).toBe(true);
  });

  it('favori basculé en tête de liste après sa lecture : détecté par le contrôle de tête, nouvelle passe', async () => {
    let n = 0;
    const site = siteMobile(120, (p, monde) => {
      if (p === 2) {
        n += 1;
        if (n === 1) monde[3] = exemplaire(4, { starred: true });
      }
    });
    const b = banc(site.reponse);
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.collection.cartes.find((c) => c.id === idCarte(4))?.favori).toBe(true);
    expect(r.complete).toBe(true);
  });

  it('remplacement à total égal en tête : détecté, la carte remplacée est retirée', async () => {
    let fait = false;
    const site = siteMobile(120, (p, monde) => {
      if (p === 2 && !fait) {
        fait = true;
        monde[2] = exemplaire(900); // la carte 3 est remplacée par la 900, total inchangé
      }
    });
    const b = banc(site.reponse);
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.collection.cartes.some((c) => c.id === idCarte(900))).toBe(true);
    expect(r.collection.cartes.some((c) => c.id === idCarte(3))).toBe(false);
  });

  it('collection qui bouge à chaque passe : 3 passes au plus, lecture incomplète, aucun retrait local', async () => {
    const locales = [carteLocale(1), carteLocale(2), carteLocale(999)]; // la 999 est absente du site
    const site = siteMobile(60, (p, monde) => {
      if (p === 1) monde.push(exemplaire(1000 + monde.length));
    });
    const b = banc(site.reponse, collectionDe(locales), etatInitial());
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.complete).toBe(false);
    expect(r.etat.derniereComplete).toBeNull();
    expect(b.journal.join('\n')).toMatch(/aucun retrait local/);
    expect(r.collection.cartes.some((c) => c.id === idCarte(1))).toBe(true);
    expect(r.collection.cartes.some((c) => c.id === idCarte(999))).toBe(true);
    expect(b.departs.filter((d) => /page=1/.test(d.chemin)).length).toBeLessThanOrEqual(3);
  });
});

describe('ordonnanceur — doublons répartis sur plusieurs pages (2026-11-24)', () => {
  it('additionne les exemplaires d’une même carte lus sur deux pages', async () => {
    // 59 cartes distinctes puis un second exemplaire de la carte 1 sur la page suivante : 60 exemplaires, 59 cartes.
    const exemplaires = Array.from({ length: 59 }, (_, i) => exemplaire(i + 1));
    exemplaires.push({ ...exemplaire(1), id: 'ex-1-bis', obtained_at: new Date(Date.UTC(2025, 0, 1)).toISOString() });
    const site = (chemin: string): ReponseApi => {
      if (chemin.startsWith('/api/my-collection/stats')) return { statut: 200, json: statsJson(60, 59) };
      const page = /\/api\/my-collection\?.*page=(\d+)/.exec(chemin);
      if (page) {
        const p = Number(page[1]);
        return { statut: 200, json: { collection: exemplaires.slice(p * 50, (p + 1) * 50) } };
      }
      return { statut: 404, json: null };
    };
    const b = banc(site);
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.collection.cartes).toHaveLength(59);
    const c = r.collection.cartes.find((x) => x.id === idCarte(1));
    expect(c?.quantite).toBe(2);
    expect([...(c?.idsSite ?? [])].sort()).toEqual(['ex-1', 'ex-1-bis']);
    expect(resumer(r.collection.cartes).doublons).toBe(1);
  });
});

describe('ordonnanceur — image des cartes (card.image_url, 2026-11-30)', () => {
  const IMAGE = 'https://www.wiki-masters.com/cartes/carte-fictive.webp';
  const avecImage = (n: number, card: Record<string, unknown>) => ({ ...exemplaire(n), card: { ...exemplaire(n).card, ...card } });
  const site = (exemplaires: unknown[]) => (chemin: string): ReponseApi => {
    if (chemin.includes('/stats')) return { statut: 200, json: statsJson(exemplaires.length) };
    return { statut: 200, json: { collection: exemplaires } };
  };

  it('donne l’image à une carte nouvelle et à une carte déjà connue', async () => {
    const b = banc(site([avecImage(1, { image_url: IMAGE }), avecImage(2, { image_url: IMAGE })]), collectionDe([carteLocale(2)]));
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.collection.cartes.find((c) => c.id === idCarte(1))?.image).toBe(IMAGE);
    expect(r.collection.cartes.find((c) => c.id === idCarte(2))?.image).toBe(IMAGE);
  });

  it('oublie l’image quand le site la masque (hide_image) ou la retire', async () => {
    const b = banc(site([avecImage(1, { image_url: IMAGE, hide_image: true }), avecImage(2, {})]), collectionDe([carteLocale(1, { image: IMAGE }), carteLocale(2, { image: IMAGE })]));
    const r = await synchroniser({ ...b.deps, maxPrix: 0 });
    expect(r.collection.cartes.every((c) => c.image === undefined)).toBe(true);
  });

  it('note au journal l’hôte d’une image refusée, une seule fois, sans le chemin', async () => {
    const refusee = 'https://images.exemple.invalid/chemin-prive/x.png';
    const b = banc(site([avecImage(1, { image_url: refusee }), avecImage(2, { image_url: refusee })]));
    await synchroniser({ ...b.deps, maxPrix: 0 });
    const lignes = b.journal.filter((l) => l.includes('images.exemple.invalid'));
    expect(lignes.length).toBeGreaterThanOrEqual(1);
    expect(new Set(lignes).size).toBe(1);
    expect(b.journal.join('\n')).not.toContain('chemin-prive');
  });
});
