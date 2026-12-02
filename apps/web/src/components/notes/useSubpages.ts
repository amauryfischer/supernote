"use client";

import { useCallback, useEffect, useState } from "react";
import { trpc } from "@/lib/trpc/client";
import { parentIdOf } from "@/lib/subpages";
import { entityDisplayName, folderFromFilePath } from "./adapters";
import { useCreateNote } from "./hooks";

export interface SubpageAncestor {
  id: string;
  title: string;
  folderPath: string;
}

const MAX_ANCESTOR_DEPTH = 32;

export function useCreateSubpage(parent: { id: string; folderPath: string }): () => Promise<string | null> {
  const { createNote } = useCreateNote();
  const { id, folderPath } = parent;
  return useCallback(async () => {
    try {
      return await createNote({ folder: folderPath, title: "Sans titre", fields: { parentId: id } });
    } catch {
      return null;
    }
  }, [createNote, id, folderPath]);
}

/** Ancêtres de la racine vers la parente directe ; s'arrête sur une note introuvable, archivée ou un cycle. */
export function useNoteAncestors(parentId: string | null): SubpageAncestor[] {
  const utils = trpc.useUtils();
  const [state, setState] = useState<{ from: string | null; items: SubpageAncestor[] }>({ from: null, items: [] });

  useEffect(() => {
    if (!parentId) return undefined;
    let cancelled = false;
    void (async () => {
      const chain: SubpageAncestor[] = [];
      const seen = new Set<string>();
      for (let id: string | null = parentId; id && !seen.has(id) && chain.length < MAX_ANCESTOR_DEPTH; ) {
        seen.add(id);
        let entity;
        try {
          entity = await utils.entities.get.fetch({ id });
        } catch {
          break;
        }
        const archivedAt = entity.fields["archivedAt"];
        if (typeof archivedAt === "string" && archivedAt.length > 0) break;
        chain.unshift({ id: entity.id, title: entityDisplayName(entity) || "Sans titre", folderPath: folderFromFilePath(entity.filePath) });
        id = parentIdOf(entity.fields);
      }
      if (!cancelled) setState({ from: parentId, items: chain });
    })();
    return () => {
      cancelled = true;
    };
  }, [parentId, utils]);

  // Les ancêtres de la note précédente ne s'affichent pas le temps de lire ceux de la nouvelle.
  return parentId && state.from === parentId ? state.items : [];
}
