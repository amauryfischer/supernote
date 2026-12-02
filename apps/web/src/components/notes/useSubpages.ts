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
const TYPE_AHEAD_MAX_MS = 3000;

let typeAhead: { text: string; stop: () => void } | null = null;

// Entre « /page ⏎ » et l'arrivée sur la sous-page, l'éditeur parent garde le focus : sans ce tampon le titre tapé part dans la parente.
export function startTypeAhead(): void {
  takeTypeAhead();
  const state = { text: "", stop: () => {} };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    if (!e.getModifierState("AltGraph") && (e.ctrlKey || e.metaKey || e.altKey)) return;
    if (e.key.length === 1) state.text += e.key;
    else if (e.key === "Backspace") state.text = state.text.slice(0, -1);
    else if (e.key !== "Enter") return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  window.addEventListener("keydown", onKeyDown, true);
  // Si l'ouverture n'aboutit jamais, le clavier ne doit pas rester capturé.
  const timer = window.setTimeout(() => window.removeEventListener("keydown", onKeyDown, true), TYPE_AHEAD_MAX_MS);
  state.stop = () => {
    window.clearTimeout(timer);
    window.removeEventListener("keydown", onKeyDown, true);
  };
  typeAhead = state;
}

export function takeTypeAhead(): string {
  const taken = typeAhead;
  typeAhead = null;
  taken?.stop();
  return taken?.text ?? "";
}

export function useCreateSubpage(parent: { id: string; folderPath: string }): () => Promise<string | null> {
  const { createNote } = useCreateNote();
  const { id, folderPath } = parent;
  return useCallback(async () => {
    startTypeAhead();
    try {
      const created = await createNote({ folder: folderPath, title: "Sans titre", fields: { parentId: id } });
      if (!created) takeTypeAhead();
      return created;
    } catch {
      takeTypeAhead();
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
