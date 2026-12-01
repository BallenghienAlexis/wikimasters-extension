import { allerA, chargerCartes, expect, POINTS_DE_RUPTURE, test, THEMES } from './extension';
import type { Page } from '@playwright/test';

// Analyse des heures fortes d’après le moment des mises (2026-11-30). Données uniquement fictives.

const M = 60_000;
const le = (jour: number, heure: number, minute = 0): number => new Date(2026, 10, jour, heure, minute).getTime();

/** 24 enchères fictives de 3 h lancées à 14 h : les mises tombent vers 16 h 50 ; 4 enchères d’1 h non vendues à 9 h. */
function enchereFictives(): object[] {
  const ev: object[] = [];
  for (let i = 0; i < 24; i++) {
    const j = 2 + (i % 5);
    const at = le(j, 14);
    ev.push({ type: 'resultat', at: at + i, poids: 0.66, finLe: at + i + 181 * M, depart: 10, final: 20, montees: [[le(j, 16, 45), le(j, 16, 50), 10], [le(j, 16, 55), le(j, 17, 1), 10]] });
  }
  for (let i = 0; i < 4; i++) ev.push({ type: 'resultat', at: le(2 + i, 9), poids: 0, finLe: le(2 + i, 10), depart: 10, montees: [] });
  return ev;
}

async function ouvrir(page: Page, evenements: object[]): Promise<void> {
  await page.evaluate((e) => chrome.storage.local.set({ resultatsVentes: { version: 1, evenements: e } }), evenements);
  await chargerCartes(page, [{ id: 'ae-1', titre: 'Cerf de démonstration', rarete: 'Commune', quantite: 1, valeurMarchande: 10 }]);
  await allerA(page, 'tableau-de-bord');
}

test.describe('analyse des enchères', () => {
  test('chiffres clés, moment de la montée, durées et meilleurs créneaux', async ({ pageCollection }) => {
    await ouvrir(pageCollection, enchereFictives());
    const bloc = pageCollection.getByTestId('analyse-encheres');
    await expect(bloc).toBeVisible();
    await expect(bloc.getByTestId('analyse-chiffres')).toContainText('86');
    await expect(bloc.getByTestId('analyse-montee')).toBeVisible();
    await expect(bloc.getByTestId('analyse-durees')).toContainText('3');
    await expect(bloc.getByTestId('analyse-creneaux').getByRole('listitem').first()).toContainText('Semaine, 16');
  });

  test('sans enchère terminée : message, pas de graphique', async ({ pageCollection }) => {
    await ouvrir(pageCollection, []);
    await expect(pageCollection.getByTestId('analyse-encheres')).toContainText('Aucune enchère terminée');
  });

  for (const bp of POINTS_DE_RUPTURE) {
    for (const theme of THEMES) {
      test(`${bp.name} ${theme} : pas de défilement horizontal, capture`, async ({ pageCollection }) => {
        await pageCollection.setViewportSize({ width: bp.width, height: bp.height });
        await pageCollection.emulateMedia({ colorScheme: theme });
        await ouvrir(pageCollection, enchereFictives());
        await expect(pageCollection.getByTestId('analyse-encheres')).toBeVisible();
        expect(await pageCollection.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
        await pageCollection.getByTestId('analyse-encheres').screenshot({ path: `test-results/captures/analyse-encheres-${theme}-${bp.name}.png` });
        await pageCollection.getByTestId('profil-affluence').screenshot({ path: `test-results/captures/profil-affluence-${theme}-${bp.name}.png` });
      });
    }
  }
});
