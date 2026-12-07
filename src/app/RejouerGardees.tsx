import React, { useMemo, useState } from 'react';
import type { Registre } from '../lib/actions';
import type { Collection } from '../lib/collection';
import { typesDisponibles } from '../lib/contrat';
import { rejouerGardees, type BilanRejeu } from '../lib/rejouerGardees';
import { modeEtiquettes, type Preferences } from '../lib/tri';
import { configDuLot, NB } from './apercuLot';

interface Props {
  collection: Collection;
  registre: Registre;
  preferences: Preferences;
}

const CLASSE_BOUTON = 'inline-flex min-h-11 cursor-pointer items-center rounded border border-line bg-ink-2 px-4';
const pluriel = (n: number, un: string, plusieurs: string): string => `${n} ${n > 1 ? plusieurs : un}`;

/**
 * Rejouer l'attribution des cartes gardées (Alexis, 2026-12-07) : recalcul local et instantané des favoris et des
 * « #À échanger <ami> » d'après les thèmes déjà connus des cartes et les thèmes courants des amis. Aucune requête,
 * aucune relecture Wikipédia ou Wikidata ; rien n'est envoyé : le lot se vérifie dans l'onglet Lots puis « Lancer ».
 */
const RejouerGardees: React.FC<Props> = ({ collection, registre, preferences }) => {
  // Le bilan ne vaut que pour l'état qui l'a produit : il disparaît quand la collection, le registre ou les préférences changent.
  const [resultat, setResultat] = useState<{ bilan: BilanRejeu; collection: Collection; registre: Registre; preferences: Preferences } | null>(null);
  const bilan = resultat !== null && resultat.collection === collection && resultat.registre === registre && resultat.preferences === preferences ? resultat.bilan : null;
  const [erreur, setErreur] = useState<string | null>(null);
  const dispo = useMemo(() => typesDisponibles(), []);

  const rejouer = (): void => {
    try {
      setResultat({ bilan: rejouerGardees(collection, registre, configDuLot(preferences), dispo), collection, registre, preferences });
      setErreur(null);
    } catch {
      setResultat(null);
      setErreur('Calcul impossible.');
    }
  };

  const amis = bilan ? Object.entries(bilan.parAmi).sort((a, b) => a[0].localeCompare(b[0], 'fr')) : [];
  return (
    <section className="mt-4 rounded border border-line bg-ink-2 p-3" aria-labelledby="titre-rejouer-gardees" data-testid="rejouer-gardees">
      <h2 id="titre-rejouer-gardees" className="text-lg font-semibold">
        Rejouer l’attribution des cartes gardées
      </h2>
      <p className="mt-1 text-sm text-muted">
        Recalcule tout de suite les favoris et les « #À échanger » d’après les thèmes que les cartes ont déjà et les thèmes à jour de tes amis, sans relire
        Wikipédia ni Wikidata. Rien n’est envoyé au site.
      </p>
      <button type="button" className={`${CLASSE_BOUTON} mt-2`} onClick={rejouer}>
        Rejouer l’attribution
      </button>
      {erreur !== null && (
        <p role="alert" className="mt-2 text-sm">
          {erreur}
        </p>
      )}
      {bilan !== null && (
        <div className="mt-3 text-sm" aria-live="polite" data-testid="bilan-rejeu">
          {bilan.actions.length === 0 ? (
            <p>
              Rien à changer : les favoris et les « #À échanger » sont déjà alignés sur les thèmes actuels.
              {modeEtiquettes(preferences) !== 'poser' ? ' Le mode des étiquettes n’est pas « poser » : les poses sont suspendues (Réglages).' : ''}
            </p>
          ) : (
            <>
              <p>
                {pluriel(bilan.cartes, 'carte concernée', 'cartes concernées')}
                {NB}: {pluriel(bilan.favorisPoses, 'mise en favori', 'mises en favori')}, {pluriel(bilan.favorisRetires, 'favori à retirer', 'favoris à retirer')}, {pluriel(bilan.echangesPoses, '« #À échanger » à poser', '« #À échanger » à poser')},{' '}
                {pluriel(bilan.echangesRetires, '« #À échanger » à retirer', '« #À échanger » à retirer')}.
              </p>
              {amis.length > 0 && (
                <ul className="mt-1 list-disc pl-5">
                  {amis.map(([nom, n]) => (
                    <li key={nom}>
                      {nom}
                      {NB}: {n.poses} à poser, {n.retraits} à retirer
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-2">
                <a href="#lots" className="underline">
                  Ouvrir l’aperçu du lot pour vérifier puis « Lancer »
                </a>
              </p>
            </>
          )}
          <p className="mt-2 text-muted">
            Un thème retiré à un ami n’est noté que sur le PC où tu l’as retiré : sur un autre PC, ses « #À échanger » restent gardées. Les cartes « à classer » gardent
            leurs « #À échanger » déjà posées.
          </p>
        </div>
      )}
    </section>
  );
};

export default RejouerGardees;
