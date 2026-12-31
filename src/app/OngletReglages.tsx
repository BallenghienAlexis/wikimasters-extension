import React from 'react';
import { enregistrerAffichage } from '../lib/stockage';
import { baisseNonVente, coefDepart, modeEtiquettes, plafondDefausse } from '../lib/tri';
import { copieDesEtiquettes } from '../lib/sauvegardeEtiquettes';
import type { Donnees } from '../lib/sauvegarde';
import ClassementIA from './ClassementIA';
import EtiquettesPreexistantes from './EtiquettesPreexistantes';
import ModeEtiquettes from './ModeEtiquettes';
import PlafondDefausse from './PlafondDefausse';
import BaisseNonVente from './BaisseNonVente';
import CoefficientDepart from './CoefficientDepart';
import { lancerSuppressionEtiquettes } from './pilotageLots';
import ReinitialisationGlobale from './ReinitialisationGlobale';
import ReglageAnimations from './ReglageAnimations';
import ReglageSynchroAuto from './ReglageSynchroAuto';
import Sauvegarde from './Sauvegarde';
import SynchroPc from './SynchroPc';
import type { SynchroPc as EtatSynchroPc } from './useSynchroPc';
import SectionRepliable from './SectionRepliable';
import { useAffichage } from './useAffichage';
import { useSyncAuto } from './useSyncAuto';
import type { DonneesPage } from './useDonneesPage';

interface Props {
  donnees: DonneesPage;
  onImportee: (donnees: Donnees) => void;
  synchroPc: EtatSynchroPc;
}

const NB = ' ';

/** Version de l’extension, telle que Chrome l’affiche (manifeste) ; absente hors extension (tests). */
function versionExtension(): string | null {
  try {
    return chrome.runtime.getManifest().version;
  } catch {
    return null;
  }
}

const LIBELLES_MODES = { suspendre: 'Pose suspendue', 'retirer-tout': 'Retrait général', poser: 'Pose selon les règles' } as const;

function telechargerCopie(contenu: string, nom: string): void {
  const url = URL.createObjectURL(new Blob([contenu], { type: 'application/json' }));
  const lien = document.createElement('a');
  lien.href = url;
  lien.download = nom;
  lien.click();
  URL.revokeObjectURL(url);
}

/** Onglet Réglages (D-50) : sept sections repliées par défaut, titre et résumé visibles. */
const OngletReglages: React.FC<Props> = ({ donnees, onImportee, synchroPc }) => {
  const { collection, registre, preferences, preferencesLues, etiquettesSite, executionEnCours, enregistrerLesPreferences, setMessage } = donnees;
  const { animations } = useAffichage();
  const syncAuto = useSyncAuto();
  const plafond = plafondDefausse(preferences);
  const avecCartes = collection.cartes.length > 0;
  const mode = modeEtiquettes(preferences);
  return (
    <div className="mt-4 flex flex-col gap-3">
      <SectionRepliable id="reglage-synchro" titre="Synchronisation automatique" resume={syncAuto.actif === null ? (syncAuto.erreur !== null ? 'Lecture impossible' : 'Lecture…') : syncAuto.actif ? 'Activée' : 'Désactivée'}>
        <ReglageSynchroAuto {...syncAuto} />
      </SectionRepliable>

      <SectionRepliable id="reglage-sauvegarde" titre="Sauvegarde" resume="Fichier JSON">
        <Sauvegarde onImportee={onImportee} />
      </SectionRepliable>

      <SectionRepliable id="reglage-synchro-pc" titre="Synchro entre PC" resume={synchroPc.etat === 'actif' ? `Active (${synchroPc.nomPc})` : synchroPc.etat === 'autorisation' ? 'Autorisation à redonner' : synchroPc.dossier ? 'Erreur' : 'Non configurée'}>
        <SynchroPc synchro={synchroPc} />
      </SectionRepliable>

      <SectionRepliable id="reglage-reinitialisation" titre="Réinitialisation globale" resume="Étiquettes du site et données locales">
        <ReinitialisationGlobale etiquettesSite={etiquettesSite} registre={registre} occupe={executionEnCours} />
      </SectionRepliable>

      <SectionRepliable id="reglage-plafond" titre="Plafond de défausse" resume={`Plafond${NB}: ${plafond}`}>
        {avecCartes && preferencesLues ? (
          <PlafondDefausse
            plafond={plafond}
            onChange={(valeur) => enregistrerLesPreferences({ ...preferences, plafondDefausse: valeur }, 'Enregistrement du plafond impossible.')}
          />
        ) : (
          <p className="py-2 text-sm text-muted">Le plafond se règle une fois la collection lue.</p>
        )}
      </SectionRepliable>

      <SectionRepliable id="reglage-coef-depart" titre="Prix de départ des enchères" resume={`${Math.round(coefDepart(preferences) * 100)}${NB}% de la valeur moyenne`}>
        {preferencesLues ? (
          <CoefficientDepart
            coef={coefDepart(preferences)}
            onChange={(valeur) => enregistrerLesPreferences({ ...preferences, coefDepart: valeur }, 'Enregistrement du prix de départ impossible.')}
          />
        ) : (
          <p className="py-2 text-sm text-muted">Le prix de départ se règle une fois les préférences lues.</p>
        )}
      </SectionRepliable>

      <SectionRepliable id="reglage-baisse-non-vente" titre="Baisse après une non-vente" resume={`${baisseNonVente(preferences)}${NB}% à chaque non-vente`}>
        {preferencesLues ? (
          <BaisseNonVente
            baisse={baisseNonVente(preferences)}
            onChange={(valeur) => enregistrerLesPreferences({ ...preferences, baisseNonVente: valeur }, 'Enregistrement de la baisse impossible.')}
          />
        ) : (
          <p className="py-2 text-sm text-muted">La baisse se règle une fois les préférences lues.</p>
        )}
      </SectionRepliable>

      <SectionRepliable id="reglage-mode-etiquettes" titre="Étiquettes sur le site" resume={LIBELLES_MODES[mode]}>
        {preferencesLues ? (
          <ModeEtiquettes
            mode={mode}
            posees={registre.couples.length}
            onChange={(m) => enregistrerLesPreferences({ ...preferences, modeEtiquettes: m }, 'Enregistrement du mode des étiquettes impossible.')}
            onCopie={() => {
              const maintenant = new Date();
              telechargerCopie(JSON.stringify(copieDesEtiquettes(collection, registre, maintenant), null, 2), `etiquettes-posees-${maintenant.toISOString().slice(0, 10)}.json`);
            }}
          />
        ) : (
          <p className="py-2 text-sm text-muted">Le mode se règle une fois les préférences lues.</p>
        )}
      </SectionRepliable>

      <SectionRepliable id="reglage-etiquettes" titre="Étiquettes préexistantes" resume="Tri et suppression">
        {avecCartes ? (
          <EtiquettesPreexistantes
            cartes={collection.cartes}
            registre={registre}
            amis={preferences.amis}
            site={etiquettesSite}
            occupe={executionEnCours}
            onSupprimer={(liste) => void lancerSuppressionEtiquettes(liste).catch((e: unknown) => setMessage(e instanceof Error ? e.message : 'La suppression n’a pas pu démarrer.'))}
          />
        ) : (
          <p className="py-2 text-sm text-muted">Aucune étiquette à trier tant que la collection est vide.</p>
        )}
      </SectionRepliable>

      <SectionRepliable id="reglage-wikipedia" titre="Wikipédia" resume="Automatique">
        <p className="py-2 text-sm">
          Les titres des cartes affichées dans la Collection sont vérifiés sur Wikipédia (puis Wikidata) pour affiner leurs thèmes, une requête
          par seconde. Seul le titre de la carte est envoyé, jamais une donnée du compte. Les résultats sont gardés 30{NB}jours.
        </p>
      </SectionRepliable>

      <SectionRepliable id="reglage-classement-ia" titre="Classement par l’IA" resume="Cartes sans thème">
        <ClassementIA cartes={collection.cartes} cache={donnees.cacheIA} onCache={donnees.appliquerCacheIA} />
      </SectionRepliable>

      <SectionRepliable id="reglage-themes" titre="Thèmes" resume="Déduction des thèmes">
        <p className="py-2 text-sm">
          Les thèmes des cartes sont déduits du titre et de la description par mots-clés, puis complétés par Wikipédia. Au plus 4 étiquettes de thème par carte, les mieux établies.
        </p>
        <p className="py-2 text-sm">
          Le choix de vos thèmes aimés et de ceux de vos amis se fait dans l’onglet <a className="underline" href="#themes">Thèmes</a> (familles, recherche).
        </p>
      </SectionRepliable>

      <SectionRepliable id="reglage-animations" titre="Animations" resume={`Animations${NB}: ${animations ? 'activées' : 'désactivées'}`}>
        <ReglageAnimations
          animations={animations}
          onChange={(valeur) => void enregistrerAffichage({ version: 1, animations: valeur }).catch(() => setMessage('Enregistrement du réglage impossible.'))}
        />
      </SectionRepliable>

      <p className="px-1 text-xs text-muted" data-testid="version-extension">
        WM Collection{NB}: version {versionExtension() ?? 'inconnue'}
      </p>
    </div>
  );
};

export default OngletReglages;
