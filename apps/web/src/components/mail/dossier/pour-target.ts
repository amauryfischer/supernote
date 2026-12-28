import { isDraft, type EmailMessage, type EmailThread } from "@/lib/gmail";
import { bareId, isInternal } from "@/lib/numerisk/clients";

/** Messages réellement partis ou reçus. */
export const pourable = (thread: EmailThread): EmailMessage[] => thread.messages.filter((m) => !isDraft(m));

/** Message à verser d'abord : le dernier de l'interlocuteur, sinon le dernier du fil. */
export function pourTarget(thread: EmailThread, self: readonly string[], poured: ReadonlySet<string>): { message: EmailMessage | undefined; done: boolean } {
  const messages = pourable(thread).reverse();
  const message = messages.find((m) => !isInternal(m.from.email, self)) ?? messages[0];
  return { message, done: Boolean(message?.messageId && poured.has(bareId(message.messageId))) };
}
