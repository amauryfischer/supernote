import { z } from "zod";

/**
 * Worker-side RPC contracts for the local Gmail mirror.
 *
 * The mirror is a disposable, account-scoped cache of a connected Gmail account
 * living in the vault SQLite DB. Gmail itself stays the source of truth — these
 * procedures are the bridge between the Gmail API (fetched on the main thread)
 * and the local mirror tables (`mail_thread` / `mail_message` / `mail_label` /
 * `mail_sync_state` / `mail_outbox`). See `db-schema.ts`.
 *
 * Shapes intentionally mirror the in-memory types in `apps/web/src/lib/gmail.ts`
 * (`ThreadListItem`, `EmailMessage`, `GmailLabel`) so the client maps 1:1.
 */

export const EmailAddressSchema = z.object({
  name: z.string(),
  email: z.string(),
});

export const EmailAttachmentSchema = z.object({
  filename: z.string(),
  mimeType: z.string(),
  size: z.number(),
  attachmentId: z.string(),
  messageId: z.string(),
  inline: z.boolean().optional(),
  contentId: z.string().optional(),
});

// ── Row shapes (mirror → client) ────────────────────────────────────────────

/** Participants, nombre et début d'attente d'un fil (cf. `lib/mail-digest.ts` de l'app). */
export const MailThreadDigestSchema = z.object({
  at: z.number(),
  order: z.number().optional(),
  count: z.number(),
  people: z.array(EmailAddressSchema.extend({ fresh: z.literal(true).optional() })),
  turnAt: z.number(),
  file: z.literal(true).optional(),
});

/** A mirrored thread summary, enough to render the overlay list. */
export const MailThreadRowSchema = z.object({
  id: z.string(),
  subject: z.string(),
  from: EmailAddressSchema,
  date: z.string(),
  snippet: z.string(),
  labelIds: z.array(z.string()),
  historyId: z.string().nullable().optional(),
  digest: MailThreadDigestSchema.optional(),
  aiCategory: z.string().nullable().optional(),
  aiCategoryConfidence: z.number().nullable().optional(),
  aiCategoryRuns: z.number().nullable().optional(),
  aiCategoryAt: z.number().nullable().optional(),
  aiSummary: z.string().nullable().optional(),
  aiSummaryFp: z.string().nullable().optional(),
  aiSummaryAt: z.number().nullable().optional(),
});
export type MailThreadRow = z.infer<typeof MailThreadRowSchema>;

/** A mirrored message of an opened thread. */
export const MailMessageRowSchema = z.object({
  id: z.string(),
  threadId: z.string(),
  subject: z.string(),
  from: EmailAddressSchema,
  to: z.array(EmailAddressSchema),
  /** Absent : message mirrorré avant que les copies soient gardées, à relire chez Gmail. */
  cc: z.array(EmailAddressSchema).optional(),
  date: z.string(),
  snippet: z.string(),
  bodyText: z.string(),
  bodyHtml: z.string().optional(),
  attachments: z.array(EmailAttachmentSchema),
  messageId: z.string().optional(),
  references: z.string().optional(),
  webLink: z.string(),
  labelIds: z.array(z.string()),
});
export type MailMessageRow = z.infer<typeof MailMessageRowSchema>;

export const MailLabelRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  color: z
    .object({ textColor: z.string(), backgroundColor: z.string() })
    .optional(),
  type: z.string().optional(),
});
export type MailLabelRow = z.infer<typeof MailLabelRowSchema>;

export const MailOutboxRowSchema = z.object({
  opId: z.string(),
  threadId: z.string(),
  kind: z.string(),
  addLabelIds: z.array(z.string()),
  removeLabelIds: z.array(z.string()),
  attempts: z.number().int().nonnegative(),
  createdAt: z.number(),
});
export type MailOutboxRow = z.infer<typeof MailOutboxRowSchema>;

// ── mail.listThreads ────────────────────────────────────────────────────────

export const ListThreadsInput = z.object({
  accountId: z.string(),
  /** Restrict to threads carrying this Gmail label id (e.g. "INBOX"). */
  labelId: z.string().optional(),
  isUnread: z.boolean().optional(),
  isStarred: z.boolean().optional(),
  limit: z.number().int().positive().max(500).default(50),
  offset: z.number().int().nonnegative().default(0),
});
export type ListThreadsInput = z.infer<typeof ListThreadsInput>;

export const ListThreadsOutput = z.object({
  items: z.array(MailThreadRowSchema),
  total: z.number().int().nonnegative(),
});
export type ListThreadsOutput = z.infer<typeof ListThreadsOutput>;

// ── mail.searchThreads ──────────────────────────────────────────────────────
// Recherche INSTANTANÉE dans le mirror local. Les filtres arrivent déjà
// analysés (cf. `apps/web/src/lib/mail-search.ts`) : le worker ne connaît pas la
// syntaxe Gmail, il applique des prédicats. Le même texte est envoyé à Gmail
// quand l'utilisateur valide, pour couvrir ce qui n'est pas mirroré.

export const SearchThreadsInput = z.object({
  accountId: z.string(),
  /** Mots libres : cherchés dans objet / expéditeur / extrait / corps. */
  terms: z.array(z.string()).default([]),
  /** `from:` — sous-chaîne du nom OU de l'adresse de l'expéditeur. */
  from: z.array(z.string()).default([]),
  /** `to:` — sous-chaîne d'un destinataire d'un message du fil. */
  to: z.array(z.string()).default([]),
  /** `subject:` — sous-chaîne de l'objet. */
  subject: z.array(z.string()).default([]),
  /** `label:` résolu en identifiants de labels Gmail par l'appelant. */
  labelIds: z.array(z.string()).default([]),
  isUnread: z.boolean().optional(),
  isRead: z.boolean().optional(),
  isStarred: z.boolean().optional(),
  hasAttachment: z.boolean().optional(),
  /** Bornes sur la date du dernier message (epoch ms). */
  after: z.number().optional(),
  before: z.number().optional(),
  limit: z.number().int().positive().max(500).default(100),
  offset: z.number().int().nonnegative().default(0),
});
export type SearchThreadsInput = z.infer<typeof SearchThreadsInput>;

export const SearchThreadsOutput = z.object({
  items: z.array(MailThreadRowSchema),
  total: z.number().int().nonnegative(),
});
export type SearchThreadsOutput = z.infer<typeof SearchThreadsOutput>;

// ── mail.getThread ──────────────────────────────────────────────────────────

export const GetThreadInput = z.object({
  accountId: z.string(),
  threadId: z.string(),
});
export type GetThreadInput = z.infer<typeof GetThreadInput>;

export const GetThreadOutput = z.object({
  /** null when the thread isn't mirrored yet (caller falls back to live fetch). */
  thread: z
    .object({
      id: z.string(),
      messages: z.array(MailMessageRowSchema),
      labelIds: z.array(z.string()),
      /** false when only the summary is mirrored (messages not fetched yet). */
      complete: z.boolean(),
    })
    .nullable(),
});
export type GetThreadOutput = z.infer<typeof GetThreadOutput>;

// ── mail.getLabels ──────────────────────────────────────────────────────────

export const GetLabelsInput = z.object({ accountId: z.string() });
export type GetLabelsInput = z.infer<typeof GetLabelsInput>;

export const GetLabelsOutput = z.object({ labels: z.array(MailLabelRowSchema) });
export type GetLabelsOutput = z.infer<typeof GetLabelsOutput>;

// ── mail.getState ───────────────────────────────────────────────────────────

export const GetStateInput = z.object({ accountId: z.string() });
export type GetStateInput = z.infer<typeof GetStateInput>;

export const GetStateOutput = z.object({
  historyId: z.string().nullable(),
  lastFullSyncAt: z.number(),
  lastSyncAt: z.number(),
  threadCount: z.number().int().nonnegative(),
  /** Outbox ops still to push (status != 'failed'). */
  pendingOutbox: z.number().int().nonnegative(),
  /** Outbox ops that exhausted their retries (status = 'failed'). */
  failedOutbox: z.number().int().nonnegative(),
  /** Numéro du dernier geste confirmé, à rendre en `readAt` de la lecture qui commence. */
  gestureSeq: z.number().int().nonnegative(),
});
export type GetStateOutput = z.infer<typeof GetStateOutput>;

// ── mail.syncUpsert ─────────────────────────────────────────────────────────
// One atomic reconciliation batch applied by the sync engine.

export const MailThreadInputSchema = z.object({
  id: z.string(),
  subject: z.string().default(""),
  from: EmailAddressSchema,
  snippet: z.string().default(""),
  date: z.string().default(""),
  internalDate: z.number().default(0),
  labelIds: z.array(z.string()).default([]),
  historyId: z.string().optional(),
  digest: MailThreadDigestSchema.optional(),
});
export type MailThreadInput = z.infer<typeof MailThreadInputSchema>;

export const MailMessageInputSchema = MailMessageRowSchema.extend({
  internalDate: z.number().default(0),
});
export type MailMessageInput = z.infer<typeof MailMessageInputSchema>;

export const SyncUpsertInput = z.object({
  accountId: z.string(),
  threads: z.array(MailThreadInputSchema).optional(),
  /** Full message sets for opened/fully-synced threads, keyed by threadId. */
  messages: z
    .array(
      z.object({
        threadId: z.string(),
        /** Absent : les labels du miroir (peut-être modifiés entre-temps) restent. */
        labelIds: z.array(z.string()).optional(),
        items: z.array(MailMessageInputSchema),
      }),
    )
    .optional(),
  labels: z.array(MailLabelRowSchema).optional(),
  /** Thread ids that disappeared server-side (deleted / no longer matched). */
  removeThreadIds: z.array(z.string()).optional(),
  /** `gestureSeq` au départ de la lecture Gmail : un geste confirmé depuis garde ses labels et sa ligne. */
  readAt: z.number().optional(),
  /** New reconciliation cursor (Gmail historyId of this batch). */
  historyId: z.string().optional(),
  /** Stamp lastFullSyncAt (a full reseed just completed). */
  markFullSync: z.boolean().optional(),
});
export type SyncUpsertInput = z.infer<typeof SyncUpsertInput>;

export const SyncUpsertOutput = z.object({
  threads: z.number().int().nonnegative(),
  messages: z.number().int().nonnegative(),
  removed: z.number().int().nonnegative(),
});
export type SyncUpsertOutput = z.infer<typeof SyncUpsertOutput>;

// ── mail.setAiCategory ─────────────────────────────────────────────────────
// Store an AI classification result on a mail thread AND persist it as an
// email_ai_cache entity for cross-device sync.

export const SetAiCategoryInput = z.object({
  accountId: z.string(),
  threadId: z.string(),
  category: z.string(),
  confidence: z.number().min(0).max(1),
  runs: z.number().int().positive(),
});
export type SetAiCategoryInput = z.infer<typeof SetAiCategoryInput>;

export const SetAiCategoryOutput = z.object({ ok: z.boolean() });
export type SetAiCategoryOutput = z.infer<typeof SetAiCategoryOutput>;

// ── mail.setAiSummary ──────────────────────────────────────────────────────
// Store an AI summary on a mail thread AND persist it as an email_ai_cache
// entity for cross-device sync.

export const SetAiSummaryInput = z.object({
  accountId: z.string(),
  threadId: z.string(),
  summary: z.string(),
  fingerprint: z.string(),
});
export type SetAiSummaryInput = z.infer<typeof SetAiSummaryInput>;

export const SetAiSummaryOutput = z.object({ ok: z.boolean() });
export type SetAiSummaryOutput = z.infer<typeof SetAiSummaryOutput>;

// ── mail.setCommitments ────────────────────────────────────────────────────
// Engagements détectés dans un fil : entité mail_commitment, jamais le miroir.

export const SetCommitmentsInput = z.object({
  accountId: z.string(),
  threadId: z.string(),
  subject: z.string(),
  items: z.string(),
  fingerprint: z.string(),
});
export type SetCommitmentsInput = z.infer<typeof SetCommitmentsInput>;

export const SetCommitmentsOutput = z.object({ ok: z.boolean() });
export type SetCommitmentsOutput = z.infer<typeof SetCommitmentsOutput>;

// ── mail.setAnnotation ─────────────────────────────────────────────────────
// Repères perso d'un fil (objet renommé, note, passages surlignés) : entité mail_annotation.
// Champ absent = inchangé ; chaîne vide = effacé.

export const SetAnnotationInput = z.object({
  accountId: z.string(),
  threadId: z.string(),
  title: z.string().optional(),
  note: z.string().optional(),
  highlights: z.string().optional(),
});
export type SetAnnotationInput = z.infer<typeof SetAnnotationInput>;

export const SetAnnotationOutput = z.object({ ok: z.boolean() });
export type SetAnnotationOutput = z.infer<typeof SetAnnotationOutput>;

// ── mail.setTicketLink ─────────────────────────────────────────────────────
// Lien fil ↔ ticket Numérisk et dernier état connu du ticket : entité mail_ticket.
// Champ absent = inchangé.

export const SetTicketLinkInput = z.object({
  accountId: z.string(),
  threadId: z.string(),
  key: z.string(),
  title: z.string().optional(),
  state: z.string().optional(),
  column: z.string().optional(),
  assignee: z.string().optional(),
  subject: z.string().optional(),
  off: z.boolean().optional(),
});
export type SetTicketLinkInput = z.infer<typeof SetTicketLinkInput>;

export const SetTicketLinkOutput = z.object({ ok: z.boolean() });
export type SetTicketLinkOutput = z.infer<typeof SetTicketLinkOutput>;

// ── mail.setReturn ─────────────────────────────────────────────────────────
// Report ou relance d'un fil : entité mail_return, lue par les autres appareils et par le serveur.

export const SetReturnInput = z.object({
  accountId: z.string(),
  kind: z.enum(["snooze", "followup"]),
  threadId: z.string(),
  /** Échéance (epoch ms) ; `null` = plus d'échéance. */
  until: z.number().nullable(),
  subject: z.string().optional(),
  from: z.string().optional(),
  /** Relance : nombre de messages du fil à la pose. */
  messageCount: z.number().optional(),
});
export type SetReturnInput = z.infer<typeof SetReturnInput>;

export const SetReturnOutput = z.object({ ok: z.boolean() });
export type SetReturnOutput = z.infer<typeof SetReturnOutput>;

// ── mail.setCoolingMarks ───────────────────────────────────────────────────
// Dates de rallumage / mise en cendres / dernier feu de camp : entités cooling_mark, synchronisées.

export const SetCoolingMarksInput = z.object({
  marks: z.array(z.object({ ref: z.string().min(1), at: z.number() })),
});
export type SetCoolingMarksInput = z.infer<typeof SetCoolingMarksInput>;

export const SetCoolingMarksOutput = z.object({ ok: z.boolean() });
export type SetCoolingMarksOutput = z.infer<typeof SetCoolingMarksOutput>;

// ── mail.getAiCache ────────────────────────────────────────────────────────
// Bulk read AI classification + summary for a list of threads (used by hooks
// to hydrate on mount without a full listThreads call).

export const GetAiCacheInput = z.object({
  accountId: z.string(),
  threadIds: z.array(z.string()),
});
export type GetAiCacheInput = z.infer<typeof GetAiCacheInput>;

export const AiCacheEntrySchema = z.object({
  threadId: z.string(),
  aiCategory: z.string().nullable(),
  aiCategoryConfidence: z.number().nullable(),
  aiCategoryRuns: z.number().nullable(),
  aiCategoryAt: z.number().nullable(),
  aiSummary: z.string().nullable(),
  aiSummaryFp: z.string().nullable(),
  aiSummaryAt: z.number().nullable(),
});
export type AiCacheEntry = z.infer<typeof AiCacheEntrySchema>;

export const GetAiCacheOutput = z.object({
  items: z.array(AiCacheEntrySchema),
});
export type GetAiCacheOutput = z.infer<typeof GetAiCacheOutput>;

// ── mail.applyLocalMutation ─────────────────────────────────────────────────
// Optimistic label change: patches the mirror AND enqueues an outbox op atomically.

export const ApplyLocalMutationInput = z.object({
  accountId: z.string(),
  opId: z.string(),
  threadId: z.string(),
  /** Logical kind for the pusher (modifyLabels | trash | untrash). */
  kind: z.string(),
  addLabelIds: z.array(z.string()).default([]),
  removeLabelIds: z.array(z.string()).default([]),
  /** Remove the thread row from the mirror (archive/trash leaving the view). */
  dropThread: z.boolean().optional(),
  /** Résumé à remettre si une synchro a déjà retiré le fil du miroir (annulation). */
  thread: MailThreadInputSchema.optional(),
  /**
   * Enqueue an outbox op for the background pusher (default true). Pass false to
   * patch the mirror only — used when the caller pushes to Gmail itself (the UI
   * already issues the direct API call) so the change isn't sent twice.
   */
  enqueue: z.boolean().default(true),
});
export type ApplyLocalMutationInput = z.infer<typeof ApplyLocalMutationInput>;

export const ApplyLocalMutationOutput = z.object({ ok: z.boolean() });
export type ApplyLocalMutationOutput = z.infer<typeof ApplyLocalMutationOutput>;

// ── mail.listOutbox ─────────────────────────────────────────────────────────

export const ListOutboxInput = z.object({ accountId: z.string() });
export type ListOutboxInput = z.infer<typeof ListOutboxInput>;

export const ListOutboxOutput = z.object({ items: z.array(MailOutboxRowSchema) });
export type ListOutboxOutput = z.infer<typeof ListOutboxOutput>;

// ── mail.resolveOutbox ──────────────────────────────────────────────────────

export const ResolveOutboxInput = z.object({
  opIds: z.array(z.string()),
  outcome: z.enum(["ack", "fail"]),
  error: z.string().optional(),
});
export type ResolveOutboxInput = z.infer<typeof ResolveOutboxInput>;

export const ResolveOutboxOutput = z.object({
  resolved: z.number().int().nonnegative(),
});
export type ResolveOutboxOutput = z.infer<typeof ResolveOutboxOutput>;

// ── mail.retryFailed ────────────────────────────────────────────────────────
// Reset failed outbox ops back to pending (attempts cleared) so the next flush
// retries them. Used by the "N échec(s)" badge's retry action.

export const RetryFailedInput = z.object({ accountId: z.string() });
export type RetryFailedInput = z.infer<typeof RetryFailedInput>;

export const RetryFailedOutput = z.object({
  retried: z.number().int().nonnegative(),
});
export type RetryFailedOutput = z.infer<typeof RetryFailedOutput>;
