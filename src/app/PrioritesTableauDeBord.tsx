import React from 'react';
import type { Priorite } from '../lib/statistiques';
import BlocTableauDeBord from './BlocTableauDeBord';

interface Props {
  priorites: readonly Priorite[];
  /** Lecture du stockage pas encore faite : rien n’est affirmé. */
  chargee: boolean;
  className?: string;
}

const BORDURE: Record<Priorite['niveau'], string> = {
  alerte: 'border-l-defausser',
  action: 'border-l-vendre',
  info: 'border-l-line',
};

/**
 * « À faire en priorité » (Alexis, 2026-11-30 : les infos les plus importantes d’abord) : chaque point dit quoi et mène à
 * l’onglet qui le règle. Symbole et mot, jamais la couleur seule ; la bordure n’est qu’un repère de plus.
 */
const PrioritesTableauDeBord: React.FC<Props> = ({ priorites, chargee, className = '' }) => (
  <BlocTableauDeBord
    id="priorites"
    titre="À faire en priorité"
    resume={!chargee ? '' : priorites.length === 0 ? 'Rien d’urgent' : `${priorites.length} point${priorites.length > 1 ? 's' : ''}`}
    className={className}
  >
    {!chargee ? (
      <p className="mt-1 text-sm text-muted">Lecture en cours…</p>
    ) : priorites.length === 0 ? (
      <p className="mt-1 text-sm" data-testid="priorites-vide">
        <span aria-hidden="true">✓ </span>Tout est en ordre : synchro à jour, étiquettes conformes, aucune action en attente.
      </p>
    ) : (
      <ul className="mt-2 grid grid-cols-1 gap-1.5 text-sm lg:grid-cols-2">
        {priorites.map((p) => (
          <li key={p.id} data-testid="priorite" data-niveau={p.niveau} className={`flex min-w-0 items-center justify-between gap-2 rounded border border-line border-l-4 ${BORDURE[p.niveau]} bg-ink px-2 py-1`}>
            <span className="min-w-0 break-words">
              <span aria-hidden="true" className="mr-1 font-bold">{p.symbole}</span>
              <span className="sr-only">{p.niveau === 'alerte' ? 'Alerte : ' : p.niveau === 'action' ? 'À faire : ' : 'Information : '}</span>
              {p.texte}
            </span>
            <a href={p.lien.href} className="inline-flex min-h-8 shrink-0 items-center rounded px-2 underline focus-visible:shadow-(--halo-focus)" aria-label={`${p.lien.libelle} : ${p.texte}`}>
              {p.lien.libelle}
            </a>
          </li>
        ))}
      </ul>
    )}
  </BlocTableauDeBord>
);

export default PrioritesTableauDeBord;
