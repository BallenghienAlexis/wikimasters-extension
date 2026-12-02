import React, { useEffect, useMemo, useState } from 'react';
import { collectionVide, prixDesCartesPossedees, type Collection } from '../lib/collection';
import { chargerCollection, chargerIgnorees, chargerPreferences, chargerRelanceVentes, chargerSuiviVentes, ecouterCollection, ecouterIgnorees, ecouterRelanceVentes, ecouterSuiviVentes } from '../lib/stockage';
import { priorites as prioritesDe, statistiquesCollection, statistiquesVentes } from '../lib/statistiques';
import { suiviVide, type SuiviVentes } from '../lib/ventes';
import { calculerTableauDeBord, lignesSante as lignesSanteDe, type ContexteTableauDeBord, type LigneSante } from '../lib/tableauDeBord';
import { peremptionPrixMs } from '../lib/ordonnanceur';
import { plafondDefausse, preferencesParDefaut, type Preferences } from '../lib/tri';
import { idsSansPrixConfirme, FRAICHEUR_SANS_PRIX_MS, verdictsDesCartes } from '../lib/selectionLot';
import { repartitionDestinations, repartitionThemes, type IdDestination, type Part } from '../lib/graphiquesTableauDeBord';
import type { CacheWikipedia } from '../lib/wikipedia';
import CalendrierActivite from './CalendrierActivite';
import CamembertRepartition from './CamembertRepartition';
import ProfilAffluenceSemaine from './ProfilAffluenceSemaine';
import AnalyseEncheres from './AnalyseEncheres';
import { useDonneesGraphiques } from './useDonneesGraphiques';
import CarteKpi from './CarteKpi';
import PrioritesTableauDeBord from './PrioritesTableauDeBord';
import StatsCollection from './StatsCollection';
import StatsVentes from './StatsVentes';
import SanteSynchro from './SanteSynchro';
import { pastilleDe, useLectureSynchro } from './useLectureSynchro';

const accorder = (n: number, singulier: string, pluriel: string): string => `${n} ${n > 1 ? pluriel : singulier}`;

/**
 * Onglet Tableau de bord (T-305) : chiffres clés, graphiques et santé de la synchro, tous visibles (aucun bloc repliable, Alexis 2026-11-24).
 * Lecture seule du stockage (collection, préférences, état de synchro) ; aucune requête, aucune vérification Wikipédia.
 */
const COULEURS_DESTINATION: Record<IdDestination, string> = {
  moi: 'var(--color-garder)',
  amis: 'var(--color-echanger)',
  vendre: 'var(--color-vendre)',
  defausser: 'var(--color-defausser)',
  'a-traiter': 'var(--color-muted)',
};

interface Props {
  /** Cache Wikipédia de la page : change les thèmes lus, donc les répartitions (surcouche en mémoire). */
  cacheWiki?: CacheWikipedia;
}

const OngletTableauDeBord: React.FC<Props> = ({ cacheWiki }) => {
  const [collection, setCollection] = useState<Collection>(collectionVide);
  const [preferences, setPreferences] = useState<Preferences>(preferencesParDefaut);
  const [chargee, setChargee] = useState(false);
  const synchro = useLectureSynchro();
  const [nbIgnorees, setNbIgnorees] = useState(0);
  const graphiques = useDonneesGraphiques();
  const [suivi, setSuivi] = useState<SuiviVentes>(suiviVide);
  const [relanceActive, setRelanceActive] = useState(false);

  useEffect(() => {
    void chargerPreferences().then(setPreferences).catch(() => undefined);
    void chargerCollection()
      .then(setCollection)
      .catch(() => undefined)
      .finally(() => setChargee(true));
    const relireIgnorees = (): void => void chargerIgnorees().then((l) => setNbIgnorees(l.length)).catch(() => undefined);
    relireIgnorees();
    const arretIgnorees = ecouterIgnorees(relireIgnorees);
    const arretCollection = ecouterCollection(setCollection);
    const relireSuivi = (): void => void chargerSuiviVentes().then(setSuivi).catch(() => undefined);
    relireSuivi();
    const arretSuivi = ecouterSuiviVentes(relireSuivi);
    const relireRelance = (): void => void chargerRelanceVentes().then(setRelanceActive).catch(() => undefined);
    relireRelance();
    const arretRelance = ecouterRelanceVentes(relireRelance);
    return () => {
      arretRelance();
      arretSuivi();
      arretIgnorees();
      arretCollection();
    };
  }, []);

  const tableau = useMemo(() => {
    const contexte: ContexteTableauDeBord = {
      synchro: { activee: synchro.activee, etat: pastilleDe(synchro), derniereTerminee: synchro.derniere },
      prix: synchro.etat?.prix ?? {},
      amis: preferences.amis,
    };
    return calculerTableauDeBord(collection, contexte, synchro.maintenant);
  }, [collection, preferences.amis, synchro]);

  // Seuls les prix des cartes actuellement possédées comptent (Alexis, 2026-12-02) : les autres restent en stockage.
  const prixPossedes = useMemo(() => prixDesCartesPossedees(collection.cartes, synchro.etat?.prix ?? {}), [collection.cartes, synchro.etat?.prix]);
  const perimes = useMemo(
    () => Object.values(prixPossedes).filter((r) => synchro.maintenant - r.releveLe > peremptionPrixMs(r)).length,
    [prixPossedes, synchro.maintenant],
  );

  const lignesSante = useMemo(
    (): LigneSante[] =>
      lignesSanteDe({
        exemplaires: tableau.exemplaires,
        ageLibelle: tableau.sante.ageLibelle,
        derniereTerminee: synchro.derniere,
        etiquettesLues: synchro.statut?.etiquettes ?? 0,
        releves: Object.values(prixPossedes).map((r) => r.releveLe),
        perimes,
        ignorees: nbIgnorees,
        maintenant: synchro.maintenant,
      }),
    [synchro, tableau, nbIgnorees, perimes, prixPossedes],
  );

  const sansPrix = useMemo(
    () => new Set(idsSansPrixConfirme(collection.cartes, synchro.etat?.prix ?? {}, synchro.maintenant, FRAICHEUR_SANS_PRIX_MS, plafondDefausse(preferences))),
    [collection.cartes, synchro.etat?.prix, synchro.maintenant, preferences],
  );
  const partsThemes = useMemo(
    (): Part[] => repartitionThemes(collection.cartes),
    // `cacheWiki` change les thèmes lus (surcouche Wikipédia, état de module).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [collection.cartes, cacheWiki],
  );
  const partsDestinations = useMemo(
    (): Part[] => repartitionDestinations(verdictsDesCartes(collection.cartes, preferences, sansPrix)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [collection.cartes, preferences, sansPrix, cacheWiki],
  );

  const statsCollection = useMemo(
    () => statistiquesCollection(collection.cartes),
    [collection.cartes],
  );
  const statsVentes = useMemo(
    () => statistiquesVentes(suivi, synchro.maintenant, graphiques.affluence),
    [suivi, synchro.maintenant, graphiques.affluence],
  );
  const listePriorites = useMemo(
    () =>
      prioritesDe({
        synchro: { activee: synchro.activee, etat: tableau.sante.pastille, derniereTerminee: synchro.derniere },
        ecarts: tableau.ecarts,
        sansTheme: tableau.sansTheme,
        prixPerimes: perimes,
        ignorees: nbIgnorees,
        // Suivi jamais lu (aucune lecture réussie) : rien n’est affirmé sur les places d’enchère.
        encheres: statsVentes.suiviLu ? { enCours: statsVentes.enCours, max: statsVentes.max, prochaineFin: statsVentes.prochaineFin } : null,
        relanceActive,
        maintenant: synchro.maintenant,
      }),
    [synchro, tableau, perimes, nbIgnorees, statsVentes, relanceActive],
  );

  // Avant la lecture du stockage, les chiffres partent de 0 : le compteur défile ensuite jusqu’à la valeur (D-61).
  const v = (n: number | null): number | null => (chargee ? n : 0);
  const vide = chargee && collection.cartes.length === 0;

  return (
    <section className="mt-4" aria-busy={!chargee}>
      <div className="flex flex-wrap items-baseline gap-x-3">
      <h2 className="text-xl font-semibold">Tableau de bord</h2>
      <p className="text-sm" data-testid="resume">
        {chargee
          ? `${tableau.exemplaires} exemplaires · ${accorder(tableau.distinctes, 'carte distincte', 'cartes distinctes')}`
          : 'Lecture de la collection…'}
      </p>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3" data-testid="chiffres-cles">
        <CarteKpi
          libelle="Exemplaires"
          unite="exemplaires"
          valeur={v(tableau.exemplaires)}
          detail={accorder(tableau.distinctes, 'carte distincte', 'cartes distinctes')}
        />
        <CarteKpi
          libelle="Valeur estimée"
          unite="pièces"
          valeur={v(tableau.valeur)}
          detail={tableau.partSansPrix === null ? 'Aucun prix connu' : `${tableau.partSansPrix}\u00a0% des cartes sans prix`}
        />
        <CarteKpi
          libelle="Écarts"
          valeur={v(tableau.ecarts)}
          detail={tableau.ecarts === 0 ? 'Étiquettes conformes au plan' : 'Cartes dont les étiquettes diffèrent du plan'}
        />
      </div>
      <p className="mt-2 text-xs text-muted" data-testid="sans-theme">
        {tableau.sansTheme === 0
          ? 'Toutes les cartes reliées ont un thème fiable.'
          : `${accorder(tableau.sansTheme, 'carte reliée sans thème fiable', 'cartes reliées sans thème fiable')} : aucune étiquette de thème posée pour l’instant.`}
      </p>

      {vide && <p className="mt-3 rounded border border-line bg-ink-2 p-4">Aucune carte</p>}

      {/* Hiérarchie (Alexis, 2026-11-30) : ce qui demande une action, puis ventes et santé, puis la collection en chiffres,
          puis les graphiques. Blocs toujours visibles (sans repli). Mise en page par lignes de grille (Alexis, 2026-12-01 :
          « encore des trous ») : les blocs d’une même ligne s’étirent à la hauteur du plus haut (`items-stretch`, le bloc
          grandit, sa carte reste pleine), donc aucune case vide entre ou sous les blocs, quelles que soient les données.
          Une colonne sous 1024 px, deux colonnes dès 1024 px. */}
      <div className="mt-3 grid grid-cols-1 items-stretch gap-3 lg:grid-cols-2 [&>*]:min-w-0">
        <PrioritesTableauDeBord priorites={listePriorites} chargee={chargee && synchro.maintenant > 0} className="lg:col-span-2" />
        <StatsVentes stats={statsVentes} maintenant={synchro.maintenant} />
        <SanteSynchro
          pastille={tableau.sante.pastille}
          ageLibelle={tableau.sante.ageLibelle}
          activee={synchro.activee}
          prixReleves={tableau.fraicheurPrix.releves}
          lignes={lignesSante}
        />
        {!vide && <StatsCollection stats={statsCollection} className="lg:col-span-2" />}
        {/* Historique et heures de forte affluence empilés face aux enchères, plus hautes : les deux colonnes finissent ensemble. */}
        <div className="flex min-w-0 flex-col gap-3 [&>*:last-child]:flex-1">
          <CalendrierActivite activite={graphiques.activite} />
          <ProfilAffluenceSemaine evenements={graphiques.affluence} />
        </div>
        <AnalyseEncheres evenements={graphiques.affluence} />
        <CamembertRepartition
          id="repartition-destinations"
          titre="Ma collection : gardée, amis, vente, défausse"
          explication="Verdict de garde de chaque carte (mêmes règles que les lots et les filtres « Cartes gardées » de la Collection), cartes distinctes."
          parts={partsDestinations}
          vide="Aucune carte à répartir."
          unite="cartes"
          couleurDe={(p) => COULEURS_DESTINATION[p.id as IdDestination]}
        />
        <CamembertRepartition
          id="repartition-themes"
          titre="Répartition des thèmes"
          explication="Thème principal de chaque carte (le mieux établi), cartes distinctes, un secteur par thème."
          parts={partsThemes}
          etiquettes
          vide="Aucune carte à répartir."
          unite="cartes"
          couleurDe={(p) => (p.id === 'sans-theme' ? 'var(--color-muted)' : undefined)}
        />
      </div>
    </section>
  );
};

export default OngletTableauDeBord;
