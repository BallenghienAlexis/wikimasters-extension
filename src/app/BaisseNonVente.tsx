import React, { useState } from 'react';
import { BAISSE_NON_VENTE_DEFAUT as DEFAUT, BAISSE_NON_VENTE_MAX as MAX, BAISSE_NON_VENTE_MIN as MIN } from '../config/prix';
import { estBaisseNonVente } from '../lib/prixTendance';
import { PRIX_DEPART_PLANCHER, prixDepartAjuste } from '../lib/ventes';

interface Props {
  /** Baisse effective (réglée ou par défaut), en pourcentage entier. */
  baisse: number;
  /** Appelée avec une valeur valide uniquement. */
  onChange: (baisse: number) => void;
}

const NB = '\u00a0';
const EXEMPLE = 100;

const lireSaisie = (texte: string): number | null => {
  const v = Number(texte);
  return texte.trim() !== '' && estBaisseNonVente(v) ? v : null;
};

/** Baisse du prix de départ à chaque non-vente de suite (Alexis, 2026-12-31 : réglable, 50 % par défaut). */
const BaisseNonVente: React.FC<Props> = ({ baisse, onChange }) => {
  const [saisie, setSaisie] = useState(String(baisse));
  const valide = lireSaisie(saisie) !== null;
  return (
    <section aria-labelledby="titre-baisse-non-vente" className="py-2" data-testid="baisse-non-vente">
      <h4 id="titre-baisse-non-vente" className="font-semibold">
        Baisse après une non-vente
      </h4>
      <p className="mt-1 text-sm text-muted">
        Quand une carte reste sans acheteur, la relance automatique la remet en vente avec un prix de départ plus bas de ce pourcentage, appliqué de nouveau à
        chaque non-vente de suite. Valeur par défaut{NB}: {DEFAUT}{NB}%. À 0{NB}%, le prix ne baisse pas. Le prix est arrondi par défaut, jamais sous{' '}
        {PRIX_DEPART_PLANCHER} ; une vente remet le compte à zéro.
      </p>
      <label className="mt-3 flex flex-wrap items-center gap-3">
        <span>Baisse à chaque non-vente ({MIN} à {MAX}{NB}%)</span>
        <input
          type="number"
          inputMode="numeric"
          min={MIN}
          max={MAX}
          step={1}
          value={saisie}
          aria-invalid={!valide}
          aria-describedby="aide-baisse-non-vente"
          className="min-h-11 w-24 rounded border border-line bg-ink px-3"
          onChange={(e) => {
            setSaisie(e.target.value);
            const v = lireSaisie(e.target.value);
            if (v !== null) onChange(v);
          }}
        />
      </label>
      <p id="aide-baisse-non-vente" aria-live="polite" className="mt-2 text-sm">
        {valide
          ? `Exemple pour un départ à ${EXEMPLE}${NB}: ${[1, 2, 3].map((n) => prixDepartAjuste(EXEMPLE, n, baisse)).join(', puis ')}.`
          : `Saisissez un entier de ${MIN} à ${MAX}${NB}: la baisse enregistrée reste ${baisse}${NB}%.`}
      </p>
    </section>
  );
};

export default BaisseNonVente;
