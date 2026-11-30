import { describe, expect, it } from 'vitest';
import { analyserPage } from '../../src/lib/lectureApi';
import { analyserStockage, collectionVide, fusionnerCartesLues } from '../../src/lib/collection';
import { adresseImage } from '../../src/lib/valider';

const exemplaire = (carte: Record<string, unknown>) => ({
  id: 'ex-1',
  card_id: 'c-1',
  count: 1,
  starred: false,
  tags: [],
  card: { rarity: 'R', wikipedia_title: 'Loutre fictive', ...carte },
});

describe('image des cartes', () => {
  it('lit image_url en https', () => {
    const page = analyserPage({ collection: [exemplaire({ image_url: 'https://exemple.invalid/loutre.png' })] });
    expect(page?.cartes[0]?.image).toBe('https://exemple.invalid/loutre.png');
  });

  it('ignore une image masquée, absente, http ou trop longue', () => {
    const image = (carte: Record<string, unknown>) => analyserPage({ collection: [exemplaire(carte)] })?.cartes[0]?.image;
    expect(image({ image_url: 'https://exemple.invalid/a.png', hide_image: true })).toBeNull();
    expect(image({})).toBeNull();
    expect(image({ image_url: 'http://exemple.invalid/a.png' })).toBeNull();
    expect(image({ image_url: 'javascript:alert(1)' })).toBeNull();
    expect(adresseImage(`https://exemple.invalid/${'a'.repeat(600)}`)).toBeNull();
  });

  it('une lecture sans image garde celle déjà connue', () => {
    const base = fusionnerCartesLues(collectionVide(), [{ id: 'R|X', titre: 'X', rarete: 'R', quantite: 1, url: null, image: 'https://exemple.invalid/x.png' }]);
    const apres = fusionnerCartesLues(base, [{ id: 'R|X', titre: 'X', rarete: 'R', quantite: 1, url: null }]);
    expect(apres.cartes[0]?.image).toBe('https://exemple.invalid/x.png');
  });

  it('le stockage ignore une adresse non https sans devenir illisible', () => {
    const r = analyserStockage({ version: 4, cartes: [{ id: 'R|X', titre: 'X', rarete: 'R', quantite: 1, idsSite: null, image: 'http://exemple.invalid/x.png' }] });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.collection.cartes[0]?.image).toBeUndefined();
  });
});
