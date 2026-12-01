import React from 'react';
import { formaterNombre as nombre, type StatistiquesCollection } from '../lib/statistiques';
import BlocTableauDeBord from './BlocTableauDeBord';
import ChiffreBloc from './ChiffreBloc';

interface Props {
  stats: StatistiquesCollection;
  className?: string;
}

// Code du site seul, comme dans la Collection : les noms complets des raretés ne sont pas relevés.
const nomRarete = (r: string): string => (r === '?' ? 'Inconnue' : r);

/**
 * Collection en chiffres : valeur moyenne et médiane, concentration de la valeur, doublons, favoris ; répartition par rareté
 * (barre = part de la valeur, chiffres écrits à côté) et les 5 cartes les plus chères. Lecture seule de la collection.
 */
const StatsCollection: React.FC<Props> = ({ stats: s, className = '' }) => (
  <BlocTableauDeBord
    id="stats-collection"
    titre="Collection en chiffres"
    resume={s.total === 0 ? '' : `Prix connu pour ${s.prixConnus} carte${s.prixConnus > 1 ? 's' : ''} sur ${s.total}`}
    className={className}
  >
    <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-5">
      <ChiffreBloc libelle="Valeur moyenne" valeur={s.valeurMoyenne === null ? null : nombre(s.valeurMoyenne)} detail="par exemplaire" />
      <ChiffreBloc libelle="Valeur médiane" valeur={s.valeurMediane === null ? null : nombre(s.valeurMediane)} detail="par carte" />
      <ChiffreBloc libelle="Poids du top 10" valeur={s.concentrationTop10 === null ? null : `${s.concentrationTop10}\u00a0%`} detail="de la valeur totale" />
      <ChiffreBloc libelle="Doublons" valeur={nombre(s.doublons.exemplairesEnTrop)} detail={`exemplaires en trop sur ${s.doublons.cartes} carte${s.doublons.cartes > 1 ? 's' : ''}`} />
      <ChiffreBloc libelle="Favoris" valeur={nombre(s.favoris)} detail="étoile du site ou choix manuel" />
    </div>
    <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
      <div className="min-w-0">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">Par rareté</h4>
        {s.parRarete.length === 0 ? (
          <p className="mt-1 text-sm text-muted">Aucune carte.</p>
        ) : (
          <table className="mt-1 w-full text-sm" data-testid="table-raretes">
            <caption className="sr-only">Cartes, exemplaires et valeur estimée par rareté</caption>
            <thead>
              <tr className="text-left text-xs text-muted">
                <th scope="col" className="py-1 font-normal">Rareté</th>
                <th scope="col" className="py-1 pl-2 text-right font-normal">Cartes</th>
                <th scope="col" className="py-1 pl-2 text-right font-normal"><span aria-hidden="true">Ex.</span><span className="sr-only">Exemplaires</span></th>
                <th scope="col" className="py-1 pl-2 font-normal">Part de la valeur</th>
              </tr>
            </thead>
            <tbody>
              {s.parRarete.map((l) => (
                <tr key={l.rarete} className="border-t border-line">
                  <th scope="row" className="py-1 text-left font-medium">{nomRarete(l.rarete)}</th>
                  <td className="py-1 pl-2 text-right tabular-nums">{nombre(l.cartes)}</td>
                  <td className="py-1 pl-2 text-right tabular-nums">{nombre(l.exemplaires)}</td>
                  <td className="py-1 pl-2">
                    <div className="flex items-center gap-2">
                      <div className="h-2 min-w-8 flex-1 overflow-hidden rounded bg-ink" aria-hidden="true">
                        <div className="h-full rounded bg-vendre" style={{ width: `${l.partValeur ?? 0}%` }} />
                      </div>
                      <span className="w-20 shrink-0 text-right text-xs tabular-nums">
                        {l.valeur === null ? 'sans prix' : `${nombre(l.valeur)} · ${l.partValeur ?? 0}\u00a0%`}
                      </span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div className="min-w-0">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">Les 5 plus chères</h4>
        {s.plusCheres.length === 0 ? (
          <p className="mt-1 text-sm text-muted">Aucun prix connu.</p>
        ) : (
          <ol className="mt-1 text-sm" data-testid="plus-cheres">
            {s.plusCheres.map((c, i) => (
              <li key={c.id} className="flex items-baseline gap-2 border-t border-line py-1">
                <span className="w-4 shrink-0 text-xs text-muted">{i + 1}</span>
                <span className="min-w-0 flex-1 truncate" title={c.titre}>{c.titre}</span>
                <span className="shrink-0 text-xs text-muted">{c.rarete ?? ''}{c.quantite > 1 ? ` · ×${c.quantite}` : ''}</span>
                <span className="w-14 shrink-0 text-right font-semibold tabular-nums">{nombre(c.valeur)}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  </BlocTableauDeBord>
);

export default StatsCollection;
