// Réglages de prix à renseigner par Alexis. Après modification : npm run build, puis recharger l'extension.

export interface ConfigPrix {
  seuilDefausse: number;
  maxVentesSimultanees: number;
}

/**
 * Règle du prix de départ selon la tendance du marché (Alexis, 2026-11-21 : « prix variable selon la tendance du marché à
 * réexaminer juste avant de mettre une carte en vente »). Elle remplace la matrice de tranches.
 * - Référence = prix moyen de la dernière semaine (`price-history`), jamais le prix de départ lui-même.
 * - Prix de départ = référence × `coefDepart` (75 % depuis le 2026-12-07, réglable), arrondi par défaut, au moins 1, toujours sous la valeur du marché.
 * - Hausse (variation ≥ `seuilVariation` %) : on ne poursuit pas la hausse, la référence est la moyenne entre le prix actuel
 *   et celui de la semaine d'avant.
 * - Baisse (variation ≤ −`seuilVariation` %) : départ plus bas, `coefDepart` × `rapportBaisse`, pour attirer des mises.
 * - Peu de ventes (moins de `minVentes` sur 4 semaines) : la moyenne est peu fiable, la référence est à mi-chemin entre le plus
 *   bas de la fourchette et la moyenne.
 */
export const REGLE_PRIX = {
  /** Part de la référence prise comme prix de départ (Alexis, 2026-12-07 : 75 %, réglable de `COEF_DEPART_MIN` à `COEF_DEPART_MAX`). */
  coefDepart: 0.75,
  /** En baisse du marché, le coefficient réglé est multiplié par ce rapport (0,15 / 0,25 avant le 2026-12-07). */
  rapportBaisse: 0.6,
  seuilVariation: 25,
  minVentes: 3,
  /** Sous cette valeur marchande, aucune mise aux enchères (ancienne première tranche, alignée sur le plafond de défausse + 1). */
  valeurMinVente: 6,
} as const;

/** Bornes du coefficient de départ réglable (Alexis, 2026-12-07), en fraction de la référence. */
export const COEF_DEPART_MIN = 0.1;
export const COEF_DEPART_MAX = 0.9;

/**
 * Baisse du prix de départ à chaque non-vente de suite, en pourcentage entier (Alexis, 2026-12-31 : réglable au lieu de la
 * division par deux). 50 % redonne exactement l'ancienne règle ; 0 % remet la carte en vente sans baisse.
 */
export const BAISSE_NON_VENTE_DEFAUT = 50;
export const BAISSE_NON_VENTE_MIN = 0;
export const BAISSE_NON_VENTE_MAX = 99;

/**
 * Plafond de sécurité de l'envoi réel d'une défausse (Alexis, 2026-11-11) : une carte dont la valeur
 * marchande est inconnue ou supérieure à ce plafond n'est jamais défaussée par l'extension, même décidée à la main.
 */
export const PLAFOND_VALEUR_DEFAUSSE = 5;

/** Bornes du plafond réglable depuis la page de gestion (Alexis, 2026-11-12). Au-dessus de la valeur par défaut : avertissement. */
export const PLAFOND_DEFAUSSE_MIN = 1;
export const PLAFOND_DEFAUSSE_MAX = 20;

export const CONFIG_PRIX: ConfigPrix = {
  // Une carte qui n'intéresse personne et vaut moins que ce seuil (donc 5 ou moins) est à défausser.
  // Aligné sur PLAFOND_VALEUR_DEFAUSSE (Alexis, 2026-11-11) : l'assistant ne propose rien que l'envoi refuserait.
  seuilDefausse: PLAFOND_VALEUR_DEFAUSSE + 1,

  // Nombre d'enchères que le site autorise en même temps.
  maxVentesSimultanees: 5,
};
