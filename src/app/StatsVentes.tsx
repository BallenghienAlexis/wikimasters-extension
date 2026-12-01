import React from 'react';
import { dureeCourte, formaterNombre as nombre, type StatistiquesVentes } from '../lib/statistiques';
import BlocTableauDeBord from './BlocTableauDeBord';
import ChiffreBloc from './ChiffreBloc';

interface Props {
  stats: StatistiquesVentes;
  maintenant: number;
}

const pluriel = (n: number, mot: string): string => `${mot}${n > 1 ? 's' : ''}`;

/** Détail du chiffre « Enchères » : jamais « toutes prises » quand le maximum du site est inconnu. */
const detailPlaces = (s: StatistiquesVentes): string => {
  if (s.placesLibres === null) return 'maximum du site inconnu';
  if (s.placesLibres === 0) return 'Toutes les places prises';
  return `${s.placesLibres} ${pluriel(s.placesLibres, 'place')} ${pluriel(s.placesLibres, 'libre')}`;
};

/**
 * Ventes en un coup d’œil : enchères en cours (places, valeur, mises reçues) puis bilan des enchères terminées que le site
 * garde dans son historique (taux de vente, recette, meilleure vente). Lecture seule du suivi ; tant qu’il n’a jamais été
 * lu, aucun chiffre n’est affirmé.
 */
const StatsVentes: React.FC<Props> = ({ stats: s, maintenant }) => {
  if (!s.suiviLu) {
    return (
      <BlocTableauDeBord id="stats-ventes" titre="Ventes" resume="Suivi pas encore lu">
        <p className="mt-2 text-sm text-muted" data-testid="ventes-non-lues">
          Le suivi des ventes n’a pas encore été lu : les chiffres s’afficheront après sa première lecture, onglet WikiMasters ouvert.{' '}
          <a href="#mise-en-vente" className="rounded underline focus-visible:shadow-(--halo-focus)">Voir Mise en vente</a>
        </p>
      </BlocTableauDeBord>
    );
  }
  return (
    <BlocTableauDeBord
      id="stats-ventes"
      titre="Ventes"
      resume={s.terminees > 0 ? `${s.terminees} ${pluriel(s.terminees, 'enchère')} ${pluriel(s.terminees, 'terminée')} ${pluriel(s.terminees, 'connue')}` : 'Aucune enchère terminée connue'}
    >
      <h4 className="mt-2 text-xs font-semibold uppercase tracking-wide text-muted">En cours</h4>
      <div className="mt-1 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
        <ChiffreBloc libelle="Enchères" valeur={s.max === null ? nombre(s.enCours) : `${s.enCours} / ${s.max}`} detail={detailPlaces(s)} />
        <ChiffreBloc libelle="Valeur en jeu" valeur={nombre(s.valeurEnCours)} detail={`${s.avecMise} avec mise`} />
        <ChiffreBloc
          libelle="Prochaine fin"
          valeur={s.prochaineFin === null || maintenant === 0 ? null : dureeCourte(s.prochaineFin - maintenant)}
          detail={s.enCours === 0 ? 'aucune enchère en cours' : undefined}
        />
      </div>
      <h4 className="mt-3 text-xs font-semibold uppercase tracking-wide text-muted">Terminées</h4>
      <div className="mt-1 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
        <ChiffreBloc libelle="Taux de vente" valeur={s.tauxVente === null ? null : `${s.tauxVente}\u00a0%`} detail={`${s.vendues} ${pluriel(s.vendues, 'vendue')}`} />
        <ChiffreBloc libelle="Recette" valeur={nombre(s.recette)} detail="prix finaux" />
        <ChiffreBloc libelle="Meilleure vente" valeur={s.meilleure === null ? null : nombre(s.meilleure.prixFinal)} detail={s.meilleure?.titre ?? (s.vendues === 0 ? 'aucune vente' : undefined)} />
      </div>
      {s.annulees > 0 && <p className="mt-1 text-xs text-muted">{s.annulees} {pluriel(s.annulees, 'annulée')}, non {pluriel(s.annulees, 'comptée')}.</p>}
    </BlocTableauDeBord>
  );
};

export default StatsVentes;
