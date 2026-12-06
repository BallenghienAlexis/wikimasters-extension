import { allerA, chargerCartes, expect, test } from './extension';

const CARTES = [
  { id: 'a', titre: 'Chien fictif', rarete: 'C', description: 'race de chien', valeurMarchande: 50, favori: true },
  { id: 'b', titre: 'Orphelin fictif', rarete: 'C', description: 'race de chien', valeurMarchande: 50, idsSite: null },
];

test('réévaluation des cartes gardées : bilan par groupe, filtre et clavier', async ({ pageCollection: page }) => {
  await chargerCartes(page, CARTES);
  await allerA(page, 'lots');
  await page.getByRole('button', { name: /^Enchères et défausses/ }).click();
  await page.getByRole('button', { name: /^Gardées/ }).click();
  const bloc = page.getByTestId('reevaluation-gardees');
  const bouton = bloc.getByRole('button', { name: 'Réévaluer les cartes gardées' });
  await bouton.focus();
  await page.keyboard.press('Enter');
  await expect(bloc).toContainText('Gardées pour moi');
  await expect(bloc).toContainText('Depuis la réévaluation précédente');
  const moi = bloc.getByRole('button', { name: /^Gardées pour moi/ });
  await moi.click();
  await expect(moi).toHaveAttribute('aria-pressed', 'true');
});
