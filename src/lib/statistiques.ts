/**
 * Statistiques générales du Tableau de bord (Alexis, 2026-11-30 : « développe plus de stats, soigne la présentation pour
 * que les infos les plus importantes soient affichées en priorité »). Logique pure : aucun `chrome.*`, aucune requête,
 * horloge injectée. Les données viennent du stockage déjà lu par la page (collection, relevés de prix, suivi des ventes).
 *
 * Trois sorties :
 * - `priorites` : ce qui demande une action, du plus urgent au moins urgent, chaque point avec son lien d’onglet ;
 * - `statistiquesCollection` : répartition par rareté, cartes les plus chères, concentration de la valeur, doublons ;
 * - `statistiquesVentes` : enchères en cours et bilan des enchères terminées connues (taux de vente, recette, multiple).
 */
import { estFavori, excedent, type Carte } from './collection'
import { encheresEnCours, issueDe, type VenteActive, type VenteTerminee } from './ventes'

/* ───────────── Priorités ───────────── */

export type NiveauPriorite = 'alerte' | 'action' | 'info'

export interface Priorite {
  /** Identifiant stable (clé de liste, repère de test). */
  id: string
  niveau: NiveauPriorite
  /** Symbole écrit (jamais la couleur seule). */
  symbole: string
  texte: string
  lien: { libelle: string; href: string }
}

export interface EntreePriorites {
  synchro: { activee: boolean; etat: 'a-jour' | 'en-cours' | 'arretee' | 'erreur'; derniereTerminee: number | null }
  ecarts: number
  sansTheme: number
  /** Prix à rafraîchir (relevé périmé). */
  prixPerimes: number
  ignorees: number
  /** Enchères réellement en cours et maximum du site (`null` : suivi jamais lu). */
  encheres: { enCours: number; max: number | null; prochaineFin: number | null } | null
  maintenant: number
}

const JOUR_MS = 24 * 3_600_000
const accord = (n: number, singulier: string, pluriel: string): string => `${n}\u00a0${n > 1 ? pluriel : singulier}`

const ORDRE: Record<NiveauPriorite, number> = { alerte: 0, action: 1, info: 2 }

/**
 * Points d’attention, du plus urgent au moins urgent : synchro en erreur ou ancienne, actions ignorées, écarts d’étiquettes,
 * places d’enchère libres, prix à rafraîchir, cartes sans thème fiable, puis la prochaine fin d’enchère (information).
 * Liste vide : tout est en ordre.
 */
export function priorites(e: EntreePriorites): Priorite[] {
  const sortie: Priorite[] = []
  const { synchro } = e
  if (synchro.activee && synchro.etat === 'erreur') {
    sortie.push({ id: 'synchro-erreur', niveau: 'alerte', symbole: '✕', texte: 'La synchro s’est arrêtée sur une erreur', lien: { libelle: 'Voir l’erreur', href: '#synchro' } })
  } else if (!synchro.activee) {
    sortie.push({ id: 'synchro-coupee', niveau: 'action', symbole: '!', texte: 'La synchro automatique est coupée', lien: { libelle: 'Réglages', href: '#reglages' } })
  } else if (synchro.etat !== 'en-cours' && (synchro.derniereTerminee === null || e.maintenant - synchro.derniereTerminee > JOUR_MS)) {
    sortie.push({
      id: 'synchro-ancienne',
      niveau: 'action',
      symbole: '!',
      texte: synchro.derniereTerminee === null ? 'Aucune synchro terminée pour l’instant' : 'Dernière synchro terminée il y a plus d’un jour',
      lien: { libelle: 'Synchro', href: '#synchro' },
    })
  }
  if (e.ignorees > 0) {
    sortie.push({ id: 'ignorees', niveau: 'action', symbole: '!', texte: `${accord(e.ignorees, 'action ignorée', 'actions ignorées')} jusqu’à la prochaine synchro`, lien: { libelle: 'Gérer', href: '#synchro' } })
  }
  if (e.ecarts > 0) {
    sortie.push({ id: 'ecarts', niveau: 'action', symbole: '!', texte: `${accord(e.ecarts, 'carte dont les étiquettes diffèrent', 'cartes dont les étiquettes diffèrent')} du plan`, lien: { libelle: 'Préparer un lot', href: '#lots' } })
  }
  if (e.encheres !== null && e.encheres.max !== null && e.encheres.enCours < e.encheres.max) {
    const libres = e.encheres.max - e.encheres.enCours
    sortie.push({ id: 'places-libres', niveau: 'action', symbole: '!', texte: `${accord(libres, 'place d’enchère libre', 'places d’enchère libres')} sur ${e.encheres.max}`, lien: { libelle: 'Mise en vente', href: '#mise-en-vente' } })
  }
  if (e.prixPerimes > 0) {
    sortie.push({ id: 'prix-perimes', niveau: 'info', symbole: '○', texte: `${accord(e.prixPerimes, 'prix à rafraîchir', 'prix à rafraîchir')} (relevé ancien)`, lien: { libelle: 'Synchro', href: '#synchro' } })
  }
  if (e.sansTheme > 0) {
    sortie.push({ id: 'sans-theme', niveau: 'info', symbole: '○', texte: `${accord(e.sansTheme, 'carte sans thème fiable', 'cartes sans thème fiable')}`, lien: { libelle: 'Thèmes', href: '#themes' } })
  }
  if (e.encheres !== null && e.encheres.prochaineFin !== null && e.encheres.prochaineFin > e.maintenant) {
    sortie.push({ id: 'prochaine-fin', niveau: 'info', symbole: '◷', texte: `Prochaine fin d’enchère dans ${dureeCourte(e.encheres.prochaineFin - e.maintenant)}`, lien: { libelle: 'Suivre', href: '#mise-en-vente' } })
  }
  return sortie.sort((a, b) => ORDRE[a.niveau] - ORDRE[b.niveau])
}

/** « 45 min », « 3 h 05 », « 2 j ». */
export function dureeCourte(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000))
  if (minutes < 60) return `${minutes}\u00a0min`
  const heures = Math.floor(minutes / 60)
  if (heures < 24) return `${heures}\u00a0h\u00a0${String(minutes % 60).padStart(2, '0')}`
  return `${Math.floor(heures / 24)}\u00a0j`
}

/* ───────────── Collection ───────────── */

/** Raretés du site, de la plus rare à la plus commune (codes de `rarityCounts`). */
export const ORDRE_RARETES: readonly string[] = ['L', 'UR', 'SR', 'R', 'PC', 'C']
/** Noms affichés à côté du code (supposés, le site n’affiche que le code dans ses réponses). */
export const NOMS_RARETES: Readonly<Record<string, string>> = { L: 'Légendaire', UR: 'Ultra rare', SR: 'Super rare', R: 'Rare', PC: 'Peu commune', C: 'Commune' }

export interface LigneRarete {
  /** Code de rareté, ou `?` pour une rareté inconnue. */
  rarete: string
  cartes: number
  exemplaires: number
  /** Valeur estimée (valeur marchande × exemplaires) des cartes au prix connu ; `null` si aucun prix connu. */
  valeur: number | null
  /** Part de la valeur estimée totale (0 à 100, entier) ; `null` sans valeur. */
  partValeur: number | null
  /** Cartes de cette rareté sans prix connu. */
  sansPrix: number
}

export interface CarteChere {
  id: string
  titre: string
  rarete: string | null
  valeur: number
  quantite: number
}

export interface StatistiquesCollection {
  parRarete: LigneRarete[]
  /** Les 5 cartes à la plus grande valeur unitaire. */
  plusCheres: CarteChere[]
  /** Valeur moyenne d’un exemplaire au prix connu ; `null` si aucun. */
  valeurMoyenne: number | null
  /** Valeur médiane d’une carte au prix connu ; `null` si aucune. */
  valeurMediane: number | null
  /** Part (0 à 100) de la valeur totale portée par les 10 cartes qui pèsent le plus (valeur × quantité). */
  concentrationTop10: number | null
  doublons: { cartes: number; exemplairesEnTrop: number }
  favoris: number
  /** Cartes dont la valeur est connue / total. */
  prixConnus: number
  total: number
}

const mediane = (valeurs: readonly number[]): number | null => {
  if (valeurs.length === 0) return null
  const tri = [...valeurs].sort((a, b) => a - b)
  const m = Math.floor(tri.length / 2)
  return tri.length % 2 === 1 ? tri[m]! : Math.round((tri[m - 1]! + tri[m]!) / 2)
}

export function statistiquesCollection(cartes: readonly Carte[]): StatistiquesCollection {
  const lignes = new Map<string, LigneRarete>()
  for (const r of ORDRE_RARETES) lignes.set(r, { rarete: r, cartes: 0, exemplaires: 0, valeur: null, partValeur: null, sansPrix: 0 })
  let total = 0
  for (const c of cartes) {
    const cle = c.rarete !== null && ORDRE_RARETES.includes(c.rarete) ? c.rarete : '?'
    const ligne = lignes.get(cle) ?? { rarete: cle, cartes: 0, exemplaires: 0, valeur: null, partValeur: null, sansPrix: 0 }
    ligne.cartes += 1
    ligne.exemplaires += c.quantite
    if (c.valeurMarchande === null) ligne.sansPrix += 1
    else {
      ligne.valeur = (ligne.valeur ?? 0) + c.valeurMarchande * c.quantite
      total += c.valeurMarchande * c.quantite
    }
    lignes.set(cle, ligne)
  }
  const parRarete = [...lignes.values()]
    .filter((l) => l.cartes > 0)
    .map((l) => ({ ...l, partValeur: l.valeur === null || total === 0 ? null : Math.round((l.valeur * 100) / total) }))

  const connues = cartes.filter((c): c is Carte & { valeurMarchande: number } => c.valeurMarchande !== null)
  const plusCheres = [...connues]
    .sort((a, b) => b.valeurMarchande - a.valeurMarchande || a.titre.localeCompare(b.titre, 'fr'))
    .slice(0, 5)
    .map((c) => ({ id: c.id, titre: c.titre, rarete: c.rarete, valeur: c.valeurMarchande, quantite: c.quantite }))
  const exemplairesConnus = connues.reduce((s, c) => s + c.quantite, 0)
  const poids = connues.map((c) => c.valeurMarchande * c.quantite).sort((a, b) => b - a)
  const top10 = poids.slice(0, 10).reduce((s, v) => s + v, 0)
  const enDouble = cartes.filter((c) => excedent(c) > 0)
  return {
    parRarete,
    plusCheres,
    valeurMoyenne: exemplairesConnus === 0 ? null : Math.round(total / exemplairesConnus),
    valeurMediane: mediane(connues.map((c) => c.valeurMarchande)),
    concentrationTop10: total === 0 ? null : Math.round((top10 * 100) / total),
    doublons: { cartes: enDouble.length, exemplairesEnTrop: enDouble.reduce((s, c) => s + excedent(c), 0) },
    favoris: cartes.filter(estFavori).length,
    prixConnus: connues.length,
    total: cartes.length,
  }
}

/* ───────────── Ventes ───────────── */

export interface StatistiquesVentes {
  /** Enchères réellement en cours (fin non dépassée). */
  enCours: number
  max: number | null
  /** Somme des prix actuels des enchères en cours (mise la plus haute, ou prix de départ). */
  valeurEnCours: number
  /** Enchères en cours qui ont reçu au moins une mise. */
  avecMise: number
  prochaineFin: number | null
  /** Enchères terminées connues (annulées exclues). */
  terminees: number
  vendues: number
  /** Taux de vente (0 à 100) ; `null` sans enchère terminée. */
  tauxVente: number | null
  /** Somme des prix finaux des ventes. */
  recette: number
  /** Prix final moyen ÷ prix de départ, sur les ventes (1 décimale) ; `null` sans vente. */
  multipleMoyen: number | null
  meilleure: { titre: string; prixFinal: number } | null
  annulees: number
}

export function statistiquesVentes(actives: readonly VenteActive[], terminees: readonly VenteTerminee[], max: number | null, maintenant: number): StatistiquesVentes {
  const enCours = encheresEnCours(actives, maintenant)
  const issues = terminees.map((v) => ({ v, issue: issueDe(v) }))
  const comptees = issues.filter((x) => x.issue !== 'annulee')
  const vendues = comptees.filter((x): x is { v: VenteTerminee & { prixFinal: number }; issue: 'vendue' } => x.issue === 'vendue' && x.v.prixFinal !== null)
  const multiples = vendues.filter((x) => x.v.prixDepart > 0).map((x) => x.v.prixFinal / x.v.prixDepart)
  const meilleure = vendues.reduce<{ titre: string; prixFinal: number } | null>((m, x) => (m === null || x.v.prixFinal > m.prixFinal ? { titre: x.v.titre, prixFinal: x.v.prixFinal } : m), null)
  return {
    enCours: enCours.length,
    max,
    valeurEnCours: enCours.reduce((s, v) => s + v.prixActuel, 0),
    avecMise: enCours.filter((v) => v.avecMise).length,
    prochaineFin: enCours.length === 0 ? null : Math.min(...enCours.map((v) => v.finLe)),
    terminees: comptees.length,
    vendues: vendues.length,
    tauxVente: comptees.length === 0 ? null : Math.round((vendues.length * 100) / comptees.length),
    recette: vendues.reduce((s, x) => s + x.v.prixFinal, 0),
    multipleMoyen: multiples.length === 0 ? null : Math.round((multiples.reduce((s, m) => s + m, 0) / multiples.length) * 10) / 10,
    meilleure,
    annulees: issues.length - comptees.length,
  }
}
