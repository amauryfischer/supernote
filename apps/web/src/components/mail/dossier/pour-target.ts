import { draftsKnown, isDraft, type EmailMessage, type EmailThread } from "@/lib/gmail";
import { isSelfAddress } from "@/lib/mail-awaiting";
import { bareId, isInternal } from "@/lib/numerisk/clients";

/** Messages réellement partis ou reçus ; tant qu'un brouillon ne se reconnaît pas, ceux des autres seulement. */
export const pourable = (thread: EmailThread, self: readonly string[]): EmailMessage[] => {
  const known = draftsKnown(thread);
  return thread.messages.filter((m) => (known ? !isDraft(m) : !isSelfAddress(m.from.email, self)));
};

/** Message à verser d'abord : le dernier de l'interlocuteur, sinon le dernier du fil. */
export function pourTarget(thread: EmailThread, self: readonly string[], poured: ReadonlySet<string>): { message: EmailMessage | undefined; done: boolean } {
  const messages = pourable(thread, self).reverse();
  const message = messages.find((m) => !isInternal(m.from.email, self)) ?? messages[0];
  return { message, done: Boolean(message?.messageId && poured.has(bareId(message.messageId))) };
}
