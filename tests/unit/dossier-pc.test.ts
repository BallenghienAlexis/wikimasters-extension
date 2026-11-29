import { describe, expect, it } from 'vitest';
import { DossierIntrouvable, ecrireFichierPc, listerFichiersPc, type Dossier } from '../../src/app/dossierPc';

const introuvable = (): DOMException => new DOMException('A requested file or directory could not be found at the time an operation was processed.', 'NotFoundError');

const fichier = (name: string, texte: string | 'disparu') => ({
  kind: 'file' as const,
  name,
  getFile: async () => {
    if (texte === 'disparu') throw introuvable();
    return { size: texte.length, text: async () => texte };
  },
});

const dossierDe = (entrees: unknown[], opts: { listageEchoue?: boolean } = {}): Dossier =>
  ({
    values: () => ({
      async *[Symbol.asyncIterator]() {
        if (opts.listageEchoue) throw introuvable();
        yield* entrees;
      },
    }),
    getFileHandle: async () => {
      throw introuvable();
    },
  }) as unknown as Dossier;

describe('dossier partagé introuvable', () => {
  it('ignore un fichier disparu entre le listage et la lecture', async () => {
    const liste = await listerFichiersPc(dossierDe([fichier('wm-sync-pc-aaaa.json', 'disparu'), fichier('wm-sync-pc-bbbb.json', '{}')]));
    expect(liste.map((f) => f.nom)).toEqual(['pc-bbbb']);
  });
  it('signale un dossier introuvable par une erreur dédiée', async () => {
    await expect(listerFichiersPc(dossierDe([], { listageEchoue: true }))).rejects.toBeInstanceOf(DossierIntrouvable);
  });
  it('signale un dossier introuvable à l’écriture', async () => {
    await expect(ecrireFichierPc(dossierDe([]), 'pc-aaaa', '{}')).rejects.toBeInstanceOf(DossierIntrouvable);
  });
});
