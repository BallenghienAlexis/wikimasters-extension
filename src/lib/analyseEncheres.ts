/**
 * Analyse des enchères terminées du joueur (Alexis, 2026-11-30 : « relever quand les pics de montée de prix se passent…
 * tout doit être pris en compte : le temps de l’enchère, le prix de départ, le prix de fin, l’évolution et le rythme des
 * enchères posées, pour obtenir des graphes et le plan le plus précis »).
 *
 * Logique pure, sans `chrome.*` ni requête : tout vient des enchères terminées déjà cumulées (`resultatsVentes`), dont les
 * mises sont datées par les lectures du suivi des ventes. Le modèle des heures fortes lui-même est dans `affluence.ts`
 * (`contributionsParCreneau`, `rendementParCreneau`) : ce module n’en fait que des chiffres et des graphiques.
 */
import { CONFIG_AFFLUENCE, type ConfigAffluence } from '../config/affluence'
import { contributionsParCreneau, DUREES_SITE_MINUTES, estHeureForte, JOURS_MIN_CRENEAU, POIDS_MAX, tauxLisses, type EvenementVente } from './affluence'

const resultatsDe = (evenements: readonly EvenementVente[]): EvenementVente[] => evenements.filter((e) => e.type === 'resultat')
const estVendue = (e: EvenementVente): boolean => (e.final !== undefined && e.final > 0) || (e.poids ?? 0) > 0
const multipleDe = (e: EvenementVente): number | null =>
  e.final !== undefined && e.final > 0 && e.depart !== undefined && e.depart > 0 ? Math.min(POIDS_MAX, e.final / e.depart) : null
const moyenne = (l: readonly number[]): number | null => (l.length === 0 ? null : l.reduce((a, b) => a + b, 0) / l.length)

function mediane(l: readonly number[]): number | null {
  if (l.length === 0) return null
  const t = [...l].sort((a, b) => a - b)
  const m = Math.floor(t.length / 2)
  return t.length % 2 === 1 ? t[m]! : (t[m - 1]! + t[m]!) / 2
}

export interface StatsEncheres {
  /** Enchères terminées comptées (vendues ou non, annulées exclues). */
  terminees: number
  vendues: number
  /** Part vendue (0 à 1), `null` sans enchère. */
  tauxVente: number | null
  /** Prix final ÷ prix de départ moyen des ventes dont les deux prix sont connus. */
  multipleMoyen: number | null
  /** Enchères dont la durée réelle est connue, et durée médiane (minutes, prolongations comprises). */
  avecDuree: number
  dureeMedianeMinutes: number | null
  /** Enchères suivies en détail (mises datées par le suivi). */
  detaillees: number
  /** Ventes suivies en détail, et hausses de prix observées par vente (1 = une seule mise, au prix de départ ; plusieurs mises entre deux lectures comptent pour une). */
  ventesDetaillees: number
  misesParVente: number | null
}

export function statsEncheres(evenements: readonly EvenementVente[]): StatsEncheres {
  const r = resultatsDe(evenements)
  const vendues = r.filter(estVendue)
  const durees = r.filter((e) => e.finLe !== undefined).map((e) => (e.finLe! - e.at) / 60_000)
  const detaillees = r.filter((e) => e.montees !== undefined)
  const ventesDetaillees = detaillees.filter(estVendue)
  return {
    terminees: r.length,
    vendues: vendues.length,
    tauxVente: r.length === 0 ? null : vendues.length / r.length,
    multipleMoyen: moyenne(vendues.map(multipleDe).filter((m): m is number => m !== null)),
    avecDuree: durees.length,
    dureeMedianeMinutes: mediane(durees),
    detaillees: detaillees.length,
    ventesDetaillees: ventesDetaillees.length,
    misesParVente: moyenne(ventesDetaillees.map((e) => e.montees!.length)),
  }
}

export const DIXIEMES = 10

export interface MonteeDansLEnchere {
  /** Part de la valeur captée (0 à 1) dans chaque dixième de la durée de l’enchère, du début à la fin. */
  parts: number[]
  /** Ventes suivies en détail qui ont servi au calcul. */
  encheres: number
}

/**
 * À quel moment de l’enchère le prix monte : la valeur captée de chaque vente suivie en détail (en multiples de son prix de
 * départ, donc chaque vente pèse selon sa montée et non selon son prix) est répartie sur les dixièmes de sa durée.
 * Beaucoup de valeur dans le dernier dixième = les acheteurs misent en fin d’enchère.
 */
export function monteeDansLEnchere(evenements: readonly EvenementVente[]): MonteeDansLEnchere {
  const parts = new Array<number>(DIXIEMES).fill(0)
  let encheres = 0
  for (const e of resultatsDe(evenements)) {
    if (e.montees === undefined || e.finLe === undefined || e.depart === undefined || e.depart <= 0 || e.montees.length === 0) continue
    const duree = e.finLe - e.at
    if (duree <= 0) continue
    encheres += 1
    for (const [a, b, g] of e.montees) {
      const relatif = g / e.depart!
      for (let k = 0; k < DIXIEMES; k++) {
        const d0 = e.at + (k * duree) / DIXIEMES
        const d1 = e.at + ((k + 1) * duree) / DIXIEMES
        const recouvrement = Math.min(b, d1) - Math.max(a, d0)
        if (recouvrement > 0) parts[k]! += (relatif * recouvrement) / (b - a)
      }
    }
  }
  const total = parts.reduce((x, y) => x + y, 0)
  return { parts: total > 0 ? parts.map((p) => p / total) : parts, encheres }
}

export interface LigneDuree {
  /** Durée choisie (minutes, une des durées du site). */
  minutes: number
  encheres: number
  vendues: number
  tauxVente: number
  multipleMoyen: number | null
  /** Valeur captée par heure d’enchère (multiples du prix de départ), comme les heures fortes. */
  valeurParHeure: number
}

/** Durée du site d’une enchère terminée : la plus longue qui ne dépasse pas sa durée réelle (les prolongations l’allongent). */
export function dureeNominale(minutesReelles: number): number {
  const possibles = DUREES_SITE_MINUTES.filter((d) => d <= minutesReelles + 1)
  return possibles.length > 0 ? possibles[possibles.length - 1]! : DUREES_SITE_MINUTES[0]!
}

/** Résultats par durée d’enchère (10 min à 12 h) : ce que chaque durée a rapporté, pour juger le plan de mise en vente. */
export function resultatsParDuree(evenements: readonly EvenementVente[]): LigneDuree[] {
  const groupes = new Map<number, EvenementVente[]>()
  for (const e of resultatsDe(evenements)) {
    if (e.finLe === undefined) continue
    const d = dureeNominale((e.finLe - e.at) / 60_000)
    groupes.set(d, [...(groupes.get(d) ?? []), e])
  }
  return [...groupes.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([minutes, l]) => {
      const vendues = l.filter(estVendue)
      const heures = l.reduce((n, e) => n + (e.finLe! - e.at) / 3_600_000, 0)
      const valeur = l.reduce((n, e) => n + (multipleDe(e) ?? ((e.poids ?? 0) * Math.max(1, (e.finLe! - e.at) / 3_600_000))), 0)
      return {
        minutes,
        encheres: l.length,
        vendues: vendues.length,
        tauxVente: vendues.length / l.length,
        multipleMoyen: moyenne(vendues.map(multipleDe).filter((m): m is number => m !== null)),
        valeurParHeure: heures > 0 ? valeur / heures : 0,
      }
    })
}

export interface CreneauConseille {
  weekend: boolean
  /** Heure de début (0 à 23). */
  heure: number
  /** Valeur captée par heure d’enchère exposée, lissée comme pour les heures fortes. */
  valeurParHeure: number
  /** Heures-enchères mesurées dans ce créneau. */
  exposition: number
  /** Hausses de prix observées dans ce créneau (enchères suivies en détail ; plusieurs mises entre deux lectures comptent pour une). */
  mises: number
  /** Le créneau est une heure forte (les cartes chères y sont lancées pour 1 h). */
  forte: boolean
}

/**
 * Meilleurs créneaux (semaine ou week-end, heure) d’après la même mesure que les heures fortes : valeur captée par heure
 * d’enchère exposée, seulement là où assez d’heures-enchères ont été mesurées. Vide sous le seuil d’enchères terminées
 * (les heures fortes viennent alors des créneaux par défaut).
 */
export function meilleursCreneaux(evenements: readonly EvenementVente[], nombre = 5, config: ConfigAffluence = CONFIG_AFFLUENCE): CreneauConseille[] {
  const r = resultatsDe(evenements)
  if (r.length < config.minVentesConclues) return []
  const sortie: CreneauConseille[] = []
  const contributions = contributionsParCreneau(r)
  const taux = tauxLisses(contributions, JOURS_MIN_CRENEAU)
  contributions.forEach((ligne, type) =>
    ligne.forEach((c, heure) => {
      const v = taux[type]![heure]
      if (v === null || v === undefined || c.gain <= 0) return
      // Lundi 23 ou dimanche 29 novembre 2026 : seule la nature du jour compte pour la règle.
      const forte = estHeureForte(new Date(2026, 10, type === 1 ? 29 : 23, heure, 30).getTime(), evenements, config)
      sortie.push({ weekend: type === 1, heure, valeurParHeure: v, exposition: c.exposition, mises: c.mises, forte })
    }),
  )
  return sortie.sort((a, b) => b.valeurParHeure - a.valeurParHeure || a.heure - b.heure).slice(0, nombre)
}
