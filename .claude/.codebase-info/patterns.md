# Motifs et pièges

*Last Updated: 2026-12-02*

Les motifs récurrents du dépôt, et surtout les contraintes que le code ne dit pas tout seul. Commence par la section sur les propriétés de champ qui disparaissent si tu touches aux champs, c'est le piège le plus coûteux. Les pièges de la co-édition sont dans [sharing.md](sharing.md).

## Result plutôt qu'exception

`@supernote/core/result` fournit `ok(v)` et `err(e)`. Le projet préfère un retour explicite au `throw` pour tout ce qui peut échouer de façon attendue. Les exceptions restent pour l'inattendu.

## ⚠️ Pourquoi une propriété de champ disparaît au rechargement

C'est le piège numéro un. Le symptôme est cruel : la valeur est bien écrite, elle disparaît au rechargement, et **rien n'erreur**.

1. Le worker est un **pass-through**. `schemasList` et `schemasCreate` (`worker-router.ts`) sérialisent `entity_type.fields` en JSON brut, sans validation.
2. **Zod ne s'exécute pas à l'exécution.** Le routeur tRPC de `@supernote/ipc` n'est importé que comme type (`AppRouter`, dans `lib/trpc/browser-link.ts`). Le worker est une table de routes, et aucun `createCaller` n'existe dans l'app. Les schémas zod, `FieldDefinitionSchema` et `FieldValueSchema` compris, contraignent seulement le typage.
3. La clé se perd dans les **adaptateurs écrits à la main** : `ipcFieldToCore` et `coreFieldToIpc` recopient une liste fixe de propriétés.

Les couches à toucher, dans l'ordre :

| Étape | Fichier | Action |
|---|---|---|
| 1 | worker | rien, il passe déjà la clé |
| 2 | `packages/ipc/src/schemas/schemas.ts` | déclarer la clé dans `FieldDefinitionSchema`, pour le typage |
| 3 | `apps/web/src/components/schemas/adapters.ts` | `ipcFieldToCore` **et** `coreFieldToIpc` : c'est là qu'elle disparaît |
| 4 | `ColumnEditorSidebar.tsx` | `FieldEditForm`, état, rendu, sauvegarde |

⚠️ `@supernote/ipc` est consommé via **dist**. Après l'étape 2, `pnpm --filter @supernote/ipc build`, sinon le typage ne voit pas la clé.

## Deux vocabulaires, un traducteur

Le worker stocke la forme IPC, le domaine parle la forme core. `type` côté IPC contre `kind` côté core, `formulaExpr` contre `expression`.

`apps/web/src/components/schemas/adapters.ts` est le **seul** traducteur, dans les deux sens. Les seeds anciens stockent `kind` au lieu de `type`, donc l'adapter accepte les deux.

⚠️ Le type `personne` a lui aussi deux vocabulaires : la fiche `/contacts` lit `emails`, `phones`, `organisationId`, `social` (listes JSON), la base « Personnes » lit `email`, `phone`, `company`, `role`, `linkedin`. Écrire ou chercher un contact depuis ailleurs doit toucher les deux, comme `apps/web/src/lib/contact-from-email.ts`.

## ⚠️ Le cycle dist

Les paquets `@supernote/*` sont consommés par leur `dist/`, jamais par leur source. Aucun alias Vite ne réécrit vers `src/`, et le commentaire de `apps/web/vite.config.ts` le dit explicitement.

Conséquence : **modifier le TypeScript d'un paquet n'a aucun effet tant que `pnpm build:packages` n'a pas tourné.** Il n'y a pas de mode watch dans `turbo.json`.

Une exception utile : le CSS de l'éditeur est exporté depuis `src/`, donc un simple rechargement suffit pour une modification de style. ⚠️ Vite dev ne reprend pas toujours une modification de `packages/editor/src/styles/editor.css` seule : `touch apps/web/src/globals.css` force la recompilation.

## ⚠️ Pièges ProseMirror

Deux bugs vécus, tous deux coûteux à retrouver.

**Le MutationObserver.** Toute mutation d'attribut DOM sur un élément du sous-arbre `.ProseMirror`, par exemple un `setAttribute` depuis un écouteur `selectionchange`, est vue par l'observer de ProseMirror. Pendant la conversion d'un bloc vers un NodeView React, il re-parse et re-résout la sélection à la frontière du groupe, et les frappes partent dans le mauvais bloc. Pour marquer un bloc visuellement, passe **toujours** par une balise `<style>` dynamique dans le `<head>`, keyée sur `data-id`.

**La sélection collapsée.** Un toggle React sur un contrôle de la barre de formatage flottante qui monte un sous-menu au clic collapse la sélection, donc la barre se démonte avant que le menu paraisse. Le motif qui marche est dans `editorChrome.tsx` : capturer les bornes à l'ouverture, geler la boîte dans une ref, restaurer la sélection juste avant d'appliquer le style.

**Les pastilles inline.** Une pastille `contenteditable=false` (tag, mention, wikilink) ne porte **jamais** de `tabindex` : un clic lui donnait le focus, l'éditeur le perdait, et Effacer ne l'atteignait plus. Comme la pastille n'est pas sélectionnable, `tag.ts` place lui-même le caret avant ou après elle au `mousedown`, selon la moitié cliquée.

**Texte injecté dans un bloc.** Un widget de décoration entre dans le `textContent` du bloc. Le chevron du repli de section (`sectionFold.ts`) faisait lire « Gamma› » au plan et à la barre collante. Chevron et compteur passent par `::before` / `content: attr(data-label)` dans `editor.css`, jamais par un nœud texte.

**Ids de bloc instables.** BlockNote régénère les `data-id` à chaque chargement d'une note : un lien profond `?block=<id>` ne retrouve rien. Le lien vers un titre est `?heading=<ancre>`, slug du texte (`headingUrl` dans `NoteOutline.tsx`), qui prime sur la reprise de position.

**Dédoublonnage forcé.** `vite.config.ts` force un exemplaire unique de chaque paquet ProseMirror. Deux copies déclenchent `RangeError: Duplicate use of selection JSON ID cell`, parce que ces paquets enregistrent des classes au chargement du module.

## Vue de note : chrome et pièges tactiles

- **Barre « Plan » collante** (`OutlineStickyBar`, `NoteOutline.tsx`) : titre courant + prop `trailing` qui porte le bouton curseurs (déplie la barre d'outils `#note-meta-bar`), la largeur de lecture (desktop) et la loupe (mobile). Elle se masque pendant une recherche.
- **Recherche** (`NoteFind.tsx`, Mod+F) : dans le flux en tête de colonne, plus de loupe flottante. Surlignage par `CSS.highlights` (`sn-find`, `sn-find-current`).
- **Minimap** (`NoteMinimap.tsx`, canvas, pas de clone DOM) : sous ~600 px de colonne elle devient un rail de 20 px. Pastilles de tags à droite, repères de recherche sur une bande gauche (`--sn-find-mark`, `--sn-find-current-mark`). En rail, une note sans tag ne trace **rien**. Sur mobile, le rail n'apparaît qu'au défilement et pendant une recherche. Couleur d'un tag : `tag.color`, injectée par `useTagColors.tsx` dans une `<style>` du head (`--sn-tag-color`), changée au clic droit sur la pastille du texte ou de la minimap ; la minimap relit la couleur calculée de la pastille et repeint sur l'événement `supernote:tag-colors`. `tags.update` crée la ligne `tag` manquante (un tag tapé dans une note n'en a pas toujours).
- **Tailles de titres** : `@container (max-width: 560px)` sur `.sn-editor-wrapper` (`container-type: inline-size`), pas une media query. La colonne rétrécit aussi sur desktop quand les panneaux sont ouverts.
- ⚠️ **Appui long** (`hooks/useLongPress.ts`) : quand l'appui long a tiré, `onTouchEnd(e)` fait `preventDefault`. Sinon le clic de compatibilité émis au relâcher retombe sur la ligne, hors du menu ouvert dessous, et le referme. Les appelants doivent transmettre l'événement (`{...longPress}` le fait).
- ⚠️ **Palette cmdk contrôlée** (`CommandPalette.tsx`) : remettre l'état à zéro **à la fermeture**, pas à l'ouverture. À l'ouverture, le reset écrase la présélection du premier élément « Récents » (`lib/recent-notes.ts`).

## Blocs personnalisés BlockNote

Treize blocs dans `packages/editor/src/blocks/`, assemblés par `packages/editor/src/schema.ts` en un schéma combiné.

Deux façons de déclarer, selon le besoin :
- `createBlockSpec` et `createInlineContentSpec` pour un rendu figé, comme `callout`, `mention`, `tag`, `wikilink`.
- `createReactBlockSpec` et `createReactInlineContentSpec` pour un rendu React dynamique, comme `databaseView`, `formula`, `googleSheet`, `gmailMessage`.

Un bloc qui dépend de données d'exécution reçoit son renderer par contexte, via un provider, plutôt que par import direct.

Mentions dans le markdown : l'éditeur écrit `@[Nom complet](entity:ID)` (`serialization/serialize.ts`), relit aussi l'ancien `@nom` sur un seul mot (`parse.ts`), et le scanner de backlinks du worker (`MENTION_REF_RE`) résout l'id avant le nom. Un `@Nom Prénom` nu était coupé au rechargement et perdait sa cible.

## Mouvement

Toute animation passe par les tokens `--sn-*` de `apps/web/src/globals.css` et par le moteur de `apps/web/src/lib/motion/`. **Jamais** framer-motion, react-spring, ni cubic-bezier ad hoc.

Transition CSS pour un état discret, moteur JavaScript pour une valeur continue. Animer `transform` et `opacity`, pas `width` ni `top`.

Le mode de saisie se décide **au pointeur, jamais à la largeur** : `.sn-reveal` pour une affordance secondaire, `.sn-hit` pour le plancher tactile de 32 pixels.

⚠️ `.sn-pressable` est défini **après** `.sn-motion-colors`. Empiler les deux fait gagner la transition de la première et perdre l'ease couleur.

⚠️ Glisser horizontal sur une carte qui contient un conteneur défilant : Chromium rend le panoramique horizontal à chaque scroller, le geste finit en `pointercancel`. Poser `touch-action: pan-y` sur **tous** les descendants (`.sn-tunnel-card *`), pas seulement la carte. Sinon, le motif touch events non passifs de `SwipeableRow`.

⚠️ `useMobileBack` fait `history.back()` quand la vue se ferme, et le `popstate` rappelle le handler : une vue qui enchaîne les fils (Tunnel) referme le suivant et tourne sans fin. Le passer à `null` dans ce cas.

## Design system : `@supernote/ui` d'abord, garde `pnpm lint`

`apps/web/src` passe par les wrappers de `@supernote/ui` (`Button`, `Input`, `Textarea`, `Select`, `Badge`, `Card`, `Tooltip`…). Il n'importe de `@heroui/react` que neuf noms en liste blanche : `Spinner`, `Popover`, `ListBox`, `ListBoxItem`, `ProgressBar`, `TabsRoot`, `TabList`, `Tab`, `Key`. Ces noms n'ont pas de wrapper. `apps/web/scripts/check-ui-imports.mjs`, lancé par `pnpm lint` en CI, échoue sur tout autre nom, y compris en import multi-ligne, aliasé ou `import type`. Pour un composant HeroUI hors liste, ajoute d'abord un wrapper dans `packages/ui`, ou étends la liste en connaissance de cause.

Géométrie décidée : `Button size="sm"` = `h-9 md:h-8`, `text-sm`, coins `radius-md`. Le `Select` du wrapper affiche la valeur choisie. Il accepte `renderValue(option)` pour une valeur riche (pastille) et `triggerClassName` pour un déclencheur compact.

⚠️ Le `Button` de `@supernote/ui` rend toujours un `HeroButton variant="ghost"`, dont `.button--ghost` (hors `@layer`) écrase les fonds Tailwind. Seules primary, secondary, tertiary et danger portent `!` ; ghost (défaut) et outline n'en ont pas, pour que les couleurs passées en `style` inline gagnent.

⚠️ La règle svg du `Button` HeroUI étire toute icône à 24 px : dans une ligne-bouton (liste /mail), une icône sans `style={{ width, height }}` inline grandit la ligne de 4 px.

⚠️ La règle globale `:focus-visible` de `globals.css` est hors `@layer` : elle bat `focus-visible:outline-none`. Un champ « nu » qui signale son focus autrement (soulignement de la ligne, cf. `ComposeModal.tsx`) doit écrire `focus-visible:outline-none!`.

## ⚠️ Passes IA de fond

Une passe IA de fond (`lib/ai/InboxAutoSort.tsx`, `components/mail/CommitmentsRunner.tsx`) est montée dans `RootLayout` et gardée par `isAiRuntimeAllowed()` (jamais sur mobile), `isAiConfigured()` et un flag localStorage `supernote.ai.*` que les e2e coupent (`AI_FLAGS` dans `tests/e2e/helpers.ts`). Ajoute le flag d'une nouvelle passe à `AI_FLAGS`, sinon tous les e2e connectés à Gmail appellent `127.0.0.1:11434`. Une analyse dure plusieurs secondes : relis l'état persistant juste avant d'écrire (`analyzeAndSave` dans `lib/mail-commitments.ts`), sinon une décision prise pendant l'analyse est écrasée. Exception connue : les réponses rapides mail (`instantReplies`) appellent encore Ollama sur mobile.

## Retour d'action : le bouton, pas le toast

L'utilisateur refuse les toasts de confirmation. `apps/web/src/lib/action-feedback.tsx` porte le retour sur le bouton : `useActionFeedback()` rend `run(fn, onError?)`, qui ne lève jamais, et `<FeedbackIcon>` montre spinner, coche ou avertissement à la place de l'icône. Succès déjà visible dans l'UI : rien. Erreur d'un bouton : message dans son `Tooltip`, ou bandeau `role="alert"` dans un composeur ou une modale. Un `toast` ne reste que pour un échec sans contrôle d'origine ni rollback visible, ou pour « Annuler » une action destructrice (corbeille, fenêtre d'annulation d'envoi de `useDeferredSend`). Le module mail est migré ; le reste de l'app ne l'est pas encore.

## Raccourcis clavier : un seul registre

Tout raccourci passe par `useShortcut(s)` (`lib/keyboard/`), écouteur unique en capture dans `ShortcutProvider`. Séquences « g m » (espace entre les pas, repère « g … » à l'écran), touches simples coupées dans un champ, un menu/listbox ouvert ou sous une modale (`aria-modal`). Un handler qui renvoie `false` laisse passer la touche : c'est ainsi que `j`/`k` (`lib/keyboard/list-cursor.ts`, lignes marquées `data-kb-item`) cèdent au clavier du mail, qui garde son propre écouteur (`useMailKeyboard`, accords `g i/t/s`). Raccourcis de navigation = champ `shortcut` de `NAV_ITEMS` (`lib/navigation/catalog.ts`), affiché dans le rail et la palette. Aide `Ctrl+/` générée depuis le registre ; `;` pose des lettres d'accès (`components/command/LetterHints.tsx`). Couvert par `tests/e2e/25-navigation-clavier.spec.ts`.

## ⚠️ Deux versions de zod coexistent

| Paquet | zod |
|---|---|
| `@supernote/core` | ^3.24.0 |
| `@supernote/ipc` | ^4.4.3 |

Les API de zod 3 et 4 diffèrent. Un schéma copié d'un paquet à l'autre ne se comporte pas forcément pareil, en particulier sur le stripping et les messages d'erreur.

## ⚠️ Changer un défaut de réglage n'atteint pas les navigateurs existants

`SettingsProvider` (`apps/web/src/components/settings/SettingsContext.tsx`) écrit l'objet de réglages **entier** dans `supernote.settings` dès le montage. Chaque défaut en vigueur au premier lancement se fige donc dans le stockage local, et modifier `defaults.ts` ne change rien pour un navigateur déjà passé par l'app. C'est ainsi que `llama3.2` a survécu à deux changements du modèle par défaut.

Pour retirer un ancien défaut, ajoute-le à une migration du type `migrateIa` (`defaults.ts`, `RETIRED_DEFAULT_MODELS`), appliquée par **les deux** lecteurs de la clé : `loadInitialSettings` dans `SettingsContext.tsx` et `readPersistedIa` dans `lib/ai/settings.ts`. Le second lit le stockage sans attendre le Provider, et les effets des composants enfants passent avant l'écriture de celui-ci.

Pour **forcer** un nouveau défaut une seule fois, pose un drapeau et lis-le dans le JSON **brut**, pas dans l'objet fusionné avec les défauts (qui porte déjà le drapeau à `true`) : `migrateNotifications(n, parsed.notifications?.pushDefaultApplied === true)` réactive `pushSubscribed` une fois par appareil, puis respecte le choix de l'utilisateur.

Côté Ollama, tout `createOllamaClient` doit recevoir `defaultModel` (`settings.ia.ollamaModel` ou `getAiSettings().model`). Sans lui, le client choisit seul dans `PREFERRED_MODELS` de `@supernote/ai`, `llama3.2:3b` en tête, et ignore les réglages.

## ⚠️ Le worker est un fil unique

Une relecture lourde (tout le miroir paginé par 500, 10 000 notes avec corps) met en file chaque requête suivante : ouvrir un fil sur /mail attend derrière. Un compteur de navigation (`components/cooling/useColdCount.ts`) se relit donc au plus tous les quarts d'heure, au retour sur l'onglet, ou après une rafale de marques calmée, jamais à chaque événement.

## /mail : « À trier » et piles

Un label utilisateur est une **pile** (`lib/mail-piles.ts`, `detectPiles`) si au moins 10 % de ses fils sont dans INBOX : les filtres Gmail (contact@…, Factures) en ont ≈ 2 %. Le total vient de `labels.get`, mis en cache 24 h par compte (`components/mail/usePileTotals.ts`) ; **total inconnu = pas une pile**, le fil reste à trier. L'onglet `inbox` (libellé « À trier ») exclut les fils de pile déjà lus (`inPileAndRead`, via `pileIdsRef` dans `computeVisible`) : une réponse non lue y revient jusqu'à sa lecture ; les labels `Sujet/…` ne sont jamais des piles ; l'onglet `etabli` et la bande « Maintenant » (`components/mail/Piles.tsx`) les montrent avec leur réveil, calculé depuis l'agenda par `eventFit` (`lib/mail-agenda.ts`). Le Tunnel actif garde toute la boîte, piles comprises ; `/tunnel?pile=<labelId>` dépile une seule pile. Le froid ignore les fils rangés en pile.

## ⚠️ Transactions SQL du worker : synchrones

`runInTransaction` (`vault-worker/sql.ts`) fait BEGIN IMMEDIATE, puis COMMIT ou ROLLBACK, **sans await**. Le worker ne sérialise pas les RPC : un `await` dans la transaction laisse une autre requête écrire au milieu. Tout ce qui est appelé dedans doit être synchrone, `applyEntityTags` compris (`entity-helpers.ts`), et les transactions ne s'imbriquent pas. `entities.create/update/delete` et chaque op de `syncApplyOps` y passent. Les I/O (`.md` écrit avant le SQL, récursion des relations inverses) restent hors transaction. `18-entity-atomicity.spec.ts` vérifie le rollback.

## Vérification

Pas de test unitaire, c'est une décision. `pnpm typecheck`, `pnpm lint` (garde d'imports), plus `pnpm test:e2e` : 99 tests Playwright chromium dans 22 specs, à `--workers=2` (les seules `20-qol-notes` et `21-notes-dnd` prennent ~7 min). Le `webServer` reçoit `DATABASE_URL=file:./e2e-share.db` (ignoré par git), donc la synchro, le push et le partage tournent en e2e. `07-share.spec.ts` joue propriétaire et invité dans deux contextes. `07-push.spec.ts` pousse dans le service worker par CDP (`ServiceWorker.deliverPushMessage`) et exige `channel: "chromium"` : le headless shell refuse `showNotification`.

Deux amorces dans `tests/e2e/helpers.ts`. `bootDegraded` pose `supernote.degraded` : pas de worker, rendu seulement. `bootCloud(page, { googleAccount? })` ouvre un coffre cloud neuf sur un **vrai worker OPFS** (seul mode où miroirs, modèles et routes worker tournent) et remplace GIS par un faux ; `mockGoogleApis(page, handler)` intercepte `www.googleapis.com` et rend le journal des appels. Pour semer des notes : `workerCall` (route worker depuis la page), `seedNote`, `openNote`. Tout nouveau scénario worker ou Google va là (`04-agenda.spec.ts`, `05-templates.spec.ts`, `06-mail.spec.ts`), pas dans un banc jetable. Gmail n'est pas sur `www.googleapis.com` : `06-mail.spec.ts` route lui-même `gmail.googleapis.com` pour servir une boîte d'un fil. Le serveur de test tourne sur un port dérivé du chemin du worktree (`sha256(__dirname)`, plage 3200-3599) en `--strictPort` et sans `reuseExistingServer` : chaque worktree a son serveur Vite, et le 3100, tenu par un service Windows invisible depuis WSL, reste évité. `NAV_ROUTES` (helpers) liste les routes testées par `03-navigate`.

⚠️ Routes chargées en `lazy` : sur un Vite froid, le premier accès dépasse le timeout de 5 s d'`expect`. `tests/e2e/global-setup.ts` visite chaque route de `NAV_ROUTES` (dégradé et cloud) avant la suite pour payer cette compilation hors budget ; toute nouvelle route testée doit y passer, via `NAV_ROUTES` ou le préchauffage cloud. Deux `pnpm test:e2e` simultanés dans le même worktree échouent désormais au démarrage (port déjà pris), c'est voulu.

⚠️ **Sous WSL2, la suite tourne dans un namespace réseau isolé.** En réseau miroir, WSL retire puis remet l'IP d'eth0 toutes les ~26 s. Chromium vide alors ses pools de sockets en `ERR_NETWORK_CHANGED`, localhost compris : page blanche, worker en erreur, test différent à chaque run. `playwright.config.ts` détecte WSL et relance le run via `unshare -rn`, avec la seule boucle locale et la garde `SUPERNOTE_E2E_NETNS=1`. Dans ce namespace, il n'y a ni internet ni service de l'hôte (Ollama réel) : tout appel externe doit être mocké. Sur ce poste, une seule exécution e2e à la fois, à 2 workers au plus.

⚠️ Les fichiers de `tests/` n'appartiennent à aucun workspace, donc `pnpm typecheck` **ne les couvre pas**, et Playwright transpile sans vérifier les types.

Voir aussi : [database.md](database.md), [modules.md](modules.md), [coding-style.md](coding-style.md).
