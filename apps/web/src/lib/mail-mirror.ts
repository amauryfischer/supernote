/**
 * mail-mirror — client access to the local Gmail mirror (vault worker tables).
 *
 * Thin wrappers over the `mail.*` tRPC procedures plus an availability guard.
 * The mirror lives in the vault SQLite DB, so it's only usable when a worker
 * backend is mounted AND ready (local / git / cloud vault). In "mode limité"
 * (no vault) the caller falls back to live Gmail fetches — see page.tsx.
 *
 * Row shapes returned by the mirror are intentionally structurally identical to
 * `gmail.ts`'s `ThreadListItem` / `EmailThread` / `EmailMessage`, so no mapping
 * is needed at the call sites.
 */

import { trpcVanillaClient, hasWorkerBackend } from "@/lib/trpc/client";
import { isWorkerReady } from "@/lib/trpc/browser-link";
import { decodeSnippet, type ThreadListItem, type EmailThread, type GmailLabel } from "@/lib/gmail";

// ponytail: redécode à chaque lecture pour les snippets écrits échappés avant le décodage à la source ; seul `&amp;lt;` littéral se dégrade, à retirer après un reseed du miroir.
function withDecodedSnippets(items: ThreadListItem[]): ThreadListItem[] {
  return items.map((t) => ({ ...t, snippet: decodeSnippet(t.snippet) }));
}

/** True when the local mirror can be read/written (worker mounted + ready). */
export function mirrorAvailable(): boolean {
  return typeof window !== "undefined" && hasWorkerBackend() && isWorkerReady();
}

/**
 * Fired whenever the outbox changes (enqueue / cancel / retry / flush) so the
 * pending/failed badge refreshes without polling. The background pusher fires it
 * too, after acking/failing ops.
 */
export const MAIL_OUTBOX_EVENT = "supernote:mail-outbox";
export function emitOutboxChange(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(MAIL_OUTBOX_EVENT));
  }
}

/** Fired after each successful Gmail → mirror pull (drives « il y a 2 min »). */
export const MAIL_SYNCED_EVENT = "supernote:mail-synced";
export const MAIL_SYNC_STATE_EVENT = "supernote:mail-sync-state";
/** Une tranche de fils vient d'être écrite, la passe continue. */
export const MAIL_SYNC_PROGRESS_EVENT = "supernote:mail-sync-progress";

/** Un autre appareil a publié son miroir dans le salon : relire le local suffit. */
export const MAIL_MIRROR_RECEIVED_EVENT = "supernote:mail-mirror-received";

export interface MailOutboxStatus {
  /** Ops still queued to push (will retry). */
  pending: number;
  /** Ops that exhausted their retries — need a manual retry. */
  failed: number;
}

/** Pending + failed outbox counts for the account (drives the status badge). */
export async function mirrorOutboxStatus(accountId: string): Promise<MailOutboxStatus> {
  const s = await trpcVanillaClient.mail.getState.query({ accountId });
  return { pending: s.pendingOutbox, failed: s.failedOutbox };
}

/** Reset failed ops to pending so the next flush retries them. Returns count. */
export async function mirrorRetryFailed(accountId: string): Promise<number> {
  const r = await trpcVanillaClient.mail.retryFailed.mutate({ accountId });
  emitOutboxChange();
  return r.retried;
}

let gestures = 0;
/** Fils touchés par un geste depuis le chargement : leurs labels se lisent dans le miroir, Gmail peut encore rendre ceux d'avant. */
export const handled = new Set<string>();

/** Generate an idempotent outbox op id (matches the worker's opId column). */
function newOpId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `op_${Date.now()}_${Math.round(Math.random() * 1e9)}`;
}

/** Map a Gmail list item to the mirror's thread-upsert shape. */
export function toThreadInput(it: ThreadListItem) {
  return {
    id: it.id,
    subject: it.subject,
    from: it.from,
    snippet: it.snippet,
    date: it.date,
    internalDate: Date.parse(it.date) || 0,
    labelIds: it.labelIds,
    historyId: it.historyId ?? undefined,
    digest: it.digest,
  };
}

export interface MirrorThreadFilter {
  labelId?: string;
  isUnread?: boolean;
  isStarred?: boolean;
  limit?: number;
  offset?: number;
}

/** Read mirrored thread summaries for the list view (already ThreadListItem-shaped). */
export async function mirrorListThreads(
  accountId: string,
  filter: MirrorThreadFilter = {},
): Promise<ThreadListItem[]> {
  const res = await trpcVanillaClient.mail.listThreads.query({ accountId, ...filter });
  return withDecodedSnippets(res.items);
}

/** Filtres de recherche locale (déjà analysés côté client). */
export interface MirrorSearchFilter {
  terms?: string[];
  from?: string[];
  to?: string[];
  subject?: string[];
  labelIds?: string[];
  isUnread?: boolean;
  isRead?: boolean;
  isStarred?: boolean;
  hasAttachment?: boolean;
  after?: number;
  before?: number;
  limit?: number;
  offset?: number;
}

/**
 * Recherche INSTANTANÉE dans le mirror local (aucun aller-retour réseau).
 * Complétée à la validation par la recherche Gmail, qui couvre ce qui n'est
 * pas mirroré.
 */
export async function mirrorSearchThreads(
  accountId: string,
  filter: MirrorSearchFilter,
): Promise<ThreadListItem[]> {
  const res = await trpcVanillaClient.mail.searchThreads.query({ accountId, ...filter });
  return withDecodedSnippets(res.items);
}

/** Read mirrored Gmail labels (GmailLabel-shaped). */
export async function mirrorListLabels(accountId: string): Promise<GmailLabel[]> {
  const res = await trpcVanillaClient.mail.getLabels.query({ accountId });
  return res.labels;
}

/** Boîte et labels du miroir, relus si un geste est passé pendant la lecture : la réponse l'effacerait de l'écran. */
export async function mirrorReadInbox(accountId: string): Promise<[ThreadListItem[], GmailLabel[]]> {
  for (;;) {
    const before = gestures;
    const read = await Promise.all([
      mirrorListThreads(accountId, { labelId: "INBOX", limit: 500 }),
      mirrorListLabels(accountId),
    ]);
    if (before === gestures) return read;
  }
}

/**
 * Read a mirrored thread's messages. Returns null when the thread isn't
 * mirrored yet, or `{ thread, complete }` — `complete=false` means only the
 * summary is cached (messages not fetched), so the caller should background-sync
 * the full thread.
 */
export async function mirrorGetThread(
  accountId: string,
  threadId: string,
): Promise<{ thread: EmailThread; complete: boolean } | null> {
  const res = await trpcVanillaClient.mail.getThread.query({ accountId, threadId });
  if (!res.thread) return null;
  const { id, messages, labelIds, complete } = res.thread;
  return { thread: { id, messages, labelIds }, complete };
}

export interface MirrorMutation {
  threadId: string;
  /** Pusher kind: "modifyLabels" | "trash" | "untrash". */
  kind: string;
  addLabelIds?: string[];
  removeLabelIds?: string[];
  /** Remove the thread from the mirror entirely (archive/trash leaving the list). */
  dropThread?: boolean;
  /** Résumé à remettre si une synchro a déjà retiré le fil du miroir (annulation). */
  thread?: ThreadListItem;
  /**
   * Enqueue an outbox op (default true). Pass false to patch the mirror only,
   * when the UI itself issues the direct Gmail call (avoids double-push).
   */
  enqueue?: boolean;
}

/**
 * Optimistically apply a label change to the mirror AND enqueue an outbox op for
 * the background pusher. Returns the generated opId. Atomic worker-side.
 */
export async function mirrorApplyMutation(
  accountId: string,
  m: MirrorMutation,
): Promise<string> {
  const opId = newOpId();
  gestures++;
  handled.add(m.threadId);
  await trpcVanillaClient.mail.applyLocalMutation.mutate({
    accountId,
    opId,
    threadId: m.threadId,
    kind: m.kind,
    addLabelIds: m.addLabelIds ?? [],
    removeLabelIds: m.removeLabelIds ?? [],
    dropThread: m.dropThread,
    thread: m.thread && toThreadInput(m.thread),
    enqueue: m.enqueue ?? true,
  });
  if (m.enqueue ?? true) emitOutboxChange();
  return opId;
}

// ── AI cache writes (→ mail_thread + email_ai_cache entity) ────────────────

export async function mirrorSetAiCategory(
  accountId: string,
  threadId: string,
  category: string,
  confidence: number,
  runs: number,
): Promise<void> {
  await trpcVanillaClient.mail.setAiCategory.mutate({
    accountId, threadId, category, confidence, runs,
  });
}

export async function mirrorSetAiSummary(
  accountId: string,
  threadId: string,
  summary: string,
  fingerprint: string,
): Promise<void> {
  await trpcVanillaClient.mail.setAiSummary.mutate({
    accountId, threadId, summary, fingerprint,
  });
}

/**
 * Cancel pending outbox ops (e.g. on Undo, before they reach Gmail). Acking
 * deletes the rows; if an op was already pushed, the delete is a harmless no-op
 * and the caller enqueues a reverse op to fix Gmail.
 */
export async function mirrorCancelOutbox(opIds: string[]): Promise<void> {
  if (opIds.length === 0) return;
  await trpcVanillaClient.mail.resolveOutbox.mutate({ opIds, outcome: "ack" }).catch(() => {
    /* best-effort */
  });
  emitOutboxChange();
}
