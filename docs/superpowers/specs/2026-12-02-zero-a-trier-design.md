# Zéro à trier : chaque pile se réveille à son moment

*2026-12-02 · option A choisie par Amaury*

## Intention

Amaury veut « voir plus clair, m'y retrouver », un « zéro inbox avancé ». Sa boîte ne descend jamais à zéro parce qu'elle sert à deux choses : sas d'arrivée et établi. Il range ce qui n'est pas fini dans des labels qui gardent INBOX, et il refuse que l'archive serve à ranger : « archive = perdu visuellement ». Cas déclencheur : les matrices de compétence, rangées dans le label `Matrice` en attendant de toutes les avoir, à sortir « tous d'un coup ».

Mesure de sa boîte (Gmail, 2026-12-02, 130 fils) :

- **23 fils sans pile**, dont 21 de moins de 2 jours : le vrai « à trier ». Il trie en 1 à 2 jours.
- **107 fils dans 17 piles**, dont 99 dans une seule. Les piles vivent longtemps par nature (developpement : médiane 167 jours).
- Les filtres Gmail laissent aussi des labels sur des fils de la boîte : contact@numerisk.fr, Perso, Administratif, Factures, Publicité, Bug et remontée clients, Commercial, aquamunia, Banque populaire, France 2030. L'IA Supernote en pose d'autres (`Supernote/…`).
- 9 piles sur 17 ont un rendez-vous dans son agenda sur 14 jours : Daily dev tous les jours (melvin et Logan y sont), CODIR jeudi, COGER mardi, 1 to 1 avec Frédéric et Hadrien. « todo melvin » n'a pourtant pas bougé depuis 161 jours.

## Objectifs

1. Un zéro atteignable chaque jour : la vue « À trier » ne contient que les fils sans pile.
2. Chaque pile revient d'elle-même au moment où il peut la traiter : réunion, personne, week-end.
3. Toutes les piles restent visibles d'un coup d'œil, avec leur taille et leur prochain réveil.
4. Traiter une pile en réunion, sujet par sujet ; sortir un lot d'un geste.

## Non-objectifs

- Rien ne change dans Gmail : INBOX et labels restent tels quels. Seuls « Fait » et « Sortir la pile » archivent, comme « Fait » aujourd'hui. Le label reste posé : le fil se retrouve sous son label dans Gmail.
- Pas d'IA, pas de classement automatique, aucun label posé à sa place.
- Pas de nombre attendu pour un lot (« 7/9 ») : Supernote ne le connaît pas.
- Le retrait du froid et du feu de camp est une décision à part, pas dans ce lot.

## Anti-objectifs (échec même si ça marche)

- Un fil qui sort de « À trier » sans apparaître dans une pile visible et comptée.
- Un label de filtre (Perso, Factures…) traité comme une pile : le fil disparaîtrait du sas sans qu'Amaury l'ait rangé.
- Une pile qui se « réveille » sur une réunion sans rapport (faux positif répété), ce qui ferait perdre confiance dans « Maintenant ».

## Contraintes

HeroUI v3 via `@supernote/ui`, mobile dans le même lot, système motion `--sn-*`, pas de toast (retour porté par le bouton, pastille « Annuler » pour l'action de masse), zéro test, vérification par `pnpm --filter @supernote/web typecheck` + `pnpm lint` + banc de captures jetable. Quota Gmail : au plus 1 appel `labels.get` par label et par jour.

## Approches

- **A. Zéro à trier, réveil des piles à leur moment (choisie).** Le zéro porte sur le sas. L'établi reste dans INBOX mais se range en piles visibles, que l'agenda réveille.
- B. Vrai zéro dans Gmail : les piles quittent INBOX en gardant leur label. Écartée : il les perdrait de vue dans Gmail et sur mobile, refusé pour Cendres.
- C. Rituel du matin dans le Tunnel, sur le sas seulement. Écartée : ne l'aide pas à s'y retrouver dans les piles.

## Conception

### 1. Ce qu'est une pile

Un label est une **pile** si les quatre conditions tiennent :

- label utilisateur (pas système, pas `CATEGORY_*`) ;
- son nom n'est pas une adresse (règle `EMAIL_LIKE` déjà dans `lib/mail-overlay.ts`) ;
- il ne commence pas par `Supernote/` (classement IA) et n'est pas `Cendres` ;
- **au moins 10 % de ses fils sont dans INBOX** : fils de la boîte portant le label ÷ `threadsTotal` du label.

Sur sa boîte, le seuil sépare net : la pile la plus diluée est à 19 % (voir avec aurelia, 6 sur 32), le filtre le plus concentré à 2 % (France 2030, 1 sur 54). Simulation : 17 piles détectées, exactement les siennes.

`threadsTotal` vient de `labels.get` (même appel que `getInboxCounts`), mis en cache 24 h par compte dans `localStorage`. **Total inconnu = pas une pile** : le fil reste dans « À trier », rien n'est caché.

### 2. Nature et réveil d'une pile

Dérivés du nom du label, sans IA, dans un module pur :

| Nature | Reconnue par | Réveil |
|---|---|---|
| Personne | `voir avec X`, `todo X`, `retour X` (regex `PERSON_LABEL` étendue) | prochain événement où X participe, tête-à-tête d'abord, sinon réunion de 8 personnes au plus (hors moi et boîtes partagées) |
| Réunion | mots du label tous dans le titre d'un événement (règle `matches` actuelle) | prochain événement correspondant |
| Week-end | nom contenant `weekend` / `week-end` | vendredi 18 h |
| Libre | tout le reste (developpement, Matrice, Todo/…) | aucun : « quand tu veux » |

Horizon : 14 jours. Une pile Personne sans événement dans l'horizon affiche « aucun rendez-vous » : c'est le seul signal de pile qui dort.

### 3. Vues dans /mail

- **« À trier »** remplace le libellé de l'onglet « Inbox ». Il exclut les fils qui portent une pile, en plus des groupes routés (inchangés). Sections actuelles conservées (On attend, À toi, Étoilés, temps). Vide = état zéro, sobre, avec le nombre de piles en dessous et un lien vers l'Établi.
- **« Maintenant »**, en tête de « À trier », remplace `MeetingAgendaStrip` : les piles dont le réveil tombe aujourd'hui (événement commencé aujourd'hui, en cours, ou fini depuis moins de 12 h) et les piles Week-end du vendredi 18 h au dimanche soir. Une ligne par pile : nom · nombre de fils · « Daily dans 20 min » · bouton Dépiler.
- **« Établi »**, nouvel onglet juste après « À trier » : une ligne par pile, triée par prochain réveil, puis « aucun rendez-vous », puis « quand tu veux » par taille. Chaque ligne : nom, nombre de fils, ancienneté du plus vieux, réveil. Clic = la liste des fils de la pile ; actions Dépiler et Sortir la pile.

Les onglets de groupe existants (Voir avec, Dev…) restent tels quels.

### 4. Dépiler et sortir

- **Dépiler** ouvre le Tunnel sur la pile (`/tunnel?pile=<labelId>`) : ses fils du plus ancien au plus récent. « Fait » archive (label gardé), « Pas maintenant » laisse le fil dans la pile. Retour à /mail en fin de file.
- **Sortir la pile** archive tous les fils de la pile d'un coup, label gardé. Le bouton porte le chargement puis la coche ; pastille « Annuler » 8 s qui remet INBOX.

### 5. Froid

Seuls les fils sans pile refroidissent (calcul de `/mail` et données du feu de camp). Un fil rangé ne pâlit plus.

### 6. Mobile

« À trier » et « Établi » prennent place dans le ruban d'onglets qui défile déjà. Lignes de pile de 44 px au moins. « Maintenant » au-dessus de la liste, comme la bande actuelle. Sortir la pile via le menu de la ligne (appui long ou ⋮). Dépiler = le Tunnel plein écran existant.

## Laissé au builder

Découpage des modules, forme exacte de la ligne de pile et de l'état zéro dans le registre Linear clair du projet, chemin d'archivage de masse (réutiliser l'action groupée existante), clé de cache des totaux.

## Vérification

Typecheck + lint, puis banc de captures jetable desktop et mobile : À trier avec et sans fils, Maintenant avec une réunion du jour, Établi, Tunnel en mode pile, Sortir la pile puis Annuler. Recaler sur sa vraie boîte : 17 piles, 23 fils à trier.
