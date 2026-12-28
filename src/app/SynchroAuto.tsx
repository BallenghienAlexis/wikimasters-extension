import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { Collection } from '../lib/collection';
import { calculerEcarts, type EcartCarte } from '../lib/ecarts';
import {
  chargerBailSynchro,
  chargerDerniereSynchro,
  chargerEtatSynchro,
  chargerStatutSynchro,
  chargerSyncAuto,
  ecouterSynchroAuto,
  enregistrerArretSynchro,
  enregistrerRelancePrixNonReleves,
  enregistrerRelanceSynchro,
  enregistrerSyncAuto,
  type StatutSynchro,
} from '../lib/stockage';
import { compterPrixNonReleves, type EtatOrdonnanceur } from '../lib/ordonnanceur';
import type { CacheWikipedia } from '../lib/wikipedia';
import type { Preferences } from '../lib/tri';
import SectionRepliable from './SectionRepliable';

/** Espace insécable : typographie française avant « : » et autour de « h ». */
const NB = ' ';

/** Écarts affichés d’abord, puis ajoutés à chaque « Afficher 50 de plus ». */
const PAS_ECARTS = 50;

/** Relecture du stockage : l’expiration du bail se constate sans événement. */
const RELECTURE_MS = 15_000;

const deux = (n: number): string => String(n).padStart(2, '0');

/** « 16 h 42 », en heure locale. */
const heureFr = (t: number): string => {
  const d = new Date(t);
  return `${deux(d.getHours())}${NB}h${NB}${deux(d.getMinutes())}`;
};

/** « 09/11/2026 à 16 h 42 », en heure locale. */
const dateHeureFr = (t: number): string => {
  const d = new Date(t);
  return `${deux(d.getDate())}/${deux(d.getMonth() + 1)}/${d.getFullYear()} à ${heureFr(t)}`;
};

const accorder = (n: number, singulier: string, pluriel: string): string => `${n} ${n > 1 ? pluriel : singulier}`;

export interface EntreeEtat {
  actif: boolean;
  statut: StatutSynchro | null;
  /** Expiration du bail de synchronisation, ou `null`. */
  bail: number | null;
  maintenant: number;
}

/** Une synchro tourne seulement si le bail est tenu : un statut « en cours » resté après la fermeture de l’onglet est périmé. */
export const synchroEnCours = ({ actif, statut, bail, maintenant }: EntreeEtat): boolean =>
  actif && statut?.etat === 'en-cours' && bail !== null && bail > maintenant;

/** Ligne d’état de D-01 : toujours un texte, jamais seulement une couleur. */
export function texteEtatSynchro(entree: EntreeEtat): string {
  if (!entree.actif) return 'Désactivée';
  const { statut } = entree;
  if (statut !== null && synchroEnCours(entree)) {
    if (statut.page === null) return 'En cours';
    return statut.pages === null ? `En cours${NB}: page ${statut.page}` : `En cours${NB}: page ${statut.page} sur ${statut.pages}`;
  }
  if (statut?.etat === 'termine') return `Terminée à ${heureFr(statut.le)}`;
  if (statut?.etat === 'arret') {
    if (statut.raison === 'code-http' && statut.codeHttp !== null) return `Arrêtée${NB}: le site a refusé (${statut.codeHttp})`;
    if (statut.raison === 'manuel') return 'Arrêtée par vous';
    return `Arrêtée${NB}: la lecture a échoué`;
  }
  return 'En attente d’un onglet WikiMasters';
}

/** Dernière synchro terminée : date, puis le détail quand le dernier statut est celui de cette synchro. */
export function texteDerniereSynchro(derniere: number | null, statut: StatutSynchro | null): string {
  if (derniere === null) return 'Aucune synchronisation pour l’instant.';
  const base = `Dernière synchro${NB}: ${dateHeureFr(derniere)}`;
  if (statut?.etat !== 'termine') return base;
  return [
    base,
    `${accorder(statut.ajoutees, 'carte', 'cartes')} ${statut.ajoutees > 1 ? 'ajoutées' : 'ajoutée'}`,
    `${accorder(statut.etiquettes, 'étiquette', 'étiquettes')} ${statut.etiquettes > 1 ? 'lues' : 'lue'}`,
    `${accorder(statut.prix, 'prix', 'prix')} ${statut.prix > 1 ? 'relevés' : 'relevé'}`,
  ].join(' · ');
}

const CLASSE_BOUTON = 'inline-flex min-h-11 cursor-pointer items-center rounded border border-line bg-ink px-4';

/** « Forcer la synchro » : toujours proposé quand la fonction est activée et qu’aucune synchro ne tourne (clic explicite du joueur). */
export const relancePossible = (entree: EntreeEtat): boolean => entree.actif && !synchroEnCours(entree);

/** Avertissement affiché près du bouton : le forçage passe outre le délai et les pauses, jamais la vérification anti-bot. */
export function texteRelance(statut: StatutSynchro | null): string {
  const base = `Lance une synchro tout de suite, dans un onglet WikiMasters ouvert, sans attendre le délai de 30${NB}min ni la pause qui suit un refus du site (401, 403 ou 429), qui peut alors refuser de nouveau. La vérification anti-bot reste à franchir à la main sur le site, et une seule synchro tourne à la fois (une demande par minute au plus).`;
  if (statut?.etat === 'arret' && statut.raison === 'code-http' && statut.codeHttp !== null) return `${base} Dernier refus du site${NB}: ${statut.codeHttp}.`;
  return base;
}

/** Explication du bouton « Lire les prix non relevés » (Alexis, 2026-12-28). */
export function texteRelancePrix(nombre: number | null): string {
  const cartes = nombre === null ? 'les cartes' : nombre === 0 ? 'aucune carte pour l’instant' : accorder(nombre, 'carte', 'cartes');
  return `Relit la collection puis le prix du marché des seules cartes sans valeur connue dont le site n’a pas confirmé l’absence de vente depuis moins de 7${NB}jours (${cartes}), sans le plafond de 100 prix par passage : une carte confirmée sans vente devient défaussable. Même rythme que la synchro (environ 1,5 à 2${NB}s par prix), arrêt possible à tout moment.`;
}

export interface VueSynchroAutoProps {
  actif: boolean;
  statut: StatutSynchro | null;
  bail: number | null;
  derniere: number | null;
  maintenant: number;
  ecarts: readonly EcartCarte[];
  onBascule: (actif: boolean) => void;
  onArreter: () => void;
  onRelancer: () => void;
  /** « Lire les prix non relevés » : forçage limité aux prix non relevés. Absent : bouton masqué. */
  onRelancerPrix?: () => void;
  /** Nombre de cartes possédées dont le prix n'est pas relevé, ou `null` si inconnu. */
  prixNonReleves?: number | null;
  /** Message d’échec d’écriture ou de lecture, affiché tel quel. */
  erreur?: string | null;
}

/** Vue sans accès au stockage : les noms d’étiquettes du site sont toujours rendus comme du texte. */
export const VueSynchroAuto: React.FC<VueSynchroAutoProps> = ({ actif, statut, bail, derniere, maintenant, ecarts, onBascule, onArreter, onRelancer, onRelancerPrix, prixNonReleves = null, erreur = null }) => {
  const [limite, setLimite] = useState(PAS_ECARTS);
  const entree: EntreeEtat = { actif, statut, bail, maintenant };
  const enCours = synchroEnCours(entree);

  return (
    <>
    <SectionRepliable
      id="synchro-auto"
      testId="synchro-auto"
      className="mt-4"
      titre="Synchronisation automatique"
      ouvertParDefaut={enCours || erreur !== null || (entree.actif && statut?.etat === 'arret')}
      resume={`${texteEtatSynchro(entree)} · ${ecarts.length === 0 ? 'aucun écart' : `${ecarts.length} écart${ecarts.length > 1 ? 's' : ''}`}`}
    >
      <span id="titre-synchro-auto" className="sr-only">
        Synchronisation automatique
      </span>
      <p className="mt-1 text-sm text-muted">
        Lit votre collection sur WikiMasters pendant qu’un onglet du site est ouvert : une requête toutes les 0,2 à 0,3 s, arrêt immédiat si le site refuse. Rien n’est modifié sur le site.
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          role="switch"
          aria-checked={actif}
          aria-label="Synchronisation automatique"
          aria-labelledby="titre-synchro-auto"
          aria-describedby="etat-synchro-auto"
          className="inline-flex min-h-11 cursor-pointer items-center gap-3 rounded border border-line bg-ink px-4"
          onClick={() => onBascule(!actif)}
        >
          <span
            aria-hidden="true"
            className={`relative inline-block h-6 w-11 shrink-0 rounded-full border border-line motion-safe:transition-colors ${actif ? 'bg-garder' : 'bg-ink-2'}`}
          >
            <span
              className={`absolute top-0.5 h-4 w-4 rounded-full motion-safe:transition-all ${actif ? 'left-6 bg-ink' : 'left-0.5 bg-paper'}`}
            />
          </span>
          <span>{actif ? 'Activée' : 'Désactivée'}</span>
        </button>

        {enCours && (
          <button type="button" className={CLASSE_BOUTON} onClick={onArreter}>
            Arrêter
          </button>
        )}
        {relancePossible(entree) && (
          <button type="button" className={CLASSE_BOUTON} onClick={onRelancer}>
            Forcer la synchro
          </button>
        )}
        {relancePossible(entree) && onRelancerPrix !== undefined && (
          <button type="button" className={CLASSE_BOUTON} onClick={onRelancerPrix} aria-describedby="texte-relance-prix" data-testid="relancer-prix">
            Lire les prix non relevés{prixNonReleves !== null ? ` (${prixNonReleves})` : ''}
          </button>
        )}
      </div>

      <p id="etat-synchro-auto" className="mt-3 font-medium" data-testid="etat-synchro-auto">
        {texteEtatSynchro(entree)}
      </p>
      {relancePossible(entree) && <p className="mt-1 text-sm text-muted">{texteRelance(statut)}</p>}
      {relancePossible(entree) && onRelancerPrix !== undefined && (
        <p id="texte-relance-prix" className="mt-1 text-sm text-muted">{texteRelancePrix(prixNonReleves)}</p>
      )}
      {enCours && (
        <p aria-hidden="true" className="mt-1 text-muted motion-safe:animate-pulse">
          …
        </p>
      )}
      {erreur !== null && (
        <p className="mt-2 font-semibold text-defausser">{erreur}</p>
      )}

      <p className="mt-2 text-sm" data-testid="derniere-synchro">
        {texteDerniereSynchro(derniere, statut)}
      </p>

      <h3 className="mt-4 font-semibold">Écarts avec le site</h3>
      {ecarts.length === 0 ? (
        <p className="mt-1 text-sm text-muted">Aucun écart.</p>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted">
            Étiquettes attendues d’après vos décisions, comparées à celles lues sur le site. Lecture seule : rien n’est posé ni retiré.
          </p>
          <ul className="mt-2 divide-y divide-line border-y border-line" data-testid="ecarts">
            {ecarts.slice(0, limite).map((e) => (
              <li key={e.idCarte} className="py-2 text-sm">
                <p className="break-words font-medium">{e.titre}</p>
                {e.manquantes.length > 0 && (
                  <p className="break-words">
                    <span className="text-muted">Attendue, absente du site{NB}: </span>
                    {e.manquantes.join(', ')}
                  </p>
                )}
                {e.enTrop.length > 0 && (
                  <p className="break-words">
                    <span className="text-muted">Présente sur le site, non attendue{NB}: </span>
                    {e.enTrop.join(', ')}
                  </p>
                )}
              </li>
            ))}
          </ul>
          {ecarts.length > limite && (
            <button type="button" className={`${CLASSE_BOUTON} mt-3`} onClick={() => setLimite(limite + PAS_ECARTS)}>
              Afficher {PAS_ECARTS} de plus ({ecarts.length - limite} restants)
            </button>
          )}
        </>
      )}
    </SectionRepliable>
    {/* Annonces hors du bloc repliable : un contenu replié sort de l’arbre d’accessibilité. */}
    <p aria-live="polite" className="sr-only">
      {texteEtatSynchro(entree)}
    </p>
    {erreur !== null && (
      <p role="alert" className="sr-only">
        {erreur}
      </p>
    )}
    </>
  );
};

interface Props {
  collection: Collection;
  preferences: Preferences;
  cacheWiki: CacheWikipedia;
}

/** Section « Synchronisation automatique » : lit l’état dans le stockage, écrit seulement la préférence et la demande d’arrêt. */
const SynchroAuto: React.FC<Props> = ({ collection, preferences, cacheWiki }) => {
  const [actif, setActif] = useState(false);
  const [statut, setStatut] = useState<StatutSynchro | null>(null);
  const [bail, setBail] = useState<number | null>(null);
  const [derniere, setDerniere] = useState<number | null>(null);
  const [maintenant, setMaintenant] = useState(() => Date.now());
  const [erreur, setErreur] = useState<string | null>(null);
  const [etatSynchro, setEtatSynchro] = useState<EtatOrdonnanceur | null>(null);

  const relire = useCallback(async (): Promise<void> => {
    try {
      const [a, s, b, d] = await Promise.all([chargerSyncAuto(), chargerStatutSynchro(), chargerBailSynchro(), chargerDerniereSynchro()]);
      setActif(a);
      setStatut(s);
      setBail(b);
      setDerniere(d);
      setMaintenant(Date.now());
      // L'état (relevés de prix) ne sert qu'au décompte du bouton : une lecture impossible le laisse inconnu.
      setEtatSynchro(await chargerEtatSynchro().catch(() => null));
    } catch {
      setErreur('Lecture de l’état de la synchronisation impossible.');
    }
  }, []);

  useEffect(() => {
    const premiere = setTimeout(() => void relire(), 0);
    const minuteur = setInterval(() => void relire(), RELECTURE_MS);
    const retirer = ecouterSynchroAuto(() => void relire());
    return () => {
      clearTimeout(premiere);
      clearInterval(minuteur);
      retirer();
    };
  }, [relire]);

  const ecarts = useMemo(() => calculerEcarts(collection.cartes, { amis: preferences.amis, mesThemes: preferences.mesThemes }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `cacheWiki` change les thèmes lus par `themesDeCarte`.
    [collection.cartes, preferences.amis, preferences.mesThemes, cacheWiki]);

  const basculer = (suivant: boolean): void => {
    setErreur(null);
    setActif(suivant);
    enregistrerSyncAuto(suivant).catch(() => {
      setActif(!suivant);
      setErreur('Enregistrement impossible : la préférence n’a pas été changée.');
    });
  };
  const arreter = (): void => {
    setErreur(null);
    enregistrerArretSynchro(Date.now()).catch(() => setErreur('La demande d’arrêt n’a pas pu être enregistrée.'));
  };

  const relancer = (): void => {
    setErreur(null);
    enregistrerRelanceSynchro(Date.now()).catch(() => setErreur('La demande de relance n’a pas pu être enregistrée.'));
  };

  const relancerPrix = (): void => {
    setErreur(null);
    enregistrerRelancePrixNonReleves(Date.now()).catch(() => setErreur('La demande de lecture des prix n’a pas pu être enregistrée.'));
  };
  const prixNonReleves = useMemo(
    () => (etatSynchro === null ? null : compterPrixNonReleves(collection.cartes, etatSynchro, maintenant)),
    [collection.cartes, etatSynchro, maintenant],
  );

  return (
    <VueSynchroAuto
      actif={actif}
      statut={statut}
      bail={bail}
      derniere={derniere}
      maintenant={maintenant}
      ecarts={ecarts}
      onBascule={basculer}
      onArreter={arreter}
      onRelancer={relancer}
      onRelancerPrix={relancerPrix}
      prixNonReleves={prixNonReleves}
      erreur={erreur}
    />
  );
};

export default SynchroAuto;
