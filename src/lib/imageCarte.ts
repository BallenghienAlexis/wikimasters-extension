// Adresse du visuel d'une carte (`card.image_url`) : validation stricte, sans chrome.* ni réseau.
import { HOTES_IMAGE, type RegleHoteImage } from '../config/images';

const MAX_URL_IMAGE = 500;
/** Paramètres d'une adresse signée ou personnelle : une telle adresse n'est jamais stockée. */
const PARAMETRE_SENSIBLE = /[?&](?:token|sig|signature|key|apikey|auth|access_token|expires|x-amz-[^=&]*)=/i;

interface Analyse {
  url: URL;
  regle: RegleHoteImage | undefined;
}

function analyser(brut: unknown, regles: readonly RegleHoteImage[]): Analyse | null {
  if (typeof brut !== 'string' || brut.length === 0 || brut.length > MAX_URL_IMAGE || !URL.canParse(brut)) return null;
  const url = new URL(brut);
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '') return null;
  return { url, regle: regles.find((r) => r.hote === url.hostname) };
}

/**
 * Adresse de visuel acceptée : https, hôte de la liste fermée (`HOTES_IMAGE`), chemin autorisé (jamais `/api/` du site),
 * sans identifiants, port ni paramètre de signature. Tout le reste vaut « pas d'image ».
 */
export function adresseImage(brut: unknown, regles: readonly RegleHoteImage[] = HOTES_IMAGE): string | null {
  const a = analyser(brut, regles);
  if (!a?.regle || !a.regle.chemin.test(a.url.pathname) || PARAMETRE_SENSIBLE.test(a.url.search)) return null;
  return brut as string;
}

/** Hôte d'une adresse https bien formée mais refusée par la liste (pour le journal : le nom d'hôte seul, jamais le chemin). */
export function hoteImageRefuse(brut: unknown, regles: readonly RegleHoteImage[] = HOTES_IMAGE): string | null {
  const a = analyser(brut, regles);
  if (!a || adresseImage(brut, regles) !== null) return null;
  return a.url.hostname.slice(0, 100);
}

/** Vrai si l'image doit être demandée sans cookies (`crossOrigin="anonymous"`). */
export function imageAnonyme(adresse: string, regles: readonly RegleHoteImage[] = HOTES_IMAGE): boolean {
  if (!URL.canParse(adresse)) return true;
  return regles.find((r) => r.hote === new URL(adresse).hostname)?.anonyme ?? true;
}
