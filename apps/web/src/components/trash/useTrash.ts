"use client";

import { useCallback } from "react";
import { useToast } from "@supernote/ui";
import { MOUNT_PATH_PREFIX } from "@/lib/online-sync/room-id";
import { TRASH_COPY_FAILED } from "@/lib/trash-copy-failed";
import { trpc, trpcVanillaClient } from "@/lib/trpc/client";

/** Texte de confirmation : une note de coffre monté ne passe pas par la corbeille. */
export const noteDeletionNotice = (path: string): string =>
  path.startsWith(`${MOUNT_PATH_PREFIX}/`)
    ? "Cette note vient d'un coffre monté : elle ne passe pas par la corbeille du coffre et ne pourra pas être restaurée ici."
    : "La note part dans la corbeille du coffre, où vous pourrez la restaurer pendant 30 jours.";

/** Par lots : un appel au worker expire après 15 s, alors qu'il continue de travailler. */
const BATCH = 20;

type OnProgress = (done: number, total: number) => void;

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Joue `call` lot par lot, jusqu'au bout ; rend un motif par élément non traité. */
async function inBatches(ids: string[], call: (ids: string[]) => Promise<string[]>, onProgress?: OnProgress): Promise<string[]> {
  const errors: string[] = [];
  for (let i = 0; i < ids.length; i += BATCH) {
    onProgress?.(i, ids.length);
    const batch = ids.slice(i, i + BATCH);
    try {
      errors.push(...(await call(batch)));
    } catch (err) {
      errors.push(...batch.map(() => messageOf(err)));
    }
  }
  return errors;
}

function throwIfAny(errors: string[], verb: string): void {
  if (errors[0]) throw new Error(errors.length > 1 ? `${errors.length} éléments non ${verb}. ${errors[0]}` : errors[0]);
}

/** Remet des éléments à leur place. Lève si l'un d'eux n'a pas pu l'être. */
export function useRestoreFromTrash() {
  const utils = trpc.useUtils();
  return useCallback(
    async (ids: string[], onProgress?: OnProgress): Promise<void> => {
      const errors = await inBatches(
        ids,
        async (batch) => (await trpcVanillaClient.trash.restore.mutate({ ids: batch })).failed.map((f) => f.error),
        onProgress,
      );
      // Une entité restaurée peut reparaître n'importe où : listes, vues de base, dossiers, tags.
      await utils.invalidate();
      throwIfAny(errors, "restaurés");
    },
    [utils],
  );
}

/** Efface pour de bon des éléments de la corbeille. Lève si l'un d'eux n'a pas pu l'être. */
export function useEraseFromTrash() {
  const utils = trpc.useUtils();
  return useCallback(
    async (ids: string[], onProgress?: OnProgress): Promise<void> => {
      const errors = await inBatches(
        ids,
        async (batch) => {
          await trpcVanillaClient.trash.delete.mutate({ ids: batch });
          return [];
        },
        onProgress,
      );
      await utils.trash.list.invalidate();
      throwIfAny(errors, "supprimés");
    },
    [utils],
  );
}

/** Toast « Annuler » après une suppression ; rien si l'élément n'est pas passé par la corbeille (coffre monté). */
export function useOfferUndo() {
  const restore = useRestoreFromTrash();
  const { toast } = useToast();
  return useCallback(
    async (deleted: string[], title: string) => {
      const { items } = await trpcVanillaClient.trash.list.query();
      const inTrash = new Set(items.map((item) => item.id));
      const ids = deleted.filter((id) => inTrash.has(id));
      if (ids.length === 0) return;
      toast({
        title,
        duration: 6000,
        compact: true,
        action: {
          label: "Annuler",
          onClick: () => {
            restore(ids).catch((err: unknown) =>
              toast({ title: "Restauration impossible", description: messageOf(err), variant: "danger" }),
            );
          },
        },
      });
    },
    [restore, toast],
  );
}

/** Échec d'une suppression ; si seule la copie dans la corbeille bloque, propose de s'en passer. */
export function useDeleteFailure() {
  const utils = trpc.useUtils();
  const { toast } = useToast();
  return useCallback(
    (title: string, err: unknown, deleteForever: () => Promise<unknown>) => {
      const description = messageOf(err);
      if (!description.includes(TRASH_COPY_FAILED)) {
        toast({ title, description, variant: "danger" });
        return;
      }
      toast({
        title,
        description,
        variant: "danger",
        duration: 15_000,
        action: {
          label: "Supprimer définitivement",
          onClick: () => {
            deleteForever()
              .catch((e: unknown) => toast({ title, description: messageOf(e), variant: "danger" }))
              .finally(() => void utils.invalidate());
          },
        },
      });
    },
    [toast, utils],
  );
}
