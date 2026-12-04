# WM Collection

Extension Chrome (Manifest V3) pour préparer le tri, l’échange et la vente d’une collection de cartes du jeu [WikiMasters](https://www.wiki-masters.com). Projet personnel (version 1.7.0, dépôt public), **non affilié** à l’éditeur du jeu et non publié sur le Chrome Web Store : on la charge à la main depuis le dossier `dist/`.

> **Avant de l’utiliser avec un vrai compte, lisez [Cadre d’usage et risques](#cadre-dusage-et-risques).** L’extension peut lire et écrire sur le site à votre place, ce que les règles de WikiMasters interdisent. Le risque de bannissement est réel.

## Guide pas à pas pour débuter (sans aucune ligne de commande)

Ce guide est pour vous si vous n’avez jamais programmé : tout se fait avec la souris, dans Chrome. Comptez 5 minutes.

### 1. Installer l’extension

1. Ouvrez la page des versions : [github.com/BallenghienAlexis/wikimasters-extension/releases/latest](https://github.com/BallenghienAlexis/wikimasters-extension/releases/latest).
2. Dans la liste « Assets » en bas de la page, cliquez sur le fichier **`wm-collection-v….zip`** pour le télécharger. Si ce fichier est absent, ne cliquez pas sur « Source code » : demandez la dernière version au propriétaire du projet.
3. Ouvrez votre dossier **Téléchargements**, faites un **clic droit** sur le fichier `.zip` puis **Extraire tout…** (sur Mac, double-clic). Un dossier apparaît : **placez-le à un endroit où vous le garderez** (par exemple Documents). Ne le supprimez pas ensuite, Chrome en a besoin chaque fois qu’il démarre.
4. Dans **Google Chrome**, tapez `chrome://extensions` dans la barre d’adresse en haut et validez avec Entrée.
5. En haut à droite de cette page, activez l’interrupteur **Mode développeur**.
6. Cliquez sur **Charger l’extension non empaquetée** (bouton en haut à gauche), choisissez le dossier extrait à l’étape 3 (celui qui contient directement le fichier `manifest.json`), puis **Sélectionner le dossier**.
7. L’extension « WM Collection » apparaît dans la liste. Pour la retrouver facilement, cliquez sur l’icône **puzzle** de Chrome (en haut à droite) puis sur l’**épingle** à côté de « WM Collection ».

### 2. Premiers pas

1. Allez sur [wiki-masters.com](https://www.wiki-masters.com) et **connectez-vous** comme d’habitude. Laissez cet onglet ouvert : l’extension lit vos cartes grâce à lui.
2. Cliquez sur l’icône de l’extension : la **page de gestion** s’ouvre dans un nouvel onglet, sur le **Tableau de bord**.
3. Allez dans l’onglet **Synchro** : la lecture de votre collection démarre toute seule. La barre de progression et la durée restante s’affichent ; la première fois, cela peut prendre un moment (le site est lu doucement, exprès). Vous pouvez continuer à utiliser le site normalement.
4. Quand la synchro est finie, l’onglet **Collection** liste vos cartes avec leur valeur estimée, et le **Tableau de bord** résume votre collection.

### 3. Ce que l’extension fait, et ce qu’elle ne fait pas sans vous

- **Elle lit** votre collection et les prix du marché, puis **range chaque carte par thèmes** (onglets Collection et Thèmes). Rien n’est modifié sur le site pendant ce temps.
- **Elle n’écrit jamais sur le site** (étiquettes, favoris, mises aux enchères, défausses) tant que vous n’avez pas ouvert l’onglet **Lots**, lu l’**aperçu** (ce qui serait fait, et combien de temps cela prendrait) et cliqué sur **Lancer**. Une défausse est définitive : relisez l’aperçu.
- Au départ, la pose des étiquettes est **suspendue** et la **relance automatique** des mises en vente est **désactivée** : vous les activez vous-même dans les Réglages et l’onglet Mise en vente, si vous le souhaitez.
- Si le site affiche une **vérification « êtes-vous humain »**, l’extension s’arrête et attend : résolvez-la à la main sur le site, elle ne la contourne jamais.
- En cas de problème (erreur, pause de 30 minutes demandée par le site), l’onglet **Synchro** l’explique en français et propose un bouton (« Réessayer », « Forcer la synchro »…).

### 4. Mettre à jour, ou changer de PC

- **Nouvelle version** : refaites l’étape 1 avec le nouveau `.zip`, en **remplaçant** le contenu du dossier précédent, puis dans `chrome://extensions` cliquez sur la flèche circulaire de « WM Collection ». Vos données sont conservées.
- **Autre ordinateur** : dans l’onglet **Réglages**, « Sauvegarde » crée un fichier à importer sur l’autre PC, ou « Synchro entre PC » garde les deux PC à jour par un dossier Google Drive ou OneDrive que vous choisissez.

### Avant d’aller plus loin : le risque

WikiMasters interdit les outils qui jouent à la place du joueur. Cette extension appelle pourtant le site automatiquement, et **vous pouvez être banni**. Lisez la section [Cadre d’usage et risques](#cadre-dusage-et-risques) avant de l’utiliser avec votre compte.

---

# Pour les développeurs

Le reste de ce document décrit le fonctionnement, l’installation depuis les sources (avec des commandes) et le code.

## Ce qu’elle fait

Tout se passe dans la page de gestion (clic sur l’icône), organisée en sept onglets : **Tableau de bord**, **Synchro**, **Lots**, **Mise en vente**, **Collection**, **Thèmes** et **Réglages**. L’onglet actif est mémorisé dans le fragment d’URL, et un bandeau d’activité reste visible pendant une synchro ou une exécution.

- **Synchronisation** : tant qu’un onglet WikiMasters est ouvert, l’extension relit toute la collection, les étiquettes et les favoris du site, puis les prix du marché (route `price-history`, relevés de plus de 7 jours rafraîchis). Progression, durée restante, panneau d’erreur (réessayer, sauter, ignorer), journal et bouton « Forcer la synchro » sont dans l’onglet Synchro. Les durées affichées sont estimées d’après la médiane des durées réellement mesurées.
- **Thèmes** : chaque carte reçoit 1 à 4 thèmes déduits du titre et de la description, affinés par Wikipédia et Wikidata (lecture de fond automatique) ; une hiérarchie de familles et de sous-thèmes ; thèmes appris quand une catégorie revient sur au moins 5 cartes ; choix manuel de thèmes par carte. La catégorie du site (déjà dans les pages de la collection) complète la description, et le résumé de la carte lu sur le site sert de repli quand rien d’autre ne classe une carte. Une carte sans thème fiable reste « à classer » : jamais échangée, et ni vendue ni défaussée tant qu’elle n’est pas « épuisée » (règles, Wikipédia, Wikidata, résumé, puis passage par l’IA). Un classement par l’API Claude (clé saisie à chaque fois) ou un export/import JSON avec prompt intégré aident pour les cartes restantes ; une carte épuisée peut ensuite être défaussée, ou mise en vente si sa valeur dépasse le plafond.
- **Collection** : tableau trié et filtré (thèmes parents et enfants, filtres « Cartes gardées », favoris, doublons), motif du verdict affiché sur chaque carte, étoile de favori choisie à la main (elle prime sur toute règle), prix cible, note, ami et valeur marchande en édition locale, analyses et graphique d’évolution.
- **Lots** : étiquettes (thèmes et « #À échanger <ami> »), favoris, enchères et défausses, avec un aperçu chiffré (actions, durée) ; rien n’est envoyé avant « Lancer ». La pré-coche des enchères et défausses suit des règles (favori, thème gardé, ami, « à classer », valeur inconnue, plafond de défausse) et se recalcule à chaque ouverture de l’onglet ; chaque carte garde son verdict visible et le joueur peut le corriger.
- **Prix de départ et durée** : le prix de départ suit la tendance du marché, relue juste avant chaque enchère ; la durée de l’enchère suit l’affluence observée : 1 h en heure forte, 3 h en creux modéré, 6 h en creux profond, 12 h la nuit, sans jamais empiéter sur une heure forte.
- **Mise en vente** : suivi des enchères en cours et de l’historique, et relance automatique optionnelle (désactivée par défaut) dès qu’une place se libère.
- **Tableau de bord** : chiffres clés, santé de la synchro, calendrier d’activité, répartition des thèmes, destination des cartes et heures d’affluence, tout visible sans repli.
- **Données entre PC** : sauvegarde complète en fichier JSON, et synchro automatique entre PC par un dossier partagé que vous choisissez (Google Drive pour ordinateur, OneDrive…), sans requête réseau de l’extension.

Les données sont stockées localement dans `chrome.storage.local`. Il n’y a ni serveur ni base de données. Les réglages sont dans l’onglet Réglages : synchro automatique, sauvegarde, synchro entre PC, réinitialisation globale, plafond de défausse, mode des étiquettes, étiquettes préexistantes, Wikipédia, classement par l’IA, thèmes et animations.

## Cadre d’usage et risques

Le détail et les décisions datées sont dans [AGENTS.md](AGENTS.md), qui fait foi. En résumé :

- WikiMasters n’a pas d’API publique et son `robots.txt` interdit `/api/`. Ses règles interdisent les bots et scripts qui jouent à la place du joueur.
- L’extension appelle pourtant l’API interne du site (lecture de la collection, des étiquettes, des prix et de vos ventes), et peut mettre aux enchères, défausser et poser ou retirer des étiquettes et des favoris. Les écritures des lots ne partent qu’après votre clic sur « Lancer » ; la relance automatique des mises en vente est la seule exception, et elle est désactivée par défaut. Le propriétaire du projet assume le risque de bannissement ; **vous devez décider du vôtre**.
- Les requêtes sont espacées (0,2 s au minimum plus un délai aléatoire), une seule en vol pour la lecture. La synchronisation automatique est **activée par défaut** (interrupteur dans la page de gestion). Elle s’arrête sur 401, 403 ou 429 (pause de 30 min, « Forcer la synchro » possible) ; les prix et la relance attendent et réessaient au lieu de s’arrêter.
- La vérification anti-bot du site n’est **jamais contournée** : vous la franchissez à la main sur le site.
- L’extension ne stocke jamais de mot de passe, de cookie ni de jeton. Elle lit en mémoire le jeton de session au moment d’une requête d’écriture, et seulement pour l’envoyer au site.
- Serveurs tiers : le titre d’une carte vers `fr.wikipedia.org` et `www.wikidata.org` ; titre et description vers `api.anthropic.com` seulement si vous lancez à la main le classement par l’IA ; l’hôte Supabase du site pour les étiquettes et favoris. Rien d’autre. Les sauvegardes et le dossier partagé ne contiennent ni jeton, ni cookie, ni identifiant d’exemplaire ; ce dossier ne doit être partagé avec personne.

## Prérequis

- Node 22 ou plus et npm.
- Google Chrome (ou Chromium) pour charger l’extension.
- Pour les tests e2e : Chromium de Playwright (`npx playwright install chromium`, ajoutez `--with-deps` sous Linux).

## Installation et build

```bash
npm ci
npm run build
```

`npm run build` vide `dist/` puis construit la page de gestion et le content script (deux configurations Vite).

## Charger l’extension dans Chrome

1. Ouvrez `chrome://extensions` et activez le **mode développeur**.
2. Cliquez sur « Charger l’extension non empaquetée » et choisissez le dossier `dist/`.
3. Cliquez sur l’icône de l’extension : la page de gestion s’ouvre dans un onglet, sur le Tableau de bord.
4. Ouvrez `https://www.wiki-masters.com/collection` connecté à votre compte pour que l’extension lise vos cartes.

Après une modification du code, relancez `npm run build` (ou laissez tourner `npm run dev`, qui reconstruit `dist/` en continu) puis cliquez sur la flèche de rechargement de l’extension dans `chrome://extensions`.

Pour essayer sans compte, les tests e2e écrivent des cartes fictives (`tests/e2e/fixtures/`) dans le stockage de l’extension.

## Commandes npm

| Besoin | Commande |
|---|---|
| Installer | `npm ci` |
| Build | `npm run build` |
| Rebuild automatique de `dist/` | `npm run dev` |
| Lint (ESLint) | `npm run lint` |
| Types (TypeScript strict) | `npm run typecheck` |
| Tests unitaires (Vitest, `tests/unit/`) | `npm test` |
| Un seul fichier ou un seul test | `npx vitest run tests/unit/collection.test.ts` · `npx vitest run -t "doublons"` |
| Lint + types + tests unitaires | `npm run check` |
| E2e Playwright sur l’extension chargée dans Chromium, avec captures (build compris) | `npm run test:e2e` |
| Garde-fous git du workflow | `node .claude/hooks/garde-fous.test.mjs` |

La CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) lance lint, types, tests unitaires, garde-fous, puis build et e2e. Elle doit être verte pour fusionner. Les tests n’utilisent **que des données fictives** et ne contactent jamais le vrai site.

## Structure du code

| Chemin | Rôle |
|---|---|
| `public/manifest.json` | Manifeste. Permissions `storage` et `unlimitedStorage` seules ; `host_permissions` limité à `fr.wikipedia.org`, `www.wikidata.org` et `api.anthropic.com` ; content script limité à WikiMasters. |
| `src/background.ts` | Service worker (éphémère, sans état) : le clic sur l’icône ouvre `collection.html`. |
| `src/content/` | Content script, construit à part : synchronisation automatique, exécution des ordres d’écriture, suivi des mises en vente et relance (`suiviVentes.ts`). |
| `collection.html` + `src/app/` | Page de gestion en React 19, en sept onglets (`Onglets.tsx`, `definitionOnglets.ts`) : tableau de bord, synchro, lots, mise en vente, collection, thèmes, réglages. |
| `src/lib/` | Logique, pure autant que possible : modèle et filtres (`collection.ts`), thèmes (`themes.ts`, `wikipedia.ts`), verdicts et sélection des lots (`selectionLot.ts`), étiquettes (`lot.ts`, `registre.ts`), prix de départ (`prixTendance.ts`), affluence, synchro (`ordonnanceur.ts`, `lectureApi.ts`), synchro entre PC (`synchroPc.ts`), sauvegarde, file de requêtes, journal. `stockage.ts` est le seul module qui touche `chrome.storage`. |
| `src/lib/contrat/` | Description des routes d’écriture du site (étiquettes, favori, enchère, défausse, lecture). |
| `src/config/` | Réglages : prix et seuils (`prix.ts`), amis (`amis.ts`), hôte et cadence de la synchro, affluence (`affluence.ts`, durées d’enchère). |
| `src/styles/tokens.css` | Tokens Tailwind 4 (couleurs en rôles, thèmes clair et sombre). Toute couleur passe par là. |
| `tests/unit/` · `tests/e2e/` | Vitest (un fichier par module de `src/lib`) · Playwright (parcours et captures ; contexte dans `tests/e2e/extension.ts`). |
| `specs/` | Artefacts du workflow SDD, une feature par dossier. |
| `docs/` | Audits des process, classement par l’IA, classes Wikidata ; `docs/archives/` : journal des sessions Claude Code des 6 au 8 novembre 2026 et ancienne version d’AGENTS.md. |
| `.claude/` | Agents, commandes, skills et hook de garde-fous du workflow SDD. |

Pile : Vite 8, React 19, TypeScript strict, Tailwind CSS 4, Vitest, Playwright.

## Contribuer

1. Lisez [AGENTS.md](AGENTS.md) : c’est la source de vérité (cadre d’usage, conventions, « ne jamais faire »).
2. Créez une branche, puis lancez `npm run check` et `npm run build` avant chaque PR (et `npm run test:e2e` si vous touchez l’interface).
3. Écrivez les tests avant le code. Les données de test sont toujours **fictives** : jamais de pseudo, d’identifiant, de jeton, d’étiquette ni de carte du vrai compte. Ne committez jamais `.env*` ni `captures-site/`.
4. Conventions : code, commentaires, textes d’interface, commits et PR **en français** ; commits au format Conventional Commits (`feat(extension): ajouter …`) ; couleurs uniquement via les tokens ; pas de `dangerouslySetInnerHTML` ni de `eval`.
5. Ouvrez une PR en suivant [`.github/pull_request_template.md`](.github/pull_request_template.md). Fusion en squash, CI verte requise, pas de push direct sur `main`.
6. Toute fonction qui clique, envoie un formulaire ou appelle l’API interne du site à la place du joueur exige une décision écrite du propriétaire du projet (voir AGENTS.md).

### Workflow SDD (Spec-Driven Development)

Les grosses fonctions passent par un pipeline de documents dans `specs/<feature>/` : `spec.md` → `spec.refined.md` → `design.md` + `plan.md` → `tasks.md` → une PR par tâche → `verification.md`, avec l’état dans `STATUS.md`. Les modèles sont dans `specs/_templates/`. Les rôles d’agents Claude Code sont dans `.claude/agents/`, les commandes dans `.claude/commands/` (`/sdd <besoin>` lance le pipeline) et le hook `.claude/hooks/garde-fous.mjs` bloque les push vers `main`, les push forcés et `gh pr merge --admin`. Une contribution manuelle peut s’en tenir aux étapes 2 à 5 ci-dessus, mais une nouvelle fonction qui touche au site doit avoir sa spec.

## Régler les prix

Les constantes sont dans [src/config/prix.ts](src/config/prix.ts) : plafond de défausse par défaut, nombre d’enchères simultanées et règle du prix de départ selon la tendance du marché (`REGLE_PRIX`, appliquée par `src/lib/prixTendance.ts`). Les durées d’enchère selon l’affluence sont dans `src/config/affluence.ts`. Le plafond de défausse se règle aussi dans Réglages (1 à 20). Les amis et leurs thèmes se saisissent dans l’onglet Thèmes (liste vide au départ ; `src/config/amis.ts` reste vide dans le code livré). Après une modification de configuration, lancez `npm run build` puis rechargez l’extension.

## Sauvegarde complète et synchro entre PC

**Sauvegarde manuelle.** Réglages › « Sauvegarde » écrit un seul fichier JSON (`wm-sauvegarde-AAAA-MM-JJ.json`) avec ce que vous avez saisi (prix cible, note, ami, valeur marchande, favori et thèmes choisis de chaque carte), vos thèmes et amis, le plafond de défausse, le journal des ventes, ainsi qu’une mémoire de synchro (relevés de prix, caches Wikipédia et IA, thèmes appris, étiquettes posées par carte, activité). **Jamais** de jeton, de cookie ni d’identifiant d’exemplaire du site. Sur l’autre PC : « Importer une sauvegarde », lisez l’aperçu (cartes nouvelles, complétées, identiques, en conflit), choisissez quoi faire en cas de conflit, puis « Appliquer ». L’import est refusé tant qu’une synchro est en cours, un fichier invalide ou d’une version plus récente est refusé sans rien modifier, et les prix de plus de 7 jours restent à rafraîchir.

**Synchro entre PC par dossier partagé.** Réglages › « Synchro entre PC » : choisissez sur chaque PC le même dossier synchronisé (Google Drive pour ordinateur, OneDrive…). Chaque PC n’écrit que son propre fichier `wm-sync-<pc>.json` (au plus toutes les 15 secondes, seulement si le contenu a changé) et fusionne ceux des autres, tant que la page de gestion est ouverte (le content script la rouvre en arrière-plan si besoin) ; la saisie la plus récente gagne en cas de conflit. Au démarrage du navigateur, la page lit d’abord les sauvegardes du Drive (PC source au choix), puis le site, puis réécrit le Drive : aucun lot ni relance avant la fin. Elle demande un navigateur qui propose le sélecteur de dossier et peut redemander l’autorisation d’accès au dossier.

## Points à confirmer

- Les durées d’enchère longues (3, 6 et 12 h) n’ont pas encore été envoyées au site en réel (voir AGENTS.md).
