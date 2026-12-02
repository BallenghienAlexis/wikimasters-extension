import { describe, expect, it } from 'vitest';
import { validerEtatSynchro } from '../../src/lib/validerEtatSynchro';
import { etatInitial } from '../../src/lib/ordonnanceur';
import { absenceDeVenteProuvee, analyserTendance, analyserPage, analyserPrix, sensDuPrix, analyserStats, decrireForme, diagnosticStats } from '../../src/lib/lectureApi';

// Réponses fictives, conformes à specs/synchro-auto/releve-api.md.
const etiquette = (id: string, name: string) => ({ id, name, color: '#112233', user_id: 'u-fictif', created_at: '2026-01-01' });

const element = (surcharge: Record<string, unknown> = {}, carte: Record<string, unknown> = {}) => ({
  id: 'uc-1',
  card_id: 'c-1',
  count: 1,
  starred: false,
  is_shiny: false,
  obtained_at: '2026-01-01',
  user_id: 'u-fictif',
  tags: [etiquette('t-1', 'Thème · Chats')],
  card: {
    id: 'c-1',
    rarity: 'SR',
    wikipedia_title: 'Chat fictif',
    atk: 10,
    def: 20,
    secret: 'ne-pas-copier',
    ...carte,
  },
  ...surcharge,
});

const page = (collection: unknown[]) => ({ collection, total: null, rarityCounts: {}, tagOptions: [], pendingTradeCardIds: [] });

describe('analyserPage : ordre par date d’ajout', () => {
  it('confirme « plus récent d’abord » quand les dates décroissent', () => {
    const a = element({ id: 'e1', card_id: 'c-a', obtained_at: '2026-03-02T00:00:00Z' });
    const b = element({ id: 'e2', card_id: 'c-b', obtained_at: '2026-03-01T00:00:00Z' });
    expect(analyserPage(page([a, b]))?.recentDabord).toBe(true);
    expect(analyserPage(page([b, a]))?.recentDabord).toBe(false);
    expect(analyserPage(page([a, { ...b, obtained_at: undefined }]))?.recentDabord).toBe(false);
  });
});

describe('analyserStats', () => {
  it('SC-012 : renvoie total, totalUnique et étiquettes converties', () => {
    const r = analyserStats({
      total: 12,
      totalUnique: 10,
      rarityCounts: { C: 1 },
      tagOptions: [{ id: 't-1', user_id: 'u', name: 'Ami · Zoé', color: '#fff', created_at: 'x', cardCount: 4 }],
    });
    expect(r).toEqual({ total: 12, totalUnique: 10, etiquettes: [{ id: 't-1', nom: 'Ami · Zoé', couleur: '#fff', nbCartes: 4 }] });
  });

  it('SC-010 : forme inattendue → null', () => {
    expect(analyserStats(null)).toBeNull();
    expect(analyserStats({ total: '12', totalUnique: 1, tagOptions: [] })).toBeNull();
    expect(analyserStats({ total: -1, totalUnique: 1, tagOptions: [] })).toBeNull();
    expect(analyserStats({ total: 1, totalUnique: 1 })).toEqual({ total: 1, totalUnique: 1, etiquettes: [] });
  });

  it('totalUnique ou tagOptions absents (réponse allégée du site) : repli, pas de rejet', () => {
    expect(analyserStats({ total: 5, tagOptions: [] })).toEqual({ total: 5, totalUnique: null, etiquettes: [] });
    expect(analyserStats({ total: 5, totalUnique: 'x', tagOptions: 3 })).toEqual({ total: 5, totalUnique: null, etiquettes: [] });
    expect(analyserStats({ totalUnique: 5 })).toBeNull();
  });

  it('une étiquette illisible est ignorée, une couleur absente devient vide, plus de 200 étiquettes sont acceptées', () => {
    const options = Array.from({ length: 300 }, (_, i) => ({ id: `t-${i}`, name: `E${i}`, color: i === 0 ? null : '#fff', cardCount: i }));
    const r = analyserStats({ total: 1, totalUnique: 1, tagOptions: [{ id: 1 }, { id: 'x', name: '', cardCount: 1 }, ...options] });
    expect(r?.etiquettes).toHaveLength(300);
    expect(r?.etiquettes[0]).toMatchObject({ id: 't-0', couleur: '' });
  });
});

describe('analyserPage', () => {
  it('SC-012 : convertit une carte (identifiant rareté|titre, idsSite, favori, étiquettes)', () => {
    const r = analyserPage(page([element({ count: 2, starred: true })]));
    expect(r).not.toBeNull();
    expect(r!.fin).toBe(false);
    expect(r!.ignorees).toBe(0);
    expect(r!.cartes).toEqual([
      {
        id: 'SR|Chat fictif',
        titre: 'Chat fictif',
        rarete: 'SR',
        cardId: 'c-1',
        idsSite: ['uc-1'],
        quantite: 2,
        favori: true,
        etiquettesSite: ['Thème · Chats'],
        image: null,
        categorie: null,
      },
    ]);
  });

  it('SC-010 : une carte de forme inattendue est ignorée et comptée, les autres sont gardées', () => {
    const r = analyserPage(
      page([element(), { id: 'uc-2' }, element({ id: 'uc-3', count: 'beaucoup' }), element({ id: 'uc-4' }, { rarity: 'ZZ' }), 42, null]),
    );
    expect(r!.cartes).toHaveLength(1);
    expect(r!.ignorees).toBe(5);
  });

  it('SC-013 : collection vide = fin du parcours', () => {
    expect(analyserPage(page([]))).toEqual({ cartes: [], ignorees: 0, fin: true, lignes: 0, recentDabord: false, hotesImageRefuses: [] });
  });

  it('SC-010 : réponse sans tableau collection → null', () => {
    expect(analyserPage(null)).toBeNull();
    expect(analyserPage({})).toBeNull();
    expect(analyserPage({ collection: 'x' })).toBeNull();
  });

  it('regroupe les exemplaires d’une même carte (même identifiant local)', () => {
    const r = analyserPage(
      page([
        element({ id: 'uc-1', count: 1 }),
        element({ id: 'uc-2', count: 2, starred: true, tags: [etiquette('t-2', 'Statut · Garder')] }),
      ]),
    );
    expect(r!.cartes).toHaveLength(1);
    expect(r!.cartes[0]).toMatchObject({
      idsSite: ['uc-1', 'uc-2'],
      quantite: 3,
      favori: true,
      etiquettesSite: ['Thème · Chats', 'Statut · Garder'],
    });
  });

  it('SC-010 : une étiquette de forme inattendue rend la carte ignorée', () => {
    const r = analyserPage(page([element({ tags: [{ id: 't' }] })]));
    expect(r!.cartes).toHaveLength(0);
    expect(r!.ignorees).toBe(1);
  });

  it('AC4 : aucun champ hors liste blanche n’est copié', () => {
    const r = analyserPage(page([element({ user_id: 'secret-utilisateur' })]));
    const texte = JSON.stringify(r);
    expect(texte).not.toContain('ne-pas-copier');
    expect(texte).not.toContain('secret-utilisateur');
    expect(texte).not.toContain('u-fictif');
    expect(Object.keys(r!.cartes[0]!).sort()).toEqual(
      ['cardId', 'categorie', 'etiquettesSite', 'favori', 'id', 'idsSite', 'image', 'quantite', 'rarete', 'titre'].sort(),
    );
  });
});

describe('analyserPage : descripteur court du site (category)', () => {
  const elementAvec = (category: unknown) => ({ ...element(), card: { ...(element() as { card: object }).card, category } });
  it('retient « category » (200 caractères au plus), sinon null', () => {
    expect(analyserPage(page([elementAvec('pilote automobile turc')]))!.cartes[0]!.categorie).toBe('pilote automobile turc');
    expect(analyserPage(page([elementAvec(null)]))!.cartes[0]!.categorie).toBeNull();
    expect(analyserPage(page([elementAvec('  ')]))!.cartes[0]!.categorie).toBeNull();
    expect(analyserPage(page([elementAvec('x'.repeat(201))]))!.cartes[0]!.categorie).toBeNull();
    expect(analyserPage(page([elementAvec(42)]))!.cartes[0]!.categorie).toBeNull();
  });
});

describe('analyserPrix', () => {
  const reponse = (summary: unknown) => ({ wikipedia_title: 'Chat fictif', summary, isPro: false });

  it('SC-013 : renvoie average pour la rareté demandée', () => {
    expect(analyserPrix(reponse({ L: { average: 276 } }), 'L')).toBe(276);
    expect(analyserPrix(reponse({ L: { average: 276 }, SR: { average: 0 } }), 'SR')).toBe(0);
  });

  it('SC-010 : valeur invalide ou rareté absente → null', () => {
    expect(analyserPrix(reponse({ L: { average: 276 } }), 'SR')).toBeNull();
    expect(analyserPrix(reponse({ L: { average: 12.5 } }), 'L')).toBeNull();
    expect(analyserPrix(reponse({ L: { average: -1 } }), 'L')).toBeNull();
    expect(analyserPrix(reponse({ L: { average: '276' } }), 'L')).toBeNull();
    expect(analyserPrix(reponse({ L: {} }), 'L')).toBeNull();
    expect(analyserPrix(reponse(null), 'L')).toBeNull();
    expect(analyserPrix(null, 'L')).toBeNull();
    expect(analyserPrix({ error: 'pro_required' }, 'L')).toBeNull();
  });

  it('ne lit pas une clé héritée du prototype', () => {
    expect(analyserPrix(reponse({}), 'constructor')).toBeNull();
  });
});

describe('diagnostics de forme', () => {
  it('décrit la forme sans aucune valeur', () => {
    expect(decrireForme(null)).toBe('vide ou non JSON');
    expect(decrireForme([1, 2])).toBe('tableau de 2');
    expect(decrireForme({ total: 12, secret: 'jeton-abc' })).toBe('objet {total, secret}');
    expect(decrireForme({ total: 12, secret: 'jeton-abc' })).not.toContain('jeton-abc');
  });

  it('nomme le champ de stats fautif', () => {
    expect(diagnosticStats({ total: 'x', totalUnique: 1, tagOptions: [] })).toContain('total');
    expect(diagnosticStats('html')).toContain('string');
  });
});

describe('sensDuPrix', () => {
  const reponse = (summary: unknown) => ({ summary, isPro: false });
  it('distingue une valeur, une vraie absence de vente et une réponse vide', () => {
    expect(sensDuPrix(reponse({ L: { average: 5 } }), 'L')).toBe('valeur');
    expect(sensDuPrix(reponse({}), 'L')).toBe('aucune-vente');
    expect(sensDuPrix(reponse({ L: { average: null } }), 'L')).toBe('aucune-vente');
    expect(sensDuPrix(reponse({ L: {} }), 'L')).toBe('aucune-vente');
    expect(sensDuPrix(null, 'L')).toBe('vide');
    expect(sensDuPrix({}, 'L')).toBe('vide');
    expect(sensDuPrix(reponse(null), 'L')).toBe('vide');
    expect(sensDuPrix(reponse({ L: { average: '5' } }), 'L')).toBe('vide');
  });
});

describe('prix : price-history (2026-11-21)', () => {
  const maintenant = Date.parse('2026-11-21T14:00:00Z'); // samedi ; semaine en cours : lundi 2026-11-16
  const sem = (start: string, avg: number, min: number, max: number, count: number) => ({ start, avg, min, max, count });
  const json = (weekly: unknown) => ({ computed_at: 'x', by_rarity: { UR: { weekly, monthly: [] } } });
  const ur = json([sem('2026-06-01', 999, 1, 999, 1), sem('2026-10-26', 30, 3, 100, 4), sem('2026-11-09', 26, 5, 60, 6), sem('2026-11-16', 40, 20, 446, 9)]);
  it('prix moyen de la semaine, variation et fourchette sur 4 semaines', () => {
    expect(sensDuPrix(ur, 'UR', maintenant)).toBe('valeur');
    expect(analyserPrix(ur, 'UR', maintenant)).toBe(40);
    expect(analyserTendance(ur, 'UR', maintenant)).toEqual({ variationPct: 53.8, min4: 3, max4: 446, ventes4: 19 });
  });
  it('sans semaine d’avant, pas de variation ; sans vente sur 4 semaines, aucune vente', () => {
    expect(analyserTendance(json([sem('2026-11-16', 40, 20, 60, 2)]), 'UR', maintenant)?.variationPct).toBeNull();
    expect(sensDuPrix(json([sem('2026-06-01', 9, 9, 9, 1)]), 'UR', maintenant)).toBe('aucune-vente');
    expect(sensDuPrix(ur, 'SR', maintenant)).toBe('aucune-vente');
  });
  it('une semaine illisible ou sans vente est ignorée, pas toute la réponse', () => {
    const j = json([{ start: 'x', avg: 'a' }, sem('2026-11-09', 0, 0, 0, 0), sem('2026-11-16', 40.4, 20, 60, 2)]);
    expect(analyserPrix(j, 'UR', maintenant)).toBe(40);
    expect(analyserTendance(j, 'UR', maintenant)?.variationPct).toBeNull();
    expect(sensDuPrix(json([sem('2026-11-16', 0, 0, 0, 0)]), 'UR', maintenant)).toBe('aucune-vente');
  });
  it('une forme illisible reste « vide »', () => {
    expect(sensDuPrix({ by_rarity: { UR: {} } }, 'UR', maintenant)).toBe('vide');
    expect(analyserTendance({ by_rarity: { UR: {} } }, 'UR', maintenant)).toBeNull();
  });
});

describe('absence de vente prouvée (2026-11-23)', () => {
  it('rareté absente ou sans semaine : prouvée ; semaines anciennes, forme illisible ou summary : non', () => {
    expect(absenceDeVenteProuvee({ by_rarity: {} }, 'R')).toBe(true);
    expect(absenceDeVenteProuvee({ by_rarity: { R: { weekly: [], monthly: [] } } }, 'R')).toBe(true);
    expect(absenceDeVenteProuvee({ by_rarity: { R: { weekly: [{ start: '2020-01-06', avg: 5, min: 1, max: 9, count: 2 }] } } }, 'R')).toBe(false);
    expect(absenceDeVenteProuvee({ by_rarity: { R: 'x' } }, 'R')).toBe(false);
    expect(absenceDeVenteProuvee({ summary: {} }, 'R')).toBe(false);
    expect(absenceDeVenteProuvee(null, 'R')).toBe(false);
  });

  it('le stockage garde sansVente seulement avec une valeur nulle', () => {
    const brut = { ...etatInitial(), prix: { a: { valeur: null, releveLe: 1, sansVente: true }, b: { valeur: 5, releveLe: 1, sansVente: true } } };
    const v = validerEtatSynchro(JSON.parse(JSON.stringify(brut)));
    expect(v?.prix.a?.sansVente).toBe(true);
    expect(v?.prix.b?.sansVente).toBeUndefined();
  });
});
