import React, { useEffect, useRef, useState } from 'react';
import type { Carte } from '../lib/collection';
import { INTERVALLE_MS } from '../lib/file';
import { gigueAleatoire } from '../lib/gigue';
import { appliquerResumes, cartesAResumer } from '../lib/resumesSite';
import { sansThemeLocal } from '../lib/themes';
import { creerVerrouRequete } from '../lib/verrouRequete';
import {
  chargerBailSynchro,
  chargerCollection,
  chargerEtatSynchro,
  chargerSyncAuto,
  chargerMarquesResumes,
  chargerVerrouRequete,
  demarragePermet,
  enregistrerCollection,
  enregistrerMarquesResumes,
  enregistrerVerrouRequete,
} from '../lib/stockage';
import { lireResumes } from './chargeurResumes';
import { contexteExecution } from './pilotageLots';

interface Props {
  cartes: readonly Carte[];
  prete: boolean;
}

/** Contrôle de reprise : toutes les 60 s, la lecture se relance si rien ne l'en empêche. */
const CONTROLE_MS = 60_000;

// État de module : survit au démontage du composant. `null` = suspendue jusqu'au rechargement de la page (403).
let reprendreApres: number | null = 0;
let enCours = false;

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
 * après les autres opérations (jamais pendant une synchro, un lot ou le démarrage), les cartes **sans thème fiable d'abord**.
 * Le résumé (introduction de l'article) est rangé dans `description`. Mêmes arrêts que toute lecture : 401 et 429 (pause de
 * 30 min), 403 (suspendue jusqu'au rechargement), anti-bot jamais contourné. Aucune requête sans onglet WikiMasters ouvert.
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
      // Interrupteur de la synchronisation automatique : coupé, aucune requête (comme toute lecture de fond vers le site).
      if (!(await chargerSyncAuto().catch(() => false))) return false;
      const ctx = contexteExecution();
      if (ctx.execution.raisonsDesactivation().length > 0) return false;
      if (!(await demarragePermet('pret').catch(() => false))) return false;
      const [bail, etat] = await Promise.all([chargerBailSynchro().catch(() => null), chargerEtatSynchro().catch(() => null)]);
      if (bail !== null && bail > Date.now()) return false;
      if (etat !== null && etat.arretJusqua !== null && etat.arretJusqua > Date.now()) return false;
      return true;
    };

    const passe = async (): Promise<void> => {
      if (enCours || !(await peutLire())) return;
      const [etat, marques] = await Promise.all([chargerEtatSynchro().catch(() => null), chargerMarquesResumes()]);
      if (etat === null) return;
      const liste = cartesAResumer(cartesRef.current, etat.cardIds, marques, Date.now(), sansThemeLocal);
      if (liste.length === 0) return;
      enCours = true;
      try {
        const issue = await lireResumes(liste, {
          transport: (ordre) => contexteExecution().execution.transport(ordre),
          avecVerrou: verrou,
          now: () => Date.now(),
          arretDemande: () => !vivant,
          peutLire: () => (vivant ? peutLire() : Promise.resolve(false)),
          chargerMarques: chargerMarquesResumes,
          enregistrerMarques: enregistrerMarquesResumes,
          // Limite connue : lecture puis écriture de `collection` sans coordination avec la fusion entre PC (15 s) ; une écriture
          // refusée n'est pas marquée (relue plus tard) ; une écriture écrasée par la fusion en cours reste possible, rare, et se constate
          // à la description vide de la carte.
          appliquer: async (resumes) => {
            const courante = await chargerCollection();
            const suivante = appliquerResumes(courante, resumes);
            if (suivante !== courante) await enregistrerCollection(suivante);
          },
          progression: (n) => vivant && setRestantes(n),
        });
        if (issue.issue === 'interrompue') reprendreApres = issue.reprendreApres;
      } finally {
        enCours = false;
        if (vivant) setRestantes(null);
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
