import { router, publicProcedure } from "./trpc.js";
import { notImplemented } from "../errors/index.js";
import { TrashDeleteOutput, TrashIdsInput, TrashListOutput, TrashRestoreOutput } from "../schemas/trash.js";

/** Implémenté par le worker du coffre (`apps/web/src/lib/vault-worker/trash.ts`). */
export const trashRouter = router({
  list: publicProcedure.output(TrashListOutput).query(() => {
    throw notImplemented("trash.list");
  }),
  restore: publicProcedure.input(TrashIdsInput).output(TrashRestoreOutput).mutation(() => {
    throw notImplemented("trash.restore");
  }),
  /** Définitif : aucune copie ne reste sur cet appareil. */
  delete: publicProcedure.input(TrashIdsInput).output(TrashDeleteOutput).mutation(() => {
    throw notImplemented("trash.delete");
  }),
});
