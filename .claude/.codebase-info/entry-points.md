# Points d'entrée

*Last Updated: 2026-12-02*

## Démarrage du navigateur

La chaîne, dans l'ordre exact, de `apps/web/index.html` au premier rendu.

1. **Script pré-peinture**, `index.html`. Lit `localStorage["supernote-theme"]` et pose la classe de thème avant tout JavaScript React. Sans lui, flash de thème.
2. **`src/main.tsx`**. Appelle `installFreezeWatchdog()` **avant** React, pour dater le début de session côté diagnostic. En développement seulement, neutralise `performance.measure`, contournement d'un bug DevTools React 19 qui gèle l'onglet.
3. `StrictMode` est **désactivé** (`ENABLE_STRICT_MODE = false`). Les doubles effets de développement ne se manifestent donc pas, et un effet non idempotent peut passer inaperçu en local.
4. **`src/App.tsx`**. Un `AppErrorBoundary` de classe enveloppe le `RouterProvider`. C'est le filet pour tout ce qui est **hors** de l'arbre de routes.
5. **`src/router.tsx`**. Route racine `/` montée sur `RootLayout`, avec un second filet `RouteErrorBoundary` qui couvre le layout et toutes les pages.
6. **`src/RootLayout.tsx`**. Monte la pile de providers, puis l'`Outlet`.

## Pile de providers

L'ordre est significatif, du plus externe au plus interne.

```
ThemeProvider → ToastProvider → ConfirmProvider → NotificationsProvider
  → TrpcProvider → LocaleProvider → ShortcutProvider → SettingsProvider
    → PromptProvider → PwaVaultSetup → GitSyncProvider → OnlineSyncProvider
      → MountSyncProvider → ShellChromeProvider → <Outlet />
```

⚠️ **Un seul provider bloque réellement l'affichage** : `MessagesProvider`, dans `src/i18n/messages.tsx`, rend `null` tant que le fichier de traduction n'est pas chargé. Tout ce qui est sous lui attend.

`PwaVaultSetup` ne bloque **pas**, et c'est délibéré. Il rend toujours la même forme d'arbre, `{children}` plus un overlay conditionnel, pour que les enfants ne se démontent jamais. Un démontage relancerait l'initialisation du worker et pourrait perdre des mutations non vidées.

## Routage

`createBrowserRouter` de react-router-dom 6. Toutes les pages sont des enfants chargés paresseusement, un chunk Vite par page.

`lazyPage()` est un adaptateur : il convertit l'`export default` de chaque `app/<route>/page.tsx`, héritage du routeur par fichiers de Next, vers la forme `{ Component }` qu'attend react-router 6. Il absorbe aussi l'échec de chunk périmé en forçant **un** rechargement, limité à un toutes les 10 secondes via `sessionStorage`, pour ne pas boucler sur un build réellement cassé.

⚠️ Ce rechargement automatique peut surprendre pendant un débogage d'import.

La boîte mail est l'accueil : `/` et le repli `*` redirigent vers `/mail` par un `loader` `redirect`. Il n'y a pas de composant 404 dédié.

`/carte` (`app/carte/page.tsx`) : carte des liens, `KnowledgeGraph` sur `entities.graph` (arêtes de la table `mention`, plafond 5 000).

`/agenda` (`app/agenda/page.tsx`) : vues jour, semaine, mois, liste, sur le miroir Google Agenda ; `?new=1` ouvre l'éditeur (commande de palette « Nouvel événement »). Le panneau « Aujourd'hui » de `/mail` (`components/agenda/TodayPanel.tsx`) n'y charge pas les checklists des notes, pour ne pas lire toutes les notes sur l'accueil.

`/projets` (`app/projets/page.tsx`) : mes tickets Numérisk en échéancier et les epics en trames (`components/projets/Trame.tsx`, une maille par ticket) ; `?epic=`, `?ticket=`, et `?vue=epics` sur téléphone. `/numerisk/callback` reçoit le retour OAuth. `TicketPanelHost` (monté dans `RootLayout.tsx`) ouvre le panneau de lien et de création depuis n'importe quelle page via `openTicketPanel`.

`/tunnel` n'a pas de page propre : `app/mail/page.tsx` le rend quand `pathname === "/tunnel"` (plein écran `components/tunnel/Tunnel.tsx`, porté sur `body` en z-50 ; `?mode=campfire&scope=week|all` = passage un par un du feu de camp). `/feu-de-camp` (`app/feu-de-camp/page.tsx`) : liste hebdomadaire de ce qui a refroidi (mails, tâches, notes Inbox), « Laisser mourir » en Cendres ; push du lundi 9 h via la clé `campfire:lundi` du planning push.

## Les portes de navigation ne protègent rien

`src/lib/navigation/catalog.ts` définit `NavGate`, avec une seule valeur : `routines`. Mail, devenu l'accueil, n'a plus de porte.

⚠️ Une porte fermée **masque seulement l'entrée dans la navigation**. La route reste accessible par URL directe, et ni le routeur ni les pages ne relisent le drapeau. N'appuie jamais une logique de permission dessus.

La résolution des portes est **dupliquée à l'identique** dans `components/shell/Sidebar.tsx` et `components/shell/mobile/MoreDrawer.tsx`. Ajouter une porte au catalogue oblige à toucher les deux fichiers.

## Bascule desktop et mobile

`components/shell/AppShell.tsx` est le dispatcheur. Sous 768 pixels il rend `MobileShell`, sinon `ShellLayout`.

Le seuil est `MOBILE_MAX_WIDTH = 767` dans `hooks/useIsMobile.ts`, aligné sur le préfixe `md:` de Tailwind. Un override de développement existe via `?mobile=1|0|auto`, persistant en `sessionStorage`.

## Serveur de production

`apps/web/server.mjs`, lancé par le `Procfile`. Sert le `dist/` prébuild avec repli history-API et les types MIME corrects pour le wasm, les modules et les polices. Monte toujours `/api/unfurl` (titre d'une URL collée, `unfurl.mjs`, sans état ; en dev, le plugin `unfurlDevServer` de `vite.config.ts` branche le même handler). Monte `/api/sync/*` uniquement si `DATABASE_URL` est défini, plus le back-office `/admin` si `ADMIN_TOKEN` l'est aussi, et `/api/push/*` avec son planificateur si les clés VAPID le sont.

Avec `DATABASE_URL`, il monte aussi le partage : `/api/share/*`, `/s/<slug>` réécrit vers `share.html`, et l'événement `upgrade` du serveur HTTP, dont seul `/collab` est accepté (WebSocket Hocuspocus), le reste étant détruit. Un `process.once("SIGTERM")` vide les stockages Yjs en attente, 8 s au plus, puis sort. Voir [sharing.md](sharing.md).

## Deuxième entrée : la page invité

`apps/web/share.html` → `src/share/main.tsx` → `ShareApp`. C'est une entrée Vite à part (`build.rollupOptions.input`), sans coffre, sans worker, sans routeur, sans service worker. `public/sw.js` exclut `/s/`. En dev, le middleware de `vite.config.ts` (`shareDevServer`) réécrit `/s/*` vers `share.html` et branche `/collab`.

⚠️ **`/share` est pris par `share.html`** : une URL sans extension y est résolue (fallback HTML de Vite en dev, serveur statique en prod) avant le routeur SPA. D'où la route SPA **`/partage`** pour la cible de partage PWA.

## Entrées PWA

`public/manifest.json` déclare des `shortcuts` (Nouveau message `/mail?compose=1`, Nouvelle note `/mail?new=note`, Agenda, Todos) et un `share_target` : `POST /share-target` multipart est intercepté par `public/sw.js`, rangé dans le Cache Storage `share-inbox` (épargné par la purge d'activation), puis redirigé en 303 vers `/partage?pending=1`, qui crée une note Inbox (`src/app/share/page.tsx`). `/mail` consomme aussi `?thread=<id>&action=archive|read`, envoyé par les actions de notification quand le SW n'a pas de jeton.

## Build et scripts

| Commande | Effet |
|---|---|
| `pnpm dev` | serveur Vite sur le port 3100 |
| `pnpm build:packages` | compile les paquets vers leur `dist/` |
| `pnpm typecheck` | `tsc --noEmit` par workspace, via Turborepo |
| `pnpm test:e2e` | Playwright chromium, serveur de dev sur un port dérivé du worktree (3200-3599), routes préchauffées par `tests/e2e/global-setup.ts` ; sous WSL, netns isolé (voir patterns.md) |
| `pnpm lint` | `apps/web/scripts/check-ui-imports.mjs` : refuse tout import `@heroui/react` hors liste blanche |
| `pnpm scalingo-postbuild` | build de production, `@supernote/web` seul |

Voir aussi : [architecture.md](architecture.md), [communication.md](communication.md), [onboarding.md](onboarding.md).
