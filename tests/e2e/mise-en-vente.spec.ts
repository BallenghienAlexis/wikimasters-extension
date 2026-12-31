import { allerA, expect, test } from './extension';

test.describe('onglet Mise en vente', () => {
  test('interrupteur visible, blocs repliés par défaut, suivi lu depuis le stockage', async ({ pageCollection }) => {
    const maintenant = Date.now();
    await pageCollection.evaluate((t) =>
      chrome.storage.local.set({
        suiviVentes: {
          version: 1, releveLe: t, max: 5,
          actives: [{ id: 'a1', idExemplaire: 'e1', titre: 'Carte fictive', rarete: 'rare', prixDepart: 200, prixActuel: 260, avecMise: true, creeLe: t - 600000, finLe: t + 3000000, finInitiale: t + 2940000 }],
          terminees: [{ id: 'h1', titre: 'Autre carte', rarete: 'rare', prixDepart: 50, prixFinal: null, creeLe: t - 7200000, finLe: t - 3600000 }],
        },
      }), maintenant);
    await allerA(pageCollection, 'mise-en-vente');
    await expect(pageCollection.getByRole('switch', { name: /Relance automatique/ })).toBeVisible();
    const enCours = pageCollection.getByTestId('encheres-en-cours');
    await expect(enCours.getByRole('button', { name: /Enchères en cours/ })).toHaveAttribute('aria-expanded', 'false');
    await expect(enCours).toContainText('1 sur 5');
    await enCours.getByRole('button', { name: /Enchères en cours/ }).click();
    await expect(enCours).toContainText('Carte fictive');
    await expect(enCours).toContainText('1 × 60 s');
    await expect(pageCollection.getByTestId('historique-ventes')).toContainText('1 terminées, 0 vendues');
  });

  test('activer la relance enregistre le réglage', async ({ pageCollection }) => {
    await allerA(pageCollection, 'mise-en-vente');
    await pageCollection.getByRole('switch', { name: /Relance automatique/ }).click();
    await expect.poll(() => pageCollection.evaluate(() => chrome.storage.local.get('relanceVentes').then((r) => r.relanceVentes))).toBe(true);
  });

  test('mode « Enchères à 10 min » : désactivé par défaut, s’active et se désactive d’un clic', async ({ pageCollection }) => {
    await allerA(pageCollection, 'mise-en-vente');
    const mode = pageCollection.getByRole('switch', { name: /Enchères à 10 min/ });
    await expect(mode).not.toBeChecked();
    await mode.click();
    await expect(mode).toBeChecked();
    await expect.poll(() => pageCollection.evaluate(() => chrome.storage.local.get('encheres10Min').then((r) => r.encheres10Min))).toBe(true);
    await mode.click();
    await expect.poll(() => pageCollection.evaluate(() => chrome.storage.local.get('encheres10Min').then((r) => r.encheres10Min))).toBe(false);
    await expect(mode).not.toBeChecked();
  });

  test('baisse après une non-vente : réglée dans Réglages, saisie validée, reprise dans l’historique', async ({ pageCollection }, infos) => {
    const t = Date.now();
    await pageCollection.evaluate((maintenant) =>
      chrome.storage.local.set({
        suiviVentes: {
          version: 1, releveLe: maintenant, max: 5, actives: [], nonVentes: { 'C|Carte fictive': 2 }, finsVues: ['h1'],
          terminees: [{ id: 'h1', titre: 'Carte fictive', rarete: 'C', prixDepart: 50, prixFinal: null, creeLe: maintenant - 7200000, finLe: maintenant - 3600000 }],
        },
      }), t);
    const lue = () => pageCollection.evaluate(() => chrome.storage.local.get('preferences').then((r) => (r.preferences as { baisseNonVente?: number } | undefined)?.baisseNonVente));
    await allerA(pageCollection, 'reglages');
    await pageCollection.getByRole('button', { name: /Baisse après une non-vente/ }).click();
    const champ = pageCollection.getByRole('spinbutton', { name: /Baisse à chaque non-vente/ });
    await expect(champ).toHaveValue('50');
    await champ.fill('20');
    await expect.poll(lue).toBe(20);
    for (const [nom, largeur] of [['mobile', 375], ['tablet', 768], ['desktop', 1280]] as const) {
      await pageCollection.setViewportSize({ width: largeur, height: 900 });
      await pageCollection.getByTestId('baisse-non-vente').scrollIntoViewIfNeeded();
      await pageCollection.screenshot({ path: infos.outputPath(`baisse-non-vente-${nom}.png`) });
    }
    await champ.fill('100');
    await expect(champ).toHaveAttribute('aria-invalid', 'true');
    await expect(pageCollection.getByTestId('baisse-non-vente')).toContainText('la baisse enregistrée reste 20');
    expect(await lue()).toBe(20);
    await allerA(pageCollection, 'mise-en-vente');
    const historique = pageCollection.getByTestId('historique-ventes');
    await historique.getByRole('button').first().click();
    await expect(historique).toContainText('−36');
  });

  test('synchro autonome du suivi : santé visible, interrupteur propre et « Forcer » enregistrés', async ({ pageCollection }) => {
    const t = Date.now();
    await pageCollection.evaluate((maintenant) =>
      chrome.storage.local.set({ etatSuiviVentes: { etat: 'attente', message: 'Erreur réseau : nouvel essai dans 5 s', jusqua: maintenant + 5000, echecs: 1, dernierPassage: maintenant, dernierSucces: null, forceLe: null } }), t);
    await allerA(pageCollection, 'mise-en-vente');
    await expect(pageCollection.getByTestId('sante-suivi')).toContainText('Erreur réseau');
    await expect(pageCollection.getByTestId('passage-suivi')).toContainText('Dernier passage');
    await pageCollection.getByRole('button', { name: 'Forcer le suivi' }).click();
    await expect.poll(() => pageCollection.evaluate(() => chrome.storage.local.get('signalSuiviVentes').then((r) => typeof r.signalSuiviVentes))).toBe('number');
    await pageCollection.getByRole('switch', { name: /Suivi des ventes en cours/ }).click();
    await expect.poll(() => pageCollection.evaluate(() => chrome.storage.local.get('suiviVentesActif').then((r) => r.suiviVentesActif))).toBe(false);
    await expect(pageCollection.getByTestId('sante-suivi')).toContainText('Suivi coupé');
  });
});
