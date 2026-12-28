import type { EmailThread, ThreadListItem } from "@/lib/gmail";
import { isSelfAddress } from "@/lib/mail-awaiting";
import { digestOf } from "@/lib/mail-digest";

/** Fil dont je suis la seule personne, destinataires compris : une note envoyée à moi-même. */
export function isSelfNote(item: ThreadListItem, selfEmails: readonly string[], selfNoteIds?: ReadonlySet<string>): boolean {
  if (!item.digest) return selfNoteIds?.has(item.id) ?? false;
  const emails = [...item.digest.people.map((p) => p.email), ...(item.digest.to ?? [])];
  return item.labelIds.includes("INBOX") && emails.every((email) => isSelfAddress(email, selfEmails));
}

/** Le fil ouvert vu comme sa ligne de liste : même règle, que la ligne soit chargée ou non. */
export function itemOfThread(thread: EmailThread, selfEmails: readonly string[]): ThreadListItem | null {
  const last = thread.messages.at(-1);
  if (!last) return null;
  return {
    id: thread.id,
    subject: thread.messages[0]?.subject ?? "",
    from: last.from,
    date: last.date ?? "",
    snippet: last.snippet,
    labelIds: thread.labelIds,
    digest: digestOf(
      thread.messages.map((m) => ({
        from: m.from,
        to: JSON.stringify([m.to, m.cc]),
        at: Date.parse(m.date ?? "") || 0,
        mine: isSelfAddress(m.from.email, selfEmails),
        unread: false,
        file: false,
      })),
    ),
  };
}
