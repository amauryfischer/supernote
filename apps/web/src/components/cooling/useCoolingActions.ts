import { useCallback } from "react";
import { useSettings } from "@/components/settings/SettingsContext";
import { useMailMirror } from "@/components/mail/useMailMirror";
import { useCreateFolder, useMoveNote } from "@/components/notes/hooks";
import { TODO_TYPE_ID } from "@/hooks/useTodoSync";
import { trpc, trpcVanillaClient } from "@/lib/trpc/client";
import { INBOX_FOLDER } from "@/lib/ai/inboxSort";
import { markRef, type CoolItem } from "@/lib/cooling";
import { setCoolingMark, setCoolingMarks } from "@/lib/cooling-marks";
import { modifyThreadLabels } from "@/lib/gmail";
import { mirrorListLabels } from "@/lib/mail-mirror";
import { cendresOps, ensureCendresLabel } from "@/lib/mail-cendres";

export const CENDRES_FOLDER = `${INBOX_FOLDER}/Cendres`;

export interface CoolingActions {
  ash: (items: readonly CoolItem[]) => Promise<void>;
  unash: (items: readonly CoolItem[]) => Promise<void>;
  rekindle: (item: CoolItem) => Promise<void>;
  /** Décochés au feu de camp : gardés, donc rallumés (une seule écriture). */
  keep: (items: readonly CoolItem[]) => Promise<void>;
  closeCampfire: () => Promise<void>;
}

/** Mettre en cendres / rallumer : label Gmail (INBOX gardé), champ de tâche, dossier de note. */
export function useCoolingActions(): CoolingActions {
  const { settings } = useSettings();
  const clientId = settings.googleDrive.clientId.trim();
  const accountId = settings.gmail.connectedEmail;
  const { commitMutation } = useMailMirror(clientId, accountId);
  const { moveNote } = useMoveNote();
  const { createFolder } = useCreateFolder();
  const utils = trpc.useUtils();

  // Toujours par l'outbox : laisser mourir 300 fils ne fait pas 300 appels Gmail en direct.
  const setAshed = useCallback(
    async (items: readonly CoolItem[], ash: boolean) => {
      const mails = items.filter((i) => i.kind === "mail");
      if (mails.length > 0) {
        if (!clientId) throw new Error("Gmail non connecté");
        const known = (await mirrorListLabels(accountId)).map((l) => [l.id, l.name] as const);
        const ops = cendresOps(await ensureCendresLabel(clientId, known), ash);
        for (const m of mails) {
          await commitMutation({ threadId: m.id, kind: "modifyLabels", ...ops }, () => modifyThreadLabels(clientId, m.id, ops));
        }
      }
      const todos = items.filter((i) => i.kind === "todo");
      for (const t of todos) {
        await trpcVanillaClient.entities.update.mutate({ id: t.id, fields: { ashedAt: ash ? Date.now() : null } });
      }
      if (todos.length > 0) void utils.entities.list.invalidate({ typeId: TODO_TYPE_ID });
      const notes = items.filter((i) => i.kind === "note");
      if (notes.length > 0 && ash) await createFolder(CENDRES_FOLDER).catch(() => undefined);
      for (const n of notes) await moveNote(n.id, ash ? CENDRES_FOLDER : INBOX_FOLDER);
    },
    [accountId, clientId, commitMutation, createFolder, moveNote, utils],
  );

  const ash = useCallback(
    async (items: readonly CoolItem[]) => {
      await setAshed(items, true);
      // La marque après la mutation : un échec ne laisse pas de date orpheline. Mails seulement :
      // l'auto-rallumage ne lit qu'elles, et chaque marque coûte une op de synchro.
      const now = Date.now();
      const mails = items.filter((i) => i.kind === "mail");
      if (mails.length > 0) await setCoolingMarks(mails.map((i) => ({ ref: markRef.ash(i.kind, i.id), at: now })));
    },
    [setAshed],
  );

  const unash = useCallback((items: readonly CoolItem[]) => setAshed(items, false), [setAshed]);

  const rekindle = useCallback(
    async (item: CoolItem) => {
      if (item.ashed) await setAshed([item], false);
      await setCoolingMark(markRef.rekindle(item.kind, item.id), Date.now());
    },
    [setAshed],
  );

  const keep = useCallback(async (items: readonly CoolItem[]) => {
    if (items.length === 0) return;
    const now = Date.now();
    await setCoolingMarks(items.map((i) => ({ ref: markRef.rekindle(i.kind, i.id), at: now })));
  }, []);

  const closeCampfire = useCallback(() => setCoolingMark(markRef.campfire, Date.now()), []);

  return { ash, unash, rekindle, keep, closeCampfire };
}
