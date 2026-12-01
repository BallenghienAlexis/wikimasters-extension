import { describe, expect, it } from 'vitest';
import { analyserPage } from '../../src/lib/lectureApi';
import { analyserStockage, collectionVide, fusionnerCartesLues } from '../../src/lib/collection';
import { adresseImage, hoteImageRefuse, imageAnonyme } from '../../src/lib/imageCarte';
import { HOTES_IMAGE, type RegleHoteImage } from '../../src/config/images';
import manifeste from '../../public/manifest.json';

const SITE = 'https://www.wiki-masters.com/cartes/loutre-fictive.webp';
const STOCKAGE = 'https://cyrxjeppjqsxxjayfrur.supabase.co/storage/v1/object/public/cartes/loutre-fictive.png';

const exemplaire = (carte: Record<string, unknown>, id = 'ex-1') => ({
  id,
  card_id: `c-${id}`,
  count: 1,
  starred: false,
  tags: [],
  card: { rarity: 'R', wikipedia_title: `Loutre fictive ${id}`, ...carte },
});

describe('adresse du visuel d’une carte', () => {
  it('accepte le site (hors /api/) et le stockage public du site', () => {
    expect(adresseImage(SITE)).toBe(SITE);
    expect(adresseImage('https://wiki-masters.com/img/x.png?v=2')).toBe('https://wiki-masters.com/img/x.png?v=2');
    expect(adresseImage(STOCKAGE)).toBe(STOCKAGE);
  });

  it('accepte les images de Wikimédia (décision d’Alexis du 2026-11-30), demandées sans cookies', () => {
    const wiki = 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Loutre_fictive.jpg/320px-Loutre_fictive.jpg';
    expect(adresseImage(wiki)).toBe(wiki);
    expect(imageAnonyme(wiki)).toBe(true);
    expect(adresseImage('https://upload.wikimedia.org/autre/x.jpg')).toBeNull();
    expect(adresseImage('https://commons.wikimedia.org/wiki/File:x.jpg')).toBeNull();
  });

  it('refuse les formes détournées de /api/ (barres doublées ou encodées, casse, lettres encodées)', () => {
    for (const chemin of ['//api/x', '/API/x', '/Api', '/%61pi/x', '/%2fapi/x', '/a%2F..%2Fapi/x', '/%5capi/x', '/\\api/x', '/x//y.png']) {
      expect(adresseImage(`https://www.wiki-masters.com${chemin}`), chemin).toBeNull();
    }
    expect(adresseImage('https://www.wiki-masters.com/%ZZ.png')).toBeNull();
    expect(adresseImage('https://www.wiki-masters.com/apiculture/abeille.png')).toBe('https://www.wiki-masters.com/apiculture/abeille.png');
  });

  it('la directive img-src du manifeste liste exactement les hôtes autorisés', () => {
    const csp = manifeste.content_security_policy.extension_pages;
    const directive = csp.split(';').map((d) => d.trim()).find((d) => d.startsWith('img-src '));
    expect(directive).toBeDefined();
    const sources = directive!.split(/\s+/).slice(1);
    expect(sources[0]).toBe("'self'");
    expect([...sources.slice(1)].sort()).toEqual(HOTES_IMAGE.map((r) => `https://${r.hote}`).sort());
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("object-src 'self'");
  });

  it('refuse une route /api/ du site, un hôte hors liste et toute adresse douteuse', () => {
    expect(adresseImage('https://www.wiki-masters.com/api/image?id=1')).toBeNull();
    expect(adresseImage('https://www.wiki-masters.com/api')).toBeNull();
    expect(adresseImage('https://exemple.invalid/loutre.png')).toBeNull();
    expect(adresseImage('https://192.168.1.1/x.png')).toBeNull();
    expect(adresseImage('https://cyrxjeppjqsxxjayfrur.supabase.co/rest/v1/user_cards')).toBeNull();
    expect(adresseImage('https://cyrxjeppjqsxxjayfrur.supabase.co/storage/v1/object/sign/cartes/x.png?token=abc')).toBeNull();
    expect(adresseImage(`${SITE}?token=abc`)).toBeNull();
    expect(adresseImage('https://user:mdp@www.wiki-masters.com/x.png')).toBeNull();
    expect(adresseImage('https://www.wiki-masters.com:8443/x.png')).toBeNull();
    expect(adresseImage('http://www.wiki-masters.com/x.png')).toBeNull();
    expect(adresseImage('javascript:alert(1)')).toBeNull();
    expect(adresseImage(`https://www.wiki-masters.com/${'a'.repeat(600)}`)).toBeNull();
    expect(adresseImage(42)).toBeNull();
  });

  it('donne le nom d’hôte refusé, jamais le chemin', () => {
    expect(hoteImageRefuse('https://images.exemple.invalid/chemin/secret.png')).toBe('images.exemple.invalid');
    expect(hoteImageRefuse(SITE)).toBeNull();
    expect(hoteImageRefuse('pas une adresse')).toBeNull();
  });

  it('demande sans cookies seulement les hôtes marqués anonymes', () => {
    const regles: RegleHoteImage[] = [{ hote: 'images.exemple.invalid', chemin: /^\//, anonyme: true }];
    expect(imageAnonyme(SITE)).toBe(false);
    expect(imageAnonyme('https://images.exemple.invalid/x.png', regles)).toBe(true);
  });
});

describe('image des cartes lues sur le site', () => {
  it('lit image_url autorisée', () => {
    const page = analyserPage({ collection: [exemplaire({ image_url: SITE })] });
    expect(page?.cartes[0]?.image).toBe(SITE);
    expect(page?.hotesImageRefuses).toEqual([]);
  });

  it('ignore une image masquée ou absente, et signale l’hôte refusé', () => {
    const page = analyserPage({
      collection: [
        exemplaire({ image_url: SITE, hide_image: true }, 'a'),
        exemplaire({}, 'b'),
        exemplaire({ image_url: 'https://images.exemple.invalid/x.png' }, 'c'),
        exemplaire({ image_url: 'https://images.exemple.invalid/y.png' }, 'd'),
        exemplaire({ image_url: 'https://masquee.exemple.invalid/y.png', hide_image: true }, 'e'),
      ],
    });
    expect(page?.cartes.map((c) => c.image)).toEqual([null, null, null, null, null]);
    expect(page?.hotesImageRefuses).toEqual(['images.exemple.invalid']);
  });

  it('une lecture sans image garde celle déjà connue (stockage)', () => {
    const base = fusionnerCartesLues(collectionVide(), [{ id: 'R|X', titre: 'X', rarete: 'R', quantite: 1, url: null, image: SITE }]);
    const apres = fusionnerCartesLues(base, [{ id: 'R|X', titre: 'X', rarete: 'R', quantite: 1, url: null }]);
    expect(apres.cartes[0]?.image).toBe(SITE);
  });

  it('le stockage ignore une adresse refusée sans devenir illisible', () => {
    const r = analyserStockage({ version: 4, cartes: [{ id: 'R|X', titre: 'X', rarete: 'R', quantite: 1, idsSite: null, image: 'https://exemple.invalid/x.png' }] });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.collection.cartes[0]?.image).toBeUndefined();
  });
});
