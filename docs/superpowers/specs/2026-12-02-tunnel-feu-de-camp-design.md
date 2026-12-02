# Tunnel, refroidissement et feu de camp : design

*2026-12-02. Story à ouvrir. Spec non commitée sans demande.*

## Intention

Supernote montre tout en même temps : des listes, des compteurs, des sections. Deux manques, retenus par Amaury parmi les idées « avec du caractère » :

1. **Le Tunnel** : un mode plein écran qui ne montre qu'une chose à la fois. Deux gestes seulement, puis la suivante arrive. Le but est d'avancer sans voir la pile.
2. **Tout refroidit** : ce qu'on ne touche plus pâlit dans les listes. Une fois par semaine, le **feu de camp** présente ce qui est devenu froid. On rallume, ou on laisse mourir.

Exigence d'Amaury : des effets sympas, jolis, immersifs, avec du caractère. Le résultat passe aux juges (skill `/juge`, grille `.claude/juge/grille-ui.md`).

## Décisions d'Amaury (verrouillées)

- Rien ne disparaît de la vue. Archiver, c'est « perdu visuellement ».
- Un mail laissé mourir reçoit le label Gmail **`Cendres`** et **reste dans l'Inbox Gmail**, comme les labels `Todo/…`. Dans `/mail`, il a sa propre section « Cendres ».
- Les notes à soi restent des mails. Rien dans ce chantier ne les convertit.
- Approche « 1+2 » : le feu de camp est une **liste groupée** (traitement en bloc), et il peut aussi se passer **un par un dans le Tunnel**.
- Effets soignés, immersifs, avec du caractère.

## Objectifs

- Passer en revue ce qui attend une action, un élément à la fois, au clavier sur desktop et au geste sur mobile.
- Voir d'un coup d'œil, dans les listes existantes, ce qui refroidit.
- Une fois par semaine, décider en quelques minutes du sort de tout ce qui a refroidi, même s'il y en a des centaines.

## Non-objectifs

- Aucun tri automatique, aucune IA : l'ordre vient des règles existantes. L'« aiguillage » a été rejeté le 2026-11-24.
- Aucun archivage **automatique**, ni dans Gmail ni en local. Le seul geste qui archive reste le « Fait » d'Amaury, inchangé (*choix de Claude* : c'est son geste quotidien, renommé à sa demande le 2026-09-29).
- Ne refroidissent pas : les notes hors `Inbox/` (un wiki relu sans être modifié ne doit pas finir en cendres), les mails étoilés ou rangés en Todo, les tâches à échéance future.
- Pas de réglage des seuils dans l'interface pour la v1.

## Anti-objectifs (échec même si ça marche)

- Un mail ou une note devient introuvable.
- Le Tunnel ressemble à un client mail en plein écran, sans identité propre.
- Le feu de camp oblige à passer 300 cartes une par une.
- Un toast de confirmation. Le retour passe par le bouton (`lib/action-feedback.tsx`).

## Approches considérées

1. **Deux surfaces (retenue, avec la 2)** : Tunnel `/tunnel` en plein écran, un élément à la fois, et feu de camp `/feu-de-camp` en liste groupée par type. Tient le volume (~300 mails par jour).
2. **Feu de camp un par un dans le Tunnel** : un seul composant, mais des centaines de cartes. Retenue comme **mode secondaire** du feu de camp (« passer un par un »).
3. **Pas de page dédiée** : le Tunnel comme mode de `/mail`, le froid comme section en bas de liste. Écartée : le rituel disparaît, et l'immersion avec.

## Le refroidissement

### Toucher, chaud, tiède, froid

| Élément | « Touché » = | Exclu |
|---|---|---|
| Fil mail (Inbox) | date du dernier message, ou date de rallumage | Todo, Étoilés, « On attend » (ça attend les autres, à relancer, pas à enterrer), déjà en Cendres |
| Tâche ouverte | dernière modification, ou date de rallumage | faite, échéance ou planification future |
| Note de `Inbox/` | `updatedAt`, ou date de rallumage | notes hors `Inbox/`, et `Inbox/Cendres/` |

*Choix de Claude* : un fil en Cendres qui reçoit un nouveau message **se rallume tout seul**. Le client retire le label `Cendres` à la synchro suivante, sinon la réponse resterait cachée dans une section repliée.

Ouvrir un fil ne compte pas comme le toucher : lire n'est pas décider. *Choix de Claude.*

Seuils (*choix de Claude*, constantes dans un seul module) : **tiède à 7 jours**, **froid à 14 jours**.

### Signe visuel dans les listes

La braise a déjà deux sens. Sur une note, elle veut dire « modifiée il y a moins de 24 h » (`FileTree.tsx`, `Ember`). Sur un mail « À toi », elle veut dire « urgent, ça attend » (`mail-age.ts`, `heatLevel`). Le froid a donc **son propre signe** et ne touche pas aux braises :

- **Tiède** : le texte de la ligne descend d'un cran de contraste (niveau secondaire).
- **Froid** : la ligne passe au niveau tertiaire, avec un petit glyphe de givre et une infobulle « froid depuis 12 j ». Le contraste reste ≥ 4,5:1 sur le titre, car une ligne froide doit rester lisible.
- Les lignes « À toi de répondre » gardent leur braise. L'urgence l'emporte sur le froid, mais elles **entrent quand même** au feu de camp quand elles sont froides.

Surfaces concernées : liste `/mail` (`MailOverlayList.tsx`), `/todos`, arbre et liste des notes pour `Inbox/`.

### Cendres

| Élément | Laisser mourir = | Rallumer = |
|---|---|---|
| Fil mail | ajoute le label Gmail `Cendres` (créé au besoin, comme `mail-eisenhower`), garde `INBOX` | retire `Cendres`, note la date de rallumage |
| Tâche | marque « en cendres » (date) | retire la marque, note la date |
| Note `Inbox/` | déplace dans le dossier `Inbox/Cendres/` (visible dans l'arbre) | revient dans `Inbox/`, note la date |

- Dans `/mail`, une section **« Cendres »** se place après « Plus ancien », repliée par défaut. Son en-tête et son compteur restent visibles **même à 0**. Ce mécanisme n'existe pas encore : `buildMailSections` supprime les sections vides (`mail-sections.ts:190`), et le repli par défaut est une liste en dur (`:254`). Il faut donc l'ajouter.
- Dans `/todos`, un groupe « Cendres » en bas, replié, avec son compteur visible.
- Les **dates de rallumage** doivent suivre d'un appareil à l'autre, via une entité synchronisée du coffre, comme `mail_commitment`. Ne **jamais** les ranger dans `email_ai_cache` (miroir partagé, piège connu).

## Le Tunnel (`/tunnel`)

### File

Une seule file, dans cet ordre (*choix de Claude*) :

1. Mails en Todo (labels `Todo/…`), puis Étoilés, puis « À toi de répondre ». C'est la **priorité de classement** de `buildMailSections` (`mail-sections.ts:175-183`), pas l'ordre d'affichage de `/mail`, qui est l'inverse. « On attend » n'entre pas : ça attend les autres, pas toi.
2. Tâches en retard, puis tâches du jour.

La file est figée à l'entrée, et le compteur restant reste visible.

### Gestes

| | Desktop | Mobile |
|---|---|---|
| Fait | `e` (mail = le « Fait » actuel ; tâche = cochée) | glisser vers la droite, ou bouton |
| Pas maintenant | `→` ou `n` : l'élément repart en fin de file **pour cette session seulement**. Rien n'est écrit dans Gmail, et le « Reporter » actuel n'est **pas** utilisé (il sort le mail de l'Inbox et garde la date en local) | glisser vers la gauche, ou bouton |
| Répondre / agir | les actions habituelles du fil (`EmailThreadView`), `r` répondre | barre d'actions du fil |
| Sortir | `Échap` | bouton fermer, ou geste retour |

Mode feu de camp (« passer un par un ») : mêmes gestes, mais **Rallumer / Laisser mourir** remplacent **Fait / Pas maintenant**.

### Direction visuelle (caractère)

Signature : **la profondeur**. L'élément courant est au premier plan. Les 2 ou 3 suivants s'empilent derrière lui en perspective, plus petits et plus sombres, comme les parois d'un tunnel. Au fond, une **lumière** grandit à mesure que la file se vide, sans être un fond dégradé (un dégradé en fond de surface a été rejeté le 2026-10-26) : c'est un élément lumineux posé au point de fuite, en couleur fixe.

- **Fait** : la carte part vers l'avant et sort du cadre. La suivante avance d'un cran en profondeur (`--sn-ease-glide`).
- **Pas maintenant** : la carte recule et se range au fond de la pile.
- **Fin de file** : la lumière remplit l'écran, puis apparaît un écran de sortie sobre (« Tunnel traversé · 23 éléments »).
- **Mobile** : la carte suit le doigt avec une rotation légère. Le seuil de validation est marqué par la teinte du bord, et des boutons de 48 px sont toujours présents.
- Durées : `--sn-dur-3/4/5` du système motion (`lib/motion`). Aucune lib d'animation ajoutée. Sous `prefers-reduced-motion`, tout devient instantané.

## Le feu de camp (`/feu-de-camp`)

### Quoi est présenté (décision d'Amaury, 2026-12-02 : « chaque semaine + quand je veux »)

- **Par défaut**, le feu de camp ne présente que ce qui a refroidi **depuis le dernier feu de camp**. Il faut donc retenir la date du dernier feu de camp (synchronisée entre appareils, avec les rallumages). Avant le premier feu de camp, la fenêtre couvre les 7 derniers jours.
- Un lien **« Tout l'arriéré »** affiche tout ce qui est froid, quel que soit l'âge, à tout moment. Il passe par la même liste et les mêmes gestes.
- L'arriéré non présenté reste pâli dans les listes. Il est visible et n'est jamais perdu.
- Laisser mourir en bloc : appels Gmail par lots, en passant par l'outbox existante.

### Liste groupée

- Trois groupes : Mails, Tâches, Notes `Inbox/`, chacun avec son compteur. Chaque ligne indique depuis quand l'élément est froid.
- **Tout est coché par défaut.** Tu décoches ce que tu veux rallumer, ou tu cliques « Rallumer » sur la ligne.
- Action principale : **« Laisser mourir (n) »**. Elle envoie en Cendres tout ce qui est coché. Le retour se fait sur le bouton, avec un « Annuler » quelques secondes (action en bloc, la seule exception tolérée aux toasts).
- Action secondaire : **« Passer un par un »** ouvre le Tunnel en mode feu de camp sur la même file.
- Desktop : 3 colonnes ou une liste à sections, au choix du builder. Mobile : une liste pleine largeur, avec une barre du bas collante (« Laisser mourir (n) » + « Un par un »).

### Direction visuelle (caractère)

La scène est **sombre et chaude**. En bas, un **feu** : un élément vivant, avec flamme animée et **braises qui montent** (particules légères en CSS ou canvas, coupées en reduced-motion). Il éclaire les cartes les plus proches : la lumière vient de l'élément, ce n'est pas un fond dégradé.

- **Laisser mourir** : les lignes se désagrègent en cendres qui tombent vers le feu, puis le compteur des Cendres s'incrémente.
- **Rallumer** : la ligne prend une lueur de braise et remonte hors de la liste.
- **Écran vide** : « Rien n'a refroidi cette semaine », avec le feu seul.

### Rendez-vous hebdomadaire

- **Lundi à 9 h** (*choix de Claude*), notification push **sans chiffre** : « Feu de camp : ce qui a refroidi t'attend ». En effet, `PushScheduleRunner` fige le texte au moment où il planifie (`PushScheduleRunner.tsx:51-106`), donc un N serait une prévision du dernier appareil ouvert, fausse le lundi. Nouvelle catégorie `campfire` : `CATEGORIES`, `SHARED` et préférences dans `push-backend.mjs:4-5,31`, plus `sw.js`. Elle exige un salon protégé, comme les autres. Le lien ouvre `/feu-de-camp`.
- La page reste accessible à tout moment. Le compteur d'éléments froids est visible dans la navigation (rail desktop et `MoreDrawer` mobile). Une nouvelle surface du `TopBar` exige son équivalent mobile.

## Contraintes

- HeroUI v3 via `@supernote/ui`. Boutons icône + `Tooltip` + `aria-label`.
- Mobile dans le même lot : shell `components/shell/mobile/`, `useMobileTitle`, `useMobileHeaderActions`, cibles ≥ 32 px (48 px pour les gestes du Tunnel).
- Système motion (`--sn-*`, `lib/motion/`), pas de framer ni d'easing ad hoc.
- Gmail : appels par lot, en lisant d'abord le miroir. Le goulot, ce sont les appels API.
- Zéro test unitaire. Vérification par `pnpm build:packages`, `pnpm typecheck` et `pnpm lint`, plus des captures desktop et mobile pour les juges.

## Laissé au builder

- Ce qui porte la marque « en cendres » d'une tâche (champ de l'entité ou entité de rallumage). Les tâches tirées des cases à cocher de notes peuvent être exclues en v1 si elles ne sont pas inscriptibles par ce chemin : le dire.
- Technique des particules (CSS ou canvas), à condition de ne rien coûter au repos.
- Raccourci global pour entrer dans le Tunnel (vérifier les conflits dans `mail-shortcuts.ts`) et emplacement du bouton d'entrée sur `/mail` et sur mobile.

## Juges

Grille `.claude/juge/grille-ui.md`. Cible 9/10. Le verdict d'Amaury prime, et les juges plafonnent vers 7,5 sur `/mail`. À ajouter aux décisions verrouillées de la grille : le Tunnel et le feu de camp sont **validés dans leur principe** par Amaury (2026-12-02), seule leur exécution est jugée. Au plus 3 tours, puis on s'arrête et on lui demande.
