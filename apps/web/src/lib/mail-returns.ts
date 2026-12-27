import { mirrorAvailable, mirrorCancelOutbox } from "@/lib/mail-mirror";
import { trpcVanillaClient } from "@/lib/trpc/client";

/** Doit rester égal à `MAIL_RETURN_TYPE_ID` du seed worker (non importable côté client). */
const MAIL_RETURN_TYPE_ID = "mail_return";

export type ReturnKind = "snooze" | "followup";

/** Émis à chaque changement des reports ou des relances, selon leur nature. */
export const RETURN_EVENTS: Record<ReturnKind, string> = {
  snooze: "supernote:mail-snooze",
  followup: "supernote:mail-followup",
};

/** Échéance d'un fil, partagée par le coffre entre les appareils et lue par le serveur. */
export interface MailReturn {
  kind: ReturnKind;
  threadId: string;
  until: number;
  subject: string;
  from: string;
  messageCount: number;
  at: number;
}

let account = "";
let known: MailReturn[] = [];
let queue: Promise<unknown> = Promise.resolve();

export const vaultReturns = (kind: ReturnKind): MailReturn[] => known.filter((r) => r.kind === kind);

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const keyOf = (r: Pick<MailReturn, "kind" | "threadId">): string => `${r.kind}:${r.threadId}`;

async function readVault(accountId: string): Promise<MailReturn[]> {
  const { items } = await trpcVanillaClient.entities.list.query({ typeId: MAIL_RETURN_TYPE_ID, limit: 5000 });
  return items.flatMap((e) => {
    const f = (e.fields ?? {}) as Record<string, unknown>;
    const kind = f["mr_kind"];
    const threadId = str(f["mr_thread_id"]);
    const until = num(f["mr_until"]);
    if ((kind !== "snooze" && kind !== "followup") || f["mr_account_email"] !== accountId || !threadId || !until) return [];
    return [{ kind, threadId, until, subject: str(f["mr_subject"]), from: str(f["mr_from"]), messageCount: num(f["mr_message_count"]), at: num(f["mr_at"]) }];
  });
}

/** Un fil déjà revenu ailleurs ne doit pas ressortir de la boîte quand cet appareil videra enfin sa file. */
async function dropStaleRemovals(accountId: string, gone: readonly MailReturn[]): Promise<void> {
  const { items } = await trpcVanillaClient.mail.listOutbox.query({ accountId });
  // Seulement le retrait posé par le report lui-même : un archivage fait depuis doit partir.
  const setAt = new Map(gone.map((r) => [r.threadId, r.at + 60_000]));
  await mirrorCancelOutbox(
    items
      .filter((op) => op.removeLabelIds.includes("INBOX") && op.createdAt < (setAt.get(op.threadId) ?? 0))
      .map((op) => op.opId),
  );
}

async function reload(): Promise<void> {
  const accountId = account;
  if (!accountId || !mirrorAvailable()) return;
  const next = await readVault(accountId);
  if (accountId !== account) return;
  const before = known;
  known = next;
  for (const kind of ["snooze", "followup"] as const) {
    if (JSON.stringify(before.filter((r) => r.kind === kind)) !== JSON.stringify(vaultReturns(kind))) {
      window.dispatchEvent(new CustomEvent(RETURN_EVENTS[kind]));
    }
  }
  const still = new Set(next.map(keyOf));
  const gone = before.filter((r) => r.kind === "snooze" && !still.has(keyOf(r)));
  if (gone.length > 0) await dropStaleRemovals(accountId, gone);
}

function enqueue(task: () => Promise<void>): Promise<void> {
  const run = queue.then(task);
  queue = run.catch((err: unknown) => console.warn("[mail] échéances du coffre", err));
  return run;
}

/**
 * Verse dans le coffre les échéances encore propres à cet appareil, puis relit celles du salon.
 * `pending` est relu avant chaque écriture : une échéance retirée entre-temps ne doit pas y entrer.
 * `adopted` ne reçoit que ce que la relecture a confirmé.
 */
export function syncMailReturns(
  accountId: string,
  pending: () => Omit<MailReturn, "at">[],
  adopted: (r: Omit<MailReturn, "at">) => void,
): Promise<void> {
  return enqueue(async () => {
    if (account !== accountId) known = [];
    account = accountId;
    if (!accountId || !mirrorAvailable()) return;
    const same = (a: Omit<MailReturn, "at">, b: Omit<MailReturn, "at">) => keyOf(a) === keyOf(b) && a.until === b.until;
    const batch = pending();
    for (const r of batch) {
      if (pending().some((p) => same(p, r))) await trpcVanillaClient.mail.setReturn.mutate({ accountId, ...r });
    }
    await reload();
    for (const r of batch) if (known.some((k) => same(k, r))) adopted(r);
  });
}

/** Retire une échéance du coffre, donc de tous les appareils et du serveur. */
export function clearVaultReturn(kind: ReturnKind, threadId: string): void {
  known = known.filter((r) => r.kind !== kind || r.threadId !== threadId);
  if (!account || !mirrorAvailable()) return;
  const accountId = account;
  // Hors file : partie avant toute relecture en attente, pour qu'aucune ne la fasse réapparaître.
  const cleared = trpcVanillaClient.mail.setReturn.mutate({ accountId, kind, threadId, until: null });
  cleared.catch((err: unknown) => console.warn("[mail] échéance non retirée du coffre", err));
  void enqueue(async () => {
    await cleared;
    await reload();
  }).catch(() => undefined);
}
