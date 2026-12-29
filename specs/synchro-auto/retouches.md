# Retouches — synchro-auto

## À reprendre
- `src/lib/ordonnanceur.ts` (arrêt anticipé, test d'égalité de l'écart) : si, en même temps et dans des pages non lues, une carte ancienne gagne un exemplaire et une autre en perd un, les deux écarts s'annulent et l'arrêt a lieu ; ces deux changements ne sont corrigés qu'à la prochaine lecture complète. Risque faible (égalité exacte exigée). Piste : lecture complète périodique (toutes les N synchros ou après X jours). Relevé à la revue de la PR #54.

## À reprendre : bouton « Relancer la synchro » (PR #76)

- `src/content/synchroAuto.ts` (`relancer`) : refuser aussi la relance quand `etat.arretJusqua` est dans le futur et que le statut n’est pas un arrêt manuel ou un 403 (pause posée par le relevé d’affluence après un 401 ou 429, statut resté « terminé »).
- `src/content/synchroAuto.ts` (`relancer`) : la limite d’une relance par minute se lit puis s’écrit sans verrou ; vérifier `derniereRelance` après la prise du bail.
- `src/app/SynchroAuto.tsx` : relier le texte d’avertissement au bouton (`id` + `aria-describedby`).
- `src/app/SynchroAuto.tsx:19` et `tests/unit/synchro-auto-ui.test.ts:10` : `NB` contient une espace ordinaire au lieu d’une insécable (déjà le cas sur main) ; PR séparée.
- Captures aux 3 breakpoints de l’état « arrêt » avec le bouton, et test e2e du bouton.

## À reprendre (PR #167, 2026-11-16)

- `src/lib/progression.ts:23` : la durée restante compte 0,25 s par requête ; une demande de prix prend maintenant au moins 0,5 s (`PAUSE_PRIX_MS` + intervalle), davantage avec le ralentissement appris. Séparer le coût d’un prix de celui d’une page.
- `src/lib/ordonnanceur.ts` (fin de `relevePrix`) : un arrêt de la phase Prix sur réponses vides n’apparaît que dans le journal ; exposer le nombre de prix reportés dans le résultat/statut (onglet Synchro).
- Relevé à faire : forme exacte de `sales?scope=summary` quand aucune vente n’existe (`summary: {}`, `null` ou corps vide).

## À reprendre : avertissement de l’étape Prix (PR #170)

- `src/app/ProgressionSynchro.tsx` (`AttentePrixLigne`) : aucun test de composant ni e2e pour l’avertissement (affiché dès l’essai 5), le bouton `passer-carte` (appelle `enregistrerPasserCarteSynchro`) et `continuer-attente` (masquage). Pas de captures aux 3 breakpoints.
- `ProgressionSynchro.tsx` : « Continuer d’attendre » masque par titre ; ajouter la rareté à `AttentePrix` pour distinguer deux cartes de même titre consécutives en échec.

## À reprendre (2026-11-21, PR #206)

- `specs/synchro-auto/spec.md:17,46`, `plan.md:9`, `tasks.md:7` (G2) citent encore `sales?scope=summary` comme route des prix : lire « `price-history` » (voir `releve-api.md`, relevé du 2026-11-21 et AGENTS.md).
- Retirer le repli sur `summary` de `src/lib/lectureApi.ts` (`analyserPrix`, `sensDuPrix`) et des faux sites de tests si `price-history` tient.

## À reprendre (2026-12-06, PR #264, audit des process)

- **Traité le 2026-12-06 (version 1.8.1)** : la valeur saisie à la main est marquée (`valeurSaisie`) et compte comme édition locale. Point d'origine : `src/lib/collection.ts:48-49` (`aEditionLocale`) : une `valeurMarchande` saisie à la main (`CarteLigne.tsx:90-91`) ne compte pas comme édition locale ; une carte qui n'a que cette saisie est retirée si elle disparaît d'une lecture qui prouve l'état du site (comportement antérieur à la PR, élargi par la preuve sans `totalUnique`). La carte revient à la synchro suivante sans sa valeur. À trancher : ajouter la valeur saisie à la garde, ou l'écrire comme choix assumé (revue sécurité, mineur).

## À reprendre (2026-12-06, valeurs marchandes saisies à la main, version 1.8.1)

- `src/lib/sauvegarde.ts` (`classer`, `vierge`) : effacer la seule saisie d'une carte (note, prix cible, valeur marchande saisie…) sur un PC est annulé par un autre PC qui la garde : une carte d'ici devenue vierge est « complétée » par le fichier. Limite commune à toutes les saisies, antérieure à la marque `valeurSaisie`. Piste : dater chaque saisie par carte.
- `src/lib/sauvegarde.ts:295` (`valeurApresImport`, 2e cas) et `src/lib/synchroPc.ts` : pendant la mise à jour, un PC resté en 1.8.0 ou avant lit le fichier d'un PC en 1.8.1 sans connaître `valeurSaisie` et réécrit la carte sans marque ; si une autre saisie y date ensuite sa dernière édition, le PC à jour reprend la valeur automatique de ce fichier et perd la saisie (règle « le plus récent gagne » décidée par fichier, horodatage par champ déjà reporté dans `specs/synchro-pc/retouches.md`). Consigne : mettre à jour tous les PC avant de taper une valeur (revue sécurité, mineur).
- `src/app/CarteLigne.tsx:91` : retaper la valeur automatique actuelle ne la marque pas (aucun changement de valeur), donc on ne peut pas « verrouiller » un relevé ; aucun repère visuel ne distingue une valeur saisie d'une valeur automatique (indicateur à définir dans un `design.md`).

## À reprendre (2026-12-28, PR #279, « Lire les prix non relevés »)

- `src/lib/ordonnanceur.ts` (`prixNonReleve`) : une carte « passée » par le joueur (relevé sans valeur ni preuve, redemandée dans 1 jour en mode normal) est relue tout de suite par ce bouton ; si elle répond 403 en boucle (vendue), l'étape Prix attend de nouveau jusqu'à ce que le joueur la repasse. Piste : marquer les relevés « passés » (`passeeLe`) pour les exclure pendant 1 jour (revues, mineur).
- `src/app/SynchroAuto.tsx` : un clic moins d'une minute après un forçage (« Forcer la synchro » ou ce bouton, limite commune) est ignoré sans retour visible. Piste : désactiver les deux boutons pendant la minute, avec le temps restant (revue, mineur, déjà vrai pour « Forcer la synchro »).
- `src/content/synchroAuto.ts` (`relancer`) : si « Forcer la synchro » et ce bouton arrivent tous deux pendant une synchro, le forçage complet l'emporte et la demande « prix » est perdue sans trace (revue, mineur).
