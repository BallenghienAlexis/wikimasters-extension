import type { EntreeContrat } from '../contrat'
import type { TypeAction } from '../actions'
import { analyserStats, analyserVentes } from '../lectureApi'
import { estObjet } from '../valider'
import { MAX_ETIQUETTES_SITE } from '../etiquettesPreexistantes'

/**
 * Entrée du contrat pour la lecture des enchères du joueur (`GET /api/marketplace/mine`, lecture déjà autorisée par
 * Alexis, 2026-11-11, relue juste avant un lot d'enchères le 2026-11-15) : même origine que l'onglet, cookies du
 * navigateur, aucun en-tête, aucun jeton. Seuls le nombre d'enchères en cours et le maximum sont retenus.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Lecture seule des étiquettes du compte par l'hôte Supabase du site (Alexis, 2026-11-24 : « oui » à `GET /rest/v1/tags`) :
 * le site ne liste pas, dans `my-collection/stats`, une étiquette que plus aucune carte ne porte, alors que sa création
 * répond 409 (« tags_user_name_lower_unique »). Mêmes hôte, en-têtes et jeton en mémoire que les écritures d'étiquettes ;
 * `reseau.ts` ajoute le filtre `user_id` de la session. Aucun en-tête, aucune permission de plus.
 */
export const ENTREE_LECTURE_TAGS: EntreeContrat = {
  methode: 'GET',
  modeleChemin: '/rest/v1/tags?select=id,name&limit=1000',
  construireChemin: () => '/rest/v1/tags?select=id,name&limit=1000',
  construireCorps: () => null,
  sansCorps: true,
  auth: { entete: 'session' },
  lireEtiquettes: (json) => {
    // Liste tronquée (limite atteinte) ou entrée illisible : jamais prise pour preuve.
    if (!Array.isArray(json) || json.length >= 1000) return null
    const liste: Array<{ id: string; nom: string; nbCartes: number }> = []
    for (const e of json) {
      if (!estObjet(e) || typeof e.id !== 'string' || !UUID.test(e.id) || typeof e.name !== 'string' || e.name.trim() === '') return null
      liste.push({ id: e.id, nom: e.name, nbCartes: 0 })
    }
    return liste
  },
  validerReponse: (statut, json) => (statut === 200 && Array.isArray(json) ? 'reussie' : 'hors-contrat'),
}

/**
 * Lecture seule du résumé d'une carte par l'hôte Supabase du site (Alexis, 2026-12-02 : `GET /rest/v1/cards?select=summary&id=eq.<card_id>`,
 * relevé dans son navigateur : réponse 200, introduction de type Wikipédia). Mêmes hôte, en-têtes et jeton en mémoire
 * que les autres lectures et écritures Supabase (ajoutés par `reseau.ts`) ; aucun en-tête de plus.
 * Le filtre `id=eq.` renvoie un tableau (zéro ou une ligne) : seul le champ `summary` est retenu.
 */
export const MAX_RESUME = 6000
export const ENTREE_LECTURE_RESUME: EntreeContrat = {
  methode: 'GET',
  modeleChemin: '/rest/v1/cards?select=summary&id=eq.<card_id>',
  construireChemin: (action) => {
    if (action.type !== 'lecture' || action.cible !== 'resume' || typeof action.idCarteSite !== 'string' || !UUID.test(action.idCarteSite)) throw new Error('identifiant de carte invalide')
    return `/rest/v1/cards?select=summary&id=eq.${encodeURIComponent(action.idCarteSite)}`
  },
  construireCorps: () => null,
  sansCorps: true,
  auth: { entete: 'session' },
  lireResume: (json) => {
    if (!Array.isArray(json) || json.length > 1) return null
    if (json.length === 0) return ''
    const ligne = json[0]
    if (!estObjet(ligne)) return null
    if (ligne.summary === null || ligne.summary === undefined) return ''
    return typeof ligne.summary === 'string' ? ligne.summary.slice(0, MAX_RESUME) : null
  },
  validerReponse: (statut, json) => (statut === 200 && Array.isArray(json) ? 'reussie' : 'hors-contrat'),
}

export const ENTREES_LECTURE: Partial<Record<TypeAction, EntreeContrat>> = {
  lecture: {
    methode: 'GET',
    modeleChemin: '/api/marketplace/mine',
    // Cible `etiquettes` (Alexis, 2026-11-23) : relecture de `my-collection/stats`, route déjà lue par la synchro, avant un lot d'étiquettes.
    construireChemin: (action) => (action.type === 'lecture' && action.cible === 'etiquettes' ? '/api/my-collection/stats?sort=added' : '/api/marketplace/mine'),
    construireCorps: () => null,
    sansCorps: true,
    auth: null,
    hote: 'site',
    lireVentes: analyserVentes,
    lireEtiquettes: (json) => {
      // Seule une liste présente (même vide) est fiable : une réponse allégée sans `tagOptions` ne dit rien des étiquettes.
      if (!estObjet(json) || !Array.isArray(json.tagOptions)) return null
      // Liste tronquée ou option illisible écartée : elle passerait pour complète et ferait recréer des doublons.
      const stats = analyserStats(json)
      if (!stats || stats.etiquettes.length !== json.tagOptions.length || json.tagOptions.length >= MAX_ETIQUETTES_SITE) return null
      return stats.etiquettes.map((e) => ({ id: e.id, nom: e.nom, nbCartes: e.nbCartes }))
    },
    validerReponse: (statut, json, action) => {
      if (statut !== 200) return 'hors-contrat'
      // Chaque cible n'accepte que sa propre forme de réponse.
      const lue = action?.type === 'lecture' && action.cible === 'etiquettes' ? analyserStats(json) : analyserVentes(json)
      return lue !== null ? 'reussie' : 'hors-contrat'
    },
  },
}
