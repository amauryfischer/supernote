import { z } from "zod";

/** Fragment du message d'une suppression refusée faute de copie : l'UI propose alors de s'en passer. */
export const TRASH_COPY_FAILED = "la copie dans la corbeille a échoué";

/** Entité supprimée, restaurable jusqu'à `expiresAt`. Corbeille locale à l'appareil. */
export const TrashItemSchema = z.object({
  id: z.string(),
  typeId: z.string(),
  typeName: z.string(),
  title: z.string(),
  filePath: z.string(),
  deletedAt: z.string(),
  expiresAt: z.string(),
});
export type TrashItem = z.infer<typeof TrashItemSchema>;

export const TrashListOutput = z.object({ items: z.array(TrashItemSchema) });
export const TrashIdsInput = z.object({ ids: z.array(z.string().min(1)) });
export const TrashRestoreOutput = z.object({
  /** Chemin réellement repris, suffixé si l'ancien est occupé. Comprend les images citées par les notes demandées. */
  restored: z.array(z.object({ id: z.string(), filePath: z.string() })),
  failed: z.array(z.object({ id: z.string(), error: z.string() })),
});
export const TrashDeleteOutput = z.object({ deleted: z.number() });
