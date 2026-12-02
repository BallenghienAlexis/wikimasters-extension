// Lecture de fond des résumés du site (Alexis, 2026-12-02), exécutant testable : une carte à la fois, jamais bloquant.
// Chaque requête est un `GET /rest/v1/cards?select=summary&id=eq.<card_id>` émis par le content script (`reseau.ts` : jeton lu en
// mémoire dans ce seul module, jamais stocké ni journalisé), sous le verrou de requête partagé (une requête en vol, 0,2 s plus
// gigue entre deux débuts). Une carte n'est lue qu'une fois : le texte va dans son champ `resume` (`''` si le site n'en a pas) ;
// une marque durable (`resumesSite`) ne sert qu'à redemander, après 30 jours, un résumé absent ou trop court.
import type { Action, ResultatAction } from '../lib/actions';
import { REDEMANDE_APRES_ECHEC_MS, REDEMANDE_SANS_RESUME_MS, SEUIL_DESCRIPTION_COURTE, longueurResume, type CarteAResumer, type MarquesResumes } from '../lib/resumesSite';

/** Pause après un 401 ou un 429 (comme toute lecture de l'extension). */
export const PAUSE_RESUMES_MS = 30 * 60_000;
/** Pause après une absence de jeton ou une erreur répétée : la lecture reprend plus tard, sans bruit. */
export const PAUSE_RESUMES_COURTE_MS = 10 * 60_000;
/** Échecs ordinaires de suite (réseau, réponse illisible) avant d'arrêter la passe. */
export const MAX_ECHECS_RESUMES = 3;
/** Les résumés lus sont écrits dans la collection par paquets (une seule écriture pour tout un paquet). */
export const TAILLE_PAQUET_RESUMES = 10;
/**
 * Cartes lues au plus par passe : la lecture rend ensuite la main jusqu'au contrôle suivant (60 s), comme l'étape Prix
 * (100 prix par passage) ; elle ne garde jamais l'accès au site d'un seul tenant.
 */
export const MAX_RESUMES_PAR_PASSE = 100;

export interface DependancesResumes {
  transport: (ordre: Action) => Promise<ResultatAction>;
  /** Exécute une requête sous le verrou partagé (une seule en vol, 0,2 s plus gigue depuis la précédente). */
  avecVerrou: <T>(requete: () => Promise<T>) => Promise<T>;
  now: () => number;
  /** Vrai tant que rien n'empêche de lire (aucun lot, aucune synchro, démarrage fini, un seul onglet WikiMasters, hors pause du site). */
  peutLire: () => Promise<boolean>;
  /** Marques de lecture : lues au départ, réécrites après chaque paquet. */
  chargerMarques: () => Promise<MarquesResumes>;
  enregistrerMarques: (marques: MarquesResumes) => Promise<void>;
  /** Écrit un paquet de résumés dans le champ `resume` des cartes (relecture de la collection à jour, le plus long gardé). */
  appliquer: (resumes: Record<string, string>) => Promise<void>;
  arretDemande?: () => boolean;
  /** Progression annoncée à l'interface (restantes). */
  progression?: (restantes: number) => void;
}

export type IssueResumes =
  | { issue: 'terminee'; lues: number }
  /** `pauseSite` : refus du site (401, 429, 403), à partager avec les autres pages de gestion (30 min pour un 403 suspendu ici). */
  | { issue: 'interrompue'; lues: number; reprendreApres: number | null; cause: string; pauseSite: boolean };

/**
 * Lit les résumés de `cartes`, dans l'ordre. Arrêts : 401, 429 (pause de 30 min), 403 (suspendue jusqu'au rechargement,
 * `reprendreApres: null`, et 30 min pour les autres pages), absence de jeton, vérification anti-bot (jamais contournée), 3 échecs de suite, arrêt du joueur ou
 * condition `peutLire` perdue (une synchro ou un lot démarre : la lecture cède la place). Jamais d'erreur levée.
 */
export async function lireResumes(cartes: readonly CarteAResumer[], deps: DependancesResumes): Promise<IssueResumes> {
  const marques = { ...(await deps.chargerMarques().catch(() => ({}) as MarquesResumes)) };
  let paquet: Record<string, string> = {};
  let lues = 0;
  let echecs = 0;
  let restantes = cartes.length;
  deps.progression?.(restantes);
  const aLire = cartes.slice(0, MAX_RESUMES_PAR_PASSE);

  const vider = async (): Promise<void> => {
    // Écriture refusée : les cartes du paquet ne sont pas marquées, elles seront relues à la passe suivante.
    if (Object.keys(paquet).length > 0 && (await deps.appliquer(paquet).then(() => false).catch(() => true))) for (const id of Object.keys(paquet)) delete marques[id];
    paquet = {};
    await deps.enregistrerMarques(marques).catch(() => undefined);
  };
  const finir = async (cause: string, reprendreApres: number | null, pauseSite = false): Promise<IssueResumes> => {
    await vider();
    return { issue: 'interrompue', lues, reprendreApres, cause, pauseSite };
  };

  for (const carte of aLire) {
    if (deps.arretDemande?.() === true) return finir('arrêt demandé', deps.now() + PAUSE_RESUMES_COURTE_MS);
    if (!(await deps.peutLire().catch(() => false))) return finir('une autre opération a la main', deps.now() + PAUSE_RESUMES_COURTE_MS);

    let r: ResultatAction | null;
    try {
      r = await deps.avecVerrou(() => deps.transport({ type: 'lecture', idCarte: carte.id, cible: 'resume', idCarteSite: carte.idCarteSite }));
    } catch {
      r = null;
    }
    if (r !== null && r.classe === 'reussie' && r.resume !== undefined) {
      echecs = 0;
      // Marque seulement l'absence de résumé utile (redemandé après 30 jours) ; un résumé long se reconnaît à la carte.
      if (longueurResume(r.resume) < SEUIL_DESCRIPTION_COURTE) marques[carte.id] = deps.now();
      else delete marques[carte.id];
      // Même vide, le résultat est écrit (`resume: ''`) : la carte est notée « lue », condition d'une défausse « sans thème ».
      paquet[carte.id] = r.resume;
      if (r.resume.trim() !== '') lues++;
      restantes--;
      deps.progression?.(restantes);
      if (Object.keys(paquet).length >= TAILLE_PAQUET_RESUMES) await vider();
      continue;
    }
    // Arrêts : mêmes codes que toute lecture de l'extension ; l'anti-bot est signalé par `cause` et jamais contourné.
    const code = r?.codeHttp ?? null;
    if (code === 401 || code === 429) return finir(`le site a répondu ${code}`, deps.now() + PAUSE_RESUMES_MS, true);
    if (code === 403) return finir('le site a répondu 403', null, true);
    if (r !== null && r.classe === 'arret') return finir('session absente', deps.now() + PAUSE_RESUMES_COURTE_MS);
    echecs++;
    // Échec ordinaire : la carte est marquée pour être retentée le lendemain (une carte qui échoue à chaque fois ne bloque plus
    // la tête de liste). Une carte déjà lue garde un délai d'un jour aussi (marque datée comme une lecture d'il y a 29 jours).
    marques[carte.id] = carte.dejaLu === true ? Math.max(0, deps.now() - REDEMANDE_SANS_RESUME_MS + REDEMANDE_APRES_ECHEC_MS) : deps.now();
    if (echecs >= MAX_ECHECS_RESUMES) return finir('échecs de suite', deps.now() + PAUSE_RESUMES_COURTE_MS);
  }
  await vider();
  return { issue: 'terminee', lues };
}
