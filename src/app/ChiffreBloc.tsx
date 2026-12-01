import React from 'react';

interface Props {
  libelle: string;
  /** Valeur déjà mise en forme ; `null` : « — » avec un nom accessible explicite. */
  valeur: string | null;
  detail?: string;
}

/**
 * Petit chiffre d’un bloc du Tableau de bord (statistiques secondaires) : valeur en gras, libellé et détail discrets.
 * Libellé et détail passent à la ligne plutôt que d’être coupés (lisibles au toucher et au clavier, sans infobulle).
 */
const ChiffreBloc: React.FC<Props> = ({ libelle, valeur, detail }) => (
  <div data-testid="chiffre" className="min-w-0 rounded border border-line bg-ink px-2 py-1.5">
    <p className="break-words text-xs text-muted">{libelle}</p>
    <p className="text-lg font-bold leading-tight">
      {valeur === null ? (
        <>
          <span className="sr-only">inconnu</span>
          <span aria-hidden="true">—</span>
        </>
      ) : (
        valeur
      )}
    </p>
    {detail && <p className="break-words text-xs text-muted">{detail}</p>}
  </div>
);

export default ChiffreBloc;
