# Résumé et catégorie du site pour les thèmes : mesure du 2026-12-02

Questions d'Alexis : le résumé de chaque carte (`cards.summary`, Supabase) vaut-il le coût, et où l'examiner (système actuel, process global, recherche approfondie) ? La catégorie de `my-collection` (`card.category`) est-elle utilisée ?

## Correction de la première mesure

La première version de ce rapport prenait la « description » du banc pour un substitut du résumé. C'est en réalité le descripteur court relevé sur les pages du site (« handballeuse norvégienne », « entomologiste allemand (1724-1795) »), du même format que `card.category`. Elle mesurait donc l'apport de la **catégorie**, pas du résumé, et ignorait que la production lit déjà la définition Wikipédia. La mesure ci-dessous corrige les deux biais.

## Banc

- 277 cartes réelles (`tests/benchmark-themes`), déduction de production (`themesPrincipaux`).
- Résumé : introduction publique de l'article Wikipédia (`/api/rest_v1/page/summary/<titre>`, champ `extract`), relevée le 2026-12-02 pour 265 cartes (12 sans page ou homonymie). Médiane 155 caractères, 9e décile 339 : plus court que le `summary` du site (jusqu'à 2 000), donc l'effet d'un texte long n'est pas mesuré.
- Deux cadres : règles locales seules, puis avec la définition Wikipédia que la production lit déjà (deux premières phrases de l'introduction ; sans les catégories ni Wikidata, non rejouables ici).
- Rejouable : `WM_EXTRAITS=/chemin/extraits.json npx vitest run tests/unit/benchmark-resume-reel.test.ts --silent=false` (textes non versionnés, cartes réelles). La catégorie seule reste mesurée dans la CI par `tests/unit/benchmark-resume.test.ts`.

## Résultats (277 cartes)

| Option | Sans Wikipédia : préc. / rappel / F1 | Avec définition Wikipédia : préc. / rappel / F1 | Sans thème à tort (avec Wikipédia) |
|---|---|---|---|
| A. Titre seul | 86,0 / 12,3 / 21,5 | 82,8 / 52,8 / 64,5 | 23,5 % |
| A’. Titre + catégorie | 94,9 / 49,2 / 64,8 | 84,3 / 60,5 / 70,4 | 17,5 % |
| R. Résumé seul (sans catégorie) | 79,5 / 58,1 / 67,2 | 79,5 / 58,1 / 67,2 | 11,2 % |
| B. Catégorie + résumé dans le process global | 85,9 / 62,8 / 72,6 | 81,2 / 63,1 / 71,0 | 9,7 % |
| **C. Résumé en repli (retenu)** | **87,6 / 63,1 / 73,4** | **81,4 / 63,8 / 71,5** | **9,7 %** |
| B2. Résumé puis catégorie (ordre inverse) | 80,4 / 59,8 / 68,6 | – | – |

Sur les 83 cartes dont la catégorie est vide ou muette, le résumé fait passer le F1 de 23,2 % à 59,4 % sans Wikipédia, et de 55,4 % à 59,5 % avec.

Durée de déduction : 0,02 à 0,2 ms par carte pour toutes les options ; le coût réel est la lecture réseau.

## Décisions

1. **Catégorie** (`card.category`) : lue avec la collection, sans requête de plus, rangée dans `description` si elle est vide. C'est le plus gros gain (F1 +43 points sans Wikipédia, +6 avec).
2. **Résumé en repli (C)** : meilleur F1 et meilleure précision que le process global (B) dans les deux cadres. Dans B, les phrases secondaires du résumé ajoutaient de faux thèmes à des cartes déjà classées (cartes avec faux thème : 2,9 % → 10,1 % sans Wikipédia). En repli, il ne touche que les cartes restées sans thème, et divise par près de deux les cartes laissées sans thème à tort (17,5 % → 9,7 %), ce qui compte avant toute défausse « sans thème ». Le résumé est gardé à part (`resume`), jamais mêlé à la description.
3. **Moins de requêtes** : le résumé n'est demandé que pour les cartes sans thème fiable une fois leur lecture Wikipédia faite : 56 cartes sur 277 sur le banc (20 %), soit quelques centaines de requêtes au lieu d'environ 1 400.
4. **Ordre catégorie puis résumé** quand les deux servent (repli, export IA) : B2 (ordre inverse) perd 4 points de F1.
5. **Défausse** : une carte n'est « épuisée » qu'une fois son résumé demandé.

## Fiabilisation faite pendant la revue

- Fusion sauvegarde et entre PC : la description et le résumé les plus longs l'emportent, dans les deux sens. Avant, un fichier portant la seule catégorie écrasait un texte plus complet, et deux PC basculaient à chaque fusion.
- Une seule page de gestion lit à la fois (`navigator.locks`) ; la pause d'un 401 ou 429 est partagée entre pages (`resumesSite`).
- Seules les cartes possédées sont lues ; 100 au plus par passe ; marques réservées aux résumés absents ou courts, si bien qu'une écriture perdue se rattrape à la passe suivante au lieu d'attendre 30 jours ; marques au-delà de 5 000 : les plus récentes gardées.
- Catégorie : espaces réduits avant la limite de 200 caractères.
- Revue du 2026-12-02 : l'IA passe avant le résumé (un classement de l'IA n'est jamais remplacé, une carte classée par l'IA n'est pas lue) ; pause d'un lot respectée ; 403 partagé 30 min entre pages ; carte en échec retentée le lendemain ; résumé court reçu d'un autre PC marqué à son arrivée.

## À reprendre

- Rejouer le banc avec les vrais `summary` du site (jusqu'à 2 000 caractères) une fois lus : exporter une sauvegarde (le champ `resume` y figure) et remplacer les introductions Wikipédia. Si la précision du repli baisse avec des textes longs, couper le résumé aux deux ou trois premières phrases (sans effet mesurable sur les introductions courtes du banc, qui dépassent rarement deux phrases).
- Concepts suivants, base = C : accord résumé + Wikidata comme confirmation ; pondération des phrases du résumé.
- E2e léger de la ligne « Lecture en arrière-plan des résumés » : non fait, détail dans `specs/poc-themes/retouches.md` § « À reprendre ».

## Tâche planifiée : réévaluation complète de la collection (Alexis, 2026-12-02)

Consigne : quand tout sera implémenté (résumé, catégorie, nouveau process de thèmes choisi après les POC), toute la collection actuelle doit être revue avec la nouvelle méthode, pour effacer les éventuelles fausses données précédentes.

À faire, une fois le process final choisi (pas avant) :
- incrémenter `VERSION_REGLES` (relecture complète du cache Wikipédia/Wikidata par la lecture de fond) et recalculer les thèmes de **toutes les cartes possédées** avec description, catégorie et résumé ;
- la passe d'alignement existante propose dans l'aperçu du lot les retraits des étiquettes de thème devenues fausses et les poses des nouvelles ; rien ne part sans aperçu puis « Lancer », mêmes cadence, gigue et arrêts ;
- ne jamais toucher aux étiquettes posées à la main par Alexis (hors registre) ni aux « #À échanger <nom> » ;
- attendre que les cartes restées sans thème aient reçu leur résumé (`resume` présent) avant le recalcul ; les catégories (`description`) arrivent dès la première synchro.
