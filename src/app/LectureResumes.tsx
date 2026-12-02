import React, { useEffect, useRef, useState } from 'react';
import type { Carte } from '../lib/collection';
import { INTERVALLE_MS } from '../lib/file';
import { gigueAleatoire } from '../lib/gigue';
import { pauseActive } from '../lib/reprise';
import { appliquerResumes, cartesAResumer, marquerResumesRecus } from '../lib/resumesSite';
import { aThemesIA, sansThemeLocal, titreLuParWikipedia } from '../lib/themes';
import { creerVerrouRequete } from '../lib/verrouRequete';
import {
  chargerBailSynchro,
  chargerCollection,
  chargerEtatResumes,
  chargerEtatSynchro,
  chargerExecution,
  chargerSyncAuto,
  chargerVerrouRequete,
  demarragePermet,
  enregistrerCollection,
  enregistrerMarquesResumes,
  enregistrerPauseResumes,
  enregistrerVerrouRequete,
} from '../lib/stockage';
import { PAUSE_RESUMES_MS, lireResumes } from './chargeurResumes';
import { contexteExecution } from './pilotageLots';

interface Props {
  cartes: readonly Carte[];
  prete: boolean;
}

/** Contrôle de reprise : toutes les 60 s, la lecture se relance si rien ne l'en empêche. */
const CONTROLE_MS = 60_000;
/** Verrou du navigateur commun à toutes les pages de l'extension : une seule page de gestion lit les résumés à la fois. */
const NOM_VERROU_RESUMES = 'wm-lecture-resumes';

// État de module : survit au démontage du composant. `null` = suspendue jusqu'au rechargement de la page (403).
// Le refus du site (401, 429 ; 403 pour 30 min) est aussi écrit dans le stockage (`resumesSite`) pour toutes les pages.
let reprendreApres: number | null = 0;
let enCours = false;

/** Exécute `corps` seulement si aucune autre page ne tient le verrou ; sans `navigator.locks`, rien n'est lu. */
async function sousVerrouExclusif(corps: () => Promise<void>): Promise<void> {
  const verrous = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (verrous === undefined) return;
  await verrous.request(NOM_VERROU_RESUMES, { ifAvailable: true }, async (tenu) => {
    if (tenu !== null) await corps();
  });
}

const verrou = creerVerrouRequete({
  now: () => Date.now(),
  attendre: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  gigue: gigueAleatoire,
  intervalle: INTERVALLE_MS,
  lire: chargerVerrouRequete,
  ecrire: enregistrerVerrouRequete,
  identifiant: () => Math.random().toString(36).slice(2, 12),
});

/**
 * Lecture de fond des résumés du site (Alexis, 2026-12-02 : « une attribution des tags plus précise ») : une fois par carte,
 * après les autres opérations (jamais pendant une synchro, un lot ou le démarrage), et **seulement pour les cartes restées sans
 * thème fiable** après Wikipédia. Le résumé (introduction de l'article) est rangé dans `resume`, utilisé en repli par les thèmes. Mêmes arrêts que toute lecture : 401 et 429 (pause de
 * 30 min), 403 (suspendue jusqu'au rechargement, 30 min pour les autres pages), pause d'un lot, anti-bot jamais contourné. Aucune requête sans onglet WikiMasters ouvert.
 */
const LectureResumes: React.FC<Props> = ({ cartes, prete }) => {
  const [restantes, setRestantes] = useState<number | null>(null);
  const cartesRef = useRef(cartes);
  useEffect(() => {
    cartesRef.current = cartes;
  }, [cartes]);

  useEffect(() => {
    if (!prete) return;
    let vivant = true;

    const peutLire = async (): Promise<boolean> => {
      if (reprendreApres === null || Date.now() < reprendreApres) return false;
      // Pause du site notée par n'importe quelle page (bornée : une valeur abîmée ne bloque jamais plus de 30 min).
      const { pauseJusqua } = await chargerEtatResumes().catch(() => ({ pauseJusqua: 0 }));
      if (Date.now() < Math.min(pauseJusqua, Date.now() + PAUSE_RESUMES_MS)) return false;
      // Interrupteur de la synchronisation automatique : coupé, aucune requête (comme toute lecture de fond vers le site).
      if (!(await chargerSyncAuto().catch(() => false))) return false;
      const ctx = contexteExecution();
      if (ctx.execution.raisonsDesactivation().length > 0) return false;
      if (!(await demarragePermet('pret').catch(() => false))) return false;
      const [bail, etat, execution] = await Promise.all([
        chargerBailSynchro().catch(() => null),
        chargerEtatSynchro().catch(() => null),
        // État d'exécution illisible : prudence, rien n'est lu.
        chargerExecution().catch(() => undefined),
      ]);
      if (bail !== null && bail > Date.now()) return false;
      if (etat !== null && etat.arretJusqua !== null && etat.arretJusqua > Date.now()) return false;
      // Pause de 30 min d'un lot après un 401 ou un 429 (même hôte Supabase pour les étiquettes) : aucune requête pendant ce temps.
      if (execution === undefined || (execution !== null && pauseActive(execution.pauseJusqua, Date.now()))) return false;
      return true;
    };

    const passe = async (): Promise<void> => {
      if (enCours || !(await peutLire())) return;
      enCours = true;
      try {
        await sousVerrouExclusif(lirePasse);
      } finally {
        enCours = false;
        if (vivant) setRestantes(null);
      }
    };

    const lirePasse = async (): Promise<void> => {
      const [etat, etatResumes] = await Promise.all([chargerEtatSynchro().catch(() => null), chargerEtatResumes().catch(() => null)]);
      if (etat === null || etatResumes === null) return;
      // Résumés courts reçus d'un autre PC ou d'une sauvegarde : marqués ici, ils ne sont pas relus.
      let { marques } = etatResumes;
      const recues = marquerResumesRecus(cartesRef.current, marques, Date.now());
      if (recues !== null) {
        marques = recues;
        await enregistrerMarquesResumes(recues).catch(() => undefined);
      }
      // Repli seulement : cartes encore sans thème fiable une fois leur lecture Wikipédia faite (« recherche approfondie »), et
      // jamais une carte que l'IA a déjà classée (son classement prime sur le résumé).
      const liste = cartesAResumer(cartesRef.current, etat.cardIds, marques, Date.now(), (c) => titreLuParWikipedia(c.titre) && sansThemeLocal(c) && !aThemesIA(c.titre));
      if (liste.length === 0) return;
      const issue = await lireResumes(liste, {
          transport: (ordre) => contexteExecution().execution.transport(ordre),
          avecVerrou: verrou,
          now: () => Date.now(),
          arretDemande: () => !vivant,
          peutLire: () => (vivant ? peutLire() : Promise.resolve(false)),
          chargerMarques: async () => (await chargerEtatResumes()).marques,
          enregistrerMarques: enregistrerMarquesResumes,
          // Lecture puis écriture de `collection` sans coordination avec la fusion entre PC (15 s) : une écriture écrasée reste
          // possible, rare. Elle se rattrape seule : sans `resume`, la carte est relue à la passe suivante ; la fusion garde le
          // résumé le plus long (`meilleurResume`).
          appliquer: async (resumes) => {
            const courante = await chargerCollection();
            const suivante = appliquerResumes(courante, resumes);
            if (suivante !== courante) await enregistrerCollection(suivante);
          },
          progression: (n) => vivant && setRestantes(n),
        });
      if (issue.issue === 'interrompue') {
        // 401, 429 : pause de 30 min pour toutes les pages ; 403 : suspendue ici jusqu'au rechargement, 30 min pour les autres pages.
        if (issue.pauseSite) await enregistrerPauseResumes(issue.reprendreApres ?? Date.now() + PAUSE_RESUMES_MS).catch(() => undefined);
        reprendreApres = issue.reprendreApres;
      }
    };

    void passe().catch(() => undefined);
    const minuteur = setInterval(() => void passe().catch(() => undefined), CONTROLE_MS);
    return () => {
      vivant = false;
      clearInterval(minuteur);
    };
  }, [prete]);

  return (
    <p className="mt-2 text-sm text-muted" hidden={restantes === null || restantes === 0} data-testid="lecture-resumes">
      {`Lecture en arrière-plan des résumés du site pour classer les cartes\u00a0: ${(restantes ?? 0).toLocaleString('fr-FR')} restantes.`}
    </p>
  );
};

export default LectureResumes;
