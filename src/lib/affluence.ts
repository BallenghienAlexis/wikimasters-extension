import { CONFIG_AFFLUENCE, type ConfigAffluence } from '../config/affluence';

/** Évènement de vente noté par le joueur (horodatages en ms). */
export interface EvenementVente {
  type: 'debut' | 'fin' | 'site' | 'resultat';
  at: number;
  /** `resultat` seulement : rendement de l’enchère terminée (voir `poidsResultat`), 0 si non vendue. */
  poids?: number;
  /** `resultat` seulement (2026-11-30) : fin réelle de l’enchère, prolongations comprises (ms). `at` est sa mise en vente. */
  finLe?: number;
  /** `resultat` seulement : prix de départ et prix final (vente) de l’enchère. */
  depart?: number;
  final?: number;
  /**
   * `resultat` seulement (2026-11-30) : hausses de la **valeur captée** observées `[début, fin, hausse]` (ms, ms, prix) entre
   * deux lectures du suivi. La valeur captée vaut 0 sans mise, puis le prix de la mise la plus haute : la première mise compte
   * pour le prix de départ (arrivée d’un acheteur), chaque surenchère pour sa hausse ; leur somme est le prix final. Présent
   * (même vide) = l’enchère a été suivie en détail ; absent = moment des mises inconnu, valeur répartie sur toute la durée.
   */
  montees?: Array<[number, number, number]>;
  /** `resultat` seulement (2026-12-02) : titre de la carte, pour la meilleure vente du bilan (120 caractères au plus). */
  titre?: string;
}

/** Lecture d’une enchère en cours : `[instant en ms, valeur captée]` (0 sans mise, sinon prix de la mise la plus haute). */
export type PointPrix = [number, number];
export const MAX_MONTEES = 60;
/** Durée maximale plausible d’une enchère (ms) : au-delà, les champs de durée sont ignorés. */
const DUREE_MAX_MS = 14 * 24 * 3_600_000;

export const VERSION_VENTES = 1;
export const MAX_EVENEMENTS = 500;
/** Enchères terminées cumulées (`resultat`) : plus que le journal, pour que le bilan des ventes couvre tout l’historique (Alexis, 2026-12-02). */
export const MAX_RESULTATS = 5000;
/** Plus grande date représentable par `Date` (ms) ; au-delà, `getDay()` renvoie NaN. */
const DATE_MAX = 8.64e15;
const HEURE_MS = 3_600_000;
/** 2020-01-01 : en deçà, un nombre est pris pour des secondes Unix et rejeté plutôt que de fausser l’histogramme. */
const DATE_MIN_RELEVE = Date.UTC(2020, 0, 1);

export type Histogramme = number[][]; // [jour 0-6][heure 0-23]

export function histogramme(evenements: readonly EvenementVente[]): Histogramme {
  const h: Histogramme = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  for (const e of evenements) {
    const d = new Date(e.at);
    h[d.getDay()]![d.getHours()]! += e.poids ?? 1;
  }
  return h;
}

/** Valide des évènements lus du stockage ; les entrées illisibles sont ignorées, le reste est borné. */
export function validerEvenements(brut: unknown, max: number = MAX_EVENEMENTS): EvenementVente[] {
  if (!Array.isArray(brut)) return [];
  const sortie: EvenementVente[] = [];
  for (const e of brut) {
    if (typeof e !== 'object' || e === null) continue;
    const o = e as Record<string, unknown>;
    if ((o.type !== 'debut' && o.type !== 'fin' && o.type !== 'site' && o.type !== 'resultat') || typeof o.at !== 'number' || !Number.isSafeInteger(o.at) || o.at < 0 || o.at > DATE_MAX) continue;
    if (o.type === 'resultat') {
      if (typeof o.poids !== 'number' || !Number.isFinite(o.poids) || o.poids < 0 || o.poids > POIDS_MAX) continue;
      sortie.push({ type: 'resultat', at: o.at, poids: o.poids, ...validerDetailResultat(o) });
      continue;
    }
    sortie.push({ type: o.type, at: o.at });
  }
  return sortie.slice(-max);
}

const entierPositif = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 1_000_000_000;

/** Détail facultatif d’une enchère terminée (fin, prix, hausses) : une valeur illisible est écartée sans rejeter l’évènement. */
function validerDetailResultat(o: Record<string, unknown>): Partial<Pick<EvenementVente, 'finLe' | 'depart' | 'final' | 'montees' | 'titre'>> {
  const at = o.at as number;
  const sortie: Partial<Pick<EvenementVente, 'finLe' | 'depart' | 'final' | 'montees' | 'titre'>> = {};
  if (typeof o.finLe === 'number' && Number.isSafeInteger(o.finLe) && o.finLe > at && o.finLe <= DATE_MAX && o.finLe - at <= DUREE_MAX_MS) sortie.finLe = o.finLe;
  if (entierPositif(o.depart)) sortie.depart = o.depart;
  if (entierPositif(o.final)) sortie.final = o.final;
  if (typeof o.titre === 'string' && o.titre.trim() !== '') sortie.titre = o.titre.trim().slice(0, 120);
  if (sortie.finLe !== undefined && Array.isArray(o.montees)) {
    const fin = sortie.finLe;
    const montees: Array<[number, number, number]> = [];
    for (const m of o.montees.slice(0, MAX_MONTEES)) {
      if (!Array.isArray(m) || m.length !== 3) continue;
      const [a, b, g] = m as unknown[];
      if (typeof a !== 'number' || typeof b !== 'number' || !Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < at || b <= a || b > fin) continue;
      if (!entierPositif(g) || g === 0) continue;
      montees.push([a, b, g]);
    }
    sortie.montees = montees;
  }
  return sortie;
}

/**
 * Hausses de la valeur captée entre lectures successives d’une enchère (points dans l’ordre) : chaque hausse est datée de
 * l’intervalle entre les deux lectures (précision : 5 min, 10 s dans la dernière minute, plus large si l’onglet était caché).
 * Ramenée à `[début, fin]` ; une baisse est ignorée.
 */
export function monteesDe(points: readonly PointPrix[], debut: number, fin: number): Array<[number, number, number]> {
  const sortie: Array<[number, number, number]> = [];
  for (let i = 1; i < points.length; i++) {
    const [t0, p0] = points[i - 1]!;
    const [t1, p1] = points[i]!;
    const hausse = Math.round(p1 - p0);
    if (hausse <= 0 || !Number.isFinite(hausse)) continue;
    const a = Math.max(debut, t0);
    // Deux lectures au même instant : la hausse est datée d’une seconde.
    const b = Math.min(fin, t1 > a ? t1 : a + 1000);
    if (b <= a || a >= fin) continue;
    sortie.push([a, b, hausse]);
  }
  return sortie.slice(-MAX_MONTEES);
}

export function ajouterEvenement(evenements: readonly EvenementVente[], e: EvenementVente): EvenementVente[] {
  return [...evenements, e].slice(-MAX_EVENEMENTS);
}

const dansCreneaux = (heure: number, creneaux: [number, number][]): boolean => creneaux.some(([a, b]) => heure >= a && heure < b);

export function observations(evenements: readonly EvenementVente[]): number {
  return evenements.filter((e) => e.type === 'debut' || e.type === 'site').length;
}

/** Vrai si l’instant est une heure forte : créneaux par défaut, ou top 25 % des créneaux observés. */
export function estHeureForte(at: number, tous: readonly EvenementVente[], config: ConfigAffluence = CONFIG_AFFLUENCE): boolean {
  const d = new Date(at);
  const mesure = mesureDe(tous);
  // Assez d’enchères terminées (Alexis, 2026-11-24) : les heures fortes viennent de ce qui s’est vraiment vendu, au moment
  // où les mises tombent (2026-11-30).
  if (mesure.resultats >= config.minVentesConclues) return Number.isNaN(d.getTime()) ? false : mesure.fortes[typeDeJour(d)]![d.getHours()]!;
  const evenements = tous.filter((e) => e.type !== 'resultat');
  if (observations(evenements) < config.minObservations) {
    const weekend = d.getDay() === 0 || d.getDay() === 6;
    return dansCreneaux(d.getHours(), weekend ? config.creneauxWeekend : config.creneauxSemaine);
  }
  const h = histogramme(evenements);
  const utilises = h.flat().filter((n) => n > 0).sort((a, b) => b - a);
  if (utilises.length === 0) return false;
  // Un créneau à une seule vente n’est jamais « fort » : sans cela, les égalités rendraient tous les créneaux forts.
  const rangQuartile = Math.max(0, Math.ceil(utilises.length / 4) - 1);
  const seuil = Math.max(2, utilises[rangQuartile]!);
  return h[d.getDay()]![d.getHours()]! >= seuil;
}

/** Plus grand rendement retenu (un prix final au-delà de 20 fois le départ est ramené à 20). */
export const POIDS_MAX = 20;

/**
 * Rendement d’une enchère terminée : 0 si elle n’a pas été vendue ; sinon prix final ÷ prix de départ (plafonné), divisé
 * par la durée réelle en heures (prolongations comprises, au moins 1 h) : une enchère qui monte plus haut et plus vite pèse plus.
 */
export function poidsResultat(r: { prixDepart: number; prixFinal: number | null; creeLe: number; finLe: number; vendue: boolean }): number {
  if (!r.vendue || r.prixFinal === null || r.prixFinal <= 0 || r.prixDepart <= 0) return 0;
  const heures = Math.max(1, (r.finLe - r.creeLe) / 3_600_000);
  return Math.min(POIDS_MAX, r.prixFinal / r.prixDepart) / heures;
}

const typeDeJour = (d: Date): number => (d.getDay() === 0 || d.getDay() === 6 ? 1 : 0);

/** Ce qu’un créneau (semaine ou week-end, ou jour précis, et heure) a vu : hausse de prix, temps d’exposition des enchères, mises, enchères. */
export interface ContributionCreneau {
  /** Valeur captée cumulée, en multiples du prix de départ (une vente au prix de départ vaut 1, au double 2). */
  gain: number;
  /** Heures-enchères : somme, sur les enchères en cours pendant ce créneau, du temps passé dedans. */
  exposition: number;
  /** Hausses observées sur les enchères suivies en détail (au moins une mise chacune) : le rythme des mises. */
  mises: number;
  /** Enchères en cours pendant ce créneau (chacune comptée une fois). */
  encheres: number;
  /** Jours distincts (dates locales) où une enchère était en cours dans ce créneau. */
  jours: number;
}

const vide = (lignes: number): ContributionCreneau[][] => Array.from({ length: lignes }, () => Array.from({ length: 24 }, () => ({ gain: 0, exposition: 0, mises: 0, encheres: 0, jours: 0 })));
const cleDate = (d: Date): string => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

/** Répartit `[t0, t1]` sur les heures locales qu’il traverse : `rappel(ligne du jour, heure, part de l’intervalle dans cette heure, ms)`. */
function parHeures(t0: number, t1: number, ligne: (d: Date) => number, rappel: (type: number, heure: number, part: number, ms: number, d: Date) => void): void {
  const total = t1 - t0;
  if (!(total > 0)) return;
  const h0 = new Date(t0);
  h0.setMinutes(0, 0, 0);
  let debut = h0.getTime();
  for (let i = 0; i < 400 && debut < t1; i++) {
    const d = new Date(debut);
    if (Number.isNaN(d.getTime())) return;
    const suivante = new Date(debut);
    suivante.setHours(suivante.getHours() + 1, 0, 0, 0);
    const finHeure = suivante.getTime() > debut ? suivante.getTime() : debut + HEURE_MS;
    const ms = Math.min(t1, finHeure) - Math.max(t0, debut);
    if (ms > 0) rappel(ligne(d), d.getHours(), ms / total, ms, d);
    debut = finHeure;
  }
}

/**
 * Contribution de chaque créneau d’après les enchères terminées (Alexis, 2026-11-30 : relever quand les prix montent, pas
 * seulement l’heure de mise en vente ; tenir compte de la durée, des prix de départ et de fin, de l’évolution et du rythme).
 * - Enchère suivie en détail (`montees`) : chaque hausse est répartie sur l’intervalle entre les deux lectures.
 * - Enchère connue par son prix final seul : la hausse totale est répartie sur toute la durée.
 * - Ancien évènement sans durée : son rendement par heure compte sur l’heure de mise en vente (comportement d’avant).
 * L’exposition est le temps réellement passé par les enchères dans chaque créneau : un créneau est jugé à la hausse
 * moyenne **par heure d’enchère exposée**, pas au nombre de mises en vente. `parJour` : 7 lignes (`getDay()`) au lieu de 2
 * (semaine, week-end).
 */
export function contributionsParCreneau(resultats: readonly EvenementVente[], parJour = false): ContributionCreneau[][] {
  const ligne = parJour ? (d: Date) => d.getDay() : typeDeJour;
  const c = vide(parJour ? 7 : 2);
  const dates = c.map((l) => l.map(() => new Set<string>()));
  for (const e of resultats) {
    if (e.type !== 'resultat') continue;
    if (e.finLe === undefined) {
      const d = new Date(e.at);
      const cell = c[ligne(d)]![d.getHours()]!;
      cell.gain += e.poids ?? 0;
      cell.exposition += 1;
      cell.encheres += 1;
      dates[ligne(d)]![d.getHours()]!.add(cleDate(d));
      if ((e.poids ?? 0) > 0) cell.mises += 1;
      continue;
    }
    const touchees = new Set<string>();
    parHeures(e.at, e.finLe, ligne, (t, h, _part, ms, d) => {
      const cell = c[t]![h]!;
      cell.exposition += ms / HEURE_MS;
      if (!touchees.has(`${t}|${h}`)) cell.encheres += 1;
      touchees.add(`${t}|${h}`);
      dates[t]![h]!.add(cleDate(d));
    });
    const depart = e.depart ?? 0;
    // Valeur captée en multiples du prix de départ : suivie en détail, datée lecture par lecture ; sinon le prix final (ou, sans
    // prix de départ, le rendement × la durée) réparti sur toute l’enchère.
    const hausses: Array<[number, number, number]> =
      depart <= 0
        ? [[e.at, e.finLe, ((e.poids ?? 0) * (e.finLe - e.at)) / HEURE_MS]]
        : (e.montees ?? (e.final !== undefined && e.final > 0 ? [[e.at, e.finLe, e.final]] : [])).map(([a, b, g]) => [a, b, g / depart]);
    // Plafond par enchère (multiple de 20 au plus, comme `poidsResultat`) : une valeur aberrante n’écrase pas le reste.
    const total = hausses.reduce((n, [, , g]) => n + (g > 0 ? g : 0), 0);
    const echelle = total > POIDS_MAX ? POIDS_MAX / total : 1;
    for (const [a, b, relatif] of hausses) {
      if (!(relatif > 0)) continue;
      parHeures(a, b, ligne, (t, h, part) => {
        const cell = c[t]![h]!;
        cell.gain += relatif * echelle * part;
        if (e.montees !== undefined) cell.mises += part;
      });
    }
  }
  c.forEach((l, t) => l.forEach((cell, h) => (cell.jours = dates[t]![h]!.size)));
  return c;
}

/** Heures-enchères minimales pour qu’un créneau compte (avant : 2 enchères au moins). */
export const EXPOSITION_MIN_H = 2;
/**
 * Lissage (heures-enchères « fictives » à la moyenne générale) : un créneau peu mesuré est tiré vers la moyenne, pour qu’une
 * seule mise chanceuse sur peu de temps d’enchère ne le classe pas en tête.
 */
export const LISSAGE_H = 2;
/**
 * Jours distincts minimaux pour qu’un créneau (semaine ou week-end, heure) compte dans la règle : 2 h d’enchères peuvent
 * tenir en 30 min réelles avec 5 enchères simultanées, un seul jour ne fait donc pas une habitude.
 */
export const JOURS_MIN_CRENEAU = 2;

/**
 * Taux lissé de chaque cellule (`null` sous `EXPOSITION_MIN_H` ou sous `joursMin` jours distincts) :
 * (valeur + LISSAGE_H × moyenne) ÷ (exposition + LISSAGE_H).
 */
export function tauxLisses(contributions: readonly (readonly ContributionCreneau[])[], joursMin = 1): (number | null)[][] {
  let gain = 0;
  let exposition = 0;
  for (const l of contributions) for (const c of l) {
    gain += c.gain;
    exposition += c.exposition;
  }
  const moyenne = exposition > 0 ? gain / exposition : 0;
  return contributions.map((l) => l.map((c) => (c.exposition >= EXPOSITION_MIN_H - 1e-9 && c.jours >= joursMin ? (c.gain + LISSAGE_H * moyenne) / (c.exposition + LISSAGE_H) : null)));
}

/** Mesure des créneaux de la règle (semaine ou week-end, heure), calculée une fois par tableau d’évènements. */
interface MesureCreneaux {
  /** Longueur et dernier instant du tableau au calcul : un tableau modifié sur place est recalculé. */
  longueur: number;
  dernier: number | undefined;
  resultats: number;
  contributions: ContributionCreneau[][];
  taux: (number | null)[][];
  fortes: boolean[][];
}

/**
 * Cache par tableau d’évènements : `estHeureForte` est appelé des centaines de fois avec le même tableau (profil de la
 * semaine, empiètement d’une durée). Les tableaux d’évènements sont recopiés, jamais modifiés sur place ; par prudence, un
 * tableau dont la longueur ou le dernier instant a changé est recalculé.
 */
const cacheMesures = new WeakMap<readonly EvenementVente[], MesureCreneaux>();

function mesureDe(tous: readonly EvenementVente[]): MesureCreneaux {
  const deja = cacheMesures.get(tous);
  if (deja !== undefined && deja.longueur === tous.length && deja.dernier === tous[tous.length - 1]?.at) return deja;
  const resultats = tous.filter((e) => e.type === 'resultat');
  const contributions = contributionsParCreneau(resultats);
  const taux = tauxLisses(contributions, JOURS_MIN_CRENEAU);
  // Heure forte : le quart des créneaux au meilleur taux, jamais un créneau qui n’a rien capté.
  const utilises = taux.flatMap((l, t) => l.filter((v, h): v is number => v !== null && contributions[t]![h]!.gain > 0)).sort((a, b) => b - a);
  const seuil = utilises.length === 0 ? Infinity : utilises[Math.max(0, Math.ceil(utilises.length / 4) - 1)]!;
  const fortes = taux.map((l, t) => l.map((v, h) => v !== null && contributions[t]![h]!.gain > 0 && v >= seuil));
  const mesure = { longueur: tous.length, dernier: tous[tous.length - 1]?.at, resultats: resultats.length, contributions, taux, fortes };
  cacheMesures.set(tous, mesure);
  return mesure;
}

/**
 * Valeur captée par heure d’enchère exposée, lissée, par créneau (semaine ou week-end, heure) ; `null` : créneau sans assez
 * de données. C’est l’estimateur d’intensité d’un processus de mises (évènements ÷ temps d’exposition) : une enchère non
 * vendue compte son temps sans rien capter, une vente au prix de départ compte 1, une enchère disputée compte son multiple.
 */
export function rendementParCreneau(resultats: readonly EvenementVente[]): (number | null)[][] {
  return mesureDe(resultats).taux.map((l) => [...l]);
}

/** Durées d’enchère proposées par le site (relevé du formulaire, `specs/synchro-complete/tasks.md`), en minutes. */
export const DUREES_SITE_MINUTES: readonly number[] = [10, 30, 60, 180, 360, 720];
/** Durée de repli : 1 h, celle des enchères depuis le début. */
export const DUREE_PAR_DEFAUT_MINUTES = 60;

/** Vrai si le site accepte cette durée (en minutes). */
export const estDureeSite = (minutes: unknown): minutes is number => typeof minutes === 'number' && DUREES_SITE_MINUTES.includes(minutes);

export type NiveauAffluence = 'forte' | 'creuse' | 'creux-profond' | 'nuit'

/**
 * Niveau d’affluence à cet instant (Alexis, 2026-11-24) : `forte` (heure forte) ; sinon `nuit` (heures de nuit) ; sinon
 * `creux-profond` (assez d’enchères terminées, et le créneau n’a rien capté sur au moins 2 heures d’enchère) ; sinon `creuse`.
 */
export function niveauAffluence(at: number, evenements: readonly EvenementVente[], config: ConfigAffluence = CONFIG_AFFLUENCE): NiveauAffluence {
  if (estHeureForte(at, evenements, config)) return 'forte';
  const d = new Date(at);
  const [debut, fin] = config.heuresNuit;
  if (d.getHours() >= debut && d.getHours() < fin) return 'nuit';
  const mesure = mesureDe(evenements);
  if (mesure.resultats >= config.minVentesConclues) {
    // Creux profond : assez de temps d’enchère mesuré dans ce créneau (2 h, 2 jours), et rien n’y a été capté (aucune mise).
    const t = typeDeJour(d);
    if (mesure.taux[t]![d.getHours()] !== null && mesure.contributions[t]![d.getHours()]!.gain === 0) return 'creux-profond';
  }
  return 'creuse';
}

/** Vrai si l’enchère [début, début + durée) touche une heure forte (une fin pile au début d’une heure forte n’y empiète pas). */
function empieteSurHeureForte(at: number, minutes: number, evenements: readonly EvenementVente[], config: ConfigAffluence): boolean {
  const fin = at + minutes * 60_000
  const debutHeure = new Date(at)
  debutHeure.setMinutes(0, 0, 0)
  for (let h = debutHeure.getTime(); h < fin; ) {
    if (h + HEURE_MS > at && estHeureForte(h, evenements, config)) return true
    // Pas d’une heure locale (le changement d’heure ne décale pas l’instant testé de plus d’une heure).
    const suivante = new Date(h)
    suivante.setHours(suivante.getHours() + 1, 0, 0, 0)
    h = suivante.getTime() > h ? suivante.getTime() : h + HEURE_MS
  }
  return false
}

export interface DureeEnchere {
  minutes: number
  niveau: NiveauAffluence
  /** Raccourcie pour que la fin ne tombe pas dans une heure forte. */
  bornee: boolean
  /** Même la plus courte durée (10 min) empiète sur une heure forte : elle est gardée telle quelle. */
  empiete: boolean
}

/**
 * Durée d’une enchère lancée à cet instant (Alexis, 2026-11-24 : « en zone creuse il faut allonger le temps de vente »,
 * « une enchère lancée en heure creuse n’empiète pas sur une heure affluente ») : 1 h en heure forte, 3 h en creux
 * modéré, 6 h en creux profond, 12 h la nuit (`delai*`). Hors heure forte, la durée est ramenée à la plus longue durée du
 * site (10 min, 30 min, 1, 3, 6 ou 12 h) qui ne dépasse pas la durée du niveau et dont la fin reste hors des heures
 * fortes ; si aucune ne tient, la plus courte (10 min) est gardée. Une valeur de configuration que le site n’accepte
 * pas est remplacée par 1 h plutôt qu’envoyée.
 */
export function detailDureeEnchere(at: number, evenements: readonly EvenementVente[], config: ConfigAffluence = CONFIG_AFFLUENCE): DureeEnchere {
  const niveau = niveauAffluence(at, evenements, config)
  const heures = { forte: config.delaiHeureForte, creuse: config.delaiTempsLibre, 'creux-profond': config.delaiCreuxProfond, nuit: config.delaiNuit }[niveau]
  const visee = Math.round(heures * 60)
  const minutes = estDureeSite(visee) ? visee : DUREE_PAR_DEFAUT_MINUTES
  if (niveau === 'forte') return { minutes, niveau, bornee: false, empiete: false }
  const candidates = DUREES_SITE_MINUTES.filter((d) => d <= minutes).sort((x, y) => y - x)
  const retenue = candidates.find((d) => !empieteSurHeureForte(at, d, evenements, config))
  if (retenue === undefined) return { minutes: DUREES_SITE_MINUTES[0]!, niveau, bornee: true, empiete: true }
  return { minutes: retenue, niveau, bornee: retenue < minutes, empiete: false }
}

export const dureeEnchereMinutes = (at: number, evenements: readonly EvenementVente[], config: ConfigAffluence = CONFIG_AFFLUENCE): number =>
  detailDureeEnchere(at, evenements, config).minutes

/** Durée imposée par le mode « enchères à 10 min » (Alexis, 2026-12-24) : la plus courte durée du site. */
export const DUREE_FORCEE_MINUTES = 10

/** Durée d’une enchère lancée à cet instant : 10 min si le mode « enchères à 10 min » est coché, sinon selon l’affluence. */
export const dureeEnchereSelonMode = (force10Min: boolean, at: number, evenements: readonly EvenementVente[], config: ConfigAffluence = CONFIG_AFFLUENCE): number =>
  force10Min ? DUREE_FORCEE_MINUTES : dureeEnchereMinutes(at, evenements, config)

/** « 1 h », « 3 h » ou « 30 min ». */
export const libelleDuree = (minutes: number): string => (minutes % 60 === 0 ? `${minutes / 60}\u00a0h` : `${minutes}\u00a0min`);

export interface Conseil {
  delaiHeures: number | null;
  texte: string;
}

/** Délai conseillé pour une carte de cette valeur, à cet instant. */
export function conseillerDelai(valeur: number | null, at: number, evenements: readonly EvenementVente[], config: ConfigAffluence = CONFIG_AFFLUENCE): Conseil {
  if (valeur === null) return { delaiHeures: null, texte: 'valeur inconnue' };
  const forte = estHeureForte(at, evenements, config);
  if (valeur >= config.seuilCarteChere) {
    return forte
      ? { delaiHeures: config.delaiHeureForte, texte: `heure forte : délai ${config.delaiHeureForte} h` }
      : { delaiHeures: null, texte: 'carte chère : attendre une heure forte' };
  }
  return forte
    ? { delaiHeures: null, texte: 'heure forte : réserver aux cartes chères' }
    : { delaiHeures: config.delaiTempsLibre, texte: `temps libre : délai ${config.delaiTempsLibre} h` };
}

const CLES_LISTES = ['items', 'auctions', 'results', 'data', 'marketplace', 'listings'];

function enMs(valeur: unknown): number | null {
  const t = typeof valeur === 'string' ? Date.parse(valeur) : typeof valeur === 'number' ? valeur : NaN;
  return Number.isSafeInteger(t) && t >= DATE_MIN_RELEVE && t <= DATE_MAX ? t : null;
}

/**
 * Horodatages des annonces d’un listing du marché (liste à la racine ou dans un champ usuel). Liste blanche :
 * seul le champ d’horodatage de chaque annonce est lu, tout le reste (joueur, carte, montant) est ignoré.
 */
export function extraireHorodatages(json: unknown, champs: readonly string[] = CONFIG_AFFLUENCE.champsHorodatage): number[] {
  let liste: unknown = json;
  if (typeof json === 'object' && json !== null && !Array.isArray(json)) {
    const o = json as Record<string, unknown>;
    liste = CLES_LISTES.map((k) => o[k]).find(Array.isArray);
  }
  if (!Array.isArray(liste)) return [];
  const sortie: number[] = [];
  for (const annonce of liste.slice(0, 1000)) {
    if (typeof annonce !== 'object' || annonce === null) continue;
    const o = annonce as Record<string, unknown>;
    for (const champ of champs) {
      const t = enMs(o[champ]);
      if (t !== null) {
        sortie.push(t);
        break;
      }
    }
  }
  return sortie;
}

/** Une route de listing du marché : chemin relatif `/api/marketplace`, jamais l’historique des ventes (segment `sales` sans `scope=summary`, réservé PRO). */
export function routeMarcheValide(route: string | null): route is string {
  if (route === null || !/^\/api\/marketplace(?:[/?]|$)[A-Za-z0-9_/?=&.,-]*$/.test(route)) return false;
  if (route.includes('..') || route.includes('//')) return false;
  const [chemin = '', requete = ''] = route.split('?');
  if (!chemin.split('/').includes('sales')) return true;
  return new URLSearchParams(requete).get('scope') === 'summary';
}
