# Retouches — défausse des cartes sans thème fiable

## À reprendre

- `src/lib/classificationIA.ts` (`marquerExportes`) : la réponse d'un ancien export importée après un nouvel export est rattachée aux fichiers du nouvel export (découpage décalé) ; garder l'association titre → fichier du premier export tant qu'il n'a pas reçu de réponse.
- `src/lib/sauvegardeSynchro.ts:154` (fusion `entreesIA`) : l'aperçu d'import ne signale pas les titres « passés par l'IA sans thème » venus d'un fichier de sauvegarde ou d'un autre PC.
- `src/lib/classificationIA.ts:244` : une réponse coupée proprement entre deux objets, couvrant au moins 50 % du fichier, note encore les titres manquants ; à durcir si Alexis veut plus de prudence (clé de fin attendue, seuil relevé).
