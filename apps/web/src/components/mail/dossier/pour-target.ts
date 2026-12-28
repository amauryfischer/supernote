import type { EmailMessage, EmailThread } from "@/lib/gmail";
import { bareId, isInternal } from "@/lib/numerisk/clients";

/** Message à verser d'abord : le dernier de l'interlocuteur, sinon le dernier du fil. */
export function pourTarget(thread: EmailThread, self: readonly string[], poured: ReadonlySet<string>): { message: EmailMessage | undefined; done: boolean } {
  const message = [...thread.messages].reverse().find((m) => !isInternal(m.from.email, self)) ?? thread.messages.at(-1);
  return { message, done: Boolean(message?.messageId && poured.has(bareId(message.messageId))) };
}
