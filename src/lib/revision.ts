/**
 * Revérification d’une action juste avant sa requête, et application locale de son résultat.
 *
 * Logique pure, sans `chrome.*`. L’aperçu est figé (H24) : la revérification rattrape
 * les modifications faites ensuite, et l’état local ne bouge qu’après un succès.
 */
import { CODES_CARTE_INDISPONIBLE, type Action, type Registre, type ResultatAction } from './actions'
import {
  aEditionLocale,
  estFavoriVerrouille,
  retirerCarte,
  retirerIdSite,
  type Collection,
} from './collection'
import { estAGarder, estACLasser, exemplairesAttendus, type Config } from './lot'
import { epuiseeDeThemes } from './themes'
import { plafondDefausse } from './tri'
import { enregistrerEtiquette, poserCouple, purgerCarte, purgerExemplaire, retirerCouple, supprimerEtiquetteDuRegistre } from './registre'

/** Résultat d’une action, avec l’identifiant d’étiquette renvoyé par une création réussie. */
export type ResultatApplicable = ResultatAction & { idEtiquette?: string }

export interface EtatLocal {
  collection: Collection
  registre: Registre
}

/**
 * Juge la cohérence de l’action avec l’état ACTUEL, et non le changement depuis l’aperçu :
 * une carte modifiée puis remise dans l’état d’origine reste « ok ».
 * « passee » si la carte n’existe plus, est devenue favori, a changé d’ami, ou si l’exemplaire visé n’est plus dans son `idsSite`.
 */
export function reverifierAction(
  action: Action,
  collection: Collection,
  registre: Registre,
  // Amis et limites du site : l’étiquette doit être attendue selon la même `Config` que le lot (H12).
  config: Config,
): 'ok' | 'passee' {
  // Suppression d’étiquette : hors carte, validée par la liste que le joueur a confirmée.
  if (action.type === 'lecture' || action.type === 'suppression-etiquette') return 'ok'
  const carte = collection.cartes.find((c) => c.id === action.idCarte)
  if (!carte) return 'passee'

  switch (action.type) {
    // Enchère et défausse viennent de la sélection manuelle du joueur : revérifiées avant l’envoi.
    case 'enchere': {
      if (estFavoriVerrouille(carte) || (estACLasser(carte) && !epuiseeDeThemes(carte)) || !carte.idsSite?.includes(action.idExemplaire)) return 'passee'
      const valeur = carte.valeurMarchande
      if (valeur === null || !(action.prix >= 1 && action.prix < valeur)) return 'passee'
      // Prix cible du joueur : il ne doit pas avoir changé depuis l’aperçu. Sans prix cible, le prix est relu avec la
      // tendance du marché juste avant l’envoi (`reseau.ts`) : l’estimation de l’aperçu n’a pas à rester identique.
      return carte.prixCible == null || carte.prixCible === action.prix ? 'ok' : 'passee'
    }
    case 'defausse': {
      if (estFavoriVerrouille(carte) || (estACLasser(carte) && !epuiseeDeThemes(carte)) || carte.quantite < 1 || !carte.idsSite?.includes(action.idExemplaire)) return 'passee'
      if (carte.valeurMarchande === null) return (config.sansPrix ?? []).includes(carte.id) ? 'ok' : 'passee'
      return typeof carte.valeurMarchande === 'number' && carte.valeurMarchande <= plafondDefausse({ plafondDefausse: config.plafondDefausse }) ? 'ok' : 'passee'
    }
    case 'favori': {
      if (!carte.idsSite?.includes(action.idExemplaire)) return 'passee'
      // Choix manuel (valeur explicite) : le choix du joueur doit être toujours le même et le site doit différer.
      if (action.valeur !== undefined) {
        if (carte.choixFavori !== action.valeur) return 'passee'
        // Décocher touche tous les exemplaires (on ne sait pas lequel porte l’étoile) : le premier succès met `favori` à false.
        return action.valeur ? (carte.favori ? 'passee' : 'ok') : 'ok'
      }
      // Règle des thèmes gardés : jamais si le joueur a choisi à la main, ni déjà favorite, ni à classer ; le thème gardé doit toujours correspondre.
      if ((carte.choixFavori ?? null) !== null || carte.favori || estACLasser(carte)) return 'passee'
      return estAGarder(carte, config.mesThemes) ? 'ok' : 'passee'
    }
    case 'creation-etiquette':
      if ((config.modeEtiquettes ?? 'poser') !== 'poser') return 'passee'
      return exemplairesAttendus(carte, config).some((e) => e.etiquettes.includes(action.nomEtiquette)) ? 'ok' : 'passee'
    case 'pose-etiquette': {
      if ((config.modeEtiquettes ?? 'poser') !== 'poser') return 'passee'
      const attendu = exemplairesAttendus(carte, config).find((e) => e.idExemplaire === action.idExemplaire)
      return attendu?.etiquettes.includes(action.nomEtiquette) ? 'ok' : 'passee'
    }
    case 'retrait-etiquette': {
      // Carte sans thème fiable : aucune étiquette attendue, donc `#À classer` posée avant doit être retirée
      // (Alexis, 2026-11-15) ; seule une étiquette encore attendue, ou un exemplaire inconnu, passe l’action.
      if (!carte.idsSite?.includes(action.idExemplaire)) return 'passee'
      const attendu = exemplairesAttendus(carte, config).find((e) => e.idExemplaire === action.idExemplaire)
      // Retrait de toutes les étiquettes (Alexis, 2026-11-17) : seul le registre compte, même pour une étiquette encore attendue.
      if (config.modeEtiquettes !== 'retirer-tout' && attendu?.etiquettes.includes(action.nomEtiquette)) return 'passee'
      const pose = registre.couples.some((c) => c.ex === action.idExemplaire && c.nom === action.nomEtiquette)
      return pose ? 'ok' : 'passee'
    }
  }
}

/** Applique un résultat. Hors succès, ou si rien ne change, les mêmes références sont rendues. */
export function appliquerResultat(
  collection: Collection,
  registre: Registre,
  action: Action,
  resultat: ResultatApplicable,
): EtatLocal {
  // Une enchère refusée (403) ne prouve pas que l’exemplaire a disparu (Alexis, 2026-11-15 : refus alors que les cartes sont
  // bien dans sa collection) : rien n’est retiré en local, la synchro relit l’état réel.
  if (resultat.classe === 'echec' && resultat.codeHttp !== null && CODES_CARTE_INDISPONIBLE.includes(resultat.codeHttp) && action.type !== 'enchere') {
    return appliquerIndisponible(collection, registre, action)
  }
  if (resultat.classe !== 'reussie') return { collection, registre }
  const carte = collection.cartes.find((c) => c.id === action.idCarte)

  switch (action.type) {
    case 'lecture':
      return { collection, registre }
    case 'suppression-etiquette':
      return { collection, registre: supprimerEtiquetteDuRegistre(registre, action.nomEtiquette) }
    case 'enchere':
      return { collection, registre }
    case 'favori':
      if (!carte) return { collection, registre }
      return {
        collection: { ...collection, cartes: collection.cartes.map((c) => (c.id === carte.id ? { ...c, favori: action.valeur !== false } : c)) },
        registre,
      }
    case 'defausse': {
      if (!carte) return { collection, registre }
      const quantite = Math.max(0, carte.quantite - 1)
      if (quantite === 0) {
        return {
          collection: retirerCarte(collection, carte.id),
          registre: purgerCarte(registre, [...(carte.idsSite ?? []), action.idExemplaire]),
        }
      }
      const sansId = retirerIdSite(collection, carte.id, action.idExemplaire)
      return {
        collection: {
          ...sansId,
          cartes: sansId.cartes.map((c) => (c.id === carte.id ? { ...c, quantite } : c)),
        },
        registre: purgerExemplaire(registre, action.idExemplaire),
      }
    }
    case 'creation-etiquette': {
      if (!resultat.idEtiquette) return { collection, registre }
      return { collection, registre: enregistrerEtiquette(registre, action.nomEtiquette, resultat.idEtiquette) }
    }
    case 'pose-etiquette':
      return { collection, registre: poserCouple(registre, action.idExemplaire, action.nomEtiquette) }
    case 'retrait-etiquette':
      return { collection, registre: retirerCouple(registre, action.idExemplaire, action.nomEtiquette) }
  }
}

/**
 * Le site a refusé (403, 404) une action sur un exemplaire : il n’est plus dans la collection (vendu, défaussé,
 * échangé ou aux enchères). On le retire du local comme une défausse réussie : identifiant d’exemplaire oublié,
 * quantité diminuée ; le registre d’étiquettes n’est jamais touché ; à zéro, la carte disparaît si elle n’a aucune édition locale, sinon elle
 * est gardée mais déliée du site (`idsSite` nul). Actions sans exemplaire : rien.
 */
export function appliquerIndisponible(collection: Collection, registre: Registre, action: Action): EtatLocal {
  if (action.type !== 'pose-etiquette' && action.type !== 'retrait-etiquette' && action.type !== 'enchere' && action.type !== 'defausse' && action.type !== 'favori') {
    return { collection, registre }
  }
  const carte = collection.cartes.find((c) => c.id === action.idCarte)
  if (!carte || !carte.idsSite?.includes(action.idExemplaire)) return { collection, registre }
  // Le registre n’est jamais vidé sur un simple refus : un faux positif (session refusée) ferait perdre la trace des
  // étiquettes posées, seules retirables. Un couple périmé est inoffensif (un retrait sur un identifiant périmé répond 204).
  const sansId = retirerIdSite(collection, carte.id, action.idExemplaire)
  const quantite = Math.max(0, carte.quantite - 1)
  if (quantite === 0 && !aEditionLocale(carte)) {
    return { collection: retirerCarte(sansId, carte.id), registre }
  }
  return {
    collection: {
      ...sansId,
      cartes: sansId.cartes.map((c) =>
        c.id === carte.id ? { ...c, quantite, ...(quantite === 0 ? { idsSite: null, etiquettesSite: [] } : {}) } : c,
      ),
    },
    registre,
  }
}
