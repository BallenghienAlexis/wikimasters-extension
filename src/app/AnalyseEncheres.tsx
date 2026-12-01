import React, { useMemo } from 'react';
import BlocTableauDeBord from './BlocTableauDeBord';
import { libelleDuree, type EvenementVente } from '../lib/affluence';
import { meilleursCreneaux, monteeDansLEnchere, resultatsParDuree, statsEncheres, type CreneauConseille } from '../lib/analyseEncheres';

interface Props {
  evenements: readonly EvenementVente[];
}

const nombreFr = (n: number, decimales = 1): string => n.toFixed(decimales).replace('.', ',');
const pourcent = (n: number): string => `${Math.round(n * 100)}\u00a0%`;
const pluriel = (n: number, mot: string): string => `${n}\u00a0${mot}${n > 1 ? 's' : ''}`;
const libelleCreneau = (c: CreneauConseille): string => `${c.weekend ? 'Week-end' : 'Semaine'}, ${c.heure}\u00a0h–${(c.heure + 1) % 24}\u00a0h`;

/** « 45 min », « 1 h », « 3 h 01 ». */
const duree = (minutes: number): string => {
  const m = Math.round(minutes);
  if (m < 60) return `${m}\u00a0min`;
  const reste = m % 60;
  return `${Math.floor(m / 60)}\u00a0h${reste === 0 ? '' : `\u00a0${String(reste).padStart(2, '0')}`}`;
};

/**
 * Analyse des enchères terminées (Alexis, 2026-11-30) : chiffres clés (taux de vente, multiple du prix de départ, durée,
 * rythme des mises), moment de l’enchère où le prix monte, résultats par durée et meilleurs créneaux, qui sont ceux que la
 * règle des heures fortes retient pour les cartes chères. Composant isolé : il ne lit que les évènements qu’on lui passe,
 * aucune requête, aucun stockage.
 */
const AnalyseEncheres: React.FC<Props> = ({ evenements }) => {
  const stats = useMemo(() => statsEncheres(evenements), [evenements]);
  const montee = useMemo(() => monteeDansLEnchere(evenements), [evenements]);
  const durees = useMemo(() => resultatsParDuree(evenements), [evenements]);
  const creneaux = useMemo(() => meilleursCreneaux(evenements), [evenements]);
  const maxPart = Math.max(...montee.parts, 0);

  if (stats.terminees === 0)
    return (
      <BlocTableauDeBord id="analyse-encheres" titre="Enchères : quand le prix monte">
        <p className="mt-1 text-xs text-muted">Aucune enchère terminée pour l’instant : l’analyse se remplit à chaque enchère suivie.</p>
      </BlocTableauDeBord>
    );

  const chiffres: Array<{ libelle: string; valeur: string; detail: string }> = [
    { libelle: 'Vendues', valeur: stats.tauxVente === null ? '–' : pourcent(stats.tauxVente), detail: `${stats.vendues} sur ${stats.terminees}` },
    { libelle: 'Prix final', valeur: stats.multipleMoyen === null ? '–' : `×\u00a0${nombreFr(stats.multipleMoyen)}`, detail: 'du prix de départ' },
    { libelle: 'Durée médiane', valeur: stats.dureeMedianeMinutes === null ? '–' : duree(stats.dureeMedianeMinutes), detail: 'avec prolongations' },
    { libelle: 'Hausses par vente', valeur: stats.misesParVente === null ? '–' : nombreFr(stats.misesParVente), detail: stats.ventesDetaillees > 0 ? `entre deux lectures, ${pluriel(stats.ventesDetaillees, 'vente')} suivie${stats.ventesDetaillees > 1 ? 's' : ''}` : 'aucune vente suivie' },
  ];

  return (
    <BlocTableauDeBord id="analyse-encheres" titre="Enchères : quand le prix monte" resume={`${stats.terminees}\u00a0terminée${stats.terminees > 1 ? 's' : ''}`}>
      <dl className="mt-2 grid grid-cols-2 gap-2" data-testid="analyse-chiffres">
        {chiffres.map((c) => (
          <div key={c.libelle} className="min-w-0 rounded border border-line bg-ink p-2">
            <dt className="text-xs text-muted">{c.libelle}</dt>
            <dd className="text-lg font-bold leading-tight">{c.valeur}</dd>
            <dd className="text-xs leading-snug text-muted">{c.detail}</dd>
          </div>
        ))}
      </dl>

      <h4 className="mt-3 text-sm font-bold">À quel moment de l’enchère le prix monte</h4>
      {montee.encheres === 0 ? (
        <p className="mt-1 text-xs text-muted" data-testid="analyse-montee-vide">
          Pas encore de vente suivie mise par mise : le suivi des ventes date désormais chaque mise (onglet WikiMasters ouvert), ce graphique se remplira avec les prochaines ventes.
        </p>
      ) : (
        <>
          <p className="mt-1 text-xs text-muted">
            Part de la valeur captée dans chaque dixième de la durée, sur {pluriel(montee.encheres, 'vente')} suivie{montee.encheres > 1 ? 's' : ''} mise par mise.
          </p>
          <div
            className="mt-1 rounded border border-line bg-ink p-2"
            role="img"
            aria-label={`Part de la valeur captée par dixième de la durée : ${montee.parts.map((p, i) => `${i * 10} à ${(i + 1) * 10} % de la durée : ${pourcent(p)}`).join(', ')}`}
            data-testid="analyse-montee"
          >
            <div className="flex h-20 items-end gap-1" aria-hidden="true">
              {montee.parts.map((p, i) => (
                <div key={i} className="flex h-full min-w-0 flex-1 flex-col justify-end">
                  <span className="text-center text-[10px] leading-tight text-muted">{p >= 0.05 ? Math.round(p * 100) : ''}</span>
                  <div
                    className="w-full rounded-sm"
                    style={{
                      height: `${maxPart > 0 ? Math.max(2, (p / maxPart) * 80) : 2}%`,
                      background: p === maxPart && p > 0 ? 'var(--color-vendre)' : 'color-mix(in srgb, var(--color-vendre) 40%, var(--color-ink))',
                    }}
                  />
                </div>
              ))}
            </div>
            <div className="mt-0.5 flex justify-between text-[10px] text-muted" aria-hidden="true">
              <span>début de l’enchère</span>
              <span>fin (%)</span>
            </div>
          </div>
        </>
      )}

      {durees.length > 0 && (
        <>
          <h4 className="mt-3 text-sm font-bold">Selon la durée de l’enchère</h4>
          <div className="mt-1 overflow-x-auto">
            <table className="w-full text-left text-xs" data-testid="analyse-durees">
              <thead className="text-muted">
                <tr>
                  <th scope="col" className="py-1 pr-2 font-normal">Durée</th>
                  <th scope="col" className="py-1 pr-2 font-normal">Enchères</th>
                  <th scope="col" className="py-1 pr-2 font-normal">Vendues</th>
                  <th scope="col" className="py-1 pr-2 font-normal">Prix final</th>
                  <th scope="col" className="py-1 font-normal">Valeur par heure</th>
                </tr>
              </thead>
              <tbody>
                {durees.map((d) => (
                  <tr key={d.minutes} className="border-t border-line">
                    <th scope="row" className="py-1 pr-2 font-normal">{libelleDuree(d.minutes)}</th>
                    <td className="py-1 pr-2">{d.encheres}</td>
                    <td className="py-1 pr-2">{pourcent(d.tauxVente)}</td>
                    <td className="py-1 pr-2">{d.multipleMoyen === null ? '–' : `×\u00a0${nombreFr(d.multipleMoyen)}`}</td>
                    <td className="py-1">{nombreFr(d.valeurParHeure, 2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <h4 className="mt-3 text-sm font-bold">Plan : meilleurs créneaux</h4>
      {creneaux.length === 0 ? (
        <p className="mt-1 text-xs text-muted">Pas encore assez d’enchères terminées : les créneaux par défaut s’appliquent.</p>
      ) : (
        <>
          <p className="mt-1 text-xs text-muted">Les heures où vos enchères captent le plus de valeur par heure en cours. Celles marquées « heure forte » reçoivent les cartes chères, lancées pour 1 h.</p>
          <ol className="mt-1 space-y-1 text-xs" data-testid="analyse-creneaux">
            {creneaux.map((c) => (
              <li key={`${c.weekend}-${c.heure}`} className="flex flex-wrap justify-between gap-x-2 rounded border border-line bg-ink px-2 py-1">
                <span className="font-bold">
                  {libelleCreneau(c)}
                  {c.forte && <span className="ml-1.5 rounded border border-paper px-1 text-[10px] font-normal">heure forte</span>}
                </span>
                <span className="text-muted">
                  {nombreFr(c.valeurParHeure, 2)} prix de départ par heure · {nombreFr(c.exposition)} h d’enchères
                  {c.mises > 0 ? ` · ${pluriel(Math.round(c.mises), 'hausse')}` : ''}
                </span>
              </li>
            ))}
          </ol>
        </>
      )}
    </BlocTableauDeBord>
  );
};

export default AnalyseEncheres;
