// Hôtes autorisés pour le visuel des cartes (`card.image_url` de `my-collection`, Alexis 2026-11-30).
// Liste fermée : une adresse hors de cette liste n'est ni stockée ni affichée (aucun hôte deviné).

export interface RegleHoteImage {
  /** Nom d'hôte exact (https, port par défaut). */
  hote: string;
  /** Chemins acceptés sur cet hôte. */
  chemin: RegExp;
  /**
   * Vrai : l'image est demandée sans cookies (`crossOrigin="anonymous"`, comme `credentials: 'omit'` pour Wikipédia) ;
   * l'hôte doit répondre `Access-Control-Allow-Origin`. Faux pour le site et son stockage : pas d'en-tête `Origin`
   * de l'extension (empreinte évitée), le navigateur traite la requête comme une image ordinaire.
   */
  anonyme: boolean;
}

/** Chemin du site hors API (casse ignorée : `/API/` est refusé aussi). */
const HORS_API = /^\/(?!api(?:\/|$))/i;

/**
 * Hôtes autorisés (décision d’Alexis du 2026-11-30, carte « Site, son stockage et Wikimedia ») : le site et son stockage
 * public, qui connaissent déjà la collection, et les images de Wikimédia, demandées sans cookies. Toute modification
 * de cette liste se reporte dans la directive `img-src` de `public/manifest.json` (test `image-carte.test.ts`).
 */
export const HOTES_IMAGE: readonly RegleHoteImage[] = [
  { hote: 'www.wiki-masters.com', chemin: HORS_API, anonyme: false },
  { hote: 'wiki-masters.com', chemin: HORS_API, anonyme: false },
  { hote: 'cyrxjeppjqsxxjayfrur.supabase.co', chemin: /^\/storage\/v1\/object\/public\//, anonyme: false },
  { hote: 'upload.wikimedia.org', chemin: /^\/wikipedia\//, anonyme: true },
];
