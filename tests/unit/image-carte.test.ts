import { describe, expect, it } from 'vitest';
import { analyserPage } from '../../src/lib/lectureApi';
import { analyserStockage, collectionVide, fusionnerCartesLues } from '../../src/lib/collection';
import { adresseImage, hoteImageRefuse, imageAnonyme } from '../../src/lib/imageCarte';
import type { RegleHoteImage } from '../../src/config/images';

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
