# Tunnel, refroidissement et feu de camp : plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** ce qu'Amaury ne touche plus pâlit dans les listes, un feu de camp hebdomadaire (ou à la demande) envoie en Cendres ou rallume, et un Tunnel plein écran présente un élément à la fois.

**Architecture :** un module pur calcule l'état chaud/tiède/froid à partir des dates déjà connues (miroir mail, entités) et de « marques » synchronisées (`cooling_mark`, nouveau type système). Les Cendres d'un mail sont un label Gmail qui garde `INBOX`. Celles d'une tâche sont un champ, celles d'une note un dossier. Le Tunnel est une surcouche plein écran montée dans `MailPage` sur la route `/tunnel`, pour réutiliser `EmailThreadView` et le triage existants. Le feu de camp est une page autonome.

**Tech Stack :** React 19 + react-router, tRPC vers worker sql.js, HeroUI v3 via `@supernote/ui`, système motion `--sn-*`, Phosphor icons, Web Push existant.

**Spec :** `docs/superpowers/specs/2026-12-02-tunnel-feu-de-camp-design.md` (lire en entier avant toute tâche). Architecture : `docs/superpowers/specs/2026-12-02-tunnel-feu-de-camp-architecture.html`.

## Global Constraints

- Zéro test unitaire : pas de `*.test.ts`, pas de vitest. La logique pure se contrôle par des `console.assert` en fin de module (modèle : `lib/mail-age.ts`).
- Vérification de chaque tâche : `pnpm typecheck` et `pnpm lint` à la racine, tous deux verts. Aucun paquet `packages/*` n'est touché, donc pas de `build:packages`.
- Pas de commit sans demande explicite d'Amaury. Chaque tâche se termine par la liste des fichiers touchés, sans commit.
- UI : `@supernote/ui` (HeroUI v3). Boutons icône Phosphor + `Tooltip` du wrapper + `aria-label`. Pas de `<button>` nu, sauf geste DnD ou focus custom (exception documentée en mémoire).
- Pas de toast, sauf « Annuler » après une action en bloc destructive. Le retour passe par le bouton (`lib/action-feedback.tsx`).
- Motion : uniquement les tokens `--sn-ease-*` / `--sn-dur-1..5` et `lib/motion/`. Toute keyframe vit dans `@media (prefers-reduced-motion: no-preference)`. Rien ne tourne au repos (rAF arrêté, pas d'animation infinie hors écran visible).
- Pas de dégradé de couleur en fond de surface. La lumière vient d'éléments posés (foyer, point de fuite).
- Mobile dans la même tâche que le desktop : sous 768 px (`useIsMobile`), cibles ≥ 32 px, 48 px pour les gestes du Tunnel, aucun débordement horizontal.
- Seuils : tiède à **7 j**, froid à **14 j**. Feu de camp le **lundi à 9 h**. Push sans chiffre : « Feu de camp » / « Ce qui a refroidi t'attend ».
- Libellés exacts : section et label `Cendres`, dossier `Inbox/Cendres`, boutons « Laisser mourir (n) », « Un par un », « Rallumer », lien « Tout l'arriéré », vide « Rien n'a refroidi cette semaine », fin de Tunnel « Tunnel traversé · n éléments ».

## Review Focus

1. **Arriéré énorme** (milliers de fils froids en « Tout l'arriéré ») : la page reste fluide (rendu par tranches de 200 lignes, avec « Afficher plus ») et « Laisser mourir » passe par l'outbox, sans un appel Gmail par fil en direct. → Tâche 5, étape de vérification « arriéré ».
2. **Réponse reçue sur un fil en Cendres** : le fil quitte la section Cendres et retrouve sa place à la synchro suivante. → Tâche 2, auto-rallumage.
3. **Mode dégradé sans worker** (`mirrorAvailable()` faux) : `/feu-de-camp` et `/tunnel` affichent un état vide explicite, sans crash ni liste fausse. → Tâches 4 et 6.
4. **Label `Cendres` supprimé ou renommé dans Gmail** : il est recréé à la prochaine mise en cendres, et la section reste là avec 0. → Tâche 2.
5. **Glisser sur mobile dans une carte longue** : seul un geste horizontal au-delà du seuil valide, le défilement vertical du fil reste libre. → Tâche 6.

---

### Task 1 : socle du froid (module pur + marques synchronisées)

**Files :**
- Create : `apps/web/src/lib/cooling.ts`
- Create : `apps/web/src/lib/cooling-marks.ts`
- Modify : `apps/web/src/lib/vault-worker/seed-default-types.ts` (type à côté de `MAIL_ANNOTATION_TYPE_ID`, l.303 et l.370)
- Modify : `apps/web/src/lib/vault-worker/entity-helpers.ts:12,184` et `apps/web/src/lib/vault-worker/sync-routes.ts:31,373-377` (exclure le nouveau type de la recherche plein texte, comme les trois types mail)

**Interfaces :**
- Produces (`lib/cooling.ts`, pur, `now` injecté) :
  - `export const WARM_MS = 7 * DAY; export const COLD_MS = 14 * DAY;`
  - `export type CoolStage = "hot" | "warm" | "cold";`
  - `export function coolStage(touchedAt: number, now: number): CoolStage`
  - `export function coldSince(touchedAt: number): number` (= `touchedAt + COLD_MS`)
  - `export function inCampfireWindow(touchedAt: number, lastCampfireAt: number | null, now: number): boolean`. Vrai si l'élément est froid et que `coldSince` tombe dans `]lastCampfireAt, now]`. Sans feu de camp passé, la fenêtre couvre `]now - 7 j, now]`.
  - `export function nextCampfireAt(now: number): number` (prochain lundi 9 h locale, strictement après `now`)
  - `export type CoolKind = "mail" | "todo" | "note";`
  - `export interface CoolItem { kind: CoolKind; id: string; title: string; subtitle: string; touchedAt: number; ashed: boolean }`
  - `export const markRef = { rekindle: (k: CoolKind, id: string) => \`${k}:${id}\`, ash: (k: CoolKind, id: string) => \`ash:${k}:${id}\`, campfire: "campfire" } as const;`
  - `export function touchedAtOf(base: number, kind: CoolKind, id: string, marks: ReadonlyMap<string, number>): number` (= max(base, marque de rallumage))
- Produces (`lib/cooling-marks.ts`) :
  - `export const COOLING_MARK_TYPE_ID = "cooling_mark";` (même valeur que le seed, non importable côté client, voir `lib/mail-annotations.ts:3`)
  - `export const COOLING_MARKS_EVENT = "supernote:cooling-marks";`
  - `export async function loadCoolingMarks(): Promise<Map<string, number>>` (`entities.list` du type, champs `ref` → `at`)
  - `export async function setCoolingMark(ref: string, at: number): Promise<void>` (met à jour l'entité qui porte ce `ref`, sinon la crée via `entities.create`, puis émet `COOLING_MARKS_EVENT`)
  - `export async function setCoolingMarks(entries: ReadonlyArray<{ ref: string; at: number }>): Promise<void>` (variante groupée pour le bloc, un seul `entities.list` en entrée)

- [ ] **Step 1 : seed du type.** `COOLING_MARK_TYPE_ID = "cooling_mark"`, champs `{ id: "cm_ref", name: "ref", kind: "text", required: true }` et `{ id: "cm_at", name: "at", kind: "number" }`, `defaultPath: "@system/cooling"`, `fileNamePattern: "{ref}"`, icône `Snowflake`. Ajout aux deux listes d'exclusion FTS.
- [ ] **Step 2 : écrire `lib/cooling.ts`**, avec ces contrôles en fin de fichier :
  ```ts
  const D = 86_400_000, N = Date.UTC(2026, 11, 2, 12);
  console.assert(coolStage(N - 3 * D, N) === "hot" && coolStage(N - 8 * D, N) === "warm" && coolStage(N - 15 * D, N) === "cold");
  console.assert(inCampfireWindow(N - 15 * D, N - 7 * D, N) && !inCampfireWindow(N - 30 * D, N - 7 * D, N) && !inCampfireWindow(N - 8 * D, null, N));
  console.assert(touchedAtOf(1, "mail", "t", new Map([["mail:t", 5]])) === 5 && new Date(nextCampfireAt(N)).getDay() === 1);
  ```
- [ ] **Step 3 : écrire `lib/cooling-marks.ts`** sur le modèle de `lib/mail-annotations.ts` (lecture `entities.list`, `fromEntity` tolérant).
- [ ] **Step 4 : vérifier.** `pnpm typecheck && pnpm lint` doivent passer. Ouvrir l'app (`pnpm dev`) : la console ne montre aucun `Assertion failed`.

### Task 2 : mail — label Cendres, section, auto-rallumage, signe du froid

**Files :**
- Create : `apps/web/src/lib/mail-cendres.ts`
- Modify : `apps/web/src/lib/mail-sections.ts` (type l.25, titres l.43, ordre l.58, `buildMailSections` l.154, `DEFAULT_COLLAPSED` l.254)
- Modify : `apps/web/src/app/mail/page.tsx` (appel l.607-620, plus un effet d'auto-rallumage)
- Modify : `apps/web/src/components/mail/MailOverlayList.tsx` (ligne, l.~691-750)

**Interfaces :**
- Consumes : `coolStage`, `touchedAtOf`, `markRef`, `loadCoolingMarks`, `setCoolingMark`, `COOLING_MARKS_EVENT` (tâche 1).
- Produces (`lib/mail-cendres.ts`) :
  - `export const CENDRES_LABEL_NAME = "Cendres";`
  - `export function resolveCendresLabelId(labels: ReadonlyMap<string, string>): string | null` (même forme d'entrée que `resolveTodoLabelIds`)
  - `export async function ensureCendresLabel(clientId: string, known: LabelPairs): Promise<string>` (crée le label s'il manque, comme `ensureTodoLabels(clientId, known)` dans `mail-eisenhower.ts:75`)
  - `export function cendresOps(labelId: string, ash: boolean): { addLabelIds: string[]; removeLabelIds: string[] }`. Ne touche **jamais** à `INBOX`.
- Produces (`mail-sections.ts`) : `MailSectionId` gagne `"cendres"`. `buildMailSections(rows, now, todoLabelIds, isAwaiting, isPending, cendresLabelId: string | null = null)`. Un fil porteur du label va en `cendres` avant toute autre règle. La section est émise **même vide** quand `cendresLabelId` n'est pas nul. Elle est placée en dernier dans `SECTION_ORDER` et ajoutée à `DEFAULT_COLLAPSED`.

- [ ] **Step 1 : `mail-cendres.ts`**, avec `console.assert(cendresOps("L", true).removeLabelIds.length === 0 && !cendresOps("L", false).addLabelIds.includes("INBOX"))`.
- [ ] **Step 2 : section Cendres** dans `mail-sections.ts`, avec ce contrôle : `buildMailSections([], now, new Set(), undefined, undefined, "L")` renvoie une section `cendres` vide.
- [ ] **Step 3 : page.** Résoudre `cendresLabelId` depuis `labelNames` et le passer à `buildMailSections`. Écouter `COOLING_MARKS_EVENT` pour recharger les marques. **Auto-rallumage** : pour chaque fil chargé qui porte le label et dont `Date.parse(item.date)` est postérieure à la marque `markRef.ash("mail", id)`, appliquer `commitMutation({ threadId, kind: "modifyLabels", ...cendresOps(id, false) }, direct)` (modèle `useMailMirror.commitMutation`), puis `setCoolingMark(markRef.rekindle("mail", id), Date.now())`.
- [ ] **Step 4 : signe du froid.** `MailOverlayList` reçoit `coolStageOf?: (row: OverlayRow) => CoolStage`. La page le calcule pour les fils qui ne sont ni Todo, ni étoilés, ni « On attend », ni en Cendres, avec `touchedAt = touchedAtOf(Date.parse(item.date), "mail", id, marks)`. `warm` : texte de la ligne en `--text-secondary`. `cold` : texte en tertiaire, glyphe `Snowflake` 12 px et `Tooltip` « Froid depuis n j » (via `spanLabel` de `mail-age.ts`). Une ligne « À toi » garde sa braise **et** prend le signe. Contraste du titre ≥ 4,5:1 en clair comme en sombre.
- [ ] **Step 5 : vérifier.** `pnpm typecheck && pnpm lint` passent. Dans `/mail`, la section « Cendres (0) » apparaît repliée en bas, et un fil de plus de 14 j porte le givre.

### Task 3 : tâches et notes — Cendres et signe du froid

**Files :**
- Modify : `apps/web/src/app/todos/page.tsx` (requête l.365, rendu des groupes)
- Modify : `apps/web/src/components/todos/TodoRow.tsx` (`TodoRowData` l.25 : `ashedAt?: number | null; coolStage?: CoolStage`)
- Modify : `apps/web/src/components/notes/FileTree.tsx` (ligne de note l.~2781, à côté de `<Ember>`)

**Interfaces :**
- Consumes : tâche 1.
- Produces : une tâche est en Cendres quand son champ d'entité `ashedAt` (nombre, epoch ms) est non nul. Seules les tâches `kind === "standalone"` (entités `todo`) peuvent aller en Cendres en v1. Les tâches projetées depuis une case à cocher de note sont **exclues** du froid (chemin d'écriture différent, cf. spec « Laissé au builder »).

- [ ] **Step 1 : `/todos`.** Exclure `ashedAt` des groupes habituels. Ajouter en bas un groupe « Cendres » replié, avec son compteur toujours visible. Signe du froid comme en tâche 2 : `touchedAt = touchedAtOf(Date.parse(entity.updatedAt), "todo", id, marks)`. Exclues : faites, ou `dueDate`/`scheduledAt` dans le futur.
- [ ] **Step 2 : arbre des notes.** Les notes dont `folderPath` vaut exactement `Inbox` (pas `Inbox/Cendres`) prennent le signe tiède/froid sur `touchedAtOf(Date.parse(updatedAt), "note", id, marks)`. La braise `<Ember>` reste prioritaire sous 24 h, car les deux sont exclusives par construction. Le dossier `Inbox/Cendres` s'affiche comme n'importe quel dossier.
- [ ] **Step 3 : mobile.** Même signe dans la liste mobile des tâches et des notes, sans changer la taille des cibles.
- [ ] **Step 4 : vérifier.** `pnpm typecheck && pnpm lint` passent. Une tâche autonome non modifiée depuis 15 j porte le givre dans `/todos`.

### Task 4 : données et actions du froid, partagées

**Files :**
- Create : `apps/web/src/components/cooling/useCoolingData.ts`
- Create : `apps/web/src/components/cooling/useCoolingActions.ts`

**Interfaces :**
- Consumes : tâches 1 et 2, `mirrorListThreads(accountId, { labelId: "INBOX", limit: 10000 })`, `useMailMirror(clientId, accountId)`, `useMoveNote()`, `trpcVanillaClient.entities.list/update`.
- Produces :
  - `export type CampfireScope = "week" | "all";`
  - `export function useCoolingData(scope: CampfireScope): { status: "loading" | "ready" | "unavailable"; items: CoolItem[]; lastCampfireAt: number | null; reload: () => void }`. `items` = éléments froids non en Cendres, filtrés par `inCampfireWindow` si `scope === "week"`, triés du plus anciennement froid au plus récent. `"unavailable"` si `mirrorAvailable()` est faux ou s'il n'y a ni `clientId` ni `accountId` (lus comme `app/mail/page.tsx:261-263`). Les exclusions mail sont celles de la tâche 2 (« On attend » via `subjectTally` de `lib/mail-tour.ts:131`, même prédicat que `page.tsx:615`).
  - `export function useCoolingActions(): { ash: (items: readonly CoolItem[]) => Promise<void>; rekindle: (item: CoolItem) => Promise<void>; unash: (items: readonly CoolItem[]) => Promise<void>; closeCampfire: () => Promise<void> }`
    - `ash` : mail → `ensureCendresLabel` puis `commitMutation` avec `cendresOps(id, true)` (outbox, jamais d'appel direct en boucle) ; tâche → `entities.update({ fields: { ashedAt: now } })` ; note → `moveNote(id, "Inbox/Cendres")`. Puis `setCoolingMarks` avec `markRef.ash` pour chacun.
    - `rekindle` : l'inverse si l'élément est en Cendres (note → `moveNote(id, "Inbox")`), puis `setCoolingMark(markRef.rekindle(kind, id), now)`.
    - `unash` : annulation d'un `ash` groupé, sert au bouton « Annuler ».
    - `closeCampfire` : `setCoolingMark(markRef.campfire, now)`.

- [ ] **Step 1 : `useCoolingData`**, avec chargement parallèle (miroir, labels, tâches, notes `Inbox`, marques), rechargé sur `COOLING_MARKS_EVENT`.
- [ ] **Step 2 : `useCoolingActions`.** L'ordre compte : la mutation d'abord, la marque ensuite, pour qu'un échec ne laisse pas une marque orpheline. En cas d'échec, l'erreur remonte à l'appelant, qui l'affiche sur le bouton.
- [ ] **Step 3 : vérifier.** `pnpm typecheck && pnpm lint` passent.

### Task 5 : page feu de camp

**Files :**
- Create : `apps/web/src/app/feu-de-camp/page.tsx`
- Create : `apps/web/src/components/cooling/Campfire.tsx` (le foyer : flamme + braises montantes)
- Modify : `apps/web/src/globals.css` (classes `.sn-campfire-*`, voisines de `.sn-ember` l.1223)
- Modify : `apps/web/src/router.tsx` (route `feu-de-camp`, à côté de `habits` l.107)

**Interfaces :**
- Consumes : tâche 4.
- Produces : la route `/feu-de-camp?scope=all` ; le lien « Un par un » vers `/tunnel?mode=campfire&scope=<scope>`.

- [ ] **Step 1 : liste groupée.** Trois groupes (Mails, Tâches, Notes), chacun avec son compteur. Une case par ligne, **tout coché par défaut**. Chaque ligne indique « froid depuis n j » et porte un bouton icône « Rallumer ». Rendu par tranches de 200 lignes par groupe avec « Afficher plus ». Lien « Tout l'arriéré » quand `scope=week`, retour « Cette semaine » quand `scope=all`.
- [ ] **Step 2 : actions.** « Laisser mourir (n) » → `ash(cochés)`, retour sur le bouton (chargement puis coche), puis pastille « Annuler » 6 s (`unash`), puis `closeCampfire()` si `scope === "week"`. « Un par un » → navigation vers le Tunnel en mode feu de camp. « Rallumer » sur une ligne → `rekindle`, et la ligne sort.
- [ ] **Step 3 : scène.** Fond sombre chaud **uni**. En bas, `<Campfire>` : une flamme en SVG animée en CSS, et des braises en particules (au plus 24 éléments DOM, ou un canvas qui coupe son rAF quand la page est cachée ou en reduced-motion). Le foyer éclaire les lignes proches par un `box-shadow` coloré sur les lignes, jamais par un dégradé de fond. Laisser mourir : les lignes cochées se désagrègent (opacité, flou et translation vers le bas, décalage de 30 ms par ligne, plafonné à 12 lignes animées, les autres disparaissent sans effet). Rallumer : la ligne prend la lueur `--sn-ember` puis remonte. État vide : « Rien n'a refroidi cette semaine », le feu seul. État `unavailable` : « Le feu de camp a besoin du coffre local », sans liste.
- [ ] **Step 4 : mobile.** Liste pleine largeur, barre du bas collante « Laisser mourir (n) » + « Un par un », cibles de 48 px, `useMobileTitle("Feu de camp")`, aucun débordement horizontal à 360 px.
- [ ] **Step 5 : vérifier.** `pnpm typecheck && pnpm lint` passent. `/feu-de-camp?scope=all` sur la vraie boîte : défilement fluide, et « Laisser mourir » sur 3 éléments puis « Annuler » laisse les labels Gmail inchangés (contrôle à l'œil dans Gmail web). Pas de mise en cendres massive sur la vraie boîte sans accord d'Amaury.

### Task 6 : le Tunnel

**Files :**
- Create : `apps/web/src/components/tunnel/Tunnel.tsx` (scène, pile en profondeur, lumière, gestes)
- Create : `apps/web/src/components/tunnel/useTunnelQueue.ts`
- Modify : `apps/web/src/app/mail/page.tsx` (monte `<Tunnel>` quand `pathname === "/tunnel"`, et lui passe le rendu `EmailThreadView` du fil courant et `triageThread`)
- Modify : `apps/web/src/router.tsx` (`{ path: "tunnel", lazy: lazyPage(() => import("./app/mail/page")) }`)
- Modify : `apps/web/src/globals.css` (classes `.sn-tunnel-*`)

**Interfaces :**
- Consumes : tâche 4 (`useCoolingData`, `useCoolingActions`), `triageThread(id, "archive")` de la page (le « Fait » actuel), `entities.update({ fields: { done: true } })` pour une tâche.
- Produces :
  - `export type TunnelMode = "active" | "campfire";`
  - `export type TunnelEntry = { kind: "mail"; threadId: string } | { kind: "todo"; id: string; text: string; dueDate: string | null } | { kind: "note"; id: string; title: string; excerpt: string };`
  - `export function useTunnelQueue(mode: TunnelMode, scope: CampfireScope): { queue: TunnelEntry[]; index: number; done: number; total: number; next: () => void; later: () => void; status: "loading" | "ready" | "unavailable" }`. File figée à l'entrée. En mode `active` : mails Todo, puis Étoilés, puis « À toi » (priorité de `buildMailSections`, `mail-sections.ts:175-183`), puis tâches en retard, puis tâches du jour. En mode `campfire` : `useCoolingData(scope).items`.
  - `<Tunnel mode queue renderThread={(threadId) => ReactNode} onDone={(e: TunnelEntry) => Promise<void>} onExit={() => void} />`

- [ ] **Step 1 : file.** `useTunnelQueue`. `later()` envoie l'élément courant en fin de file, **sans aucun appel Gmail ni store** (le « Reporter » de `mail-triage.ts` n'est pas utilisé).
- [ ] **Step 2 : gestes.** Mode `active` : `e` = Fait, `→` ou `n` = Pas maintenant. Mode `campfire` : `e` = Laisser mourir, `→` ou `n` = Rallumer. `Échap` = sortir vers `/mail` (ou `/feu-de-camp` en mode feu de camp). Vérifier qu'aucun de ces raccourcis ne double ceux de `lib/mail-shortcuts.ts` pendant que le Tunnel est monté : le Tunnel capture et stoppe les touches. `r` et les autres actions du fil restent celles d'`EmailThreadView`.
- [ ] **Step 3 : scène.** Plein écran (portail, au-dessus du shell). L'élément courant est au premier plan. Les 3 suivants sont empilés derrière (`translateZ` et `scale` décroissants, assombris), comme les parois d'un tunnel. Au point de fuite, un disque lumineux de couleur fixe, dont le rayon grandit avec `done / total`. Fait ou Laisser mourir : la carte part vers l'avant et sort du cadre (`--sn-ease-glide`, `--sn-dur-4`), et la pile avance d'un cran. Pas maintenant ou Rallumer : la carte recule au fond. Fin de file : la lumière remplit l'écran (`--sn-dur-5`), puis « Tunnel traversé · n éléments » et un bouton « Sortir ». En reduced-motion, tout devient instantané. État `unavailable` explicite.
- [ ] **Step 4 : mobile.** Glisser horizontalement (Pointer Events) : la carte suit le doigt avec une rotation ≤ 6°. Seuil de 30 % de la largeur. Le bord se teinte vers l'action (Fait ou Mourir = `--sn-ember`, Plus tard ou Rallumer = teinte froide). Le défilement vertical reste natif (`touch-action: pan-y`). Deux boutons de 48 px en barre du bas, toujours visibles.
- [ ] **Step 5 : entrées.** Un bouton icône `Tooltip` « Tunnel » dans l'en-tête de `/mail` (desktop) et dans `useMobileHeaderActions` (mobile).
- [ ] **Step 6 : vérifier.** `pnpm typecheck && pnpm lint` passent. Parcourir 5 éléments au clavier, puis 5 au doigt en émulation mobile (banc `tests/e2e/helpers` bootCloud, mode cloud). Dans Gmail, seuls les éléments « Fait » ont changé.

### Task 7 : navigation et rendez-vous du lundi

**Files :**
- Modify : `apps/web/src/components/shell/TopBar.tsx` (titre l.36, plus une entrée « Feu de camp » avec le compteur `useCoolingData("week").items.length` quand il est > 0)
- Modify : `apps/web/src/components/shell/mobile/MoreDrawer.tsx`, `MobileTopBar.tsx:36,60` (titre et entrée)
- Modify : `apps/web/src/lib/push/push-client.ts:8` (`PushCategory` + `"campfire"`)
- Modify : `apps/web/src/lib/push/PushScheduleRunner.tsx:40-110` (ligne `campfire`)
- Modify : `apps/web/push-backend.mjs:4-5,31`, `apps/web/public/sw.js` (catégorie, partagée, interrupteur)
- Modify : `apps/web/src/components/settings/tabs/NotificationsTab.tsx` (interrupteur « Feu de camp », à côté de celui des habitudes)

**Interfaces :**
- Consumes : `nextCampfireAt` (tâche 1).
- Produces : `schedule.campfire = [{ key: "campfire", fireAt: nextCampfireAt(now), title: "Feu de camp", body: "Ce qui a refroidi t'attend", url: "/feu-de-camp", joinUrl: "" }]`, filtré par `ahead()`.

- [ ] **Step 1 : entrées de navigation**, desktop et mobile. Le compteur se calcule de façon paresseuse : ne pas monter `useCoolingData` sur chaque page si cela relit tout le miroir. Le calculer au plus une fois par minute, ou sur `COOLING_MARKS_EVENT`.
- [ ] **Step 2 : push.** La catégorie `campfire` est partagée par le salon (comme `habit`), activée par défaut. Comme les autres, elle exige un salon protégé.
- [ ] **Step 3 : vérifier.** `pnpm typecheck && pnpm lint` passent. `PUT /api/push/schedule` contient une ligne `campfire` pour le lundi suivant (onglet réseau).

### Task 8 : juges

**Files :**
- Modify : `.claude/juge/grille-ui.md` (décisions verrouillées du 2026-12-02 : Tunnel et feu de camp validés dans leur principe, Cendres = label qui garde INBOX, rien d'archivé en automatique, pas de dégradé de fond)
- Create : `.claude/juge/journal-tunnel-feu-de-camp.md`

- [ ] **Step 1 : captures légendées**, desktop (1440×900) et mobile (390×844), clair et sombre. Tunnel : début, milieu, fin. Feu de camp : semaine, vide, arriéré. `/mail` avec la section Cendres et une ligne froide. `/todos` avec le groupe Cendres.
- [ ] **Step 2 : tours de juges** selon le skill `juge` : 2 juges Opus en parallèle, cible 9, au plus **3 tours**, on corrige seulement ce que les deux citent. Ensuite, on s'arrête et on demande à Amaury, captures à l'appui, sa note sur 10.
