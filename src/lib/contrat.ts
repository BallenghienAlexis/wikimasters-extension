/**
 * Table du contrat : décrit, par type d’action, la requête attendue par le site.
 *
 * Livrée vide : un type absent de la table est « non disponible » (SC-020) et
 * n’est jamais deviné (G5). Ce module ne contient ni URL ni nom d’en-tête ; il
 * n’importe pas `jeton.ts`. Le champ `auth` ne porte que le nom d’un en-tête,
 * jamais une valeur.
 */
import type { Action, TypeAction, TypesDisponibles } from './actions'
import { ENTREES_DEFAUSSE } from './contrat/defausse'
import { ENTREES_ENCHERE } from './contrat/enchere'
import { ENTREES_FAVORI } from './contrat/favori'
import { ENTREES_ETIQUETTES } from './contrat/etiquettes'
import { ENTREES_LECTURE } from './contrat/lecture'

/** Données de session utiles à une requête, fournies par `reseau.ts` (jamais le jeton). */
export interface ContexteRequete {
  idJoueur: string
  couleurEtiquette: string
}

export interface EntreeContrat {
  methode: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  /** Modèle de chemin, pour documentation et validation. */
  modeleChemin: string
  /** Reçoit des identifiants déjà validés ; chaque segment est encodé avec `encodeURIComponent`. */
  construireChemin: (action: Action) => string
  /** Corps JSON de la requête, ou `null` s’il n’y en a pas. */
  construireCorps: (action: Action, contexte: ContexteRequete) => unknown
  /** En-têtes fixes propres à l’entrée (jamais d’authentification ni de valeur de session). */
  entetes?: Readonly<Record<string, string>>
  /** Identifiant d’étiquette lu dans une réponse de création déjà jugée conforme. */
  lireIdEtiquette?: (json: unknown) => string | null
  /** Enchères en cours et maximum lus dans une réponse conforme (lecture de `marketplace/mine`). */
  lireVentes?: (json: unknown) => { enCours: number; max: number } | null
  /** Étiquettes du compte lues dans une réponse conforme (lecture de `my-collection/stats`, cible `etiquettes`). */
  lireEtiquettes?: (json: unknown) => Array<{ id: string; nom: string; nbCartes: number }> | null
  /** Résumé d'une carte lu dans une réponse conforme (`GET /rest/v1/cards?select=summary`, cible `resume`) ; `''` : carte sans résumé. */
  lireResume?: (json: unknown) => string | null
  /** `{ entete: 'session' }` si la requête exige le jeton de session (ajouté par `reseau.ts`), sinon `null`. */
  auth: { entete: string } | null
  /**
   * Hôte visé : `rest` (défaut : projet Supabase du site, jeton et clé publique) ou `site` (origine de
   * l’onglet, cookies du navigateur, aucun en-tête d’authentification, aucun jeton lu).
   */
  hote?: 'rest' | 'site'
  /** `true` si la requête n’a volontairement pas de corps (le corps `null` n’est alors pas une invalidité). */
  sansCorps?: boolean
  validerReponse: (statut: number, json: unknown, action?: Action) => 'reussie' | 'hors-contrat'
}

export type TableContrat = Partial<Record<TypeAction, EntreeContrat>>

export const TABLE_CONTRAT: TableContrat = {
  ...ENTREES_LECTURE,
  ...ENTREES_ETIQUETTES,
  ...ENTREES_ENCHERE,
  ...ENTREES_DEFAUSSE,
  ...ENTREES_FAVORI,
}

export function typesDisponibles(table: TableContrat = TABLE_CONTRAT): TypesDisponibles {
  const types = (Object.keys(table) as TypeAction[]).filter((t) => table[t] !== undefined)
  return new Set(types)
}
