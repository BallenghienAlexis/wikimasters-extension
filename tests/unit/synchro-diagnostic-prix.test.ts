import { describe, expect, it } from 'vitest';
import { estDiagnosticJournal, journaliserDiagnostic } from '../../src/content/synchroAuto';

describe('diagnostic des prix dans le journal', () => {
  it('retient les messages de diagnostic des prix', () => {
    expect(estDiagnosticJournal('Diagnostic prix : refus pour « A » à la demande n° 31, 8 s après la première.')).toBe(true);
    expect(estDiagnosticJournal('Prix indisponible (réponse 403) pour « A » : carte ignorée (1/3 refus d’affilée).')).toBe(true);
    expect(estDiagnosticJournal('Pause de 60 s après 30 prix demandés (limite de débit supposée).')).toBe(true);
    expect(estDiagnosticJournal('Échec 1/3 d’affilée : Requête impossible (réseau).')).toBe(true);
    expect(estDiagnosticJournal('Ventes : lecture ignorée (réponse non exploitable), la synchro continue.')).toBe(true);
    expect(estDiagnosticJournal('Page 3 lue')).toBe(false);
  });

  it('retient aussi le retrait des cartes absentes du site, ou son refus par la garde (audit du 2026-12-06)', () => {
    expect(estDiagnosticJournal('419 carte(s) absente(s) du site : trop pour un retrait automatique, collection locale inchangée.')).toBe(true);
    expect(estDiagnosticJournal('Cartes absentes du site (vendues ou cédées) : 3 retirée(s), 1 gardée(s) sans lien avec le site.')).toBe(true);
  });

  it('retient la remise des valeurs marchandes automatiques sur le dernier relevé, sous un titre dédié (revue du 2026-12-06)', async () => {
    const parCarte = 'Valeur marchande de « Carte 1 » remise sur le dernier prix relevé : 22 → inconnue.';
    const total = '3 valeur(s) marchande(s) automatique(s) remise(s) sur le dernier prix relevé. Une valeur saisie à la main se retape dans la Collection.';
    expect(estDiagnosticJournal(parCarte)).toBe(true);
    expect(estDiagnosticJournal(total)).toBe(true);
    const ecrits: Array<{ titre: string; parametre: string | null; resultat: string }> = [];
    const ecrire = async (e: { titre: string; parametre: string | null; resultat: string }): Promise<void> => {
      ecrits.push(e);
    };
    journaliserDiagnostic(parCarte, ecrire as never);
    journaliserDiagnostic(total, ecrire as never);
    await new Promise((r) => setTimeout(r, 0));
    expect(ecrits).toEqual([
      { titre: 'Synchronisation automatique : valeurs marchandes', parametre: parCarte, resultat: 'reussie', codeHttp: null },
      { titre: 'Synchronisation automatique : valeurs marchandes', parametre: total, resultat: 'reussie', codeHttp: null },
    ]);
  });

  it('écrit le diagnostic au journal, sans rien d’autre', async () => {
    const ecrits: Array<{ titre: string; parametre: string | null }> = [];
    const ecrire = async (e: { titre: string; parametre: string | null }): Promise<void> => {
      ecrits.push(e);
    };
    journaliserDiagnostic('Pause de 60 s après 30 prix demandés (limite de débit supposée).', ecrire as never);
    journaliserDiagnostic('Page 3 lue', ecrire as never);
    await new Promise((r) => setTimeout(r, 0));
    expect(ecrits).toHaveLength(1);
    expect(ecrits[0]?.parametre).toContain('Pause de 60 s');
  });

  it('retrait des cartes disparues : titre dédié, « interrompue » quand la garde refuse, « réussie » quand il est fait', async () => {
    const ecrits: Array<{ titre: string; resultat: string }> = [];
    const ecrire = async (e: { titre: string; resultat: string }): Promise<void> => {
      ecrits.push(e);
    };
    journaliserDiagnostic('40 carte(s) absente(s) du site : trop pour un retrait automatique, collection locale inchangée.', ecrire as never);
    journaliserDiagnostic('Cartes absentes du site (vendues ou cédées) : 3 retirée(s), 1 gardée(s) sans lien avec le site.', ecrire as never);
    await new Promise((r) => setTimeout(r, 0));
    expect(ecrits).toEqual([
      expect.objectContaining({ titre: 'Synchronisation automatique : cartes disparues', resultat: 'interrompue' }),
      expect.objectContaining({ titre: 'Synchronisation automatique : cartes disparues', resultat: 'reussie' }),
    ]);
  });
});
