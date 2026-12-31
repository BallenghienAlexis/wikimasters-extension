// Préférences du joueur (amis et thèmes). L'assistant de tri et les statuts ont été retirés le 2026-11-14 :
// les étiquettes du site et les favoris font foi.
import { coefValide, estBaisseNonVente, prixDepartSelonTendance } from './prixTendance';
import type { TendancePrix } from './lectureApi';
import { BAISSE_NON_VENTE_DEFAUT, PLAFOND_DEFAUSSE_MAX, PLAFOND_DEFAUSSE_MIN, PLAFOND_VALEUR_DEFAUSSE } from '../config/prix';
import type { Carte } from './collection';
import { estFavori, normaliser } from './collection';
import { parentsDe, THEME_AUTRES, themesDeCarte } from './themes';

export interface Ami {
  nom: string;
  themes: string[];
  /**
   * Thèmes que le joueur a retirés de cet ami ici (onglet Thèmes), et qu'il ne suit pas de nouveau (Alexis, 2026-12-07 :
   * une « #À échanger » déjà posée est retirée « si l'ami ne suit plus ce thème »). Champ facultatif, sans migration,
   * noté par `noterThemesQuittes`, propre à ce PC : ni la sauvegarde ni la synchro entre PC ne l'emportent.
   */
  quittes?: string[];
}

/** Au plus autant de thèmes quittés gardés par ami (le catalogue en compte quelques centaines). */
export const MAX_THEMES_QUITTES = 300;

/** Mode des étiquettes de thème sur le site (Alexis, 2026-11-17) : `poser` (règles normales), `suspendre` (aucune création ni pose, les retraits normaux restent proposés), `retirer-tout` (le lot ne propose que le retrait de toutes les étiquettes posées par l'extension). */
export type ModeEtiquettes = 'poser' | 'suspendre' | 'retirer-tout';
export const MODES_ETIQUETTES: readonly ModeEtiquettes[] = ['poser', 'suspendre', 'retirer-tout'];

export interface Preferences {
  version: 2;
  mesThemes: string[];
  amis: Ami[];
  /** Plafond de défausse réglé par le joueur (1 à 20) ; absent : valeur par défaut de `config/prix.ts`. */
  plafondDefausse?: number;
  /** Part de la valeur moyenne prise comme prix de départ (0,1 à 0,9) ; absent : 0,75 (Alexis, 2026-12-07). */
  coefDepart?: number;
  /** Baisse du prix de départ à chaque non-vente, en pourcentage entier (0 à 99) ; absent : 50 (Alexis, 2026-12-31). */
  baisseNonVente?: number;
  /** Mode des étiquettes ; absent : `suspendre` (la pose reste coupée tant que le joueur ne la rétablit pas). */
  modeEtiquettes?: ModeEtiquettes;
}

/** Mode effectif : la valeur réglée si elle est valide, sinon `suspendre`. */
export function modeEtiquettes(preferences: Pick<Preferences, 'modeEtiquettes'>): ModeEtiquettes {
  const m = preferences.modeEtiquettes;
  return m !== undefined && MODES_ETIQUETTES.includes(m) ? m : 'suspendre';
}

/** Plafond de défausse effectif : la valeur réglée si elle est valide, sinon la valeur par défaut (5). */
export function plafondDefausse(preferences: Pick<Preferences, 'plafondDefausse'>): number {
  const v = preferences.plafondDefausse;
  return typeof v === 'number' && Number.isInteger(v) && v >= PLAFOND_DEFAUSSE_MIN && v <= PLAFOND_DEFAUSSE_MAX ? v : PLAFOND_VALEUR_DEFAUSSE;
}

/** Coefficient de départ effectif : la valeur réglée si elle est valide, sinon 0,75. */
export function coefDepart(preferences: Pick<Preferences, 'coefDepart'>): number {
  return coefValide(preferences.coefDepart);
}

/** Baisse effective après une non-vente : la valeur réglée si elle est valide, sinon 50 %. */
export function baisseNonVente(preferences: Pick<Preferences, 'baisseNonVente'>): number {
  return estBaisseNonVente(preferences.baisseNonVente) ? preferences.baisseNonVente : BAISSE_NON_VENTE_DEFAUT;
}

export const preferencesParDefaut = (): Preferences => ({ version: 2, mesThemes: [], amis: [] });

export function valeurDeCarte(carte: Pick<Carte, 'valeurMarchande'>): number | null {
  return carte.valeurMarchande ?? null;
}

/** Prix de départ par la règle de tendance (`prixTendance.ts`) ; sans tendance connue, règle de base. */
export function prixDepart(valeur: number, tendance?: TendancePrix | null, coef?: number): number | null {
  return prixDepartSelonTendance(valeur, tendance, coef)?.prix ?? null;
}

/**
 * Amis dont au moins un thème figure parmi ceux de la carte (parents compris), dans l'ordre de la liste.
 * Règle unique, partagée par le tri (premier ami) et par le lot (tous les amis).
 */
export function amisConcernes(themesCarte: readonly string[], amis: readonly Ami[]): Ami[] {
  if (themesCarte.length === 0) return [];
  const themes = new Set(themesCarte);
  return amis.filter((ami) => ami.themes.some((theme) => themes.has(theme)));
}

/**
 * Thèmes « aimés » déduits des cartes que le joueur a mises en favori sur le site (lecture locale :
 * aucune requête). Du plus fréquent au plus rare ; « autres » n'est jamais suggéré.
 */
export function themesAimesDesFavoris(cartes: readonly Carte[]): { theme: string; nombre: number }[] {
  const compte = new Map<string, number>();
  for (const carte of cartes) {
    if (!estFavori(carte)) continue;
    // Seuls les thèmes les plus précis : un parent déjà couvert par un thème de la carte est écarté,
    // sinon « Tibet » ferait cocher toute la géographie.
    const themes = themesDeCarte(carte);
    const parents = new Set(themes.flatMap((id) => parentsDe(id)));
    for (const theme of themes) {
      if (theme === THEME_AUTRES || parents.has(theme)) continue;
      compte.set(theme, (compte.get(theme) ?? 0) + 1);
    }
  }
  return [...compte.entries()]
    .map(([theme, nombre]) => ({ theme, nombre }))
    .sort((a, b) => b.nombre - a.nombre || a.theme.localeCompare(b.theme, 'fr'));
}

const estListeTextes = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

// Valide des préférences stockées ; retourne les valeurs par défaut si elles sont illisibles.
export function lirePreferences(brut: unknown): Preferences {
  if (typeof brut !== 'object' || brut === null) return preferencesParDefaut();
  const { version, mesThemes, amis, plafondDefausse: plafond, modeEtiquettes: mode, coefDepart: coef, baisseNonVente: baisse } = brut as Partial<Preferences>;
  const amisValides =
    Array.isArray(amis) && amis.every((a) => typeof a === 'object' && a !== null && typeof a.nom === 'string' && estListeTextes(a.themes));
  if (version !== 2 || !estListeTextes(mesThemes) || !amisValides) return preferencesParDefaut();
  // `quittes` illisible : ignoré (jamais une raison de rejeter les préférences).
  const amisLus = amis.map((a) => {
    if (a.quittes === undefined || (estListeTextes(a.quittes) && a.quittes.length <= MAX_THEMES_QUITTES)) return a;
    return estListeTextes(a.quittes) ? { ...a, quittes: a.quittes.slice(-MAX_THEMES_QUITTES) } : { nom: a.nom, themes: a.themes };
  });
  const base: Preferences = { version, mesThemes, amis: amisLus };
  const avecPlafond: Preferences = typeof plafond === 'number' && plafondDefausse({ plafondDefausse: plafond }) === plafond ? { ...base, plafondDefausse: plafond } : base;
  const avecCoef: Preferences = typeof coef === 'number' && coefValide(coef) === coef ? { ...avecPlafond, coefDepart: coef } : avecPlafond;
  const avecBaisse: Preferences = estBaisseNonVente(baisse) ? { ...avecCoef, baisseNonVente: baisse } : avecCoef;
  return mode !== undefined && MODES_ETIQUETTES.includes(mode) ? { ...avecBaisse, modeEtiquettes: mode } : avecBaisse;
}

const cleAmi = (nom: string): string => normaliser(nom.trim());

/**
 * Note les thèmes que le joueur vient de retirer à chaque ami (`quittes`), et oublie ceux qu'il suit de nouveau.
 * Seuls les amis présents des deux côtés sont comparés (un ami retiré de la liste emporte ses étiquettes d'échange).
 * Rend `apres` tel quel quand rien ne change.
 */
export function noterThemesQuittes(avant: Preferences, apres: Preferences): Preferences {
  const precedents = new Map(avant.amis.map((a) => [cleAmi(a.nom), a]));
  let change = false;
  const amis = apres.amis.map((a) => {
    const ancien = precedents.get(cleAmi(a.nom));
    const suivis = new Set(a.themes);
    const quittes = [...new Set([...(a.quittes ?? ancien?.quittes ?? []), ...(ancien?.themes ?? [])])]
      .filter((t) => !suivis.has(t))
      .slice(-MAX_THEMES_QUITTES);
    const actuels = a.quittes ?? [];
    if (quittes.length === actuels.length && quittes.every((t, i) => t === actuels[i])) return a;
    change = true;
    if (quittes.length === 0) return { nom: a.nom, themes: a.themes };
    return { ...a, quittes };
  });
  return change ? { ...apres, amis } : apres;
}

/**
 * Ajoute les amis et intérêts initiaux aux préférences : un ami absent est ajouté, un ami présent
 * (même nom, casse et accents ignorés) reçoit les thèmes qui lui manquent. Rien n'est jamais retiré,
 * l'entrée n'est pas modifiée, et l'opération est idempotente.
 */
export function fusionnerAmisInitiaux(preferences: Preferences, initiaux: readonly Ami[]): Preferences {
  const amis: Ami[] = preferences.amis.map((a) => ({ nom: a.nom, themes: [...a.themes], ...(a.quittes ? { quittes: [...a.quittes] } : {}) }));
  for (const initial of initiaux) {
    const existant = amis.find((a) => cleAmi(a.nom) === cleAmi(initial.nom));
    if (!existant) {
      amis.push({ nom: initial.nom, themes: [...initial.themes] });
      continue;
    }
    for (const theme of initial.themes) if (!existant.themes.includes(theme)) existant.themes.push(theme);
  }
  return { ...preferences, mesThemes: [...preferences.mesThemes], amis };
}
