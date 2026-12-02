# Journal juges — Tunnel et feu de camp

Cible 9/10 (grille-ui.md + décisions verrouillées du 2026-12-02). 3 tours au plus.


## Tour 1 — 2026-12-02

- Juge 1 : 5,8 (Caractère 6 · Lisibilité 6 · Utilité 5,5 · Finition 5,5 · Mobile 6)
- Juge 2 : 6,1 (Caractère 6,5 · Lisibilité 6,5 · Utilité 6 · Finition 5,5 · Mobile 5,5)
- Défauts communs corrigés :
  1. Froid illisible dans /mail : une balle froide perd sa braise (givre à la place, âge et liseré éteints).
  2. Âge du feu de camp = jours sans activité (même chiffre que /mail), titre explicite ; sous-titre des tâches = échéance.
  3. Tunnel : lumière sortie de la scène (plus rognée par l'en-tête), cartes du fond teintées par la lumière, titres seulement sur la 1ʳᵉ carte de la pile, fin = orbe au centre + bilan (faits / pour plus tard).
  4. Cartes tâche/note du Tunnel : échéance + « sans activité depuis », contenu centré.
  5. Feu de camp mobile : foyer collant en bas, bande du shell repeinte.
  6. Feu de camp vide : plus de barre d'actions ni de second foyer.
  7. Todos : givre déplacé à droite (titres alignés).
- Vrai bug : « Pas maintenant » répété faisait tourner la file sans fin → un seul report par élément.
- Non retenus (un seul juge) : flamme « Rallumer » identique au bouton, pied qui tranche la carte, couleur du libellé « Laisser mourir » dans le Tunnel.

## Tour 2 — 2026-12-02

- Juge 1 : 6,6 (+0,8) — préfère la nouvelle version (Caractère 7 · Lisibilité 6,5 · Utilité 6,5 · Finition 6 · Mobile 6,5)
- Juge 2 : 7,2 (+1,1) — préfère la nouvelle version (ordre A/B inversé) (7,5 · 7 · 7,5 · 6,5 · 7)
- Vrai bug trouvé avant le tour : spinner sans fin dans le Tunnel mobile (useMobileBack de /mail refermait le fil suivant).
- Défauts communs corrigés :
  1. Vue fil d'un mail froid (Tunnel) : braise du dernier message éteinte, « attend ta réponse depuis » en gris avec givre.
  2. Lumière en sombre : ambre au lieu de crème (plus de kaki), dégradé sans bord ; fin mobile réduite (scale 2,6).
  3. Lignes froides de /mail +4 px : la règle svg du bouton HeroUI étirait le flocon à 24 px → taille fixée.
  4. /todos : givre et date en colonnes fixes (plus de flocon ni d'enveloppe qui dansent).
  5. Feu de camp mobile : foyer dans la barre du bas, au-dessus des boutons, plus jamais sur la liste.
  6. « 19 j » : espace insécable.
- Non retenus (un seul juge) : compteur « À TOI » orange, palier tiède invisible, « Sortir » pâle sur ambre, halo sous le compteur mobile.

## Tour 3 — 2026-12-02 (dernier, arrêt réglementaire)

- Juge 1 : 6,9 (+0,3) — préfère la nouvelle version (7 · 7 · 7 · 6,5 · 7)
- Juge 2 : 6,8 (−0,4) — préfère quand même la nouvelle version (ordre inversé) (7 · 7 · 6,5 · 6,5 · 6,5) → plateau, pas régression.
- Défauts communs restants (non corrigés, pour un éventuel tour suivant) :
  1. Carte du Tunnel : titre collé sous l'étiquette de la carte arrière, moitié basse vide, c'est la vue fil standard dans un cadre.
  2. Cendres plus « vivantes » que le froid : ligne Cendres à pleine encre, pastille « Cendres » redondante, flamme « Rallumer » orange saturé ; la flamme sert à garder ET à laisser mourir.
  3. Feu de camp absent de la barre du bas mobile (seulement dans « Plus »), pas de badge.
- Divergence : la lumière (J1 garder l'ambre, J2 redonner un bord au disque).
- Capture feu-vide refaite (la modale « Ouverture du vault » était passée dans la capture).
- Note d'Amaury : en attente.

## Changement d'angle — 2026-12-02 (option 1 choisie par Amaury)

Correctifs sur les 3 défauts communs du tour 3 :
1. Carte du Tunnel = vraie carte : quatre bords, hauteur ajustée au contenu (min 340 px, max écran), ombre portée ; vue fil sans `min-h-full` en mode Tunnel (le composeur suit le contenu) ; titre 19/22 px avec 20 px d'air au-dessus ; carte arrière réduite à un murmure (12 px, gris, sans graisse).
2. Cendres éteintes : lignes /mail du label Cendres en `data-cool="ashed"` (encre éteinte, pas de braise, étiquette « Cendres » retirée car redondante avec la section) ; /todos Cendres : « Rallumer » gris, flèche de retour, révélé au survol ; flamme réservée à « Laisser mourir » (Tunnel et feu de camp : Rallumer = flèche de retour).
3. Mobile : pastille du nombre de froids sur l'onglet « Plus ».
Correctifs de revue de code finale appliqués avant (9 importants), dont braise rendue aux lignes À toi froides (spec l.70).

## Tour 4 — 2026-12-02 (1er tour du nouvel angle)

- Juge 1 : 6,8 — préfère la nouvelle version (ancienne estimée 6,1) (7 · 7 · 6,5 · 6,5 · 7)
- Juge 2 : 6,8 — préfère la nouvelle version sur les 5 critères, ordre A/B inversé (ancienne estimée 6,0) (7 · 6,5 · 7 · 6,5 · 7)
- Lecture : la note absolue stagne (6,9/6,8 → 6,8/6,8) mais la comparaison directe gagne +0,7 → plateau absolu, pas oscillation.
- Correctifs (communs aux deux ou vrais bugs) :
  1. Halo de fin (les deux) : échelle 4 → 2,4 (mobile 2,1) + disque à bord net qui s'allume ; « Sortir » en bouton plein.
  2. Retard masqué par le froid (les deux) : échéance passée en rouge sur la ligne de tâche, givrée ou non.
  3. Bug : lignes À toi froides 37 px au lieu de 35 (givre en ligne) → givre hors flux, accroché à l'âge.
  4. Bug : « Rallumer » invisible sans survol dans les Cendres de /todos → toujours visible, gris.
  5. Banc : capture tunnel-debut prise pendant « Ouverture du vault » → attente ajoutée.
- Non retenus : entrée du Tunnel peu visible (spirale sans libellé, ⋮ mobile) — touche la barre /mail, à trancher par Amaury ; pastille Annuler qui flotte dans le vide ; feu de camp clair = îlot sombre (décision de scène unique) ; ombre claire sous la carte en sombre.
