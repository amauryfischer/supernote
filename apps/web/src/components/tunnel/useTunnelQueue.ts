import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { TODO_TYPE_ID } from "@/hooks/useTodoSync";
import { trpcVanillaClient } from "@/lib/trpc/client";
import type { CoolItem } from "@/lib/cooling";
import { useCoolingData, type CampfireScope } from "@/components/cooling/useCoolingData";
import { useWorkerReady } from "@/components/notes/hooks";
import { hasWorkerBackend } from "@/lib/trpc/client";

export type TunnelMode = "active" | "campfire";

/** `cool` n'existe qu'en mode feu de camp : c'est l'élément que les actions mettent en cendres ou rallument. */
export type TunnelEntry =
  | { kind: "mail"; threadId: string; subject: string; from: string; cool?: CoolItem }
  | { kind: "todo"; id: string; text: string; dueDate: string | null; cool?: CoolItem }
  | { kind: "note"; id: string; title: string; excerpt: string; cool?: CoolItem };

export interface TunnelSource {
  status: "loading" | "ready" | "unavailable";
  entries: readonly TunnelEntry[];
}

export interface TunnelQueue {
  queue: readonly TunnelEntry[];
  index: number;
  done: number;
  total: number;
  next: () => void;
  later: () => void;
  status: TunnelSource["status"];
}

export const entryKey = (e: TunnelEntry) => (e.kind === "mail" ? `mail:${e.threadId}` : `${e.kind}:${e.id}`);

const localDay = (d = new Date()) => d.toLocaleDateString("sv-SE");

/** Mode actif : mails dans l'ordre de /mail (Todo > Étoilés > À toi), puis tâches en retard, puis du jour. */
export function useActiveTunnelSource(mails: readonly TunnelEntry[] | null, mailsOnly = false): TunnelSource {
  const [todos, setTodos] = useState<TunnelEntry[] | null>(null);
  const ready = useWorkerReady();
  useEffect(() => {
    if (!hasWorkerBackend()) {
      setTodos([]);
      return undefined;
    }
    if (!ready) return undefined;
    let alive = true;
    const today = localDay();
    trpcVanillaClient.entities.list
      .query({ typeId: TODO_TYPE_ID, limit: 10_000, offset: 0 })
      .then((res) => {
        const due = res.items.flatMap((e) => {
          const f = e.fields ?? {};
          const dueDate = typeof f["dueDate"] === "string" ? f["dueDate"].slice(0, 10) : null;
          if (!dueDate || dueDate > today) return [];
          if (f["done"] === true || f["done"] === "true" || typeof f["ashedAt"] === "number") return [];
          if (typeof f["sourceNoteId"] === "string" && f["sourceNoteId"]) return [];
          const text = typeof f["text"] === "string" ? f["text"] : "";
          return [{ kind: "todo" as const, id: e.id, text: text || "(sans texte)", dueDate }];
        });
        if (alive) setTodos(due.sort((a, b) => a.dueDate.localeCompare(b.dueDate)));
      })
      // Sans coffre, le Tunnel passe quand même les mails.
      .catch(() => alive && setTodos([]));
    return () => {
      alive = false;
    };
  }, [ready]);
  return useMemo(
    () =>
      mails && (todos || mailsOnly)
        ? { status: "ready", entries: mailsOnly ? [...mails] : [...mails, ...(todos ?? [])] }
        : { status: "loading", entries: [] },
    [mails, todos, mailsOnly],
  );
}

export function useCampfireTunnelSource(scope: CampfireScope): TunnelSource {
  const data = useCoolingData(scope);
  return useMemo(
    () => ({
      status: data.status,
      entries: data.items.map<TunnelEntry>((cool) =>
        cool.kind === "mail"
          ? { kind: "mail", threadId: cool.id, subject: cool.title, from: cool.subtitle, cool }
          : cool.kind === "todo"
            ? { kind: "todo", id: cool.id, text: cool.title, dueDate: null, cool }
            : { kind: "note", id: cool.id, title: cool.title, excerpt: cool.subtitle, cool },
      ),
    }),
    [data.status, data.items],
  );
}

/** File figée au premier état prêt : ce qu'on traite pendant la traversée ne la recompose pas. */
export function useTunnelQueue(source: TunnelSource): TunnelQueue {
  const [queue, setQueue] = useState<TunnelEntry[] | null>(null);
  const [index, setIndex] = useState(0);
  const deferred = useRef(new Set<string>());
  useEffect(() => {
    if (queue === null && source.status === "ready") setQueue([...source.entries]);
  }, [queue, source]);

  const next = useCallback(() => setIndex((i) => i + 1), []);
  // Pas maintenant : en fin de file pour cette traversée, une seule fois (sinon la file ne finirait jamais) ; rien n'est écrit.
  const later = useCallback(() => {
    const cur = queue?.[index];
    if (!queue || !cur || index >= queue.length - 1 || deferred.current.has(entryKey(cur))) {
      setIndex((i) => i + 1);
      return;
    }
    deferred.current.add(entryKey(cur));
    setQueue([...queue.slice(0, index), ...queue.slice(index + 1), cur]);
  }, [queue, index]);

  const q = queue ?? [];
  return {
    queue: q,
    index,
    done: index,
    total: q.length,
    next,
    later,
    status: source.status === "unavailable" ? "unavailable" : queue ? "ready" : "loading",
  };
}
