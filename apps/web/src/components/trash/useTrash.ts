"use client";

import { useCallback } from "react";
import { useToast } from "@supernote/ui";
import { trpc } from "@/lib/trpc/client";

/** Remet des éléments à leur place. Lève avec le premier motif si l'un d'eux n'a pas pu l'être. */
export function useRestoreFromTrash() {
  const utils = trpc.useUtils();
  const { mutateAsync } = trpc.trash.restore.useMutation();
  return useCallback(
    async (ids: string[]): Promise<void> => {
      const { failed } = await mutateAsync({ ids });
      // Une entité restaurée peut reparaître n'importe où : listes, vues de base, dossiers, tags.
      await utils.invalidate();
      if (failed[0]) {
        throw new Error(failed.length > 1 ? `${failed.length} éléments non restaurés. ${failed[0].error}` : failed[0].error);
      }
    },
    [mutateAsync, utils],
  );
}

/** Toast « Annuler » après une suppression. */
export function useOfferUndo() {
  const restore = useRestoreFromTrash();
  const { toast } = useToast();
  return useCallback(
    (ids: string[], title: string) => {
      toast({
        title,
        duration: 6000,
        compact: true,
        action: {
          label: "Annuler",
          onClick: () => {
            restore(ids).catch((err: unknown) =>
              toast({
                title: "Restauration impossible",
                description: err instanceof Error ? err.message : String(err),
                variant: "danger",
              }),
            );
          },
        },
      });
    },
    [restore, toast],
  );
}
