# Retouches : réévaluation des cartes gardées

## À reprendre

- `src/app/SelectionVenteDefausse.tsx` (`reevaluer`) : la comparaison « depuis la réévaluation précédente » se fait avec le bilan du rendu en cours ; quand seules les surcouches globales de thèmes changent (Wikipédia, IA, thèmes appris), l'écart n'apparaît qu'au clic suivant. À faire : comparer dans un effet après le recalcul, avec un test.
- Captures aux 3 breakpoints (clair et sombre) du bloc « Réévaluer les cartes gardées » : non jointes, à produire avec `tests/e2e/reevaluation-gardees.spec.ts`.
