/**
 * Sélection manuelle des cartes à mettre aux enchères ou à défausser (Alexis, 2026-11-14 : sans statut local,
 * le joueur choisit au lancement d’un lot ; l’étiquette « Statut · Vendre » du site préremplit la mise aux enchères).
 *
 * Logique pure, sans `chrome.*`. Rien n’est stocké : la sélection vit le temps de l’aperçu.
 */
import { CONFIG_AFFLUENCE } from '../config/affluence'
import { detailDureeEnchere, libelleDuree, type DureeEnchere, type EvenementVente } from './affluence'
import { estFavoriVerrouille, normaliser, type Carte } from './collection'
import { estACLasser, type SelectionLot } from './lot'
import { epuiseeDeThemes, LIBELLES_THEMES, themesDeCarte, themesPrincipaux } from './themes'
import { amisConcernes, plafondDefausse, type Preferences } from './tri'

/** Choix possibles pour une carte. */
export type ChoixCarte = 'aucun' | 'vendre' | 'defausser'

/** Une carte est proposable si elle est reliée au site, n’est ni un favori (verrouillé) ni « à classer ». */
export const estProposable = (c: Carte): boolean => !estFavoriVerrouille(c) && !estACLasser(c) && c.idsSite !== null && c.idsSite.length > 0 && c.quantite > 0

/**
 * Proposable à la défausse ou à la vente manuelle : comme `estProposable`, mais une carte « épuisée » (toutes les étapes de thèmes faites,
 * export IA compris, toujours aucun thème fiable) l’est aussi (Alexis, 2026-12-02) : défausse sous le plafond, « à vendre » au-dessus.
 * La relance automatique l’utilise aussi (Alexis, 2026-12-02), mais ne retient que les enchères : elle ne défausse jamais.
 */
export const estProposablePourDefausse = (c: Carte): boolean =>
  estProposable(c) || (!estFavoriVerrouille(c) && c.idsSite !== null && c.idsSite.length > 0 && c.quantite > 0 && epuiseeDeThemes(c))

/** Raison pour laquelle une carte n’est pas proposable (null si elle l’est) : affichée au lieu de la masquer en silence. */
export const raisonNonProposable = (c: Carte): string | null => {
  if (estFavoriVerrouille(c)) return 'favori : verrouillé sur le site'
  if (c.idsSite === null || c.idsSite.length === 0 || c.quantite <= 0) return 'non reliée au site : lancez une synchronisation'
  if (estACLasser(c)) return 'sans thème fiable ou encore « #À classer » : écartée de toute vente tant qu’elle n’est pas classée'
  return null
}

/**
 * Cartes dont aucun prix n’a été trouvé sur le site (Alexis, 2026-11-23) : pas de valeur marchande (ni saisie à la main) et un
 * relevé récent où le site a répondu sans aucune valeur (`sansVente`). Une erreur, un 404 ou une carte passée ne comptent pas.
 */
export function idsSansPrixConfirme(
  cartes: readonly Carte[],
  prix: Readonly<Record<string, { valeur: number | null; releveLe: number; sansVente?: boolean; ancienMax?: number }>>,
  maintenant: number,
  ancienneteMaxMs: number,
  plafond?: number,
): string[] {
  return cartes
    .filter((c) => {
      const r = prix[c.id]
      return c.valeurMarchande === null && r !== undefined && r.sansVente === true && r.valeur === null && maintenant - r.releveLe <= ancienneteMaxMs && (r.ancienMax === undefined || plafond === undefined || r.ancienMax <= plafond)
    })
    .map((c) => c.id)
}

/** Pourquoi des cartes sans valeur connue restent gardées alors qu’aucune autre règle ne les garde (Alexis, 2026-12-27). */
export interface CausesSansValeur {
  /** Cartes gardées seulement parce que leur valeur est inconnue (verdict `valeur-inconnue`). */
  total: number
  /** Absence de vente prouvée, mais relevé de plus de 7 jours : trop ancien pour défausser, relu à sa péremption. */
  preuveAncienne: number
  /** Aucune vente sur 4 semaines, mais d’anciennes ventes au-dessus du plafond de défausse : gardées. */
  anciennesVentes: number
  /** Relevé sans preuve d’absence de vente (404, carte passée, preuve perdue en venant d’un autre PC) : relu à sa péremption. */
  sansPreuve: number
  /** Jamais relevées : la prochaine synchro les relève en premier. */
  jamaisRelevees: number
}

/**
 * Compte, par cause, les cartes gardées seulement faute de valeur connue. Les cartes gardées par une autre règle (favori, thème gardé,
 * ami, « à classer », non reliée) ne sont pas comptées : un prix relevé ne changerait rien pour elles. Logique pure, aucune requête.
 */
export function causesSansValeur(
  cartes: readonly Carte[],
  prix: Readonly<Record<string, { valeur: number | null; releveLe: number; sansVente?: boolean; ancienMax?: number }>>,
  preferences: Preferences,
  sansPrix: ReadonlySet<string>,
  maintenant: number,
  fraicheurMs: number,
): CausesSansValeur {
  const causes: CausesSansValeur = { total: 0, preuveAncienne: 0, anciennesVentes: 0, sansPreuve: 0, jamaisRelevees: 0 }
  const plafond = plafondDefausse(preferences)
  for (const c of cartes) {
    // Conditions peu coûteuses d’abord : le verdict lit les thèmes de la carte.
    if (c.valeurMarchande !== null || sansPrix.has(c.id) || !estProposablePourDefausse(c)) continue
    if (verdictCarte(c, preferences, sansPrix).code !== 'valeur-inconnue') continue
    causes.total++
    const r = prix[c.id]
    if (r === undefined) causes.jamaisRelevees++
    else if (r.sansVente === true && r.valeur === null && r.ancienMax !== undefined && r.ancienMax > plafond) causes.anciennesVentes++
    else if (r.sansVente === true && r.valeur === null && maintenant - r.releveLe > fraicheurMs) causes.preuveAncienne++
    else causes.sansPreuve++
  }
  return causes
}

/** Fraîcheur du relevé « aucun prix » pour proposer une défausse : une semaine (la défausse est définitive). */
export const FRAICHEUR_SANS_PRIX_MS = 7 * 86_400_000
/** Cartes sans prix que la pré-coche défausserait (hors règles de garde). Plus de plafond de nombre (Alexis, 2026-11-24). */
export function resumerSansPrix(cartes: readonly Carte[], preferences: Preferences, sansPrix: ReadonlySet<string>): { nombre: number } {
  let nombre = 0
  for (const c of cartes) {
    // Conditions peu coûteuses d’abord : `estProposable` lit les thèmes de la carte.
    if (c.valeurMarchande !== null || !sansPrix.has(c.id) || !estProposablePourDefausse(c)) continue
    const themes = themesDeCarte(c)
    if (preferences.mesThemes.some((t) => themes.includes(t))) continue
    if (amisConcernes(themes, preferences.amis).length > 0 || c.ami !== null) continue
    nombre++
  }
  return { nombre }
}

const sansDieseEtAccents = (nom: string): string => normaliser(nom).replace(/^#\s*/, '').trim()

/**
 * Étiquette du site qui demande la vente : « Statut · Vendre » (relevé du compte d’Alexis, 2026-11-15) ou « À vendre ».
 * Lecture seule : l’extension ne pose jamais ces étiquettes. « Statut · En vente » (déjà aux enchères), « Échanger » et « Garder » ne préchoisissent rien.
 */
export const estEtiquetteAVendre = (nom: string): boolean => /^(statut[^a-z]*vendre|a vendre)$/.test(sansDieseEtAccents(nom))

export interface ChoixParCarte {
  choix: ChoixCarte
  /** Nombre d’exemplaires à défausser (1 au moins, `quantite` au plus) ; sans objet pour les autres choix. */
  exemplaires: number
  /** `regle` : coche posée par la pré-coche, recalculée à chaque fois ; absent : choix du joueur (ou étiquette du site), jamais touché. */
  origine?: 'regle'
}

export type Choix = ReadonlyMap<string, ChoixParCarte>

/** Choix de départ d’après les étiquettes du site (mise aux enchères seulement). */
export function choixInitial(cartes: readonly Carte[]): Choix {
  const m = new Map<string, ChoixParCarte>()
  for (const c of cartes) {
    if (!estProposable(c)) continue
    // La défausse reste un choix manuel : le compte n’a pas d’étiquette de défausse.
    if (c.etiquettesSite.some(estEtiquetteAVendre)) m.set(c.id, { choix: 'vendre', exemplaires: 1 })
  }
  return m
}

/** Convertit les choix en sélection du lot ; une carte non proposable ou sans choix est ignorée. */
export function versSelection(cartes: readonly Carte[], choix: Choix): SelectionLot {
  const vendre: string[] = []
  const defausser: Record<string, number> = {}
  for (const c of cartes) {
    const x = choix.get(c.id)
    if (!x || !estProposablePourDefausse(c)) continue
    if (x.choix === 'vendre') vendre.push(c.id)
    else if (x.choix === 'defausser') defausser[c.id] = Math.max(1, Math.min(x.exemplaires, c.quantite, c.idsSite?.length ?? 0))
  }
  return { vendre, defausser }
}

/** Raison du verdict d’une carte (stable : sert aux filtres et aux comptes de l’interface). */
export type CodeVerdict =
  | 'favori'
  | 'non-reliee'
  | 'a-classer'
  | 'theme-garde'
  | 'ami'
  | 'valeur-inconnue'
  | 'defausse-plafond'
  | 'defausse-sans-prix'
  | 'defausse-sans-theme'
  | 'enchere'

/** Verdict des règles pour une carte : ce que la pré-coche proposerait, avec le motif exact (Alexis, 2026-11-24 : « pourquoi gardée ? »). */
export interface Verdict {
  /** `garder` : aucune proposition ; sinon l’action que la pré-coche cocherait. */
  action: 'garder' | 'defausser' | 'vendre'
  code: CodeVerdict
  /** Motif lisible, sans majuscule initiale ni point final. */
  motif: string
  /** Motif en quelques mots pour les listes (« Thème gardé : Rock », « Valeur 2 ≤ 20 »). */
  court: string
  /** Libellé complet pour la ligne de la carte (« Gardée : … », « Défausse proposée : … »). */
  libelle: string
  /** Exemplaires à défausser (défausse seulement). */
  exemplaires: number
  /** Amis pour qui la carte est gardée (code `ami`), pour le filtre de la Collection. */
  amis: readonly string[]
}

const libelleTheme = (id: string): string => (LIBELLES_THEMES[id] ?? id).replace(/^#/, '')

const exemplairesADefausser = (c: Carte): number => Math.max(1, Math.min(c.quantite - 1, (c.idsSite?.length ?? 1) - 1))

/**
 * Verdict d’une carte avec les règles courantes (aucun cache : recalculé à chaque appel). Source unique de la pré-coche,
 * de la relance automatique et de l’affichage du motif. Ordre des règles : favori, non reliée, « à classer », thème gardé,
 * ami, puis la valeur (inconnue, au plafond ou en dessous : défausse ; au-dessus : enchère).
 */
export function verdictCarte(c: Carte, preferences: Preferences, sansPrix: ReadonlySet<string>): Verdict {
  const v = (action: Verdict['action'], code: CodeVerdict, motif: string, court: string, exemplaires = 1, amisGardes: readonly string[] = []): Verdict => ({
    action,
    code,
    motif,
    court,
    exemplaires,
    amis: amisGardes,
    libelle: `${action === 'garder' ? 'Gardée' : action === 'defausser' ? 'Défausse proposée' : 'Enchère proposée'} : ${motif}`,
  })
  const raison = raisonNonProposable(c)
  // Carte épuisée (Alexis, 2026-12-02) : toutes les étapes de thèmes, export IA compris, sans résultat. Elle n’est plus « à classer » :
  // elle suit la règle de valeur (défausse sous le plafond ou sans prix trouvé, enchère au-dessus du plafond, gardée si le prix est inconnu).
  if (raison !== null && estProposablePourDefausse(c)) {
    const sansTheme = 'sans thème fiable après toutes les étapes (règles, Wikipédia, Wikidata, export IA)'
    if (c.ami !== null) return v('garder', 'ami', `carte réservée à ${c.ami}`, `Ami : ${c.ami}`, 1, [c.ami])
    if (c.valeurMarchande === null) {
      if (sansPrix.has(c.id)) return v('defausser', 'defausse-sans-theme', `${sansTheme}, aucun prix trouvé`, 'Sans thème, sans prix', exemplairesADefausser(c))
      return v('garder', 'valeur-inconnue', `${sansTheme}, mais valeur marchande inconnue (prix pas encore relevé de façon sûre)`, 'Sans thème, valeur inconnue')
    }
    if (c.valeurMarchande <= plafondDefausse(preferences)) {
      return v('defausser', 'defausse-sans-theme', `${sansTheme}, valeur ${c.valeurMarchande} au plafond de défausse (${plafondDefausse(preferences)}) ou en dessous`, 'Sans thème fiable', exemplairesADefausser(c))
    }
    return v('vendre', 'enchere', `${sansTheme}, valeur ${c.valeurMarchande} au-dessus du plafond de défausse (${plafondDefausse(preferences)}) : à vendre`, `Sans thème, à vendre (${c.valeurMarchande})`)
  }
  if (raison !== null) {
    const code: CodeVerdict = estFavoriVerrouille(c) ? 'favori' : c.idsSite === null || c.idsSite.length === 0 || c.quantite <= 0 ? 'non-reliee' : 'a-classer'
    return v('garder', code, raison, code === 'favori' ? 'Favori' : code === 'non-reliee' ? 'Non reliée au site' : 'Sans thème fiable')
  }
  const themes = themesDeCarte(c)
  const gardes = preferences.mesThemes.filter((t) => themes.includes(t))
  if (gardes.length > 0) {
    const directs = new Set(themesPrincipaux(c))
    const noms = gardes.map((t) => `« ${libelleTheme(t)} »${directs.has(t) ? '' : ' (famille d’un thème de la carte)'}`)
    return v('garder', 'theme-garde', `thème que vous gardez ${noms.join(', ')}`, `Thème gardé : ${gardes.map(libelleTheme).join(', ')}`)
  }
  const amis = amisConcernes(themes, preferences.amis)
  if (amis.length > 0) return v('garder', 'ami', `thème suivi par ${amis.map((a) => a.nom).join(', ')} (échange par « #À échanger »)`, `Ami : ${amis.map((a) => a.nom).join(', ')}`, 1, amis.map((a) => a.nom))
  if (c.ami !== null) return v('garder', 'ami', `carte réservée à ${c.ami}`, `Ami : ${c.ami}`, 1, [c.ami])
  if (c.valeurMarchande === null) {
    if (sansPrix.has(c.id)) {
      return v('defausser', 'defausse-sans-prix', 'aucun prix trouvé sur le site et aucune règle de garde', 'Aucun prix trouvé', exemplairesADefausser(c))
    }
    return v('garder', 'valeur-inconnue', 'valeur marchande inconnue (prix pas encore relevé de façon sûre)', 'Valeur inconnue')
  }
  if (c.valeurMarchande <= plafondDefausse(preferences)) {
    return v('defausser', 'defausse-plafond', `valeur ${c.valeurMarchande}, au plafond de défausse (${plafondDefausse(preferences)}) ou en dessous`, `Valeur ${c.valeurMarchande} ≤ ${plafondDefausse(preferences)}`, exemplairesADefausser(c))
  }
  return v('vendre', 'enchere', `valeur ${c.valeurMarchande}, au-dessus du plafond de défausse (${plafondDefausse(preferences)})`, `Valeur ${c.valeurMarchande} > ${plafondDefausse(preferences)}`)
}

/** Verdict de toutes les cartes, recalculé avec les règles courantes (appelé à chaque ouverture des lots et à chaque affichage). */
export function verdictsDesCartes(
  cartes: readonly Carte[],
  preferences: Preferences,
  sansPrix: ReadonlySet<string> = new Set(),
): Map<string, Verdict> {
  const m = new Map<string, Verdict>()
  for (const c of cartes) m.set(c.id, verdictCarte(c, preferences, sansPrix))
  return m
}

/**
 * Retire des choix les coches de règle (`origine: 'regle'`) que les règles courantes ne proposent plus (nouveau favori, thème
 * gardé, prix relevé…) : plus de coche périmée au lancement. Les choix du joueur (sans origine) sont gardés tels quels.
 */
export function retirerCochesPerimees(choix: Choix, verdicts: ReadonlyMap<string, Verdict>): Choix {
  let change = false
  const m = new Map<string, ChoixParCarte>()
  for (const [id, x] of choix) {
    const v = verdicts.get(id)
    const attendu: ChoixCarte = v?.action === 'defausser' ? 'defausser' : v?.action === 'vendre' ? 'vendre' : 'aucun'
    if (x.origine === 'regle' && x.choix !== attendu) {
      change = true
      continue
    }
    m.set(id, x)
  }
  return change ? m : choix
}

/**
 * Pré-coche d’après les règles de l’ancien assistant (Alexis, 2026-11-15), sans rien imposer : le joueur garde la main
 * sur chaque case avant « Lancer ». Voir `verdictCarte` pour les règles et leurs motifs. Les coches posées par une pré-coche
 * précédente (`origine: 'regle'`) sont **recalculées** à chaque fois (Alexis, 2026-11-24 : toutes les cartes revues à chaque
 * fois) ; un choix du joueur n’est jamais remplacé. Aucun prix trouvé (`sansPrix`, Alexis 2026-11-23) : voir `verdictCarte`.
 */
export function precocher(cartes: readonly Carte[], preferences: Preferences, actuel: Choix, sansPrix: ReadonlySet<string> = new Set()): Choix {
  const m = new Map<string, ChoixParCarte>()
  for (const [id, x] of actuel) if (x.origine !== 'regle') m.set(id, x)
  for (const [id, v] of verdictsDesCartes(cartes, preferences, sansPrix)) {
    if (v.action === 'garder' || m.has(id)) continue
    m.set(id, v.action === 'defausser' ? { choix: 'defausser', exemplaires: v.exemplaires, origine: 'regle' } : { choix: 'vendre', exemplaires: 1, origine: 'regle' })
  }
  return m
}

/**
 * Conseil de moment de lancement pour une mise aux enchères (Alexis, 2026-11-24) : la durée suit l’affluence, 1 h en heure
 * forte, plus longue en zone creuse (`CONFIG_AFFLUENCE`) ; les cartes chères restent à réserver aux heures fortes.
 */
export function conseilLancement(valeur: number | null, at: number, evenements: readonly EvenementVente[], detail: DureeEnchere = detailDureeEnchere(at, evenements)): string {
  if (valeur === null) return 'valeur inconnue'
  const forte = detail.niveau === 'forte'
  const duree = libelleDuree(detail.minutes) + (detail.empiete ? ', empiète sur une heure forte' : detail.bornee ? ', raccourcie avant l’heure forte' : '')
  const chere = valeur >= CONFIG_AFFLUENCE.seuilCarteChere
  if (chere) return forte ? `heure forte : bon moment, durée ${duree}` : `carte chère : attendre une heure forte (durée ${duree} maintenant)`
  return forte ? `heure forte : mieux vaut réserver ce créneau aux cartes chères (durée ${duree})` : `zone creuse : bon moment, durée ${duree}`
}

/** Valeurs du filtre « cartes gardées » de la Collection : `garde:moi` ou `garde:ami:<nom>`. */
export const FILTRE_GARDE_MOI = 'garde:moi'
export const filtreGardeAmi = (nom: string): string => `garde:ami:${nom}`
export const estFiltreGarde = (valeur: string): boolean => valeur.startsWith('garde:')

/**
 * Une carte passe le filtre « gardée » selon son verdict affiché : « Mes cartes » = gardée pour moi (favori ou thème gardé) ;
 * un ami = gardée parce que son thème est suivi par lui (ou carte réservée à lui).
 */
export function correspondAuFiltreGarde(v: Verdict | undefined, valeur: string): boolean {
  if (!v || v.action !== 'garder') return false
  if (valeur === FILTRE_GARDE_MOI) return v.code === 'favori' || v.code === 'theme-garde'
  if (valeur.startsWith('garde:ami:')) return v.code === 'ami' && v.amis.includes(valeur.slice('garde:ami:'.length))
  return false
}
