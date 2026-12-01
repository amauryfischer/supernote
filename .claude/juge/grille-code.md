# Grille de jugement — code (Supernote)

Sources : `CLAUDE.md` du projet, mémoires feedback (pas de toasts, boutons icône + Tooltip, zéro test), anti-objectifs des specs, retours d'Amaury en session.

| # | Critère | Poids | Échec net si… |
|---|---|---|---|
| 1 | **Sûreté des données** | 30 % | un chemin réaliste perd, écrase ou supprime une donnée sans trace (des deux côtés), ou boucle en écho |
| 2 | **Justesse fonctionnelle** | 25 % | un cas courant de la spec ou de la demande ne marche pas (renommage, déplacement, sous-dossiers, multi-appareils, Drive partagé) |
| 3 | **Simplicité** | 15 % | abstraction spéculative, code mort, doublon d'un chemin existant, plus long que nécessaire |
| 4 | **Conventions du projet** | 10 % | `any`, cast non justifié, HTML nu hors exception, toast, bouton icône sans Tooltip/aria-label, commentaire qui raconte le quoi |
| 5 | **UX desktop + mobile** | 10 % | état invisible (pause, erreur, en cours), action inaccessible au téléphone, cible tactile < 32 px |
| 6 | **Robustesse réseau et quotas** | 10 % | popup Google hors geste, 401/403/429 mal traités, coût en requêtes qui explose avec la taille |

Barème : 5 = fonctionne mais quelconque · 7 = travail pro propre · 8 = très bon, rien de gênant · 9 = référence, un senior exigeant n'a rien à redire · 10 = jamais.

## Décisions verrouillées — synchro Drive

- Les notes restent des `.md` sur Drive (pas de conversion en Google Docs).
- Liaisons et état de synchro propres à chaque appareil (localStorage + table worker hors op-log).
- Passes périodiques (5 min, retour sur l'onglet, changement local), pas de temps réel.
- Conflit = note sœur « (conflit Drive date) » ; suppression = corbeille Drive.
- Navigateur de dossiers maison, pas Google Picker.
- Pas de toasts : retour sur le bouton.
- Zéro test unitaire, pas de nouveau spec e2e.
- Racines entières (Mon Drive, un Drive partagé) non choisissables.
- Changer le dossier Drive d'une liaison = nouvelle liaison (nouvel id, état de l'ancienne effacé).
- PDF, Word, images ignorés en v1 (non-objectif).
