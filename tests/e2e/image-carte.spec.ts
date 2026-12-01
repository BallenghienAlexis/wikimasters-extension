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
const WIKIMEDIA = 'https://upload.wikimedia.org/wikipedia/commons/x/xx/Castor_fictif.svg';
const HORS_LISTE = 'https://images.exemple.invalid/hors-liste.svg';
const REDIRIGEE = 'https://www.wiki-masters.com/cartes/redirigee.svg';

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
  { id: 'C|Castor fictif', titre: 'Castor fictif', rarete: 'C', quantite: 1, image: WIKIMEDIA },
  { id: 'C|Hors liste', titre: 'Hors liste', rarete: 'C', quantite: 1, image: HORS_LISTE },
  { id: 'C|Redirigée', titre: 'Redirigée', rarete: 'C', quantite: 1, image: REDIRIGEE },
];

interface Suivi {
  /** Hôtes qui ont répondu (une requête bloquée par la CSP n’en fait pas partie). */
  hotes: string[];
  /** Requêtes arrivées jusqu’au réseau pour l’hôte hors liste : il en faut zéro. */
  horsListe: string[];
  /** En-têtes de la requête de l’image Wikimédia (cookies, Origin). */
  wikimedia: Record<string, string>[];
}

async function servirImages(page: Page): Promise<Suivi> {
  const suivi: Suivi = { hotes: [], horsListe: [], wikimedia: [] };
  page.on('response', (r) => {
    const url = new URL(r.url());
    if (url.protocol === 'https:' || url.protocol === 'http:') suivi.hotes.push(url.hostname);
  });
  await page.context().route('https://www.wiki-masters.com/cartes/**', (route: Route) =>
    route.request().url() === CASSEE
      ? route.abort()
      : route.request().url() === REDIRIGEE
        ? route.fulfill({ status: 302, headers: { location: HORS_LISTE } })
        : route.fulfill({ status: 200, contentType: 'image/svg+xml', body: SVG }),
  );
  await page.context().route('https://upload.wikimedia.org/**', async (route: Route) => {
    suivi.wikimedia.push(await route.request().allHeaders());
    await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: SVG, headers: { 'access-control-allow-origin': '*' } });
  });
  // Ne doit jamais être demandé : l’adresse est hors de la liste, donc ni stockée ni chargée.
  await page.context().route('https://images.exemple.invalid/**', (route: Route) => {
    suivi.horsListe.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: SVG });
  });
  return suivi;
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
    // Après un échec, la gouttière n’est plus réservée : le titre reprend toute la largeur.
    await expect(ligne(pageCollection, 'Image cassée').locator('td').first()).not.toHaveClass(/largeur-image/);
    await expect(ligne(pageCollection, 'Loutre fictive').locator('td').first()).toHaveClass(/largeur-image/);
    await expect(ligne(pageCollection, 'Sans image').getByTestId('image-carte')).toHaveCount(0);
    await expect(ligne(pageCollection, 'Hors liste').getByTestId('image-carte')).toHaveCount(0);
    // Une redirection du site vers un hôte hors liste est bloquée par la directive img-src du manifeste.
    await expect(ligne(pageCollection, 'Redirigée').getByTestId('image-carte')).toHaveCount(0);
  });

  test('charge l’image de Wikimédia sans cookies (crossorigin anonyme)', async ({ pageCollection }) => {
    const img = ligne(pageCollection, 'Castor fictif').getByTestId('image-carte');
    await expect(img).toHaveAttribute('crossorigin', 'anonymous');
    await expect.poll(() => img.evaluate((e: HTMLImageElement) => e.complete && e.naturalWidth > 0)).toBe(true);
    await expect(ligne(pageCollection, 'Loutre fictive').getByTestId('image-carte')).not.toHaveAttribute('crossorigin', /.*/);
  });

  test('aucune image n’est demandée hors des hôtes autorisés', async ({ pageCollection }) => {
    const suivi = await servirImages(pageCollection);
    // Un cookie de Wikimédia existe : il ne doit pas partir avec l’image (crossorigin anonyme).
    await pageCollection.context().addCookies([
      { name: 'sonde', value: 'fictive', domain: 'upload.wikimedia.org', path: '/', secure: true, sameSite: 'None' },
    ]);
    await pageCollection.reload();
    await allerA(pageCollection, 'collection');
    await ouvrirBloc(pageCollection, 'liste-cartes');
    await expect(ligne(pageCollection, 'Loutre fictive').getByTestId('image-carte')).toBeVisible();
    await expect(ligne(pageCollection, 'Castor fictif').getByTestId('image-carte')).toBeVisible();
    const autorises = new Set(['www.wiki-masters.com', 'upload.wikimedia.org', 'fr.wikipedia.org', 'www.wikidata.org']);
    await expect(ligne(pageCollection, 'Redirigée').getByTestId('image-carte')).toHaveCount(0);
    expect(suivi.horsListe).toEqual([]);
    expect([...new Set(suivi.hotes)].filter((h) => !autorises.has(h))).toEqual([]);
    expect(suivi.wikimedia.length).toBeGreaterThan(0);
    for (const entetes of suivi.wikimedia) {
      expect(entetes.cookie).toBeUndefined();
      expect(entetes.referer).toBeUndefined();
    }
  });

  test('captures 375, 768, 1280, clair et sombre, avec focus du lien', async ({ pageCollection }) => {
    for (const theme of THEMES) {
      await pageCollection.emulateMedia({ colorScheme: theme });
      for (const bp of BREAKPOINTS) {
        await pageCollection.setViewportSize({ width: bp.width, height: bp.height });
        const tableau = pageCollection.getByTestId('tableau-cartes');
        await tableau.scrollIntoViewIfNeeded();
        await expect.poll(() => ligne(pageCollection, 'Loutre fictive').getByTestId('image-carte').evaluate((e: HTMLImageElement) => e.complete && e.naturalWidth > 0)).toBe(true);
        // Focus clavier (anneau visible) sur le lien du titre, à côté du visuel.
        const lien = ligne(pageCollection, 'Loutre fictive').getByRole('link');
        await pageCollection.keyboard.press('Shift');
        await lien.focus();
        expect(await lien.evaluate((e) => e.matches(':focus-visible'))).toBe(true);
        await tableau.screenshot({ path: `test-results/captures/image-carte-${theme}-${bp.name}.png` });
      }
    }
  });
});
