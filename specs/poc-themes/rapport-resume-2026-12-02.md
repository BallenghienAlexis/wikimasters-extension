# Résumé du site pour les thèmes : mesure du 2026-12-02

Question d'Alexis : le résumé de chaque carte (`cards.summary`, Supabase) vaut-il le coût ? Où l'examiner (système actuel / process global / recherche approfondie seulement) ?

Constat : la lecture de `my-collection` ne retient pas `description` ; en production, une carte lue par l'API n'a que son titre pour les règles locales.

Banc : 277 cartes réelles (`tests/benchmark-themes`), déduction locale (`themesPrincipaux`), sans Wikipédia ni Wikidata. La description courte du site remplace le résumé (plus court : la mesure est un plancher). 75 cartes n'ont aucune description.

| Option | Précision | Rappel | F1 | « Sans thème » à tort |
|---|---|---|---|---|
| A. Titre seul (état actuel) | 86,0 % | 12,3 % | 21,5 % | 80,6 % |
| B. Résumé dans le process global | 94,9 % | 49,2 % | 64,8 % | 33,6 % |
| C. Résumé seulement en repli (aucun thème sans lui) | 93,5 % | 47,5 % | 63,0 % | 33,6 % |

Durée de déduction : négligeable dans les trois cas (24 à 42 ms pour 277 cartes). Le coût réel est la lecture réseau (environ 1 400 requêtes, une seule fois, en fond).

Décision : B. Les pièges (Four crématoire, Cambuses nord-américaines, Longmorn) restent à rappel 0 dans les trois options : ils relèvent de Wikipédia/Wikidata ou de l'IA.

## À reprendre (POC de nouveaux concepts)
- Refaire la mesure avec les vrais résumés (plus longs) : exporter `description` après la lecture de fond, puis rejouer le banc. Aucune sauvegarde avec résumés n'existe encore.
- Concepts à comparer ensuite, base = B : définition seule (première phrase) contre résumé entier ; pondération des phrases suivantes ; accord résumé + Wikidata comme confirmation ; `summary` comme entrée de l'export IA à la place de la description courte.
- E2e léger de la ligne « Lecture en arrière-plan des résumés » (`LectureResumes.tsx`, tous onglets) : non fait.

## Catégorie du site (`card.category`, ajout du 2026-12-02)

Le site renvoie déjà un court descripteur par carte dans `my-collection` (ex. « pilote automobile turc », parfois nul). Il est maintenant lu et rangé dans `description` quand celle-ci est vide, sans requête de plus. Options à comparer sur le banc : A titre seul, A' titre + catégorie, B + résumé global, C + résumé en repli. Les 277 cartes du banc n'ont pas de catégorie : seule la comparaison A / A' sur l'exemple un cas fictif (« Mehmet Kaya-Test ») (aucun thème → au moins un thème) est mesurée. À reprendre : mesurer A' à grande échelle une fois les catégories stockées après une synchro.

## Tâche planifiée : réévaluation complète de la collection (Alexis, 2026-12-02)

Consigne : quand tout sera implémenté (résumé, catégorie, nouveau process de thèmes choisi après les POC), toute la collection actuelle doit être revue avec la nouvelle méthode, pour effacer les éventuelles fausses données précédentes.

À faire, une fois le process final choisi (pas avant) :
- incrémenter `VERSION_REGLES` (relecture complète du cache Wikipédia/Wikidata par la lecture de fond) et recalculer les thèmes de **toutes les cartes possédées** avec description, catégorie et résumé ;
- la passe d'alignement existante propose dans l'aperçu du lot les retraits des étiquettes de thème devenues fausses et les poses des nouvelles ; rien ne part sans aperçu puis « Lancer », mêmes cadence, gigue et arrêts ;
- ne jamais toucher aux étiquettes posées à la main par Alexis (hors registre) ni aux « #À échanger <nom> » ;
- vérifier que les descriptions issues d'une ancienne lecture (catégorie seule) sont bien remplacées par le résumé quand il arrive.
