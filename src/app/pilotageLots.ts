import { plafondDefausse } from '../lib/tri';
import { trierEtiquettesSite } from '../lib/etiquettesPreexistantes';
import { CONFIG_PRIX } from '../config/prix';
import { CAUSE_VERIFICATION_HUMAINE, ID_CARTE_ETIQUETTES } from '../lib/actions';
import { ajusterLotAuSite, limiterEncheres } from '../lib/lot';
import { dureeEnchereSelonMode } from '../lib/affluence';
import { typesDisponibles } from '../lib/contrat';
import type { Action, CauseJournal, EtatExecutionV2, ErreurExecution, FamilleLot, Registre, ResultatAction } from '../lib/actions';
import type { Collection } from '../lib/collection';
import type { Journal } from '../lib/journal';
import { DUREE_BAIL_MS } from '../lib/ordonnanceur';
import { FRAICHEUR_SANS_PRIX_MS, idsSansPrixConfirme } from '../lib/selectionLot';
import { CODES_ARRET, INTERVALLE_MS, SUPPLEMENT_MAX_MS, creerFile, type ContexteErreur, type ContexteJournal, type File as FileLot, type SuiteExecution } from '../lib/file';
import { LIBELLES_THEMES } from '../lib/themes';
import { actionsReinitSite, planSite, type OptionsReinitSite } from '../lib/reinitialisation';
import { familleDe } from '../lib/familles';
import { creerCollecteur } from '../lib/durees';
import { ajouterIgnoree } from '../lib/ignorees';
import { LIBELLE_VERIFICATION_HUMAINE, completerEntree, ouvrirEntree, ouvrirEntreePassee, passerEntree } from '../lib/journal';
import { PAUSE_LOTS_MS, RAISON_RESULTAT_INCONNU, calculerPauseJusqua, raisonPause, resultatInconnu } from '../lib/reprise';
import { appliquerResultat, reverifierAction } from '../lib/revision';
import {
  ajouterDureesMesurees,
  chargerCollection,
  chargerBailSynchro,
  chargerExecution,
  chargerIgnorees,
  chargerJournal,
  chargerPreferences,
  chargerEtatSynchro,
  chargerRegistre,
  chargerEtiquettesSite,
  chargerEvenementsAffluence,
  chargerEncheres10Min,
  enregistrerEtiquettesSite,
  enregistrerCollection,
  enregistrerBailSynchro,
  enregistrerExecution,
  enregistrerIgnorees,
  enregistrerJournal,
  enregistrerRegistre,
  demarragePermet,
  enregistrerRelanceSynchro,
  FUSION_PC_RECENTE_MS,
  synchroPcAJour,
} from '../lib/stockage';
import { adopterEtiquettesImportees, realignerRegistreSurSite } from './adoptionEtiquettes';
import { avecIdEtiquette, enregistrerEtiquette, reconcilierAvecSite, refuserCouple } from '../lib/registre';
import { idEtiquetteApresEchec } from './soinPose';
import { creerExecutionReelle, horlogeReelle, type Execution } from './execution';
import type { CoupleRetrait } from './Journal';
import { AUCUNE_PLACE_ENCHERE, ECHEC_LECTURE_ENCHERES, SYNCHRO_EN_COURS, bilanVide, configDuLot, type Bilan } from './apercuLot';

// ───────────────────────── Exécution (câblage de la file, T-017) ─────────────────────────

/** Poses et retraits en vol en même temps. */
const CONCURRENCE_PAR_DEFAUT = 3;

/** Supplément aléatoire de 0 à `SUPPLEMENT_MAX_MS` ajouté à l’intervalle minimal (file et relecture des enchères). */
const supplementAleatoire = (): number => Math.floor(Math.random() * (SUPPLEMENT_MAX_MS + 1));

interface Pont {
  idLot: string;
  bilan: Bilan;
  deconnecte: boolean;
}

export interface ContexteExecution {
  execution: Execution;
  file: FileLot;
  pont: Pont;
  /** Écritures de l’état d’exécution, enchaînées pour garder l’ordre. */
  ecritures: Promise<void>;
}

const parametreDe = (a: Action): string | null =>
  a.type === 'enchere' ? String(a.prix) : a.type === 'lecture' || a.type === 'defausse' || a.type === 'favori' ? null : a.nomEtiquette;

let contexte: ContexteExecution | null = null;

const MESSAGE_ECRITURE_EXECUTION = 'L’état d’exécution n’a pas pu être enregistré : l’affichage peut être en retard après un rechargement.';
const ecouteursEchecEcriture = new Set<(message: string) => void>();

/** Notifie un échec d’écriture de l’état d’exécution (retouche T-307) ; renvoie le désabonnement. */
export function abonnerEchecEcriture(rappel: (message: string) => void): () => void {
  ecouteursEchecEcriture.add(rappel);
  return () => void ecouteursEchecEcriture.delete(rappel);
}

const titreDe = async (idCarte: string): Promise<string> =>
  (await chargerCollection()).cartes.find((c) => c.id === idCarte)?.titre ?? idCarte;

/** Entrée de journal complétée du rang, de la taille et de la famille du lot (objets simples ; `journal.ts` inchangé). */
const avecContexte = (journal: Journal, id: string, champs: ContexteJournal & { cause?: CauseJournal | null }): Journal =>
  journal.map((e) => (e.id === id ? { ...e, rang: champs.rang, total: champs.total, lot: champs.lot, cause: champs.cause ?? null } : e));

/** Erreur stockée : liste fermée de champs, jamais d’identifiant d’exemplaire (SC-007). */
async function construireErreur(c: ContexteErreur, maintenant: number): Promise<ErreurExecution> {
  return {
    type: c.action.type,
    parametre: parametreDe(c.action),
    idCarte: c.action.idCarte,
    titre: await titreDe(c.action.idCarte),
    famille: c.famille,
    indexLot: c.indexLot,
    nbLots: c.nbLots,
    rang: c.rang,
    totalLot: c.totalLot,
    codeHttp: c.codeHttp,
    cause: c.cause,
    le: maintenant,
    reussies: c.reussies,
    autresEchecsEnVol: c.autresEchecsEnVol,
  };
}

// Reprise : les restantes ne vivent qu'en mémoire (SC-017) ; après un rechargement, plus de reprise possible.
let restantesMem: Action[] = [];
let suiteMem: SuiteExecution | null = null;
let idLotMem = '';
const collecteurDurees = creerCollecteur(ajouterDureesMesurees);
/** « Arrêter tout » demandé pendant l'exécution : les restantes sont abandonnées à la fin. */
let abandon = false;

/**
 * Contexte unique pour toute la durée de vie de la page : une seule file, une seule exécution
 * (la file garde sa mémoire de cadence). Créé au premier besoin : dans l’effet de montage du
 * composant ou au lancement d’un lot, jamais pendant le rendu.
 */
export function contexteExecution(): ContexteExecution {
  if (contexte) return contexte;
  const execution = creerExecutionReelle();
  const pont: Pont = { idLot: '', bilan: bilanVide(), deconnecte: false };
  const file = creerFile({
    horloge: horlogeReelle,
    // Durée réelle par action réussie : estimation de temps des aperçus et du bandeau (aucune requête).
    mesurer: (ms) => collecteurDurees.noter('ecriture', ms),
    // Délai variable entre les requêtes (décision d’Alexis du 2026-11-11), en plus de la seconde minimale.
    delaiSupplementaire: supplementAleatoire,
    // Poses et retraits d’étiquettes en parallèle, par défaut (Alexis, 2026-11-12).
    concurrence: CONCURRENCE_PAR_DEFAUT,
    transport: async (ordre) => {
      if (ordre.type !== 'pose-etiquette' && ordre.type !== 'retrait-etiquette') return execution.transport(ordre);
      // L’identifiant d’étiquette du site vient du registre, au moment d’envoyer (la création précède la pose).
      const complete = avecIdEtiquette(ordre, await chargerRegistre());
      // Étiquette sans identifiant connu (déjà sur le site mais invisible dans sa liste) : pose passée, pas une erreur du lot.
      if (complete === null) return ordre.type === 'pose-etiquette' ? { classe: 'passee', codeHttp: null, cause: 'étiquette du site sans identifiant connu' } : { classe: 'echec', codeHttp: null, cause: 'action non disponible' };
      const premier = await execution.transport(complete);
      if (ordre.type !== 'pose-etiquette' || premier.classe !== 'echec' || premier.cause === CAUSE_VERIFICATION_HUMAINE) return premier;
      if (premier.codeHttp === null || [401, 403, 429].includes(premier.codeHttp)) return premier;
      // L'étiquette n'existe peut-être plus sur le site : relecture de la liste, recréation si besoin, un seul nouvel essai.
      const idNeuf = await idEtiquetteApresEchec(ordre.nomEtiquette, complete.idEtiquette, {
        lireListe: async () => {
          const r = await execution.transport({ type: 'lecture', idCarte: ID_CARTE_ETIQUETTES, cible: 'etiquettes' });
          if (r.classe !== 'reussie' || !r.etiquettes) return null;
          return completerAvecTagsDuCompte(r.etiquettes);
        },
        creer: async (nom) => {
          const r = await execution.transport({ type: 'creation-etiquette', idCarte: ordre.idCarte, nomEtiquette: nom });
          return r.classe === 'reussie' && r.idEtiquette ? r.idEtiquette : null;
        },
        chargerRegistre,
        noter: async (nom, id) => enregistrerRegistre(enregistrerEtiquette(await chargerRegistre(), nom, id)),
        attendre: () => horlogeReelle.attendreJusqua(horlogeReelle.now() + INTERVALLE_MS + supplementAleatoire()),
      }).catch(() => null);
      if (idNeuf === null) return premier;
      await horlogeReelle.attendreJusqua(horlogeReelle.now() + INTERVALLE_MS + supplementAleatoire());
      return execution.transport({ ...ordre, idEtiquette: idNeuf });
    },
    reverifier: async (action) => {
      const [collection, registre, preferences, etatSynchro] = await Promise.all([chargerCollection(), chargerRegistre(), chargerPreferences(), chargerEtatSynchro().catch(() => null)]);
      const sansPrix = idsSansPrixConfirme(collection.cartes, etatSynchro?.prix ?? {}, Date.now(), FRAICHEUR_SANS_PRIX_MS, plafondDefausse(preferences));
      return reverifierAction(action, collection, registre, configDuLot(preferences, null, null, sansPrix));
    },
    appliquer: async (action, resultat) => {
      const [collection, registre] = await Promise.all([chargerCollection(), chargerRegistre()]);
      if (action.type === 'suppression-etiquette' && resultat.classe === 'reussie') {
        // L’étiquette n’existe plus sur le site : on la retire aussi de la liste lue.
        const liste = await chargerEtiquettesSite();
        if (liste !== null) await enregistrerEtiquettesSite(liste.filter((e) => e.id !== action.idEtiquette));
      }
      let suivant = appliquerResultat(collection, registre, action, resultat);
      // Retrait voulu par le joueur (bouton « Retirer ») et réussi : l’étiquette ne sera pas reposée par la synchro.
      if (action.type === 'retrait-etiquette' && retraitsManuels.delete(`${action.idExemplaire}\u0000${action.nomEtiquette}`) && resultat.classe === 'reussie') {
        suivant = { ...suivant, registre: refuserCouple(suivant.registre, action.idExemplaire, action.nomEtiquette) };
      }
      if (suivant.collection !== collection) await enregistrerCollection(suivant.collection);
      if (suivant.registre !== registre) await enregistrerRegistre(suivant.registre);
    },
    journal: {
      ouvrir: async (action, champs) => {
        const titre = await titreDe(action.idCarte);
        const { journal, id } = ouvrirEntree(
          await chargerJournal(),
          { idCarte: action.idCarte, titre, type: action.type, parametre: parametreDe(action), idLot: pont.idLot },
          () => new Date(),
        );
        await enregistrerJournal(champs ? avecContexte(journal, id, champs) : journal);
        return id;
      },
      completer: async (id, resultat: ResultatAction) => {
        if (resultat.classe === 'reussie') pont.bilan.reussies++;
        else pont.bilan.erreurs++;
        pont.bilan.dernierCode = resultat.codeHttp;
        pont.bilan.dernierInconnu = resultat.classe === 'inconnu';
        await enregistrerJournal(completerEntree(await chargerJournal(), id, resultat));
      },
      passer: async (id, information) => {
        pont.bilan.passees++;
        await enregistrerJournal(passerEntree(await chargerJournal(), id, information));
      },
    },
  });
  // Chaque changement d’état est écrit : une exécution « en cours » orpheline sera close à la réouverture.
  const ctx: ContexteExecution = { execution, file, pont, ecritures: Promise.resolve() };
  // L'état stocké est une v2 : lots, pause de 30 min (heure murale) et contexte d'erreur ; les restantes n'y sont jamais.
  file.abonner((e) => {
    const maintenant = Date.now();
    ctx.ecritures = ctx.ecritures
      .then(async () => {
        const arretee = e.etat === 'arretee';
        await enregistrerExecution({
          version: 2,
          idLot: e.idLot,
          etat: e.etat,
          traitees: e.traitees,
          total: e.total,
          lots: e.lots,
          pauseJusqua: arretee && e.raison !== null ? calculerPauseJusqua({ raison: e.raison, codeHttp: e.erreur?.codeHttp ?? null, seuilRefus: e.erreur?.seuilRefus === true }, maintenant) : null,
          erreur: arretee && e.erreur !== null ? await construireErreur(e.erreur, maintenant) : null,
        });
        // Trop de refus par carte (exemplaires vendus, défaussés ou mis en vente depuis la dernière lecture, par exemple sur l'autre PC) :
        // la synchro du site est relancée tout de suite (« Forcer la synchro », une par minute au plus, onglet WikiMasters ouvert),
        // pour que le lot suivant parte d'une collection à jour au lieu de retomber sur les mêmes refus.
        if (arretee && e.erreur?.seuilRefus === true) await enregistrerRelanceSynchro(Date.now()).catch(() => undefined);
      })
      .catch(() => {
        for (const rappel of ecouteursEchecEcriture) rappel(MESSAGE_ECRITURE_EXECUTION);
      });
  });
  execution.ecouter();
  void execution.signaler().catch(() => {});
  contexte = ctx;
  return ctx;
}

/**
 * Un seul point de passage pour tout lancement (nouveau lot, suppression d'étiquettes, reprise) : relit `pauseJusqua`
 * dans l'état stocké (donc valable pour tous les onglets) et refuse pendant les 30 minutes de pause (H11, SC-016).
 */
async function lireEtatStocke(): Promise<EtatExecutionV2 | null> {
  try {
    return await chargerExecution();
  } catch {
    // Impossible de savoir si une pause est en cours : rien ne part (la pause de 30 min ne se contourne pas).
    throw new Error('L’état de l’exécution est illisible : impossible de vérifier la pause de 30 minutes, rien n’est lancé.');
  }
}

async function verifierPause(): Promise<void> {
  const stocke = await lireEtatStocke();
  const raison = raisonPause(Math.max(stocke?.pauseJusqua ?? 0, pauseLecture) || null, Date.now());
  if (raison !== null) throw new Error(raison);
}

/** Fin de la pause de 30 min posée par un 401 ou un 429 sur la relecture des enchères (mémoire de la page seulement). */
let pauseLecture = 0;

interface Lancement {
  actions: readonly Action[];
  idLot: string;
  /** Présente pour une reprise : même exécution, identifiant et compteurs conservés. */
  suite?: SuiteExecution;
}

/**
 * Lance (ou reprend) une exécution sous le verrou unique et le bail de la synchro. `preparer` s'exécute une fois ces
 * conditions réunies : si elles manquent, rien n'a été modifié (ni restantes, ni journal).
 */
async function lancerAvec(preparer: () => Promise<Lancement>): Promise<void> {
  if (lotEnCours) throw new Error('Une exécution est déjà en cours.');
  lotEnCours = true;
  try {
    await verifierPause();
    await sousBail(
      { lire: chargerBailSynchro, ecrire: enregistrerBailSynchro, maintenant: () => Date.now() },
      async () => executerLot(contexteExecution(), preparer),
    );
  } finally {
    lotEnCours = false;
  }
}

/**
 * Lance un lot sous le verrou unique ; l'exécution s'arrête si l'onglet WikiMasters se ferme. Refusé pendant la pause de
 * 30 minutes (message « Reprise possible à HH:MM »). Résout à la fin de l'exécution (terminée, arrêtée ou en erreur).
 */
export async function lancerLot(actions: readonly Action[], idLot: string): Promise<void> {
  // Les PC d'abord (Alexis, 2026-11-25) : un lot lancé sur des données que l'autre PC a déjà changées (cartes vendues ou défaussées)
  // retombe sur des refus par carte. Synchro configurée mais autres PC non lus depuis 3 min : le lot ne part pas.
  if (!(await demarragePermet('pret').catch(() => true))) {
    throw new Error('Démarrage obligatoire non terminé : valide d’abord la fenêtre de synchro entre PC (Drive, puis site, puis sauvegarde).');
  }
  if (!(await synchroPcAJour(Date.now(), FUSION_PC_RECENTE_MS).catch(() => true))) {
    throw new Error('Synchro entre PC en retard : les autres PC n’ont pas été lus depuis plus de 3 min. Autorise le dossier dans Réglages › Synchro entre PC (un clic), attends la fusion, puis relance le lot.');
  }
  return lancerAvec(async () => ({ actions: await avecDureeEnchere(await limiterAuxPlacesLibres(await alignerSurLesEtiquettesDuSite(actions), idLot)), idLot }));
}

/** Une entrée « Passée » par enchère écartée (20 au plus), pour que le joueur voie pourquoi elle n'est pas partie. */
async function noterEncheresEcartees(retirees: readonly Action[], ventes: { enCours: number; max: number }, idLot: string): Promise<void> {
  const information = `Aucune place d’enchère libre : ${ventes.enCours} en cours sur ${Math.min(ventes.max, CONFIG_PRIX.maxVentesSimultanees)} (relu juste avant le lot).`;
  let journal = await chargerJournal();
  for (const a of retirees.slice(0, 20)) {
    journal = ouvrirEntreePassee(journal, { idCarte: a.idCarte, titre: await titreDe(a.idCarte), type: a.type, parametre: parametreDe(a), idLot }, information, () => new Date());
  }
  await enregistrerJournal(journal);
}

/** Arrêt d'une lecture préalable (401, 429, 403) : même traitement que pour une écriture, le lot ne part pas. */
function refuserSiArret(r: ResultatAction, libelleRefus: string = ECHEC_LECTURE_ENCHERES): void {
  if (r.classe === 'reussie' || r.codeHttp === null || !CODES_ARRET.includes(r.codeHttp)) return;
  if (calculerPauseJusqua({ raison: 'code-http', codeHttp: r.codeHttp }, Date.now()) !== null) pauseLecture = Date.now() + PAUSE_LOTS_MS;
  throw new Error(r.cause === CAUSE_VERIFICATION_HUMAINE ? LIBELLE_VERIFICATION_HUMAINE : `${libelleRefus} (réponse ${r.codeHttp}).`);
}

/**
 * Complète la liste de `my-collection/stats` par les étiquettes que le site ne y liste pas (aucune carte ne les porte) :
 * lecture seule de `GET /rest/v1/tags` (Alexis, 2026-11-24), même cadence. Lecture impossible : la liste est rendue telle quelle.
 */
async function completerAvecTagsDuCompte<T extends { id: string; nom: string; nbCartes: number }>(liste: T[]): Promise<Array<{ id: string; nom: string; nbCartes: number }>> {
  await horlogeReelle.attendreJusqua(horlogeReelle.now() + INTERVALLE_MS + supplementAleatoire());
  const r = await contexteExecution().execution.transport({ type: 'lecture', idCarte: ID_CARTE_ETIQUETTES, cible: 'tags' }).catch(() => null);
  if (r === null || r.classe !== 'reussie' || !r.etiquettes) return liste;
  const ids = new Set(liste.map((e) => e.id));
  return [...liste, ...r.etiquettes.filter((e) => !ids.has(e.id))];
}

const ECHEC_LECTURE_ETIQUETTES = 'Le site a refusé la lecture de tes étiquettes';

/**
 * Avant un lot qui touche aux étiquettes (Alexis, 2026-11-23 : des thèmes supprimés par erreur sur le site) : relit la liste
 * des étiquettes du compte (`GET /api/my-collection/stats`, route déjà lue par la synchro, une requête, mêmes cadence,
 * gigue et arrêts), aligne le registre dessus puis ajuste le lot : une étiquette disparue est recréée (création en tête)
 * et reposée sur les exemplaires qui la portaient, sans jamais « À classer » ni « Autres ». Lecture impossible (réseau,
 * réponse sans liste complète) : le lot part tel quel, sans réconciliation (le site refuserait alors une pose sur une
 * étiquette disparue, comme avant).
 */
async function alignerSurLesEtiquettesDuSite(actions: readonly Action[]): Promise<readonly Action[]> {
  if (!actions.some((a) => a.type === 'creation-etiquette' || a.type === 'pose-etiquette' || a.type === 'retrait-etiquette')) return actions;
  let lue: Array<{ id: string; nom: string; nbCartes: number }> | undefined;
  try {
    const r = await contexteExecution().execution.transport({ type: 'lecture', idCarte: ID_CARTE_ETIQUETTES, cible: 'etiquettes' });
    refuserSiArret(r, ECHEC_LECTURE_ETIQUETTES);
    if (r.classe === 'reussie') lue = r.etiquettes;
  } catch (e) {
    if (e instanceof Error && (e.message === LIBELLE_VERIFICATION_HUMAINE || e.message.startsWith(ECHEC_LECTURE_ETIQUETTES))) throw e;
  }
  // Même cadence que la file : 0,2 s au minimum plus la gigue avant la requête suivante.
  await horlogeReelle.attendreJusqua(horlogeReelle.now() + INTERVALLE_MS + supplementAleatoire());
  // Seule une liste relue avec succès juste avant le lot sert à réconcilier : la liste de la synchro peut être plus ancienne
  // que le registre (étiquettes créées depuis) et ferait recréer des doublons. Sans lecture fiable, le lot part tel quel.
  if (lue === undefined) return actions;
  const [registre, collection, preferences] = await Promise.all([chargerRegistre(), chargerCollection(), chargerPreferences()]);
  // Une liste vide alors que le registre connaît des étiquettes n'est pas mémorisée (réponse allégée possible du site).
  // Erreur d'écriture ignorée volontairement : simple mémoire d'affichage, le lot continue.
  if (lue.length > 0 || Object.keys(registre.etiquettes).length === 0) await enregistrerEtiquettesSite(lue).catch(() => undefined);
  // Étiquettes citées par une sauvegarde importée : reprises si le site les confirme (pas de doublon créé, pas de pose refaite).
  // Étiquettes sans carte (invisibles dans `stats`) : lues à part, pour ne pas recréer ce qui existe (409, Alexis, 2026-11-24).
  const complete = await completerAvecTagsDuCompte(lue);
  await adopterEtiquettesImportees(complete).catch(() => null);
  // Ce que le site porte déjà (liste relue à l'instant) entre au registre : ni création ni pose en double (Alexis, 2026-11-24).
  await realignerRegistreSurSite(complete).catch(() => null);
  const registreAJour = await chargerRegistre().catch(() => registre);
  const reconciliation = reconcilierAvecSite(registreAJour, complete);
  if (reconciliation.registre !== registreAJour) await enregistrerRegistre(reconciliation.registre);
  return ajusterLotAuSite(actions, reconciliation.registre, reconciliation.perdus, collection, configDuLot(preferences), typesDisponibles());
}

/**
 * Durée de chaque enchère du lot selon l’affluence au moment du lancement (Alexis, 2026-11-24) : 1 h en heure forte, 3 h en
 * zone creuse (`CONFIG_AFFLUENCE`). Calcul local, sans requête ; le site accepte ces durées (10, 30, 60, 180, 360, 720 min).
 */
async function avecDureeEnchere(actions: readonly Action[]): Promise<readonly Action[]> {
  if (!actions.some((a) => a.type === 'enchere')) return actions;
  // Mode « enchères à 10 min » (Alexis, 2026-12-24) : coché, la durée est forcée à 10 min, sans étude d’affluence.
  const force10Min = await chargerEncheres10Min().catch(() => false);
  const duree = dureeEnchereSelonMode(force10Min, Date.now(), await chargerEvenementsAffluence().catch(() => []));
  return actions.map((a) => (a.type === 'enchere' ? { ...a, dureeMinutes: duree } : a));
}

/**
 * Avant un lot qui contient des enchères : relit `GET /api/marketplace/mine` (lecture déjà autorisée, une seule requête,
 * Alexis, 2026-11-15) et ne garde que les enchères qui tiennent dans les places libres. Lecture impossible : le lot part
 * tel quel, sur les places de la dernière synchro (le 409 du site reste le garde-fou).
 */
async function limiterAuxPlacesLibres(actions: readonly Action[], idLot: string): Promise<readonly Action[]> {
  if (!actions.some((a) => a.type === 'enchere')) return actions;
  let ventes: { enCours: number; max: number } | undefined;
  try {
    const r = await contexteExecution().execution.transport({ type: 'lecture', idCarte: ID_CARTE_ETIQUETTES });
    if (r.classe === 'reussie') ventes = r.ventes;
    else refuserSiArret(r);
  } catch (e) {
    if (e instanceof Error && (e.message === LIBELLE_VERIFICATION_HUMAINE || e.message.startsWith(ECHEC_LECTURE_ENCHERES))) throw e;
    return actions;
  }
  // Même cadence que la file : 0,2 s au minimum plus la gigue entre cette lecture et la première requête du lot.
  await horlogeReelle.attendreJusqua(horlogeReelle.now() + INTERVALLE_MS + supplementAleatoire());
  if (ventes === undefined) return actions;
  const { actions: gardees, ecartees, retirees } = limiterEncheres(actions, ventes, CONFIG_PRIX.maxVentesSimultanees);
  if (ecartees > 0 && gardees.length === 0) throw new Error(AUCUNE_PLACE_ENCHERE);
  if (ecartees > 0) {
    // Simple information : un journal illisible ne doit pas bloquer le lot.
    try { await noterEncheresEcartees(retirees, ventes, idLot); } catch { /* information perdue, le lot continue */ }
  }
  return gardees;
}

let lotEnCours = false;

export interface DependancesBail {
  lire: () => Promise<number | null>;
  ecrire: (expiration: number | null) => Promise<void>;
  maintenant: () => number;
}

/**
 * Exécute `f` en tenant le bail de la synchro automatique (une seule source de débit à la fois) : refus si le bail
 * est tenu, renouvellement tant que `f` tourne, libération dans tous les cas.
 */
export async function sousBail(deps: DependancesBail, f: () => Promise<void>): Promise<void> {
  const tenu = await deps.lire();
  if (tenu !== null && tenu > deps.maintenant()) throw new Error(SYNCHRO_EN_COURS);
  await deps.ecrire(deps.maintenant() + DUREE_BAIL_MS);
  // Le bail expire au bout de 2 min : il est renouvelé tant que le lot tourne.
  const renouvellement = setInterval(() => void deps.ecrire(deps.maintenant() + DUREE_BAIL_MS).catch(() => undefined), DUREE_BAIL_MS / 4);
  try {
    await f();
  } finally {
    clearInterval(renouvellement);
    await deps.ecrire(null).catch(() => undefined);
  }
}

async function executerLot(ctx: ContexteExecution, preparer: () => Promise<Lancement>): Promise<void> {
  await ctx.execution.demarrer(async (interruption) => {
    const { actions, idLot, suite } = await preparer();
    ctx.pont.idLot = idLot;
    if (suite === undefined) ctx.pont.bilan = bilanVide();
    ctx.pont.deconnecte = false;
    abandon = false;
    restantesMem = [];
    suiteMem = null;
    idLotMem = idLot;
    const arreter = (): void => {
      ctx.pont.deconnecte = true;
      ctx.file.arreter();
    };
    interruption.addEventListener('abort', arreter);
    try {
      const etat = await ctx.file.demarrer(actions, idLot, suite);
      restantesMem = abandon ? [] : etat.restantes;
      suiteMem = abandon ? null : { traitees: etat.traitees, total: etat.total, lots: etat.lots.map((l) => ({ ...l })), reussies: etat.reussies };
    } finally {
      interruption.removeEventListener('abort', arreter);
      await ctx.ecritures;
    }
  });
}

/** Libellés des étiquettes de thème du catalogue (thèmes appris compris, une fois chargés). */
export const libellesThemesConnus = (): ReadonlySet<string> => new Set(Object.values(LIBELLES_THEMES));

/**
 * Volet site de la réinitialisation globale : supprime les étiquettes du plan (RPC `delete_tag`), rien d'autre, jamais un
 * favori. Plan recalculé ici depuis la liste du site lue à la dernière synchro, donc relancer après une interruption ne
 * reprend que les étiquettes restantes. Même file, cadence, jitter et arrêts (401, 403, 429, 3 échecs) que les autres
 * écritures. `limite` borne un essai. À n'appeler qu'après la sauvegarde et la confirmation saisie par le joueur.
 */
export async function lancerReinitialisationSite(options: OptionsReinitSite, limite?: number): Promise<number> {
  await verifierPause();
  const [site, registre] = await Promise.all([chargerEtiquettesSite(), chargerRegistre()]);
  if (site === null) throw new Error('La liste des étiquettes du site n’est pas lue : lancez une synchronisation.');
  const actions = actionsReinitSite(planSite(site, libellesThemesConnus(), registre, options), limite);
  if (actions.length === 0) throw new Error('Aucune étiquette à supprimer.');
  await lancerLot(actions, nouvelIdLot('reinit'));
  return actions.length;
}

export const nouvelIdLot = (prefixe: string): string => `${prefixe}-${Date.now()}`;

/**
 * Lance la suppression des étiquettes que le joueur a validées une à une (RPC `delete_tag`). Même file, même cadence,
 * mêmes arrêts (401, 403, 429, 3 échecs) et même journal que les autres écritures ; à n’appeler qu'après confirmation.
 */
export async function lancerSuppressionEtiquettes(etiquettes: ReadonlyArray<{ id: string; nom: string }>): Promise<void> {
  // Pendant la pause de 30 minutes rien ne part, pas même la préparation de la suppression.
  await verifierPause();
  // Revérification juste avant l’envoi : seules restent les étiquettes encore connues du site et toujours préexistantes.
  const [site, registre, collection, preferences] = await Promise.all([chargerEtiquettesSite(), chargerRegistre(), chargerCollection(), chargerPreferences()]);
  if (site === null) throw new Error('La liste des étiquettes du site n’est pas lue : lancez une synchronisation.');
  const preexistantes = new Set(
    trierEtiquettesSite(site, collection.cartes, registre, configDuLot(preferences))
      .filter((e) => e.origine === 'preexistante')
      .map((e) => e.id),
  );
  const retenues = etiquettes.filter((e) => preexistantes.has(e.id));
  if (retenues.length === 0) throw new Error('Aucune des étiquettes choisies n’est encore supprimable (liste du site changée).');
  const actions: Action[] = retenues.map((e) => ({
    type: 'suppression-etiquette',
    idCarte: ID_CARTE_ETIQUETTES,
    nomEtiquette: e.nom,
    idEtiquette: e.id,
  }));
  return lancerLot(actions, nouvelIdLot('suppression'));
}

/** Retraits demandés par le joueur (exemplaire et nom), en mémoire : un succès les inscrit au registre comme refusés. */
const retraitsManuels = new Set<string>();

/** À appeler quand le joueur retire lui-même une étiquette (pas pour un retrait produit par un lot). */
export function marquerRetraitsManuels(actions: readonly Action[]): void {
  for (const a of actions) if (a.type === 'retrait-etiquette') retraitsManuels.add(`${a.idExemplaire}\u0000${a.nomEtiquette}`);
}

/** Annule la marque quand le lancement a été refusé (bail pris, pause) : le retrait n'a pas eu lieu. */
export function oublierRetraitsManuels(actions: readonly Action[]): void {
  for (const a of actions) if (a.type === 'retrait-etiquette') retraitsManuels.delete(`${a.idExemplaire}\u0000${a.nomEtiquette}`);
}

/** Actions de retrait pour un couple (carte, étiquette) encore posé au registre ; aucune si le retrait n’est pas disponible. */
export function actionsRetrait(couple: CoupleRetrait, collection: Collection, registre: Registre, retraitDisponible: boolean): Action[] {
  if (!retraitDisponible) return [];
  const carte = collection.cartes.find((c) => c.id === couple.idCarte);
  const ids = new Set(carte?.idsSite ?? []);
  return registre.couples
    .filter((c) => c.nom === couple.nomEtiquette && ids.has(c.ex))
    .map((c) => ({ type: 'retrait-etiquette', idCarte: couple.idCarte, idExemplaire: c.ex, nomEtiquette: couple.nomEtiquette }));
}

// ───────────────────────── Pilotage : pause, reprise, sauts (T-313) ─────────────────────────

/** Actions encore à envoyer après un arrêt (l'action en erreur d'abord) ; mémoire seulement, vides après un rechargement. */
export const restantes = (): readonly Action[] => restantesMem;

/** Vrai tant que le joueur a mis l'exécution en pause (aucun nouveau départ ; au plus 15 min, puis arrêt manuel). */
export const enPause = (): boolean => contexte?.file.etat()?.enPause ?? false;

/** Met la file en pause : les requêtes en vol vont à leur terme, verrou et bail sont gardés. */
export function pause(): void {
  contexte?.file.pause();
}

/** Reprend la même exécution, cadence conservée. */
export function reprendre(): void {
  contexte?.file.reprendre();
}

/**
 * Abandonne l'exécution : arrêt immédiat de tout nouveau départ, restantes vidées (plus de reprise possible).
 * Ne lève jamais la pause de 30 minutes stockée.
 */
export function arreterTout(): void {
  abandon = true;
  contexte?.file.arreter();
  restantesMem = [];
  suiteMem = null;
}

/**
 * Notifie chaque changement de l'état « en pause » (pour le bandeau d'activité) ; renvoie le désabonnement.
 * Le schéma stocké ne change pas : l'état de pause du joueur n'existe qu'en mémoire.
 */
export function abonnerPause(rappel: (enPause: boolean) => void): () => void {
  const { file } = contexteExecution();
  let precedent = file.etat()?.enPause ?? false;
  return file.abonner((e) => {
    if (e.enPause === precedent) return;
    precedent = e.enPause;
    rappel(e.enPause);
  });
}

/**
 * Réessaie l'action en erreur puis les suivantes, dans la même exécution (mêmes conditions de lancement : un seul onglet
 * WikiMasters, verrou, bail, revérification, cadence, arrêts). Refusé pendant la pause de 30 minutes et après un résultat
 * inconnu (la requête a peut-être abouti : vérifier sur le site, puis sauter).
 */
export async function reessayer(): Promise<void> {
  const tete = restantesMem[0];
  if (tete === undefined || suiteMem === null) throw new Error('Aucune action à reprendre : préparez un nouveau lot.');
  // Vérifié aussi par `lancerAvec` : ici d'abord, pour que « Reprise possible à HH:MM » l'emporte sur « Résultat inconnu ».
  await verifierPause();
  const entree = { type: tete.type, parametre: parametreDe(tete), idCarte: tete.idCarte };
  if (resultatInconnu(await chargerJournal(), entree, idLotMem)) throw new Error(RAISON_RESULTAT_INCONNU);
  return lancerAvec(async () => ({ actions: [...restantesMem], idLot: idLotMem, suite: suiteMem ?? undefined }));
}

interface Saut {
  portee: 'action' | 'lot';
  cause: 'sautee' | 'ignoree';
}

/** Actions retirées des restantes : l'action en tête, ou toute sa famille ; une création d'étiquette entraîne ses poses (décision 4). */
function actionsSautees(saut: Saut, tete: Action): Action[] {
  if (saut.portee === 'lot') return restantesMem.filter((a) => familleDe(a) === familleDe(tete));
  if (tete.type !== 'creation-etiquette') return [tete];
  return restantesMem.filter((a) => a === tete || (a.type === 'pose-etiquette' && a.nomEtiquette === tete.nomEtiquette));
}

/**
 * Applique un saut : entrée de journal « passée » unique (cause `sautee` ou `ignoree`), restantes réduites, actions
 * retirées comptées « sautées ». Aucune requête. Renvoie la suite à reprendre ; ne modifie la mémoire qu'une fois
 * le journal écrit.
 */
async function appliquerSaut(saut: Saut): Promise<SuiteExecution> {
  const tete = restantesMem[0];
  const suite = suiteMem;
  if (tete === undefined || suite === null) throw new Error('Aucune action à sauter : préparez un nouveau lot.');
  const famille: FamilleLot = familleDe(tete);
  const lot = suite.lots.find((l) => l.famille === famille);
  if (lot === undefined) throw new Error('Lot introuvable.');
  const retirees = actionsSautees(saut, tete);
  if (saut.cause === 'ignoree') {
    // Écriture refusée ou clé illisible : l'exception sort ici, rien n'est ignoré ni sauté.
    await enregistrerIgnorees(
      ajouterIgnoree(await chargerIgnorees(), { type: tete.type, idCarte: tete.idCarte, parametre: parametreDe(tete), portee: 'synchro', date: Date.now() }),
    );
  }
  const { journal, id } = ouvrirEntree(
    await chargerJournal(),
    { idCarte: tete.idCarte, titre: await titreDe(tete.idCarte), type: tete.type, parametre: parametreDe(tete), idLot: idLotMem },
    () => new Date(),
  );
  await enregistrerJournal(avecContexte(passerEntree(journal, id), id, { rang: lot.traitees + lot.sautees + 1, total: lot.total, lot: famille, cause: saut.cause }));
  const suivante: SuiteExecution = {
    ...suite,
    traitees: suite.traitees + retirees.length,
    lots: suite.lots.map((l) => (l.famille === famille ? { ...l, sautees: l.sautees + retirees.length } : l)),
  };
  restantesMem = restantesMem.filter((a) => !retirees.includes(a));
  suiteMem = suivante;
  return suivante;
}

/**
 * Saute (ou ignore) l'action en tête des restantes puis reprend. Pendant la pause de 30 minutes : effet local seulement,
 * la reprise est différée (rien n'est envoyé, `pauseJusqua` est inchangé) ; l'action visée est alors la tête des restantes.
 */
async function sauter(saut: Saut): Promise<void> {
  if (restantesMem.length === 0 || suiteMem === null) throw new Error('Aucune action à sauter : préparez un nouveau lot.');
  const stocke = await lireEtatStocke();
  if (raisonPause(stocke?.pauseJusqua ?? null, Date.now()) !== null) {
    const suite = await appliquerSaut(saut);
    if (stocke !== null) await enregistrerExecution({ ...stocke, traitees: suite.traitees, lots: suite.lots.map((l) => ({ ...l })) });
    return;
  }
  return lancerAvec(async () => {
    const suite = await appliquerSaut(saut);
    return { actions: [...restantesMem], idLot: idLotMem, suite };
  });
}

/** Saute l'action en erreur (journal « passée », cause `sautee`, aucune requête) puis reprend. */
export const sauterAction = (): Promise<void> => sauter({ portee: 'action', cause: 'sautee' });

/** Saute toutes les actions restantes du lot de l'action en erreur : une seule entrée de journal, les autres comptées « sautées ». */
export const sauterLot = (): Promise<void> => sauter({ portee: 'lot', cause: 'sautee' });

/**
 * Ignore l'action en erreur jusqu'à la prochaine synchro (clé `ignorees`, écrite d'abord) puis agit comme `sauterAction`
 * (cause `ignoree`). Écriture impossible : exception, rien d'ignoré ni de sauté.
 */
export const ignorer = (): Promise<void> => sauter({ portee: 'action', cause: 'ignoree' });
