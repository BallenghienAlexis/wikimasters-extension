import { allerA, chargerCartes, expect, test } from './extension';
import type { Page } from '@playwright/test';

// Tableau de bord enrichi (Alexis, 2026-11-30) : priorités en tête, ventes, collection en chiffres. Données uniquement fictives.

const CARTES = [
  { id: 'L|Phénix fictif', titre: 'Phénix fictif', rarete: 'L', quantite: 1, valeurMarchande: 400 },
  { id: 'SR|Licorne fictive', titre: 'Licorne fictive', rarete: 'SR', quantite: 2, valeurMarchande: 50 },
  { id: 'C|Caillou fictif', titre: 'Caillou fictif', rarete: 'C', quantite: 3, valeurMarchande: 2 },
  { id: 'C|Brindille fictive', titre: 'Brindille fictive', rarete: 'C', quantite: 1, valeurMarchande: null },
];

async function ouvrir(page: Page): Promise<void> {
  const t = Date.now();
  await page.evaluate(
    (maintenant) =>
      chrome.storage.local.set({
        suiviVentes: {
          version: 1,
          releveLe: maintenant,
          max: 5,
          actives: [{ id: 'a1', idExemplaire: 'e1', titre: 'Licorne fictive', rarete: 'SR', prixDepart: 12, prixActuel: 30, avecMise: true, creeLe: maintenant - 600000, finLe: maintenant + 2700000, finInitiale: maintenant + 2700000 }],
          terminees: [
            { id: 'h1', titre: 'Caillou fictif', rarete: 'C', prixDepart: 1, prixFinal: 4, statut: 'vendue', creeLe: maintenant - 7200000, finLe: maintenant - 3600000 },
            { id: 'h2', titre: 'Brindille fictive', rarete: 'C', prixDepart: 1, prixFinal: null, statut: 'non-vendue', creeLe: maintenant - 7200000, finLe: maintenant - 3600000 },
          ],
        },
      }),
    t,
  );
  await chargerCartes(page, CARTES);
  await allerA(page, 'tableau-de-bord');
}

test.describe('Tableau de bord : priorités et statistiques', () => {
  test('les priorités viennent avant les statistiques et mènent aux onglets', async ({ pageCollection }) => {
    await ouvrir(pageCollection);
    const priorites = pageCollection.getByTestId('priorites');
    await expect(priorites).toContainText('4 places d’enchère libres sur 5');
    await expect(priorites.getByRole('link', { name: /Mise en vente/ }).first()).toHaveAttribute('href', '#mise-en-vente');
    // Ordre de lecture : priorités, puis ventes, puis la collection en chiffres, puis les graphiques.
    const ordre = await pageCollection.evaluate(() =>
      ['priorites', 'stats-ventes', 'stats-collection', 'repartition-themes'].map((id) => {
        const el = document.querySelector(`[data-testid="${id}"]`);
        return el ? el.getBoundingClientRect().top + window.scrollY : -1;
      }),
    );
    expect(ordre.every((v) => v >= 0)).toBe(true);
    expect([...ordre].sort((a, b) => a - b)).toEqual(ordre);
  });

  test('bloc Ventes : en cours et bilan des enchères terminées', async ({ pageCollection }) => {
    await ouvrir(pageCollection);
    const ventes = pageCollection.getByTestId('stats-ventes');
    await expect(ventes).toContainText('1 / 5');
    await expect(ventes).toContainText('1 avec mise');
    await expect(ventes).toContainText('50 %');
    await expect(ventes).toContainText('Caillou fictif');
  });

  test('bloc Ventes : suivi jamais lu, aucun chiffre affirmé', async ({ pageCollection }) => {
    await chargerCartes(pageCollection, CARTES);
    await allerA(pageCollection, 'tableau-de-bord');
    const ventes = pageCollection.getByTestId('stats-ventes');
    await expect(ventes.getByTestId('ventes-non-lues')).toBeVisible();
    await expect(ventes).not.toContainText('Toutes les places prises');
    await expect(pageCollection.getByTestId('priorites')).not.toContainText('d’enchère');
  });

  test('bloc Collection en chiffres : raretés et cartes les plus chères', async ({ pageCollection }) => {
    await ouvrir(pageCollection);
    const bloc = pageCollection.getByTestId('stats-collection');
    const lignes = bloc.getByTestId('table-raretes').locator('tbody tr');
    await expect(lignes).toHaveCount(3);
    await expect(lignes.first().locator('th')).toHaveText('L');
    await expect(bloc.getByTestId('plus-cheres').locator('li').first()).toContainText('Phénix fictif');
    await expect(bloc).toContainText('Prix connu pour 3 cartes sur 4');
  });

  for (const bp of [
    { name: 'mobile', width: 375, height: 812 },
    { name: 'tablet', width: 768, height: 1024 },
    { name: 'desktop', width: 1280, height: 800 },
  ]) {
    for (const theme of ['light', 'dark'] as const) {
      test(`${bp.name} ${theme} : pas de défilement horizontal, capture`, async ({ pageCollection }) => {
        await pageCollection.setViewportSize({ width: bp.width, height: bp.height });
        await pageCollection.emulateMedia({ colorScheme: theme });
        await ouvrir(pageCollection);
        await expect(pageCollection.getByTestId('stats-collection')).toBeVisible();
        expect(await pageCollection.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
        await pageCollection.screenshot({ path: `test-results/captures/tableau-de-bord-stats-${theme}-${bp.name}.png`, fullPage: true });
      });
    }
  }
});
