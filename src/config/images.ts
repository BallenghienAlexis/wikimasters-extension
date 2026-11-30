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

/** Hôtes du site et de son stockage public : ils connaissent déjà la collection. Jamais une route `/api/`. */
export const HOTES_IMAGE: readonly RegleHoteImage[] = [
  { hote: 'www.wiki-masters.com', chemin: /^\/(?!api(?:\/|$))/, anonyme: false },
  { hote: 'wiki-masters.com', chemin: /^\/(?!api(?:\/|$))/, anonyme: false },
  { hote: 'cyrxjeppjqsxxjayfrur.supabase.co', chemin: /^\/storage\/v1\/object\/public\//, anonyme: false },
];
