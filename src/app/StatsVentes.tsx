import React from 'react';
import { dureeCourte, type StatistiquesVentes } from '../lib/statistiques';
import BlocTableauDeBord from './BlocTableauDeBord';
import ChiffreBloc, { nombre } from './ChiffreBloc';

interface Props {
  stats: StatistiquesVentes;
  maintenant: number;
}

/**
 * Ventes en un coup d’œil : enchères en cours (places, valeur, mises reçues) puis bilan des enchères terminées que le site
 * garde dans son historique (taux de vente, recette, meilleure vente). Lecture seule du suivi.
 */
const StatsVentes: React.FC<Props> = ({ stats, maintenant }) => {
  const s = stats;
  return (
    <BlocTableauDeBord
      id="stats-ventes"
      titre="Ventes"
      resume={s.terminees > 0 ? `${s.terminees} enchère${s.terminees > 1 ? 's' : ''} terminée${s.terminees > 1 ? 's' : ''} connue${s.terminees > 1 ? 's' : ''}` : 'Aucune enchère terminée connue'}
    >
      <h4 className="mt-2 text-xs font-semibold uppercase tracking-wide text-muted">En cours</h4>
      <div className="mt-1 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
        <ChiffreBloc libelle="Enchères" valeur={s.max === null ? nombre(s.enCours) : `${s.enCours} / ${s.max}`} detail={s.max !== null && s.enCours < s.max ? `${s.max - s.enCours} place${s.max - s.enCours > 1 ? 's' : ''} libre${s.max - s.enCours > 1 ? 's' : ''}` : 'Toutes les places prises'} />
        <ChiffreBloc libelle="Valeur en jeu" valeur={s.enCours === 0 ? null : nombre(s.valeurEnCours)} detail={`${s.avecMise} avec mise`} />
        <ChiffreBloc libelle="Prochaine fin" valeur={s.prochaineFin === null || maintenant === 0 ? null : dureeCourte(s.prochaineFin - maintenant)} />
      </div>
      <h4 className="mt-3 text-xs font-semibold uppercase tracking-wide text-muted">Terminées</h4>
      <div className="mt-1 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
        <ChiffreBloc libelle="Taux de vente" valeur={s.tauxVente === null ? null : `${s.tauxVente}\u00a0%`} detail={`${s.vendues} vendue${s.vendues > 1 ? 's' : ''}`} />
        <ChiffreBloc libelle="Recette" valeur={s.vendues === 0 ? null : nombre(s.recette)} detail="prix finaux" />
        <ChiffreBloc libelle="Meilleure vente" valeur={s.meilleure === null ? null : nombre(s.meilleure.prixFinal)} detail={s.meilleure?.titre} />
      </div>
      {s.annulees > 0 && <p className="mt-1 text-xs text-muted">{s.annulees} annulée{s.annulees > 1 ? 's' : ''}, non comptée{s.annulees > 1 ? 's' : ''}.</p>}
    </BlocTableauDeBord>
  );
};

export default StatsVentes;
