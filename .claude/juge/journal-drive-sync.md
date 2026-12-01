# Journal juge — synchro Drive

| Tour | Juge A | Juge B | Correctifs |
|---|---|---|---|
| 1 | 5,3 | 5,3 | dossier lié renommé/déplacé suivi (route locate, refus si dossier peuplé d'autres notes) ; hash attendu sur applyRemote/deleteLocal (frappe pendant la passe) ; nom Drive → titre, copie de conflit titrée ; syncLinkNow attend la fin de passe ; repère d'arbre en alerte sur toute erreur, libellé avec l'erreur, jeton warning-500 |
| 2 | 5,8 (préfère l'actuelle à 4,7) | 5,8 (préfère l'actuelle à 4,4) | liaisons recâblées au renommage (followFolderRename) ; suivi distant strict (ancien vide, nouveau = notes connues, linkConflict) ; note sortie : grâce 1 min puis corbeille .md, Google Doc replacé ; accord provisoire avant envoi (plus de doublons) ; syncLinkNow refuse liaison désactivée/coffre pas prêt, filet 10 min ; bouton désactivé si liaison off ; libellé d'erreur de l'arbre |
| 3 | 5,2 (préfère l'actuelle à 4,9) | 5,7 (préfère l'actuelle à 4,4) | régression commune retirée : plus de corbeille Drive pour une note sortie du dossier (cascade de suppressions entre appareils) ; suivi distant décidé sur les seuls .md ; runner ne réécrit vaultFolder que s'il a suivi ; pointeur Drive renommé : nouveau posé avant l'ancien retiré. Plateau (moyenne 5,8 → 5,45) : arrêt, question à Amaury |
