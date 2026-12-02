// Résumés des cartes lus sur le site (Alexis, 2026-12-02 : `GET /rest/v1/cards?select=summary&id=eq.<card_id>`).
// Logique pure, sans `chrome.*` ni réseau : choix des cartes à lire, mise en forme du texte, marques de lecture.
//
// Constat : la lecture de `my-collection` ne retient plus la description des cartes (lecture manuelle supprimée le 2026-11-14), si bien
// que `description` est vide pour les cartes lues par l'API. Le résumé du site est l'introduction de l'article (type Wikipédia),
// bien plus riche que le titre : il entre dans `description`, que lisent déjà les mots-clés, la lecture « par le sens »
// (`sens.ts`), l'export IA et la relance. Aucune règle de thème n'est changée.
import type { Carte } from './collection';

/** Longueur maximale gardée dans `description` (limite de la carte : 2 000). */
export const MAX_DESCRIPTION_RESUME = 1500;
/** Une description plus courte que ceci est considérée comme absente ou tronquée : le résumé est demandé. */
export const SEUIL_DESCRIPTION_COURTE = 80;
/** Une carte dont le site n'a renvoyé aucun résumé n'est pas redemandée avant ce délai. */
export const REDEMANDE_SANS_RESUME_MS = 30 * 24 * 3_600_000;
/** Nombre maximal de marques gardées (une par carte). */
export const MAX_MARQUES_RESUMES = 5000;

/** Marques de lecture : identifiant local de la carte → date de la lecture (le texte, lui, vit dans `description`). */
export type MarquesResumes = Record<string, number>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Validation d'une valeur stockée : toute entrée illisible est écartée, le reste est gardé (la marque se reconstruit). */
export function validerMarquesResumes(brut: unknown): MarquesResumes {
  if (typeof brut !== 'object' || brut === null || Array.isArray(brut)) return {};
  const marques: MarquesResumes = {};
  for (const [id, date] of Object.entries(brut)) {
    if (Object.keys(marques).length >= MAX_MARQUES_RESUMES) break;
    if (id.length > 300 || typeof date !== 'number' || !Number.isSafeInteger(date) || date < 0) continue;
    marques[id] = date;
  }
  return marques;
}

/**
 * Texte du résumé pour `description` : espaces et sauts de ligne réduits à un espace, coupé à la fin d'une phrase quand une
 * phrase finit après la moitié de la longueur permise, sinon à un mot. Rien d'autre n'est conservé (pas de balise).
 */
export function descriptionDepuisResume(resume: string): string {
  const net = resume.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  if (net.length <= MAX_DESCRIPTION_RESUME) return net;
  const coupe = net.slice(0, MAX_DESCRIPTION_RESUME);
  const fin = Math.max(coupe.lastIndexOf('. '), coupe.lastIndexOf('! '), coupe.lastIndexOf('? '));
  if (fin >= MAX_DESCRIPTION_RESUME / 2) return coupe.slice(0, fin + 1);
  const mot = coupe.lastIndexOf(' ');
  return `${(mot > 0 ? coupe.slice(0, mot) : coupe).trimEnd()}…`;
}

export interface CarteAResumer {
  id: string;
  titre: string;
  idCarteSite: string;
}

/**
 * Cartes dont le résumé reste à lire, **sans thème fiable d'abord** (puis les autres) : carte reliée au site (`card_id` connu),
 * description absente ou courte, pas de marque récente. Ordre stable. Une carte lue une fois n'est jamais relue tant que sa marque tient.
 */
export function cartesAResumer(
  cartes: readonly Carte[],
  idsCartesSite: Readonly<Record<string, string>>,
  marques: Readonly<MarquesResumes>,
  maintenant: number,
  sansTheme: (carte: Carte) => boolean,
): CarteAResumer[] {
  const prioritaires: CarteAResumer[] = [];
  const autres: CarteAResumer[] = [];
  for (const c of cartes) {
    const idCarteSite = idsCartesSite[c.id];
    if (idCarteSite === undefined || !UUID.test(idCarteSite)) continue;
    if (c.description.trim().length >= SEUIL_DESCRIPTION_COURTE) continue;
    const marque = marques[c.id];
    if (marque !== undefined && maintenant - marque < REDEMANDE_SANS_RESUME_MS) continue;
    (sansTheme(c) ? prioritaires : autres).push({ id: c.id, titre: c.titre, idCarteSite });
  }
  return [...prioritaires, ...autres];
}

/**
 * Applique des résumés lus (identifiant local → texte) à la collection : seule une description absente ou plus courte est remplacée
 * (une description plus complète n'est jamais écrasée). Rend la collection inchangée (même objet) s'il n'y a rien à changer.
 */
export function appliquerResumes<T extends { cartes: Carte[] }>(collection: T, resumes: Readonly<Record<string, string>>): T {
  let change = false;
  const cartes = collection.cartes.map((c) => {
    const texte = resumes[c.id];
    if (texte === undefined) return c;
    const nouvelle = descriptionDepuisResume(texte);
    if (nouvelle === '' || nouvelle.length <= c.description.trim().length) return c;
    change = true;
    return { ...c, description: nouvelle };
  });
  return change ? { ...collection, cartes } : collection;
}
