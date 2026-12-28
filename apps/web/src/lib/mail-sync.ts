/**
 * mail-sync — reconciliation engine between the local Gmail mirror and Gmail.
 *
 * Gmail is the source of truth. This engine keeps the mirror tables in step:
 *
 *  - fullSync       — seed the inbox + labels, stamp the account historyId cursor.
 *  - incrementalSync — pull deltas via history.list since the stored historyId,
 *                      re-fetch only the touched threads still in the inbox,
 *                      upsert. Falls back to a full sync when the historyId
 *                      expired (404).
 *  - ensureThread     — read a thread mirror-first: zero Gmail calls when the
 *                      mirror is complete, else fetch + background-mirror.
 *  - flushOutbox    — push pending optimistic mutations to Gmail, then ack/fail.
 *  - syncMailbox    — the orchestrator: flush outbox, take what the sync room
 *                      already holds, then pull (incremental or full).
 *
 * Network I/O reuses gmail.ts primitives; persistence goes through the mail.*
 * tRPC procedures. A per-account in-flight guard prevents overlapping syncs.
 */

import {
  getGmailProfileFull,
  listHistory,
  getThreadSummaries,
  searchThreadsPage,
  listLabels,
  ccKnown,
  getThread,
  getThreadsFull,
  modifyThreadLabels,
  modifyThreadsLabels,
  trashThread,
  untrashThread,
  isTransientGmailError,
  type EmailThread,
  type GmailLabel,
} from "@/lib/gmail";
import type { GmailPriority } from "@/lib/gmail-budget";
import { trpcVanillaClient } from "@/lib/trpc/client";
import {
  emitOutboxChange,
  handled,
  mirrorAvailable,
  mirrorGetThread,
  mirrorListThreads,
  toThreadInput,
  MAIL_SYNCED_EVENT,
  MAIL_SYNC_PROGRESS_EVENT,
  MAIL_SYNC_STATE_EVENT,
} from "@/lib/mail-mirror";
import { onlineSyncCaughtUp } from "@/lib/online-sync/OnlineSyncProvider";
import { swKvSet } from "@/lib/sw-kv";
import { GoogleApiError, GoogleAuthError, googleQuotaBlockedUntil } from "@/lib/google-api";

/** Gmail query that defines what the mirror seeds + tracks as "the list". */
export const MIRROR_SYNC_QUERY = "in:inbox";
/** Pages of 50 threads seeded on a full sync (cap to bound the cold-start cost). */
const FULL_SYNC_PAGES = 4;
// Un fil raté par l'historique Gmail (changement pas encore visible au moment
// de la lecture) resterait périmé partout : l'adoption du curseur partagé
// empêche les autres appareils de le revoir. Le full sync le rattrape.
const FULL_RECONCILE_MS = 6 * 60 * 60_000;
const PAGE_SIZE = 50;
/** Attente du salon avant de tirer Gmail : au-delà, la passe part de ce qui est reçu. */
const SHARED_MIRROR_WAIT_MS = 15_000;

function toLabelInput(l: GmailLabel) {
  return { id: l.id, name: l.name, ...(l.color ? { color: l.color } : {}) };
}

/**
 * Pure: which mirrored inbox threads have left the inbox after a full sync.
 * Gmail lists newest first: on a truncated sync, a mirror thread absent from the
 * fetched set but newer than the oldest fetched one has left; older ones are
 * indistinguishable from "beyond the fetch window" and stay.
 */
export function computeFullSyncRemovals(
  mirrorInbox: readonly { id: string; date: string }[],
  fetchedIds: readonly string[],
  reachedEnd: boolean,
): string[] {
  const fetched = new Set(fetchedIds);
  const absent = mirrorInbox.filter((t) => !fetched.has(t.id));
  if (reachedEnd) return absent.map((t) => t.id);
  // ponytail: date d'en-tête ≠ internalDate Gmail ; un expéditeur à l'horloge fausse peut évincer du miroir un fil hors fenêtre
  const cutoff = Math.min(
    ...mirrorInbox.filter((t) => fetched.has(t.id)).map((t) => Date.parse(t.date) || Infinity),
  );
  return absent.filter((t) => (Date.parse(t.date) || 0) > cutoff).map((t) => t.id);
}

/** Des fils viennent d'être écrits en cours de passe : la liste peut les montrer sans attendre la fin. */
const emitSyncProgress = () => window.dispatchEvent(new CustomEvent(MAIL_SYNC_PROGRESS_EVENT));

// ── Per-account in-flight guard ─────────────────────────────────────────────
const inFlight = new Map<string, Promise<void>>();

/**
 * Full reseed of the inbox + labels; stamps the historyId cursor. Chaque page
 * est écrite dès sa lecture : un refus de quota en cours de route garde ce qui
 * est lu, et le curseur n'est posé que sur une passe complète. Seuls les fils
 * dont le historyId diffère du miroir sont relus (threads.get coûte 40 unités).
 */
export async function fullSync(clientId: string, accountId: string): Promise<void> {
  const { gestureSeq: readAt } = await trpcVanillaClient.mail.getState.query({ accountId });
  const profile = await getGmailProfileFull(clientId, "sync");
  const labels = await listLabels(clientId, "sync").catch(() => [] as GmailLabel[]);
  const mirrorHistory = new Map(
    await trpcVanillaClient.mail.listThreads
      .query({ accountId, labelId: "INBOX", limit: 500 })
      .then((r) => r.items.map((it) => [it.id, it.historyId ?? null] as const))
      .catch(() => []),
  );

  const fetchedIds: string[] = [];
  let pageToken: string | undefined;
  let reachedEnd = false;
  let firstFailure: Error | undefined;
  for (let i = 0; i < FULL_SYNC_PAGES; i++) {
    let page: Awaited<ReturnType<typeof searchThreadsPage>>;
    let summaries: Awaited<ReturnType<typeof getThreadSummaries>>;
    try {
      page = await searchThreadsPage(clientId, MIRROR_SYNC_QUERY, { maxResults: PAGE_SIZE, pageToken, priority: "sync" });
      const stale = page.items.filter((t) => !t.historyId || mirrorHistory.get(t.id) !== t.historyId).map((t) => t.id);
      summaries = await getThreadSummaries(clientId, stale, "sync");
    } catch (err) {
      firstFailure = err instanceof Error ? err : new Error(String(err));
      break;
    }
    firstFailure ??= summaries.failed[0];
    const missing = new Set(summaries.missing);
    fetchedIds.push(...page.items.map((t) => t.id).filter((id) => !missing.has(id)));
    await trpcVanillaClient.mail.syncUpsert.mutate({
      accountId,
      readAt,
      threads: summaries.items.map(toThreadInput),
      ...(i === 0 && labels.length ? { labels: labels.map(toLabelInput) } : {}),
    });
    if (summaries.items.length > 0) emitSyncProgress();
    if (firstFailure) break;
    pageToken = page.nextPageToken;
    if (!pageToken) {
      reachedEnd = true;
      break;
    }
  }
  if (firstFailure) throw firstFailure;

  const existing = await trpcVanillaClient.mail.listThreads
    .query({ accountId, labelId: "INBOX", limit: 500 })
    .then((r) => r.items)
    .catch(() => []);

  await trpcVanillaClient.mail.syncUpsert.mutate({
    accountId,
    readAt,
    removeThreadIds: computeFullSyncRemovals(existing, fetchedIds, reachedEnd),
    historyId: profile.historyId || undefined,
    markFullSync: true,
  });
}

/**
 * Pull deltas since `startHistoryId`. Returns false when the cursor expired
 * (caller should fall back to a full sync).
 */
export async function incrementalSync(
  clientId: string,
  accountId: string,
  startHistoryId: string,
): Promise<boolean> {
  const { gestureSeq: readAt } = await trpcVanillaClient.mail.getState.query({ accountId });
  const hist = await listHistory(clientId, startHistoryId, "sync");
  if (!hist.ok) return false;
  // L'historique couvre toute la boîte (envoyés, archives, labels) : relire chaque fil
  // touché dépassait le quota Gmail par minute, figeait le curseur et rejouait la même
  // rafale à chaque passe. Seuls comptent les fils du miroir et ceux qui touchent l'INBOX.
  const mirrored = new Map(
    await trpcVanillaClient.mail.listThreads
      .query({ accountId, labelId: "INBOX", limit: 500 })
      .then((r) => r.items.map((it) => [it.id, it.historyId ?? null] as const)),
  );
  const inbox = new Set(hist.inboxThreadIds ?? []);
  const touched = hist.threadHistoryIds ?? {};
  // Un fil du miroir déjà relu après son dernier changement est sauté : une passe interrompue
  // par le quota garde le curseur, mais la suivante ne relit que les fils ratés.
  const isId = (s: string | null | undefined): s is string => !!s && /^\d+$/.test(s);
  const upToDate = (id: string) => {
    const mirror = mirrored.get(id);
    const last = touched[id];
    return isId(mirror) && isId(last) && BigInt(mirror) >= BigInt(last);
  };
  const stale = hist.changedThreadIds.filter((id) => (mirrored.has(id) ? !upToDate(id) : inbox.has(id)));
  // Un fil hors miroir déjà ressorti de la boîte (archivé ailleurs) n'est ni dans `inbox` ni à lire.
  const left = new Set(hist.leftInboxThreadIds ?? []);
  // Archivés depuis cet appareil : déjà sortis de sa liste, mais les autres adoptent son
  // curseur et ne verraient jamais ce départ s'il n'était pas publié.
  const leftHere = [...left].filter((id) => !mirrored.has(id));
  const gone = await leftInboxUnread(clientId, stale.filter((id) => mirrored.has(id) && left.has(id)));
  // Les plus récents d'abord : ce sont eux qu'on attend au retour.
  const at = (id: string) => (isId(touched[id]) ? BigInt(touched[id]) : 0n);
  const toRead = stale.filter((id) => !gone.has(id)).sort((a, b) => (at(b) > at(a) ? 1 : at(b) < at(a) ? -1 : 0));
  if (toRead.length > FULL_SYNC_PAGES * PAGE_SIZE) return false;

  // Rafraîchir AUSSI la liste des labels : l'historique Gmail couvre les
  // changements d'appartenance (label posé/retiré sur un fil) mais PAS la
  // CRÉATION/le renommage d'un label. Un label créé dans Gmail après le dernier
  // full sync n'atteindrait jamais le mirror → les fils qui le portent ont un
  // labelId sans nom → ils ne se regroupent pas (buildMailOverlay skippe) et le
  // label est absent du picker des groupes. Un seul appel léger (`labels.list`).
  const labels = await listLabels(clientId, "sync").catch(() => [] as GmailLabel[]);
  const labelInput = labels.length ? labels.map(toLabelInput) : undefined;

  // Départs et labels ne coûtent aucune lecture : écrits d'abord. Le curseur, lui,
  // n'avance qu'une fois tous les fils relus.
  await trpcVanillaClient.mail.syncUpsert.mutate({
    accountId,
    readAt,
    labels: labelInput,
    removeThreadIds: [...gone, ...leftHere],
    historyId: toRead.length === 0 ? hist.historyId : undefined,
  });
  if (gone.size > 0) emitSyncProgress();

  // Par tranches écrites aussitôt : une passe interrompue garde ce qu'elle a lu, et la
  // suivante saute ces fils (`upToDate`).
  for (let i = 0; i < toRead.length; i += PAGE_SIZE) {
    const { items, missing, failed } = await getThreadSummaries(clientId, toRead.slice(i, i + PAGE_SIZE), "sync");
    // "Inbox zero" model: the mirror only holds threads still to handle (in:inbox).
    // A touched thread that left the inbox is "done"/archived → drop it from the
    // mirror (row + messages) to reclaim space, instead of keeping a stale row.
    const stillInbox = items.filter((it) => it.labelIds.includes("INBOX"));
    const leftInbox = items.filter((it) => !it.labelIds.includes("INBOX")).map((it) => it.id);
    const last = i + PAGE_SIZE >= toRead.length;
    await trpcVanillaClient.mail.syncUpsert.mutate({
      accountId,
      readAt,
      threads: stillInbox.map(toThreadInput),
      removeThreadIds: [...missing, ...leftInbox],
      // Curseur figé tant qu'un fil n'a pu être relu : le prochain passage le reprend.
      historyId: last && failed.length === 0 ? hist.historyId : undefined,
    });
    if (failed[0]) throw failed[0];
    emitSyncProgress();
  }
  return true;
}

/**
 * Parmi des fils du miroir que l'historique dit sortis de l'INBOX, ceux que la liste
 * Gmail confirme absents : un appel (10 unités) au lieu d'une lecture par fil (40).
 * Les deux sources doivent concorder, l'historique seul ignore un message plus ancien
 * resté en boîte et la liste peut retarder. Au moindre doute, le fil est relu.
 */
async function leftInboxUnread(clientId: string, candidates: readonly string[]): Promise<Set<string>> {
  if (candidates.length === 0) return new Set();
  const page = await searchThreadsPage(clientId, MIRROR_SYNC_QUERY, { maxResults: 500, priority: "sync" });
  if (page.nextPageToken) return new Set();
  const listed = new Set(page.items.map((t) => t.id));
  return new Set(candidates.filter((id) => !listed.has(id)));
}

// Dédup des lectures Gmail concurrentes du même fil (montage + clic rapide,
// plusieurs lecteurs sur le même thread) par "accountId:threadId:priorité".
const threadFetchInFlight = new Map<string, Promise<EmailThread>>();

/**
 * Lit un fil miroir-d'abord : renvoie le mirror SANS appel Gmail quand il est
 * complet (sauf `opts.refresh`). Sinon fetch Gmail (dédupliqué) et renvoie
 * immédiatement — la persistance mirror part en tâche de fond, l'affichage n'attend
 * pas l'écriture worker. En mode dégradé (pas de mirror), fetch Gmail direct.
 * `onCached` reçoit ce que le miroir a déjà d'un fil incomplet, avant la lecture Gmail.
 *
 * `withCc` relit aussi un fil complet dont les copies manquent (`ccKnown`). À réserver
 * au fil qu'on lit : en tâche de fond, tout l'ancien miroir serait relu (quota).
 */
export async function ensureThread(
  clientId: string,
  accountId: string,
  threadId: string,
  opts: { refresh?: boolean; withCc?: boolean; priority?: GmailPriority; onCached?: (t: EmailThread) => void } = {},
): Promise<EmailThread> {
  const canMirror = mirrorAvailable() && !!accountId;
  let cached: { thread: EmailThread; complete: boolean } | null = null;
  if (canMirror) {
    cached = await mirrorGetThread(accountId, threadId).catch(() => null);
    const usable = (c: typeof cached) => c?.complete && (!opts.withCc || ccKnown(c.thread));
    if (cached && usable(cached) && !opts.refresh) return cached.thread;
    if (cached && cached.thread.messages.length > 0) opts.onCached?.(cached.thread);
    // Lecture d'avance déjà partie : la doubler coûterait 120 unités. Bornée, elle peut attendre le quota.
    const ahead = opts.refresh ? undefined : prefetching.get(`${accountId}:sync:${threadId}`);
    if (ahead) {
      await Promise.race([ahead.catch(() => undefined), new Promise((r) => setTimeout(r, AHEAD_WAIT_MS))]);
      cached = await mirrorGetThread(accountId, threadId).catch(() => null);
      if (cached && usable(cached)) return cached.thread;
    }
  }

  // Priorité dans la clé : un clic ne doit pas hériter de l'attente d'une lecture de fond.
  const key = `${accountId}:${threadId}:${opts.priority ?? "user"}`;
  let fetch = threadFetchInFlight.get(key);
  if (!fetch) {
    fetch = getThread(clientId, threadId, opts.priority).finally(() => {
      threadFetchInFlight.delete(key);
    });
    threadFetchInFlight.set(key, fetch);
  }
  let t = await fetch;
  if (canMirror && handled.has(threadId)) {
    const local = await mirrorGetThread(accountId, threadId).catch(() => null);
    if (local) t = { ...t, labelIds: local.thread.labelIds };
  }

  // Persiste seulement les fils déjà suivis par le mirror (résumé existant) :
  // un fil hors mirror (ex. envoyé, contact externe) n'a pas de ligne mail_thread
  // à mettre à jour côté worker → les messages écrits resteraient orphelins,
  // jamais relus ni purgés (mailGetThread renvoie null pour un fil sans résumé).
  if (canMirror && cached !== null) {
    trpcVanillaClient.mail.syncUpsert
      .mutate({
        accountId,
        messages: [
          {
            threadId,
            items: t.messages.map((m) => ({
              ...m,
              // EmailMessage carries no per-message labels; fill with the thread
              // union so optimistic label patches on messages stay coherent.
              labelIds: t.labelIds,
              internalDate: Date.parse(m.date) || 0,
            })),
          },
        ],
      })
      .catch((err) => console.warn("[mail] ensureThread: échec persistance mirror", err));
  }

  return t;
}

/** `navigator.connection` (Network Information API) n'est pas dans lib.dom.ts. */
interface NetworkInformationLike {
  saveData?: boolean;
}

/** Nombre de fils dont le corps est anticipé après un sync (tête de la liste affichée). */
export const PREFETCH_THREAD_COUNT = 20;

/** Corps lus par tranche de préchargement : 600 unités, assez peu pour passer entre deux synchros. */
const PREFETCH_SLICE = 5;
const AHEAD_WAIT_MS = 1_500;
/** Lectures d'avance en cours, par `compte:priorité:fil`. */
const prefetching = new Map<string, Promise<void>>();

/**
 * Précharge en tâche de fond le corps complet des `threadIds` pas encore
 * mirrorés (ou dont seul le résumé l'est) : ouvrir le fil ensuite lit le
 * miroir au lieu d'attendre Gmail. Best-effort — appelé fire-and-forget par
 * les déclencheurs (après `syncMailbox`, sur `MAIL_MIRROR_RECEIVED_EVENT`),
 * l'appelant journalise l'échec (`console.warn`) plutôt que de le propager.
 * Priorité `idle` par défaut : étalé sur quelques minutes quand Gmail est déjà sollicité.
 */
export async function prefetchThreadBodies(
  clientId: string,
  accountId: string,
  threadIds: readonly string[],
  priority: GmailPriority = "idle",
): Promise<void> {
  if (!clientId || !accountId) return;
  const connection = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
  if (connection?.saveData) return;
  // Chacun pour soi : un voisin lent ne retient ni l'écriture de l'autre, ni son ouverture.
  if (priority !== "idle" && threadIds.length > 1) {
    await Promise.all(threadIds.map((id) => prefetchThreadBodies(clientId, accountId, [id], priority)));
    return;
  }
  // Une passe peut attendre son tour : la suivante relirait les mêmes corps.
  const keyOf = (id: string) => `${accountId}:${priority}:${id}`;
  const mine = threadIds.filter((id) => !prefetching.has(keyOf(id)));
  const pass = async () => {
    const toFetch: string[] = [];
    for (const id of mine) {
      const cached = await mirrorGetThread(accountId, id).catch(() => null);
      // Fil hors miroir (résultat de recherche) : rien où garder son corps.
      if (cached && !cached.complete) toFetch.push(id);
    }
    for (let i = 0; i < toFetch.length; i += PREFETCH_SLICE) {
      const slice = toFetch.slice(i, i + PREFETCH_SLICE);
      // Un voisin n'attend pas la file des lots, un à la fois : il arriverait après son ouverture.
      const items =
        priority === "idle"
          ? (await getThreadsFull(clientId, slice, priority)).items
          : await Promise.all(slice.map((id) => getThread(clientId, id, priority)));
      await trpcVanillaClient.mail.syncUpsert.mutate({
        accountId,
        messages: items.map((t) => ({
          threadId: t.id,
          items: t.messages.map((m) => ({ ...m, labelIds: t.labelIds, internalDate: Date.parse(m.date) || 0 })),
        })),
      });
    }
  };
  const running = pass().finally(() => {
    for (const id of mine) prefetching.delete(keyOf(id));
  });
  for (const id of mine) prefetching.set(keyOf(id), running);
  await running;
}

/** Un seul lot HTTP : 10 fils à 40 unités. */
const DIGEST_SLICE = 10;
/** Fils déjà demandés : un fil que Gmail ne rend pas n'est pas redemandé à chaque passe. */
const digestsAsked = new Set<string>();

/**
 * Lit chez Gmail les condensés d'un petit lot de fils de la boîte qui n'en ont pas, ceux de l'écran d'abord, et
 * dit où il en reste. L'appelant espace les lots. Le miroir est relu à chaque lot : ce qu'un autre appareil a publié
 * dans le salon n'est plus à lire. `null` au premier refus (quota, réseau) : la prochaine synchro réussie relance.
 */
export async function completeDigests(clientId: string, accountId: string, onScreen: readonly string[]): Promise<"screen" | "rest" | null> {
  if (googleQuotaBlockedUntil("gmail") || !navigator.locks) return null;
  return navigator.locks.request(`supernote-mail-digests:${accountId}`, { ifAvailable: true }, async (lock) => {
    if (!lock) return null;
    const missing = (await mirrorListThreads(accountId, { labelId: "INBOX", limit: 500 }))
      .filter((it) => !it.digest && !digestsAsked.has(it.id))
      .map((it) => it.id);
    const lead = new Set(onScreen);
    const shown = missing.filter((id) => lead.has(id));
    const rest = missing.filter((id) => !lead.has(id));
    // Départ au hasard : deux appareils ouverts ensemble liraient sinon les mêmes fils à la même seconde.
    const from = Math.floor(Math.random() * rest.length);
    const queue = [...shown, ...rest.slice(from), ...rest.slice(0, from)];
    const slice = queue.slice(0, DIGEST_SLICE);
    if (slice.length === 0) return null;
    const { items, failed } = await getThreadSummaries(clientId, slice, shown.length > 0 ? "sync" : "idle");
    await trpcVanillaClient.mail.syncUpsert.mutate({
      accountId,
      digests: items.flatMap(({ id, digest }) => {
        if (!digest) return [];
        // Sans l'heure d'arrivée Gmail : elle pourrait déplacer la ligne sous les yeux.
        const { order: _order, ...rest } = digest;
        return [{ threadId: id, digest: rest }];
      }),
    });
    if (failed.length > 0) return null;
    slice.forEach((id) => digestsAsked.add(id));
    return shown.length > slice.length ? "screen" : queue.length > slice.length ? "rest" : null;
  });
}

// Per-account in-flight guard so concurrent pushes (e.g. a bulk action firing
// one per thread) coalesce instead of double-pushing the same outbox ops.
const outboxInFlight = new Map<string, Promise<ReadonlySet<string>>>();
// La passe en cours a lu la file au départ : un envoi demandé entre-temps exige une passe de plus.
const outboxAgain = new Set<string>();

// Backoff par op après un refus de Gmail (4xx) : 5 s, 10 s, 20 s… plafonné à 10 min.
const opRetryAt = new Map<string, number>();
const opBackoffMs = (attempts: number) => Math.min(10 * 60_000, 5_000 * 2 ** attempts);

/**
 * Push pending optimistic mutations to Gmail, then ack/fail each outbox op.
 * Rend les opIds que Gmail a refusés (hors panne passagère, réessayée seule).
 */
export function flushOutbox(clientId: string, accountId: string): Promise<ReadonlySet<string>> {
  if (!clientId || !accountId) return Promise.resolve(new Set());
  const running = outboxInFlight.get(accountId);
  if (running) {
    outboxAgain.add(accountId);
    return running;
  }
  const passes = async () => {
    const refused = new Set<string>();
    do {
      outboxAgain.delete(accountId);
      await flushOutboxInner(clientId, accountId, refused);
    } while (outboxAgain.has(accountId));
    return refused;
  };
  const task = passes().finally(() => {
    outboxAgain.delete(accountId);
    outboxInFlight.delete(accountId);
  });
  outboxInFlight.set(accountId, task);
  return task;
}

type OutboxOp = Awaited<ReturnType<typeof trpcVanillaClient.mail.listOutbox.query>>["items"][number];

const isLabelOp = (op: OutboxOp) => op.kind !== "trash" && op.kind !== "untrash";

async function pushOp(clientId: string, op: OutboxOp): Promise<void> {
  if (op.kind === "trash") await trashThread(clientId, op.threadId);
  else if (op.kind === "untrash") await untrashThread(clientId, op.threadId);
  // trash/untrash only move to/from Trash; any label deltas (e.g. re-adding
  // INBOX when undoing a delete) must be applied separately, else the
  // incremental pull sees the thread out of inbox and drops it again.
  if (isLabelOp(op) || op.addLabelIds.length > 0 || op.removeLabelIds.length > 0) {
    await modifyThreadLabels(clientId, op.threadId, {
      addLabelIds: op.addLabelIds,
      removeLabelIds: op.removeLabelIds,
    });
  }
}

/** Envoie un groupe d'ops et rend l'erreur de chaque opId qui n'est pas passé. */
async function pushOps(clientId: string, ops: OutboxOp[]): Promise<Map<string, unknown>> {
  try {
    if (ops.length > 1) return await modifyThreadsLabels(clientId, ops.map((op) => ({ ...op, id: op.opId })));
    await pushOp(clientId, ops[0]!);
    return new Map();
  } catch (err) {
    return new Map(ops.map((op) => [op.opId, err]));
  }
}

const OUTBOX_BATCH = 10;

async function flushOutboxInner(clientId: string, accountId: string, refused: Set<string>): Promise<void> {
  const { items } = await trpcVanillaClient.mail.listOutbox.query({ accountId });
  if (items.length === 0) return;
  // Refresh the badge after the queue is drained / some ops fail.
  let changed = false;
  const acked: string[] = [];
  // Un fil dont une op attend garde ses ops suivantes en file : l'ordre compte
  // (archiver puis annuler ne doit pas s'inverser).
  const heldThreads = new Set<string>();
  let next = 0;
  let blocked = false;
  while (next < items.length && !blocked) {
    const batch: OutboxOp[] = [];
    for (; next < items.length && batch.length < OUTBOX_BATCH; next++) {
      const op = items[next]!;
      if (heldThreads.has(op.threadId) || (opRetryAt.get(op.opId) ?? 0) > Date.now()) {
        heldThreads.add(op.threadId);
        continue;
      }
      const joins = isLabelOp(op) && batch.every((b) => isLabelOp(b) && b.threadId !== op.threadId);
      if (batch.length > 0 && !joins) break;
      batch.push(op);
    }
    if (batch.length === 0) break;
    const errors = await pushOps(clientId, batch);
    for (const op of batch) {
      if (!errors.has(op.opId)) {
        acked.push(op.opId);
        opRetryAt.delete(op.opId);
        continue;
      }
      const err = errors.get(op.opId);
      // Réseau, jeton ou quota : l'op n'y est pour rien, elle ne consomme pas de
      // tentative, et les suivantes échoueraient pareil. Relance au prochain
      // déclencheur (online, retour d'onglet, reconnexion, sync).
      if (isTransientGmailError(err)) {
        blocked = true;
        continue;
      }
      changed = true;
      refused.add(op.opId);
      heldThreads.add(op.threadId);
      opRetryAt.set(op.opId, Date.now() + opBackoffMs(op.attempts));
      await trpcVanillaClient.mail.resolveOutbox
        .mutate({
          opIds: [op.opId],
          outcome: "fail",
          error: err instanceof Error ? err.message : String(err),
        })
        .catch(() => {
          /* best-effort: a failed fail-record retries next flush */
        });
    }
  }
  if (acked.length > 0) {
    changed = true;
    await trpcVanillaClient.mail.resolveOutbox.mutate({ opIds: acked, outcome: "ack" });
  }
  if (changed) emitOutboxChange();
}

/**
 * Full reconciliation pass: flush the outbox first (so Gmail reflects local
 * intent before we pull), then pull deltas (incremental, or full when there's
 * no cursor / the cursor expired). De-duped per account.
 */
export function syncMailbox(clientId: string, accountId: string): Promise<void> {
  if (!clientId || !accountId) return Promise.resolve();
  const running = inFlight.get(accountId);
  if (running) return running;

  const pass = async () => {
    await Promise.all([
      flushOutbox(clientId, accountId).catch(() => {
        /* outbox push is best-effort; the pull still proceeds */
      }),
      // Le serveur et les autres appareils ont pu lire Gmail pendant l'absence : partir de
      // l'ancien curseur sans attendre leurs fils les relirait tous (40 unités chacun).
      onlineSyncCaughtUp(SHARED_MIRROR_WAIT_MS).catch(() => null),
    ]);
    const state = await trpcVanillaClient.mail.getState.query({ accountId });
    // Le full sync pose le curseur courant sans voir les sorties d'INBOX au-delà de sa
    // fenêtre : l'historique en attente passe d'abord, sinon ces archivages sont perdus.
    // ponytail: absence longue (> 200 fils à relire ou curseur expiré) → seule la fenêtre du full sync est rattrapée
    const caughtUp =
      !!state.historyId && state.threadCount > 0 && (await incrementalSync(clientId, accountId, state.historyId));
    if (!caughtUp || Date.now() - (state.lastFullSyncAt ?? 0) > FULL_RECONCILE_MS) {
      await fullSync(clientId, accountId);
    }
    const after = await trpcVanillaClient.mail.getState.query({ accountId });
    if (after.historyId) void swKvSet("mailHistoryId", after.historyId).catch(() => undefined);
    lastSyncFailure = null;
    window.dispatchEvent(new CustomEvent(MAIL_SYNCED_EVENT));
  };
  // Un seul onglet tire à la fois : les autres relisent le miroir au prochain passage.
  const locked: Promise<void> = navigator.locks
    ? navigator.locks.request(`supernote-mail-sync:${accountId}`, { ifAvailable: true }, async (lock) => {
        if (lock) await pass();
      }).then(() => undefined)
    : pass();
  const task = locked
    .catch((err: unknown) => {
      lastSyncFailure = syncFailureOf(err);
      throw err;
    })
    .finally(() => {
      inFlight.delete(accountId);
      window.dispatchEvent(new CustomEvent(MAIL_SYNC_STATE_EVENT));
    });

  inFlight.set(accountId, task);
  window.dispatchEvent(new CustomEvent(MAIL_SYNC_STATE_EVENT));
  return task;
}

export type MailSyncFailure = "quota" | "auth" | "offline" | "unknown";

export function syncFailureOf(err: unknown): MailSyncFailure {
  if (err instanceof GoogleAuthError) return "auth";
  if (!navigator.onLine) return "offline";
  if (!(err instanceof GoogleApiError)) return "unknown";
  if (err.status === 401) return "auth";
  // Même test que la garde de `noteGoogleApiFailure` : un 403 de permission n'est pas un quota.
  return err.status === 429 || (err.status === 403 && /rateLimit|quota/i.test(err.message)) ? "quota" : "unknown";
}

let lastSyncFailure: MailSyncFailure | null = null;

/** Cause du dernier échec de synchro, `null` si la dernière passe a réussi. */
export function mailSyncFailure(): MailSyncFailure | null {
  return lastSyncFailure;
}

/** Libellé court de l'échec, affiché tel quel (desktop et titre mobile). */
export function mailSyncFailureLabel(failure: MailSyncFailure): string {
  if (failure === "auth") return "Reconnexion Google requise";
  if (failure === "offline") return "Hors ligne";
  if (failure === "unknown") return "Échec de synchro";
  const until = googleQuotaBlockedUntil("gmail");
  return until
    ? `Quota Gmail atteint — reprise à ${new Date(until).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`
    : "Quota Gmail atteint";
}

export function isMailSyncing(): boolean {
  return inFlight.size > 0;
}
