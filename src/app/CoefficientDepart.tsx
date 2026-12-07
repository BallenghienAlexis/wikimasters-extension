import React, { useState } from 'react';
import { COEF_DEPART_MAX, COEF_DEPART_MIN, REGLE_PRIX } from '../config/prix';

interface Props {
  /** Coefficient effectif (réglé ou par défaut), en fraction (0,75 = 75 %). */
  coef: number;
  /** Appelée avec une fraction valide uniquement. */
  onChange: (coef: number) => void;
}

const NB = ' ';
const MIN = Math.round(COEF_DEPART_MIN * 100);
const MAX = Math.round(COEF_DEPART_MAX * 100);
const DEFAUT = Math.round(REGLE_PRIX.coefDepart * 100);

/** Prix de départ des enchères en pourcentage de la valeur moyenne de la semaine (Alexis, 2026-12-07 : 75 % par défaut). */
const CoefficientDepart: React.FC<Props> = ({ coef, onChange }) => {
  const [saisie, setSaisie] = useState(String(Math.round(coef * 100)));
  const valeur = Number(saisie);
  const valide = saisie.trim() !== '' && Number.isInteger(valeur) && valeur >= MIN && valeur <= MAX;
  return (
    <section aria-labelledby="titre-coef-depart" className="py-2" data-testid="coef-depart">
      <h4 id="titre-coef-depart" className="font-semibold">
        Prix de départ des enchères
      </h4>
      <p className="mt-1 text-sm text-muted">
        Part de la valeur moyenne de la semaine prise comme prix de départ. Valeur par défaut{NB}: {DEFAUT}{NB}%. Quand le marché baisse
        nettement, le départ est abaissé dans la même proportion qu’avant (60{NB}% du coefficient). Le prix est toujours relu juste avant l’envoi.
      </p>
      <label className="mt-3 flex flex-wrap items-center gap-3">
        <span>Coefficient ({MIN} à {MAX}{NB}%)</span>
        <input
          type="number"
          inputMode="numeric"
          min={MIN}
          max={MAX}
          step={1}
          value={saisie}
          aria-invalid={!valide}
          aria-describedby="aide-coef-depart"
          className="min-h-11 w-24 rounded border border-line bg-ink px-3"
          onChange={(e) => {
            setSaisie(e.target.value);
            const v = Number(e.target.value);
            if (e.target.value.trim() !== '' && Number.isInteger(v) && v >= MIN && v <= MAX) onChange(v / 100);
          }}
        />
      </label>
      <p id="aide-coef-depart" aria-live="polite" className="mt-2 text-sm">
        {valide ? '' : `Saisissez un entier de ${MIN} à ${MAX}${NB}: le coefficient enregistré reste ${Math.round(coef * 100)}${NB}%.`}
      </p>
    </section>
  );
};

export default CoefficientDepart;
