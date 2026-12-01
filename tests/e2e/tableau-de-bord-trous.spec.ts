import { allerA, chargerCartes, expect, test } from './extension';
import type { Page } from '@playwright/test';

// Tableau de bord sans case vide (Alexis, 2026-12-01 : « encore des trous »). Données uniquement fictives, réalistes en volume.

const M = 60_000;
const H = 3_600_000;
const RARETES = ['C', 'C', 'C', 'R', 'R', 'SR', 'UR', 'L'];
const THEMES_DESC = ['animal', 'musique', 'guerre', 'film', 'sport', 'ville', 'chimie', 'peinture'];

function cartes(n: number): Record<string, unknown>[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `c${i}`,
    titre: `Carte fictive ${i}`,
    description: `Un ${THEMES_DESC[i % THEMES_DESC.length]} fictif`,
    rarete: RARETES[i % RARETES.length],
    quantite: 1 + (i % 4 === 0 ? 1 : 0),
    valeurMarchande: i % 7 === 0 ? null : 2 + ((i * 13) % 300),
  }));
}

function resultats(): object[] {
  const ev: object[] = [];
  const base = new Date(2026, 10, 10, 0, 0).getTime();
  for (let i = 0; i < 120; i++) {
    const at = base - (i % 30) * 24 * H + (8 + (i % 12)) * H;
    ev.push({ type: 'resultat', at, poids: i % 3 ? 0.4 : 0, finLe: at + H, depart: 10, final: i % 3 ? 20 : undefined, montees: i % 3 ? [[at + 20 * M, at + 25 * M, 10]] : [] });
  }
  return ev;
}

async function ouvrir(page: Page): Promise<void> {
  const t = Date.now();
  await page.evaluate(
    ([maintenant, ev]) =>
      chrome.storage.local.set({
        resultatsVentes: { version: 1, evenements: ev },
        suiviVentes: {
          version: 1, releveLe: maintenant, max: 5,
          actives: [{ id: 'a1', idExemplaire: 'e1', titre: 'Licorne fictive', rarete: 'SR', prixDepart: 12, prixActuel: 30, avecMise: true, creeLe: maintenant - 600000, finLe: maintenant + 2700000, finInitiale: maintenant + 2700000 }],
          terminees: [
            { id: 'h1', titre: 'Caillou fictif', rarete: 'C', prixDepart: 1, prixFinal: 4, statut: 'vendue', creeLe: maintenant - 7200000, finLe: maintenant - 3600000 },
            { id: 'h2', titre: 'Brindille fictive', rarete: 'C', prixDepart: 1, prixFinal: null, statut: 'non-vendue', creeLe: maintenant - 7200000, finLe: maintenant - 3600000 },
          ],
        },
      }),
    [t, resultats()] as const,
  );
  await chargerCartes(page, cartes(1990));
  await allerA(page, 'tableau-de-bord');
  await expect(page.getByTestId('repartition-themes')).toBeVisible();
}

const LARGEURS = [1920, 1280, 1100, 1024, 900, 768, 375];

test.describe('Tableau de bord : pas de case vide', () => {
  for (const largeur of LARGEURS) {
    for (const theme of ['light', 'dark'] as const) {
      test(`${largeur} px ${theme} : blocs d’une même ligne de même hauteur, capture`, async ({ pageCollection }) => {
        await pageCollection.setViewportSize({ width: largeur, height: 900 });
        await pageCollection.emulateMedia({ colorScheme: theme });
        await ouvrir(pageCollection);
        expect(await pageCollection.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
        // Les blocs de la grille forment des lignes : dans chaque ligne, hauts et bas sont alignés (aucune case vide sous un bloc).
        const rangees = await pageCollection.evaluate(() => {
          const grille = document.querySelector('[data-testid="priorites"]')?.parentElement;
          if (!grille) return [];
          const blocs = [...grille.children].map((e) => e.getBoundingClientRect());
          const lignes = new Map<number, { haut: number; bas: number }[]>();
          for (const r of blocs) {
            const cle = Math.round(r.top);
            lignes.set(cle, [...(lignes.get(cle) ?? []), { haut: r.top, bas: r.bottom }]);
          }
          return [...lignes.values()].map((l) => ({ n: l.length, ecart: Math.max(...l.map((b) => b.bas)) - Math.min(...l.map((b) => b.bas)) }));
        });
        expect(rangees.length).toBeGreaterThan(3);
        for (const r of rangees) expect(r.ecart).toBeLessThan(1.5);
        await pageCollection.getByRole('tabpanel').screenshot({ path: `test-results/captures/tableau-de-bord-trous-${theme}-${largeur}.png` });
      });
    }
  }
});
