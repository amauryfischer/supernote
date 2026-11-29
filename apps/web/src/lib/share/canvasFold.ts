import type * as Y from "yjs";
import type { CanvasExcalidrawElement } from "@supernote/canvas";
import { trpcVanillaClient } from "@/lib/trpc/client";
import { isCanvasElement, mergeElements, pushNewer } from "./canvasCollab";

/**
 * Recale `fields.canvas` sur la scène partagée (traits des invités) et, avec `map`, publie dans la scène ce que la note a de plus récent.
 * Renvoie le canvas à jour, ou null si la note n'en a pas ou s'il est illisible (jamais écrasé).
 */
export async function foldSharedCanvas(
  noteId: string,
  shared: readonly CanvasExcalidrawElement[],
  map?: Y.Map<unknown>,
): Promise<string | null> {
  const fresh = await trpcVanillaClient.entities.get.query({ id: noteId });
  const field = fresh.fields["canvas"];
  const raw = typeof field === "string" ? field : "";
  let stored: Record<string, unknown> = {};
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
      stored = parsed as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  const local = Array.isArray(stored["excalidrawElements"]) ? stored["excalidrawElements"].filter(isCanvasElement) : [];
  if (map) pushNewer(map, local);
  const { elements, changed } = mergeElements(local, shared);
  if (!changed) return raw || null;
  const next = JSON.stringify({ nodes: [], edges: [], ...stored, excalidrawElements: elements });
  await trpcVanillaClient.entities.update.mutate({ id: noteId, fields: { canvas: next } });
  return next;
}
