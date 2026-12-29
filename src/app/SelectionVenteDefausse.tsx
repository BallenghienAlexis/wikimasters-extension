import React, { useEffect, useMemo, useState } from 'react';
import { DUREE_FORCEE_MINUTES, detailDureeEnchere, observations, type EvenementVente } from '../lib/affluence';
import { normaliser, type Carte } from '../lib/collection';
import { bilanGardees, groupeDeGarde, LIBELLES_GROUPE_GARDE, noterInstantane, reevaluerEtComparer, type Changements, type GroupeGarde } from '../lib/reevaluationGardees';
import { conseilLancement, estProposablePourDefausse, FRAICHEUR_SANS_PRIX_MS, type CausesSansValeur, type Choix, type ChoixCarte, type Verdict } from '../lib/selectionLot';
import { ancienneteMaxPrixMs } from '../lib/ordonnanceur';
import { NB, CLASSE_BOUTON } from './apercuLot';
import { chargerEncheres10Min, ecouterEncheres10Min } from '../lib/stockage';
import SectionRepliable from './SectionRepliable';
import HeuresFortes from './HeuresFortes';

interface Props {
  cartes: readonly Carte[];
  choix: Choix;
  plafond: number;
  /** Cartes sans aucun prix trouvé sur le site : défaussables malgré la valeur inconnue (2026-11-23). */
  sansPrix?: ReadonlySet<string>;
  /** Cartes sans prix défaussables par la pré-coche, et si leur nombre dépasse le plafond (rien n’est alors pré-coché). */
  resumeSansPrix?: { nombre: number };
  /** Cartes gardées seulement faute de valeur connue, par cause (2026-12-27). */
  causesSansValeur?: CausesSansValeur;
  /** Verdict de chaque carte avec les règles courantes (recalculé, jamais mis en cache). */
  verdicts?: ReadonlyMap<string, Verdict>;
  /** Demande le calcul des verdicts (paresseux : coûteux sur une grosse collection). */
  onVoirVerdicts?: () => void;
  /** Recalcule les verdicts depuis les thèmes et favoris courants (aucune requête). */
  onReevaluerGardees?: () => void;
  onChoisir: (idCarte: string, choix: ChoixCarte, exemplaires: number) => void;
  /** Pré-coche selon les règles (recalculée à chaque fois). */
  onPrecocher: () => void;
  onVider: () => void;
  /** Évènements de vente (relevés du site et du joueur) pour les heures de plus forte influence. */
  ventes: readonly EvenementVente[];
}

const PAS = 30;
const fraicheurJours = FRAICHEUR_SANS_PRIX_MS / 86_400_000;
const peremptionJours = Math.round(ancienneteMaxPrixMs / 86_400_000);
type Vue = 'defausser' | 'vendre' | 'gardees' | 'toutes';
type SousVue = 'toutes' | GroupeGarde;

const LIBELLES_CHOIX: Record<ChoixCarte, string> = { aucun: 'Rien', vendre: 'Enchère', defausser: 'Défausser' };

/** Choix des cartes à défausser ou à mettre aux enchères : listes courtes par vue, un motif bref et trois boutons par carte. Rien n’est envoyé ici. */
const SelectionVenteDefausse: React.FC<Props> = ({ cartes, choix, plafond, sansPrix, resumeSansPrix, causesSansValeur, verdicts, onVoirVerdicts, onReevaluerGardees, onChoisir, onPrecocher, onVider, ventes }) => {
  const [vue, setVue] = useState<Vue>('defausser');
  const [recherche, setRecherche] = useState('');
  const [sousVue, setSousVue] = useState<SousVue>('toutes');
  const [changements, setChangements] = useState<Changements | null>(null);
  const [affichees, setAffichees] = useState(PAS);
  const [maintenant] = useState(() => Date.now());
  // Calculé une seule fois : même instant et mêmes évènements pour toutes les lignes.
  // Mode « enchères à 10 min » (Alexis, 2026-12-24) : la durée affichée est celle qui sera envoyée.
  const [force10Min, setForce10Min] = useState(false);
  useEffect(() => {
    let actif = true;
    const lire = (): void => void chargerEncheres10Min().then((v) => actif && setForce10Min(v)).catch(() => undefined);
    lire();
    const arreter = ecouterEncheres10Min(lire);
    return () => {
      actif = false;
      arreter();
    };
  }, []);
  const detailConseil = useMemo(() => {
    const detail = detailDureeEnchere(maintenant, ventes);
    return force10Min ? { ...detail, minutes: DUREE_FORCEE_MINUTES, bornee: false, empiete: false } : detail;
  }, [maintenant, ventes, force10Min]);

  const proposables = useMemo(() => cartes.filter(estProposablePourDefausse), [cartes]);
  const nbDefausser = useMemo(() => proposables.filter((c) => choix.get(c.id)?.choix === 'defausser').length, [proposables, choix]);
  const nbVendre = useMemo(() => proposables.filter((c) => choix.get(c.id)?.choix === 'vendre').length, [proposables, choix]);
  const nbExemplairesDefausses = useMemo(() => proposables.reduce((n, c) => (choix.get(c.id)?.choix === 'defausser' ? n + (choix.get(c.id)?.exemplaires ?? 1) : n), 0), [proposables, choix]);
  const nbGardees = useMemo(() => (verdicts ? cartes.filter((c) => verdicts.get(c.id)?.action === 'garder').length : 0), [cartes, verdicts]);

  const liste = useMemo(() => {
    const q = normaliser(recherche.trim());
    if (q !== '') return cartes.filter((c) => normaliser(c.titre).includes(q));
    if (vue === 'defausser') return proposables.filter((c) => choix.get(c.id)?.choix === 'defausser');
    if (vue === 'vendre') return proposables.filter((c) => choix.get(c.id)?.choix === 'vendre');
    if (vue === 'gardees') return cartes.filter((c) => (sousVue === 'toutes' ? verdicts?.get(c.id)?.action === 'garder' : groupeDeGarde(verdicts?.get(c.id)) === sousVue));
    return cartes;
  }, [cartes, proposables, vue, sousVue, recherche, verdicts, choix]);
  const bilan = useMemo(() => (verdicts ? bilanGardees(verdicts) : null), [verdicts]);
  // Le bilan reflète déjà les thèmes et favoris courants (les verdicts se recalculent seuls) : on le compare au dernier instantané de la session.
  useEffect(() => {
    if (bilan) noterInstantane(bilan.instantane);
  }, [bilan]);
  const reevaluer = (): void => {
    onReevaluerGardees?.();
    if (bilan) setChangements(reevaluerEtComparer(bilan.instantane));
  };

  const ligne = (c: Carte): React.ReactNode => {
    const v = verdicts?.get(c.id);
    const proposable = estProposablePourDefausse(c);
    const sansPrixTrouve = c.valeurMarchande === null && sansPrix?.has(c.id) === true;
    const defausseOk = proposable && (sansPrixTrouve || (c.valeurMarchande !== null && c.valeurMarchande <= plafond));
    const x = choix.get(c.id) ?? { choix: 'aucun' as ChoixCarte, exemplaires: 1 };
    return (
      <li key={c.id} className="flex flex-col gap-1 border-b border-line py-2 md:flex-row md:items-center md:justify-between" data-testid="ligne-selection">
        <span className="min-w-0 break-words">
          <span className="font-medium">{c.titre}</span>
          <span className="block text-sm text-muted">
            {c.rarete || '—'}
            {NB}· {c.quantite} ex.{NB}· valeur {c.valeurMarchande ?? (sansPrixTrouve ? 'aucun prix' : 'inconnue')}
            {v ? `${NB}· ${v.court}` : ''}
          </span>
        </span>
        {proposable ? (
          <fieldset className="flex shrink-0 flex-wrap items-center gap-1">
            <legend className="sr-only">Action pour {c.titre}</legend>
            {(['aucun', 'vendre', 'defausser'] as const).map((k) => {
              const actif = x.choix === k;
              const desactive = k === 'defausser' && !defausseOk;
              return (
                <label
                  key={k}
                  title={desactive ? c.valeurMarchande === null ? 'Défausse impossible : le prix n’est pas relevé ou une vente passée dépasse le plafond (lancez « Forcer la synchro »)' : `Défausse impossible : valeur au-dessus de ${plafond}` : undefined}
                  className={`inline-flex min-h-11 cursor-pointer items-center rounded border px-3 text-sm ${actif ? 'border-paper font-semibold' : 'border-line'} ${desactive ? 'opacity-40' : ''}`}
                >
                  <input type="radio" className="sr-only" name={`choix-${c.id}`} checked={actif} disabled={desactive} onChange={() => onChoisir(c.id, k, x.exemplaires)} />
                  {LIBELLES_CHOIX[k]}
                </label>
              );
            })}
            {x.choix === 'defausser' && c.quantite > 1 && (
              <label className="inline-flex items-center gap-1 text-sm">
                ×
                <input
                  type="number"
                  min={1}
                  max={c.quantite}
                  value={x.exemplaires}
                  aria-label={`Exemplaires à défausser de ${c.titre}`}
                  className={`${CLASSE_BOUTON} w-16 border-line`}
                  onChange={(e) => onChoisir(c.id, 'defausser', Math.max(1, Math.min(c.quantite, Number(e.target.value) || 1)))}
                />
              </label>
            )}
            {x.choix === 'vendre' && <span className="text-sm text-muted">{force10Min ? 'mode « Enchères à 10 min » : durée forcée à 10 min, sans attendre l’affluence' : conseilLancement(c.valeurMarchande, maintenant, ventes, detailConseil)}</span>}
          </fieldset>
        ) : (
          <span className="text-sm text-muted">Non proposable</span>
        )}
      </li>
    );
  };

  const onglet = (id: Vue, texte: string, n: number | null): React.ReactNode => (
    <button
      type="button"
      key={id}
      aria-pressed={vue === id && recherche === ''}
      className={`${CLASSE_BOUTON} ${vue === id && recherche === '' ? 'border-paper font-semibold' : 'border-line'}`}
      onClick={() => {
        setVue(id);
        setRecherche('');
        setAffichees(PAS);
        if (id === 'gardees' || id === 'toutes') onVoirVerdicts?.();
      }}
    >
      {texte}
      {n !== null ? `${NB}(${n})` : ''}
    </button>
  );

  return (
    <SectionRepliable
      id="selection-vente-defausse"
      testId="selection-vente-defausse"
      className="mt-4"
      titre="Enchères et défausses"
      ouvertParDefaut={nbDefausser + nbVendre > 0}
      resume={nbDefausser + nbVendre === 0 ? 'Aucune carte choisie' : `${nbDefausser} à défausser · ${nbVendre} en enchère`}
    >
      <p className="mt-1 text-sm" data-testid="resume-selection">
        {nbDefausser} à défausser ({nbExemplairesDefausses} exemplaire(s) au total) · {nbVendre} à mettre aux enchères{verdicts ? ` · ${nbGardees} gardées` : ''}. La défausse est définitive : rien ne part avant « Lancer ».
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className={`${CLASSE_BOUTON} border-muted`} onClick={onPrecocher}>
          Recalculer les propositions
        </button>
        {nbDefausser + nbVendre > 0 && (
          <button type="button" className={`${CLASSE_BOUTON} border-muted`} onClick={onVider}>
            Tout décocher
          </button>
        )}
      </div>
      {resumeSansPrix && resumeSansPrix.nombre > 0 && (
        <p className="mt-2 text-sm" data-testid="avertissement-sans-prix">
          {resumeSansPrix.nombre} carte(s) sans prix trouvé proposée(s) en défausse (relevé de moins de 7 jours, aucune règle de garde).
        </p>
      )}
      {causesSansValeur && causesSansValeur.total > 0 && (
        <div className="mt-2 text-sm" data-testid="avertissement-sans-valeur">
          <p>
            {causesSansValeur.total} carte(s) gardée(s) seulement parce que leur valeur est inconnue (les cartes gardées par une autre règle ne sont pas comptées) :
          </p>
          <ul className="ml-5 list-disc">
            {causesSansValeur.preuveAncienne > 0 && (
              <li data-testid="cause-preuve-ancienne">
                {causesSansValeur.preuveAncienne} sans vente sur 4 semaines, mais relevé de plus de {fraicheurJours} jours : trop ancien pour une défausse, relu automatiquement à {peremptionJours} jours.
              </li>
            )}
            {causesSansValeur.anciennesVentes > 0 && (
              <li data-testid="cause-anciennes-ventes">
                {causesSansValeur.anciennesVentes} sans vente récente, mais d’anciennes ventes au-dessus du plafond de défausse ({plafond}) : gardées.
              </li>
            )}
            {causesSansValeur.sansPreuve > 0 && (
              <li data-testid="cause-sans-preuve">
                {causesSansValeur.sansPreuve} relevée(s) sans preuve d’absence de vente (carte passée, sans route de prix ou relevé venu d’un autre PC) : relues automatiquement à {peremptionJours} jours.
              </li>
            )}
            {causesSansValeur.jamaisRelevees > 0 && (
              <li data-testid="cause-jamais-relevees">
                {causesSansValeur.jamaisRelevees} jamais relevée(s) : la prochaine synchro les relève en premier (« Forcer la synchro », onglet Synchro).
              </li>
            )}
          </ul>
          {causesSansValeur.preuveAncienne + causesSansValeur.sansPreuve + causesSansValeur.jamaisRelevees > 0 && (
            <p data-testid="conseil-prix-non-releves">
              Pour ne pas attendre, « Lire les prix non relevés » (onglet Synchro) relit tout de suite les cartes trop anciennes, sans preuve ou jamais relevées.
            </p>
          )}
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Vue des cartes">
        {onglet('defausser', 'À défausser', nbDefausser)}
        {onglet('vendre', 'Enchères', nbVendre)}
        {onglet('gardees', 'Gardées', verdicts ? nbGardees : null)}
        {onglet('toutes', 'Toutes', cartes.length)}
      </div>
      {vue === 'gardees' && recherche === '' && (
        <div className="mt-2 text-sm" data-testid="reevaluation-gardees">
          <button type="button" className={`${CLASSE_BOUTON} border-muted`} onClick={reevaluer}>
            Réévaluer les cartes gardées
          </button>
          {bilan ? (
            <>
              <p className="mt-2" aria-live="polite">
                {(Object.keys(LIBELLES_GROUPE_GARDE) as GroupeGarde[]).map((g) => `${LIBELLES_GROUPE_GARDE[g]}${NB}: ${bilan.groupes[g]}`).join(' · ')}
                {Object.keys(bilan.parAmi).length > 0 ? ` (${Object.entries(bilan.parAmi).map(([nom, n]) => `${nom} ${n}`).join(', ')})` : ''}.
              </p>
              {Object.keys(bilan.autres).length > 0 && (
                <p className="mt-1 text-muted">Autres raisons{NB}: {Object.entries(bilan.autres).map(([motif, n]) => `${motif} (${n})`).join(', ')}.</p>
              )}
              {changements && (
                <p className="mt-1 text-muted">
                  Depuis la réévaluation précédente{NB}: {changements.nouvelles} nouvelle(s), {changements.deplacees} déplacée(s), {changements.sorties} sortie(s). Aucune requête, rien n’est envoyé au site.
                </p>
              )}
              <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Groupe de cartes gardées">
                {(['toutes', 'moi', 'ami', 'autre'] as const).map((g) => (
                  <button key={g} type="button" aria-pressed={sousVue === g} className={`${CLASSE_BOUTON} ${sousVue === g ? 'border-paper font-semibold' : 'border-line'}`} onClick={() => { setSousVue(g); setAffichees(PAS); }}>
                    {g === 'toutes' ? 'Toutes' : LIBELLES_GROUPE_GARDE[g]}{g === 'toutes' ? '' : `${NB}(${bilan.groupes[g]})`}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <p className="mt-2 text-muted">Calcul en cours…</p>
          )}
        </div>
      )}
      <label className="mt-2 flex flex-col gap-1 text-sm">
        <span className="sr-only">Chercher une carte</span>
        <input
          type="search"
          value={recherche}
          onChange={(e) => {
            setRecherche(e.target.value);
            setAffichees(PAS);
            if (e.target.value !== '') onVoirVerdicts?.();
          }}
          placeholder="Chercher une carte par titre"
          className={`${CLASSE_BOUTON} justify-start border-line`}
        />
      </label>
      {liste.length === 0 ? (
        <p className="mt-2 text-sm text-muted">{recherche !== '' ? 'Aucune carte trouvée.' : 'Aucune carte dans cette vue.'}</p>
      ) : (
        <ul className="mt-2">{liste.slice(0, affichees).map(ligne)}</ul>
      )}
      {liste.length > affichees && (
        <button type="button" className={`${CLASSE_BOUTON} mt-2 border-muted`} onClick={() => setAffichees((n) => n + PAS)}>
          Afficher plus ({liste.length - affichees} restantes)
        </button>
      )}
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer">Heures de plus forte influence</summary>
        <HeuresFortes nbObservations={observations(ventes)} nbResultats={ventes.filter((e) => e.type === 'resultat').length} />
      </details>
    </SectionRepliable>
  );
};

export default SelectionVenteDefausse;
