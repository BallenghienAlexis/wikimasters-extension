import type { Page, Route } from '@playwright/test';
import { allerA, chargerCartes, expect, ouvrirBloc, test } from './extension';

// Image des cartes dans la Collection (Alexis, 2026-11-30). Données et images uniquement fictives : les requêtes
// d’images sont servies par le test, aucune ne part vers le vrai site.

const BREAKPOINTS = [
  { name: 'mobile', width: 375, height: 812 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'desktop', width: 1280, height: 800 },
];
const THEMES = ['light', 'dark'] as const;

const IMAGE = 'https://www.wiki-masters.com/cartes/loutre-fictive.svg';
const CASSEE = 'https://www.wiki-masters.com/cartes/cassee.svg';

// Visuel fictif contrasté (pire cas pour la lisibilité : zones très claires et très sombres).
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="160" viewBox="0 0 120 160">
<rect width="120" height="160" fill="#101010"/><rect y="40" width="120" height="40" fill="#fafafa"/>
<circle cx="60" cy="110" r="30" fill="#e0a030"/></svg>`;

const CARTES = [
  {
    id: 'R|Loutre fictive',
    titre: 'Loutre fictive au titre volontairement très long pour vérifier le retour à la ligne près du visuel',
    rarete: 'R',
    quantite: 2,
    image: IMAGE,
    url: 'https://exemple.invalid/loutre',
    etiquettesSite: ['#Animaux', '#Rivières et lacs d’Europe', '#Mammifères semi-aquatiques'],
  },
  { id: 'C|Image cassée', titre: 'Image cassée', rarete: 'C', quantite: 1, image: CASSEE },
  { id: 'C|Sans image', titre: 'Sans image', rarete: 'C', quantite: 1 },
];

async function servirImages(page: Page): Promise<string[]> {
  const hotes: string[] = [];
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.protocol === 'https:' || url.protocol === 'http:') hotes.push(url.hostname);
  });
  await page.context().route('https://www.wiki-masters.com/cartes/**', (route: Route) =>
    route.request().url() === CASSEE ? route.abort() : route.fulfill({ status: 200, contentType: 'image/svg+xml', body: SVG }),
  );
  return hotes;
}

const ligne = (page: Page, titre: string) => page.getByTestId('tableau-cartes').locator('tbody tr').filter({ hasText: titre });

test.describe('image des cartes dans la Collection', () => {
  test.beforeEach(async ({ pageCollection }) => {
    await servirImages(pageCollection);
    await chargerCartes(pageCollection, CARTES);
    await allerA(pageCollection, 'collection');
    await ouvrirBloc(pageCollection, 'liste-cartes');
  });

  test('affiche le visuel, décoratif, sans texte dessus ; rien sans image ou après un échec', async ({ pageCollection }) => {
    const img = ligne(pageCollection, 'Loutre fictive').getByTestId('image-carte');
    await expect(img).toHaveAttribute('alt', '');
    await expect(img).toHaveAttribute('loading', 'lazy');
    await expect(img).toHaveAttribute('referrerpolicy', 'no-referrer');
    await expect.poll(() => img.evaluate((e: HTMLImageElement) => e.complete && e.naturalWidth > 0)).toBe(true);
    // Aucun texte de la cellule ne chevauche le visuel (contraste du texte inchangé).
    const chevauche = await ligne(pageCollection, 'Loutre fictive').locator('td').first().evaluate((td) => {
      const zone = td.querySelector('[data-testid="image-carte"]')!.getBoundingClientRect();
      return [...td.querySelectorAll('p, button')].some((el) => {
        const r = el.getBoundingClientRect();
        return r.right > zone.left + 0.5 && r.left < zone.right && r.bottom > zone.top && r.top < zone.bottom;
      });
    });
    expect(chevauche).toBe(false);
    await expect(ligne(pageCollection, 'Image cassée').getByTestId('image-carte')).toHaveCount(0);
    await expect(ligne(pageCollection, 'Sans image').getByTestId('image-carte')).toHaveCount(0);
  });

  test('aucune image n’est demandée hors des hôtes autorisés', async ({ pageCollection }) => {
    const hotes = await servirImages(pageCollection);
    await pageCollection.reload();
    await allerA(pageCollection, 'collection');
    await ouvrirBloc(pageCollection, 'liste-cartes');
    await expect(ligne(pageCollection, 'Loutre fictive').getByTestId('image-carte')).toBeVisible();
    const autorises = new Set(['www.wiki-masters.com', 'fr.wikipedia.org', 'www.wikidata.org']);
    expect([...new Set(hotes)].filter((h) => !autorises.has(h))).toEqual([]);
  });

  test('captures 375, 768, 1280, clair et sombre, avec focus du lien', async ({ pageCollection }) => {
    for (const theme of THEMES) {
      await pageCollection.emulateMedia({ colorScheme: theme });
      for (const bp of BREAKPOINTS) {
        await pageCollection.setViewportSize({ width: bp.width, height: bp.height });
        const tableau = pageCollection.getByTestId('tableau-cartes');
        await tableau.scrollIntoViewIfNeeded();
        await expect.poll(() => ligne(pageCollection, 'Loutre fictive').getByTestId('image-carte').evaluate((e: HTMLImageElement) => e.complete && e.naturalWidth > 0)).toBe(true);
        await ligne(pageCollection, 'Loutre fictive').getByRole('link').focus();
        await tableau.screenshot({ path: `test-results/captures/image-carte-${theme}-${bp.name}.png` });
      }
    }
  });
});
