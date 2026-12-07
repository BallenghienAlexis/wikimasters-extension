import React, { useEffect, useSyncExternalStore } from 'react';
import { estPossedee, type Carte } from '../lib/collection';
import { sansThemeAvantResume } from '../lib/themes';
import { titresAReevaluer, type CacheWikipedia } from '../lib/wikipedia';
import { dureeRestante } from '../lib/progression';
import { estMesuree, mesuresCourantes, secondesPar } from '../lib/durees';
import { definirRappelCache, lePlanificateur } from './planificateurWikipedia';

interface Props {
  cartes: readonly Carte[];
  prete: boolean;
  /** Cache Wikipédia relu du stockage ; `null` tant qu'il ne l'est pas (aucune réévaluation demandée avant). */
  cache?: CacheWikipedia | null;
  onCache: (cache: CacheWikipedia) => void;
}

const NB = ' ';

/**
 * Lecture de fond (Alexis, 2026-11-15 : classement automatique, sans clé) : tant que la page de gestion est ouverte, les
 * titres de **toutes** les cartes sans thème fiable passent par la file Wikipédia/Wikidata, après ceux de la liste affichée.
 * Puis la **réévaluation** (consigne du 2026-12-02, audit du 2026-12-06) : les cartes possédées jamais lues ou lues avec des règles
 * plus anciennes (`titresAReevaluer`), une seule fois par version des règles (la péremption de 30 jours ne les redemande pas).
 * Même cadence (une requête par seconde), mêmes arrêts, même cache de 30 jours. Une ligne d'état, visible sur tous les onglets,
 * annonce la lecture en cours ou sa suspension.
 */
const VerificationFond: React.FC<Props> = ({ cartes, prete, cache = null, onCache }) => {
  const file = lePlanificateur();
  const etat = useSyncExternalStore(file.abonner, file.etat);

  useEffect(() => {
    definirRappelCache(onCache);
  }, [onCache]);

  useEffect(() => {
    if (!prete) return;
    const titres = [...new Set(cartes.filter(sansThemeAvantResume).map((c) => c.titre))];
    if (titres.length > 0) file.demander(titres, true);
  }, [cartes, prete, file]);

  // Réévaluation, toujours après les cartes sans thème : une carte sans thème demandée plus tard (synchro) passe devant.
  useEffect(() => {
    if (!prete || cache === null) return;
    const titres = titresAReevaluer(cartes.filter(estPossedee).map((c) => c.titre), cache);
    if (titres.length > 0) file.reevaluer(titres);
  }, [cartes, prete, cache, file]);

  // Le décompte change chaque seconde : il n'est pas annoncé. Seuls le début, la suspension et la fin le sont (zone séparée).
  const actif = etat.suspendue === null && etat.fond > 0;
  return (
    <>
      <p className="mt-2 text-sm text-muted" hidden={!actif && etat.suspendue === null} data-testid="verification-fond">
        {etat.suspendue ?? `Lecture en arrière-plan de Wikipédia et Wikidata (cartes sans thème, puis réévaluation de la collection)${NB}: ${etat.fond.toLocaleString('fr-FR')} restantes (${estMesuree(mesuresCourantes(), 'wikipedia') ? '' : 'environ, '}${dureeRestante(etat.fond * secondesPar('wikipedia'))}).`}
      </p>
      <p className="sr-only" aria-live="polite">
        {etat.suspendue === null ? (actif ? 'Lecture en arrière-plan des cartes en cours.' : '') : etat.suspendue}
      </p>
    </>
  );
};

export default VerificationFond;
