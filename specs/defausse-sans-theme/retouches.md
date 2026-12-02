# Retouches — défausse des cartes sans thème fiable

## À reprendre

- `src/lib/classificationIA.ts` (`marquerExportes`) : la réponse d'un ancien export importée après un nouvel export est rattachée aux fichiers du nouvel export (découpage décalé) ; garder l'association titre → fichier du premier export tant qu'il n'a pas reçu de réponse.
- `src/lib/sauvegardeSynchro.ts:154` (fusion `entreesIA`) : l'aperçu d'import ne signale pas les titres « passés par l'IA sans thème » venus d'un fichier de sauvegarde ou d'un autre PC.
- `src/lib/classificationIA.ts:244` : une réponse coupée proprement entre deux objets, couvrant au moins 50 % du fichier, note encore les titres manquants ; à durcir si Alexis veut plus de prudence (clé de fin attendue, seuil relevé).
- 2026-12-02 : la liste vide explicite (`[]`) rend le point 3 moins critique (une réponse coupée laisse des cartes sans entrée) ; seuil de 50 % gardé pour les anciennes réponses sans `[]`.
- 2026-12-02 : garder le premier fichier d'un titre réexporté a été essayé puis retiré (la couverture se calculait sur l'ancien lot : titres jamais montrés à l'IA notés `[]`). Le point 1 reste à traiter proprement (revue du 2026-12-02).
- `ClassementIA.tsx` : afficher un avertissement quand une réponse note beaucoup de cartes `[]` d'un coup (IA paresseuse), et oublier les anciennes entrées de `exportes` au plafond.
