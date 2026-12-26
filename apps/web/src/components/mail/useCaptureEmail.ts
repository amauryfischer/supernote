import { useCallback } from "react";
import { trpc } from "@/lib/trpc/client";
import { noteFilePath } from "@/components/notes/adapters";
import { emailToMarkdown } from "@/lib/mail-capture";
import { entityName, findContactMatch } from "@/lib/contact-from-email";
import type { EmailMessage } from "@/lib/gmail";
import type { FieldValue } from "@supernote/ipc";

/**
 * Capture un email en entité. captureToNote crée une note (Inbox) ;
 * captureToBase crée une ligne dans une base existante (fields keyés par name).
 * Réutilise trpc.entities.create (worker).
 */
export function useCaptureEmail() {
  const utils = trpc.useUtils();
  const create = trpc.entities.create.useMutation({
    onSuccess: () => {
      void utils.entities.list.invalidate();
      void utils.vault.folders.list.invalidate();
    },
  });

  const captureToNote = useCallback(
    async (msg: EmailMessage): Promise<string> => {
      const title = msg.subject || "Email sans sujet";
      const filePath = noteFilePath("Inbox", title);
      const people = await utils.entities.listSummaries.fetch({ typeId: "personne", limit: 2000, offset: 0 });
      const match = findContactMatch(
        people.items.map((c) => ({ id: c.id, fields: (c.fields ?? {}) as Record<string, unknown> })),
        msg.from.email,
        msg.from.name,
      );
      const name = match ? entityName(match.row) : "";
      const entity = await create.mutateAsync({
        typeId: "note",
        fields: { title, filePath, mailThreadId: msg.threadId },
        body: emailToMarkdown(msg, match && name ? { id: match.row.id, name } : null),
        tags: [],
      });
      return entity.id;
    },
    [create, utils],
  );

  const captureToBase = useCallback(
    async (typeId: string, fields: Record<string, FieldValue>): Promise<string> => {
      const entity = await create.mutateAsync({ typeId, fields, body: "" });
      return entity.id;
    },
    [create],
  );

  return { captureToNote, captureToBase };
}
