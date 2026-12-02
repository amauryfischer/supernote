import { useEffect, useMemo, useState } from "react";
import { useSettings } from "@/components/settings/SettingsContext";
import { useScheduledBlocks } from "@/components/agenda/useScheduledBlocks";
import { entitySummaryToNote } from "@/components/notes/adapters";
import { TODO_TYPE_ID } from "@/hooks/useTodoSync";
import { trpcVanillaClient } from "@/lib/trpc/client";
import { INBOX_FOLDER } from "@/lib/ai/inboxSort";
import { coldSince, coolStage, dueLabel, inCampfireWindow, markRef, touchedAtOf, type CoolItem } from "@/lib/cooling";
import { mirrorAvailable, mirrorListLabels, mirrorListThreads } from "@/lib/mail-mirror";
import { resolveTodoLabelIds, todoLabelIdSet } from "@/lib/mail-eisenhower";
import { resolveCendresLabelId } from "@/lib/mail-cendres";
import { subjectTally } from "@/lib/mail-tour";
import { detectPiles } from "@/lib/mail-piles";
import { cachedLabelTotals } from "@/components/mail/usePileTotals";
import type { ThreadListItem } from "@/lib/gmail";
import type { CalEventRow } from "@supernote/ipc";
import { useCoolingMarks } from "./useCoolingMarks";
import { useWorkerReady } from "@/components/notes/hooks";
import { hasWorkerBackend } from "@/lib/trpc/client";

export type CampfireScope = "week" | "all";

export interface CoolingData {
  status: "loading" | "ready" | "unavailable";
  items: CoolItem[];
  lastCampfireAt: number | null;
  reload: () => void;
}

export interface Sources {
  threads: ThreadListItem[];
  labels: Array<readonly [string, string]>;
  labelTotals: ReadonlyMap<string, number>;
  todos: Array<{ id: string; text: string; updatedAt: string; dueDate: string | null }>;
  notes: Array<{ id: string; title: string; excerpt: string; updatedAt: string }>;
}

const PAGE = 500;

/** Le miroir plafonne une page à 500 fils : on pagine jusqu'au bout de l'Inbox. */
async function allInboxThreads(accountId: string): Promise<ThreadListItem[]> {
  const out: ThreadListItem[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const page = await mirrorListThreads(accountId, { labelId: "INBOX", limit: PAGE, offset });
    out.push(...page);
    if (page.length < PAGE) return out;
  }
}

export async function loadSources(accountId: string): Promise<Sources> {
  const [threads, labels, todoRes, noteRes] = await Promise.all([
    accountId ? allInboxThreads(accountId) : Promise.resolve([]),
    accountId ? mirrorListLabels(accountId) : Promise.resolve([]),
    trpcVanillaClient.entities.list.query({ typeId: TODO_TYPE_ID, limit: 10_000, offset: 0 }),
    trpcVanillaClient.entities.list.query({ typeId: "note", limit: 10_000, offset: 0 }),
  ]);
  const todos = todoRes.items.flatMap((e) => {
    const f = e.fields ?? {};
    // Tâches liées à une note (ancien modèle) ou déjà réglées : hors du froid.
    if (typeof f["sourceNoteId"] === "string" && f["sourceNoteId"]) return [];
    if (f["done"] === true || f["done"] === "true" || typeof f["ashedAt"] === "number") return [];
    const text = typeof f["text"] === "string" ? f["text"] : "";
    return [{ id: e.id, text, updatedAt: e.updatedAt, dueDate: typeof f["dueDate"] === "string" ? f["dueDate"] : null }];
  });
  const notes = noteRes.items.flatMap((e) => {
    const n = entitySummaryToNote(e);
    if (n.folderPath !== INBOX_FOLDER || n.archivedAt) return [];
    const excerpt = (e.body ?? "").replace(/[#>*_`\[\]-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
    return [{ id: n.id, title: n.title, excerpt, updatedAt: n.updatedAt }];
  });
  return { threads, labels: labels.map((l) => [l.id, l.name] as const), labelTotals: cachedLabelTotals(accountId), todos, notes };
}

/** Ce qui est froid, rangés exclus ; `week` ne garde que ce qui a refroidi depuis le dernier feu de camp. */
export function computeCoolItems(
  sources: Sources,
  marks: ReadonlyMap<string, number>,
  blocks: ReadonlyMap<string, CalEventRow>,
  scope: CampfireScope,
  lastCampfireAt: number | null,
  now: number,
): CoolItem[] {
  const todayIso = new Date(now).toISOString().slice(0, 10);
  const todoIds = todoLabelIdSet(resolveTodoLabelIds(sources.labels));
  const cendresId = resolveCendresLabelId(sources.labels);
  // Rangé dans une pile = mis de côté exprès : seul le sas refroidit.
  const pileIds = detectPiles(sources.threads, new Map(sources.labels), sources.labelTotals, [cendresId]);
  const out: CoolItem[] = [];
  const keep = (item: CoolItem) => {
    if (coolStage(item.touchedAt, now) !== "cold") return;
    if (scope === "week" && !inCampfireWindow(item.touchedAt, lastCampfireAt, now)) return;
    out.push(item);
  };
  for (const t of sources.threads) {
    // Rangé (Todo, étoilé, cendres, pile) ou en attente des autres : ça ne refroidit pas.
    if (t.labelIds.some((id) => id === "STARRED" || id === cendresId || todoIds.has(id) || pileIds.has(id)) || subjectTally(t.id)) continue;
    keep({
      kind: "mail",
      id: t.id,
      title: t.subject || "(sans objet)",
      subtitle: t.from.name || t.from.email,
      touchedAt: touchedAtOf(Date.parse(t.date), "mail", t.id, marks),
      ashed: false,
    });
  }
  for (const t of sources.todos) {
    if (t.dueDate && t.dueDate > todayIso) continue;
    if ((blocks.get(`todo:${t.id}`)?.startAt ?? 0) > now) continue;
    keep({ kind: "todo", id: t.id, title: t.text || "(sans texte)", subtitle: dueLabel(t.dueDate), touchedAt: touchedAtOf(Date.parse(t.updatedAt), "todo", t.id, marks), ashed: false });
  }
  for (const n of sources.notes) {
    keep({ kind: "note", id: n.id, title: n.title || "Sans titre", subtitle: n.excerpt, touchedAt: touchedAtOf(Date.parse(n.updatedAt), "note", n.id, marks), ashed: false });
  }
  return out.sort((a, b) => coldSince(a.touchedAt) - coldSince(b.touchedAt));
}

/** Ce qui a refroidi : la semaine (depuis le dernier feu de camp) ou tout l'arriéré. */
export function useCoolingData(scope: CampfireScope): CoolingData {
  const { settings } = useSettings();
  const accountId = settings.gmail.connectedEmail;
  const marks = useCoolingMarks();
  const { blocks } = useScheduledBlocks();
  const [sources, setSources] = useState<Sources | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [tick, setTick] = useState(0);
  const ready = useWorkerReady();

  useEffect(() => {
    if (!hasWorkerBackend()) {
      setUnavailable(true);
      return;
    }
    if (!ready || !mirrorAvailable()) return;
    let alive = true;
    loadSources(accountId)
      .then((s) => alive && setSources(s))
      .catch(() => alive && setUnavailable(true));
    return () => {
      alive = false;
    };
  }, [accountId, tick, ready]);

  const lastCampfireAt = marks.get(markRef.campfire) ?? null;
  const items = useMemo(
    () => (sources ? computeCoolItems(sources, marks, blocks, scope, lastCampfireAt, Date.now()) : []),
    [sources, marks, blocks, scope, lastCampfireAt],
  );

  return {
    status: unavailable ? "unavailable" : sources ? "ready" : "loading",
    items,
    lastCampfireAt,
    reload: () => setTick((t) => t + 1),
  };
}
