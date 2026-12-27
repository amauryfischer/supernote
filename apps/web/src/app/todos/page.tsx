"use client";

/**
 * /todos — manage every todo (extracted from notes or created manually).
 *
 * Two distinct sources feed this page:
 *
 *   1. Notes-derived todos — pure projection of every note's markdown body.
 *      No DB row per todo, no sync pipeline. Toggling done / editing
 *      metadata rewrites the source markdown line.
 *
 *   2. Standalone todos — `todo` entities created via the "+" button with
 *      no source note. They keep their entity-based identity because there
 *      is no markdown to project from.
 *
 * The migration helper at the top of the page mops up legacy entities that
 * were created by the old reconciler-based pipeline (every checkbox got
 * its own `todo` row, often duplicated dozens of times). One click
 * re-materializes their metadata as inline markdown tokens on the source
 * note's line and deletes the entities. Standalones are never touched.
 */

import { NativeSelect } from "@/components/settings/NativeSelect";
import {
  AppShell,
  useMobileFab,
  useMobileHeaderActions,
  useMobileTitle,
  type MobileHeaderAction,
} from "@/components/shell";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useConfirm } from "@/hooks/usePrompt";
import { useDeleteFailure, useOfferUndo } from "@/components/trash/useTrash";
import { trpc, trpcVanillaClient } from "@/lib/trpc/client";
import {
  CheckSquare,
  FileText,
  ArrowsClockwise,
  Plus,
  Envelope,
  SortAscending,
  ListBullets,
  Tag,
  Pencil,
  Check,
  Trash,
  DotsSixVertical,
  DotsThree,
  CalendarBlank,
  CalendarPlus,
  List,
  Checks,
  Sparkle,
} from "@phosphor-icons/react";
import { EmptyState, ContextMenu, useContextMenu, DropdownMenu, Tooltip, type ContextMenuItemDef, Button } from "@supernote/ui";
import { importanceColor, importanceLabel, importanceForAxis } from "@/components/todos/TodoRow";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  arrayMove,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  toggleTodoDone,
  updateTodoMetadata,
  TODO_TYPE_ID,
} from "@/hooks/useTodoSync";
import { migrateLegacyTodos, type MigrationOutcome } from "@/lib/todos/migration";
import {
  allSelectedDone,
  deletableCount,
  pruneSelection,
  resolveSelected,
  rowsNeedingDone,
  rowsToDelete,
} from "@/lib/todos/bulkSelection";
import { PromptModal } from "@/components/shell/PromptModal";
import { TodoRow, type TodoImportance, type TodoRowData } from "@/components/todos/TodoRow";
import { useNoteChecklistTodos, type UiTodoRow } from "@/components/todos/useNoteChecklistTodos";
import { TodoBulkActionBar } from "@/components/todos/TodoBulkActionBar";
import { TodoCendres } from "@/components/todos/TodoCendres";
import { useCoolingMarks } from "@/components/cooling/useCoolingMarks";
import { coldForDays, coolStage, markRef, touchedAtOf } from "@/lib/cooling";
import { setCoolingMark } from "@/lib/cooling-marks";
import { EditTodoModal, type EditTodoValues } from "@/components/todos/EditTodoModal";
import { TodoCalendarView } from "@/components/todos/TodoCalendarView";
import { TodoMatrix } from "@/components/todos/TodoMatrix";
import { useMailTodos, mailThreadIdOf } from "@/components/todos/useMailTodos";
import { ScheduleTaskSheet, type TaskTarget } from "@/components/agenda/ScheduleTaskSheet";
import { useScheduledBlocks } from "@/components/agenda/useScheduledBlocks";
import { taskRefOf, withScheduledAt } from "@/lib/agenda/task-ref";
import { useNavigate, useSearchParams } from "react-router-dom";
import { GridFour, X } from "@phosphor-icons/react";
import {
  composeTodoMailto,
  composeAllTodosMailto,
  readDefaultEmail,
  type MailableTodo,
} from "@/components/todos/EmailComposer";

type Filter = "all" | "pending" | "done" | "today" | "urgent" | "thisWeek";
type SortKey = "priority" | "importance" | "dueDate" | "createdAt" | "manual";
type ViewMode = "matrix" | "list" | "calendar";

// Sortie douce d'une todo cochée (vue « En attente ») : la ligne reste
// visible le temps que la coche se dessine et que l'œil enregistre, puis se
// replie (.sn-row-collapse, --sn-dur-3 = 220 ms + marge) avant de quitter le
// filtre.
const COMPLETED_LINGER_MS = 900;
const COMPLETED_COLLAPSE_MS = 260;

/** Garde localStorage du son de célébration inbox-zéro — max 1×/jour. */
const CELEBRATED_AT_KEY = "supernote.todos.celebratedAt";


/** Returns true if the ISO date string is within the current calendar week
 *  (Mon–Sun). */
function isThisWeek(iso: string | null): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  const now = new Date();
  // Compute Monday of current week.
  const dayOfWeek = now.getDay(); // 0=Sun, 1=Mon, …
  const diffToMon = (dayOfWeek + 6) % 7; // days since Monday
  const mon = new Date(now);
  mon.setHours(0, 0, 0, 0);
  mon.setDate(now.getDate() - diffToMon);
  const sun = new Date(mon);
  sun.setDate(mon.getDate() + 6);
  sun.setHours(23, 59, 59, 999);
  return d >= mon && d <= sun;
}

/** Returns true if the todo's date range [startDate..dueDate] intersects
 *  the current week. A point date (start or due only) is tested directly. */
function intersectsThisWeek(row: UiTodoRow): boolean {
  const now = new Date();
  const dayOfWeek = now.getDay();
  const diffToMon = (dayOfWeek + 6) % 7;
  const mon = new Date(now);
  mon.setHours(0, 0, 0, 0);
  mon.setDate(now.getDate() - diffToMon);
  const sun = new Date(mon);
  sun.setDate(mon.getDate() + 6);
  sun.setHours(23, 59, 59, 999);

  const start = row.startDate ? new Date(row.startDate) : null;
  const due = row.dueDate ? new Date(row.dueDate) : null;

  if (start && due) {
    // Range intersects week when: start <= sun AND due >= mon
    return start <= sun && due >= mon;
  }
  if (due) return due >= mon && due <= sun;
  if (start) return start >= mon && start <= sun;
  return false;
}

function isToday(iso: string | null): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  const now = new Date();
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

const IMPORTANCE_RANK: Record<TodoImportance, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

function parseStandaloneImportance(v: unknown): TodoImportance | null {
  if (v === "low" || v === "medium" || v === "high" || v === "critical") return v;
  return null;
}

function parseStandalonePriority(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) {
    return Math.min(9, Math.max(1, Math.round(v)));
  }
  if (typeof v === "string" && v.trim()) {
    const n = Number(v);
    if (Number.isFinite(n)) return Math.min(9, Math.max(1, Math.round(n)));
    if (v === "low") return 7;
    if (v === "medium") return 5;
    if (v === "high") return 3;
  }
  return null;
}

export default function TodosPage() {
  const utils = trpc.useUtils();
  const confirm = useConfirm();
  // Bulk selection — ids of todos picked for a group action. Mirrors the
  // Contacts page pattern (Set of ids). `selectionActive` drives whether the
  // per-row checkboxes are shown; it is turned on explicitly (toolbar toggle)
  // or implicitly via a mobile long-press, and off once the selection clears.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [selectionActive, setSelectionActive] = useState(false);
  const [filter, setFilter] = useState<Filter>("pending");
  const [sortKey, setSortKey] = useState<SortKey>("priority");
  // Optimistic manual order for standalone todos in "manual" sort mode.
  const [manualTodoOrder, setManualTodoOrder] = useState<string[] | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [migrationDismissed, setMigrationDismissed] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState<UiTodoRow | null>(null);
  const [scheduling, setScheduling] = useState<TaskTarget | null>(null);
  // Optimistic quadrant override for the Eisenhower matrix — applied instantly
  // on drop so the card jumps to the target quadrant without waiting for the
  // mutation + refetch round-trip. Cleared once the data settles (the refetched
  // row already carries the new urgency/importance) or rolled back on error.
  const [matrixOverride, setMatrixOverride] = useState<
    Map<string, { urgent: boolean; importance: TodoImportance }>
  >(() => new Map());
  const [tagFilter, setTagFilter] = useState<Set<string>>(() => new Set());
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    if (typeof window === "undefined") return "matrix";
    try {
      const v = window.localStorage.getItem("supernote.todos.viewMode");
      if (v === "calendar" || v === "list" || v === "matrix") return v;
    } catch {
      /* stockage indisponible → matrice */
    }
    return "matrix";
  });
  const selectViewMode = useCallback((next: ViewMode) => {
    setViewMode(next);
    try {
      window.localStorage.setItem("supernote.todos.viewMode", next);
    } catch {
      /* ignore */
    }
  }, []);
  // Mobile header action cycles matrix → list → calendar → matrix.
  const cycleViewMode = useCallback(() => {
    setViewMode((v) => {
      const next: ViewMode = v === "matrix" ? "list" : v === "list" ? "calendar" : "matrix";
      try {
        window.localStorage.setItem("supernote.todos.viewMode", next);
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);
  const [groupByNote, setGroupByNote] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    try {
      return window.localStorage.getItem("supernote.todos.groupByNote") === "1";
    } catch {
      return false;
    }
  });
  const toggleGroupByNote = useCallback(() => {
    setGroupByNote((v) => {
      const next = !v;
      try {
        window.localStorage.setItem("supernote.todos.groupByNote", next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);
  const toggleTag = useCallback((tag: string) => {
    setTagFilter((prev) => {
      const next = new Set(prev);
      if (next.has(tag)) next.delete(tag);
      else next.add(tag);
      return next;
    });
  }, []);

  // ── Sortie douce des todos cochées (vue « En attente ») ────────────────
  // `justCompletedIds` repêche la ligne dans le filtre pending pendant la
  // fenêtre de grâce — les invalidations tRPC qui arrivent entre-temps ne la
  // font donc pas disparaître brutalement. `collapsingIds` déclenche le repli
  // .sn-row-collapse sur la fin de fenêtre, puis les deux sets sont purgés et
  // la ligne quitte réellement le filtre.
  const [justCompletedIds, setJustCompletedIds] = useState<Set<string>>(() => new Set());
  const [collapsingIds, setCollapsingIds] = useState<Set<string>>(() => new Set());
  const completionTimersRef = useRef<Map<string, number[]>>(new Map());
  // Un check a eu lieu dans la session — prérequis du son de célébration
  // (autoplay policy WebAudio + pas de fanfare au simple chargement).
  const hasCheckedThisSessionRef = useRef(false);
  const celebrationFiredRef = useRef(false);

  const cancelCompletionExit = useCallback((id: string) => {
    const timers = completionTimersRef.current.get(id);
    if (timers) for (const t of timers) window.clearTimeout(t);
    completionTimersRef.current.delete(id);
    setJustCompletedIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    setCollapsingIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  const scheduleCompletionExit = useCallback(
    (id: string) => {
      cancelCompletionExit(id);
      setJustCompletedIds((prev) => new Set(prev).add(id));
      const collapseTimer = window.setTimeout(() => {
        setCollapsingIds((prev) => new Set(prev).add(id));
      }, COMPLETED_LINGER_MS);
      const removeTimer = window.setTimeout(() => {
        completionTimersRef.current.delete(id);
        setJustCompletedIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        setCollapsingIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }, COMPLETED_LINGER_MS + COMPLETED_COLLAPSE_MS);
      completionTimersRef.current.set(id, [collapseTimer, removeTimer]);
    },
    [cancelCompletionExit],
  );

  // Purge des timers au démontage de la page.
  useEffect(() => {
    const timersById = completionTimersRef.current;
    return () => {
      for (const timers of timersById.values())
        for (const t of timers) window.clearTimeout(t);
      timersById.clear();
    };
  }, []);

  // Notes carry the bodies we project todos from. We bump the limit because
  // the whole point of /todos is a global view; 5000 is plenty for a personal
  // vault and avoids a follow-up `entities.get` round-trip per note.
  // Standalones — entities of type `todo`. These survive the new model and
  // are still toggled/edited via `entities.update`.
  const todosQuery = trpc.entities.list.useQuery(
    { typeId: TODO_TYPE_ID, limit: 5000, offset: 0 },
    { staleTime: 30_000, refetchOnMount: "always" },
  );

  // Legacy entities = `todo` with a `sourceNoteId`. Used by the migration
  // banner + auto-run effect; once everything has been migrated this stays
  // at 0 and the banner is silent.
  const legacyCount = useMemo(() => {
    const items = todosQuery.data?.items ?? [];
    return items.filter((e) => {
      const sn = e.fields?.["sourceNoteId"];
      return typeof sn === "string" && sn.length > 0;
    }).length;
  }, [todosQuery.data]);

  // Doigt = appui long, souris = seuil en distance (cf. TodoMatrix) : sans ça
  // le réordonnancement de la liste happe le défilement vertical au premier
  // pixel de geste, ce qui rend la liste inutilisable sur téléphone.
  const todoDndSensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const offerUndo = useOfferUndo();
  const deleteFailed = useDeleteFailure();
  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  }, []);

  const navigate = useNavigate();
  const { rows: noteRows, isLoading: notesLoading } = useNoteChecklistTodos();
  const mailTodos = useMailTodos(showToast);
  const { blocks } = useScheduledBlocks();
  const openMailThread = useCallback(
    (row: TodoRowData) => navigate(`/mail?thread=${encodeURIComponent(row.sourceThreadId ?? "")}`),
    [navigate],
  );


  const coolingMarks = useCoolingMarks();
  const todayKey = new Date().toDateString();
  const standaloneRows: UiTodoRow[] = useMemo(() => {
    const items = todosQuery.data?.items ?? [];
    const now = Date.now();
    const todayIso = new Date(now).toISOString().slice(0, 10);
    return items
      .filter((e) => {
        // Skip legacy note-derived entities — they're hidden until migrated.
        // Otherwise the user would see every duplicate alongside the new
        // projected rows.
        const sn = e.fields?.["sourceNoteId"];
        return !(typeof sn === "string" && sn.length > 0);
      })
      .map((e) => {
        const f = e.fields ?? {};
        const text = typeof f["text"] === "string" ? (f["text"] as string) : "(sans texte)";
        // Tâches créées depuis un email avant le passage aux labels Gmail.
        const mailField = (k: string) => (typeof f[k] === "string" && f[k] ? (f[k] as string) : null);
        const done = f["done"] === true || f["done"] === "true";
        const dueDate = typeof f["dueDate"] === "string" ? (f["dueDate"] as string) : null;
        const ashedAt = typeof f["ashedAt"] === "number" ? f["ashedAt"] : null;
        // Une échéance à venir n'est pas un oubli : la tâche ne refroidit pas.
        const touched = touchedAtOf(Date.parse(e.updatedAt), "todo", e.id, coolingMarks);
        const stage = done || ashedAt !== null || (dueDate !== null && dueDate > todayIso) ? "hot" : coolStage(touched, now);
        return {
          kind: "standalone" as const,
          id: e.id,
          text,
          done,
          ashedAt,
          cool: stage === "hot" ? null : { stage, days: coldForDays(touched, now) },
          sourceThreadId: mailField("mailThreadId"),
          sourceFromName: mailField("mailFromName") ?? mailField("mailFromEmail"),
          sourceSummary: mailField("mailSnippet"),
          sourceNoteId: null,
          line: null,
          blockId: null,
          startDate: typeof f["startDate"] === "string" ? (f["startDate"] as string) : null,
          dueDate,
          priority: parseStandalonePriority(f["priority"]),
          importance: parseStandaloneImportance(f["importance"]),
          // `null` = jamais fixé, ce qui laisse la matrice déduire l'urgence de
          // l'échéance. Coercer un champ absent en `false` rendait cette
          // déduction morte : toute tâche datée tombait dans « Éliminer ».
          urgent:
            f["urgent"] === true || f["urgent"] === "true"
              ? true
              : f["urgent"] === false || f["urgent"] === "false"
                ? false
                : null,
          reminderAt: typeof f["reminderAt"] === "string" ? (f["reminderAt"] as string) : null,
          reminderText: typeof f["reminderText"] === "string" ? (f["reminderText"] as string) : null,
          reminderFiredAt: typeof f["reminderFiredAt"] === "string" ? (f["reminderFiredAt"] as string) : null,
          sourceNoteTitle: null,
          sourceNoteTags: [],
          createdAt: e.createdAt,
          sortOrder: typeof f["sortOrder"] === "number" ? (f["sortOrder"] as number) : null,
        };
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [todosQuery.data, coolingMarks, todayKey]);

  const [searchParams, setSearchParams] = useSearchParams();
  // `?edit=<id>` : « Ouvrir la tâche » depuis un bloc de l'agenda ; `&done=1` : « Fait » depuis la notification de rappel.
  useEffect(() => {
    const id = searchParams.get("edit");
    if (!id || !todosQuery.data) return;
    const row = standaloneRows.find((r) => r.id === id);
    const done = searchParams.get("done") === "1";
    // URL nettoyée avant d'agir : un rechargement ne recoche pas.
    searchParams.delete("edit");
    searchParams.delete("done");
    setSearchParams(searchParams, { replace: true });
    if (!row) return;
    if (!done) setEditing(row);
    else if (!row.done) {
      void trpcVanillaClient.entities.update
        .mutate({ id: row.id, fields: { done: true } })
        .then(() => utils.entities.list.invalidate({ typeId: TODO_TYPE_ID }))
        .catch(() => setEditing(row));
    }
  }, [searchParams, setSearchParams, todosQuery.data, standaloneRows, utils]);

  // Un bloc d'agenda à venir, c'est une tâche planifiée : elle ne refroidit pas.
  const allTodos: UiTodoRow[] = useMemo(
    () =>
      withScheduledAt([...noteRows, ...standaloneRows], blocks).map((r) =>
        r.cool && r.scheduledAt && r.scheduledAt > Date.now() ? { ...r, cool: null } : r,
      ),
    [noteRows, standaloneRows, blocks],
  );
  const noteFilter = searchParams.get("note");
  const scopedTodos = useMemo(
    () => (noteFilter ? allTodos.filter((t) => t.sourceNoteId === noteFilter) : allTodos),
    [allTodos, noteFilter],
  );
  const clearNoteFilter = () => {
    searchParams.delete("note");
    setSearchParams(searchParams, { replace: true });
  };
  const ashedTodos = useMemo(() => scopedTodos.filter((t) => t.ashedAt && !t.done), [scopedTodos]);
  const liveTodos = useMemo(() => scopedTodos.filter((t) => !t.ashedAt), [scopedTodos]);
  const rekindleTodo = useCallback(
    async (row: TodoRowData) => {
      await trpcVanillaClient.entities.update.mutate({ id: row.id, fields: { ashedAt: null } });
      await setCoolingMark(markRef.rekindle("todo", row.id), Date.now());
      await utils.entities.list.invalidate({ typeId: TODO_TYPE_ID });
    },
    [utils],
  );

  const availableTags = useMemo(() => {
    const set = new Set<string>();
    for (const t of allTodos) for (const tag of t.sourceNoteTags) set.add(tag);
    return Array.from(set).sort((a, b) =>
      a.toLowerCase().localeCompare(b.toLowerCase()),
    );
  }, [allTodos]);

  const filteredTodos = useMemo(() => {
    return scopedTodos.filter((t) => {
      // Une tâche en cendres cochée quitte le groupe Cendres : elle doit retrouver sa place parmi les faites.
      if (t.ashedAt && !t.done) return false;
      // Fenêtre de grâce : une todo tout juste cochée reste dans « En
      // attente » le temps de son animation de sortie, même si un refetch
      // la renvoie déjà `done`.
      if (filter === "pending" && t.done && !justCompletedIds.has(t.id)) return false;
      if (filter === "done" && !t.done) return false;
      if (filter === "today" && !isToday(t.dueDate)) return false;
      if (filter === "thisWeek" && !intersectsThisWeek(t)) return false;
      if (
        filter === "urgent" &&
        !(t.importance === "critical" || (t.priority !== null && t.priority <= 3))
      ) {
        return false;
      }
      if (tagFilter.size > 0) {
        const hit = t.sourceNoteTags.some((tag) => tagFilter.has(tag));
        if (!hit) return false;
      }
      return true;
    });
  }, [scopedTodos, filter, tagFilter, justCompletedIds]);

  const sortedTodos = useMemo(() => {
    if (sortKey === "manual") {
      // Manual sort: standalone todos sorted by sortOrder (optimistic or persisted),
      // then by createdAt as tiebreaker. Notes-derived todos are appended after.
      const standalones = filteredTodos.filter((t) => t.kind === "standalone");
      const noteDerived = filteredTodos.filter((t) => t.kind === "note");

      if (manualTodoOrder) {
        const idx = new Map(manualTodoOrder.map((id, i) => [id, i]));
        standalones.sort((a, b) => {
          const ia = idx.get(a.id) ?? Infinity;
          const ib = idx.get(b.id) ?? Infinity;
          if (ia !== ib) return ia - ib;
          return a.createdAt.localeCompare(b.createdAt);
        });
      } else {
        standalones.sort((a, b) => {
          const sa = a.sortOrder ?? Infinity;
          const sb = b.sortOrder ?? Infinity;
          if (sa !== sb) return sa - sb;
          return a.createdAt.localeCompare(b.createdAt);
        });
      }
      return [...standalones, ...noteDerived];
    }

    const arr = [...filteredTodos];
    // Une todo en fenêtre de grâce garde sa place : la traiter comme encore
    // « pending » dans le tri, sinon elle sauterait en bas de liste dès le
    // refetch, au milieu de son animation de sortie.
    const effectiveDone = (t: UiTodoRow) => t.done && !justCompletedIds.has(t.id);
    arr.sort((a, b) => {
      const da = effectiveDone(a);
      const db = effectiveDone(b);
      if (da !== db) return da ? 1 : -1;
      switch (sortKey) {
        case "priority": {
          const pa = a.priority ?? 5;
          const pb = b.priority ?? 5;
          if (pa !== pb) return pa - pb;
          return (
            IMPORTANCE_RANK[a.importance ?? "medium"] -
            IMPORTANCE_RANK[b.importance ?? "medium"]
          );
        }
        case "importance":
          return (
            IMPORTANCE_RANK[a.importance ?? "medium"] -
            IMPORTANCE_RANK[b.importance ?? "medium"]
          );
        case "dueDate": {
          // Use whichever date is set, dueDate first (the deadline drives
          // urgency). Without this fallback, a todo with only `startDate`
          // (date de début, no deadline) would always sink to the bottom
          // — surprising once date ranges came in.
          const tsOf = (iso: string | null) =>
            iso ? new Date(iso).getTime() : Infinity;
          const da = Math.min(tsOf(a.dueDate), tsOf(a.startDate));
          const db = Math.min(tsOf(b.dueDate), tsOf(b.startDate));
          if (da !== db) return da - db;
          // Same date → urgent (low priority number) first. Without this,
          // ties resolved on object insertion order which surfaced no
          // meaningful signal.
          const pa = a.priority ?? 5;
          const pb = b.priority ?? 5;
          if (pa !== pb) return pa - pb;
          return b.createdAt.localeCompare(a.createdAt);
        }
        case "createdAt":
        default:
          return b.createdAt.localeCompare(a.createdAt);
      }
    });
    return arr;
  }, [filteredTodos, sortKey, manualTodoOrder, justCompletedIds]);

  // Matrix view shows only actionable (pending) todos; the tag filter still
  // applies, but the list-only filter tabs / sort do not.
  const matrixTodos = useMemo(
    () =>
      scopedTodos
        .filter((t) => {
          if (t.done || t.ashedAt) return false;
          if (tagFilter.size > 0 && !t.sourceNoteTags.some((tag) => tagFilter.has(tag))) {
            return false;
          }
          return true;
        })
        .map((t) => {
          const ov = matrixOverride.get(t.id);
          return ov ? { ...t, urgent: ov.urgent, importance: ov.importance } : t;
        }),
    [scopedTodos, tagFilter, matrixOverride],
  );

  const invalidateAll = useCallback(async () => {
    await Promise.all([
      utils.entities.list.invalidate({ typeId: "note" }),
      utils.entities.list.invalidate({ typeId: TODO_TYPE_ID }),
    ]);
  }, [utils]);

  const handleToggle = useCallback(
    async (row: UiTodoRow) => {
      if (!row.done) {
        hasCheckedThisSessionRef.current = true;
        // Sortie douce uniquement là où la ligne quitterait le filtre : la
        // liste « En attente ». (La matrice a déjà son cycle optimiste.)
        if (viewMode === "list" && filter === "pending") scheduleCompletionExit(row.id);
      } else {
        // Décochage pendant la fenêtre de grâce → on annule la sortie.
        cancelCompletionExit(row.id);
      }
      if (row.kind === "standalone") {
        try {
          await trpcVanillaClient.entities.update.mutate({
            id: row.id,
            fields: { done: !row.done },
          });
          await utils.entities.list.invalidate({ typeId: TODO_TYPE_ID });
        } catch {
          cancelCompletionExit(row.id);
          showToast("Erreur lors de la mise à jour");
        }
        return;
      }
      // Notes-derived: round-trip through the markdown.
      if (!row.sourceNoteId || row.line === null) return;
      try {
        await toggleTodoDone({
          sourceNoteId: row.sourceNoteId,
          text: row.text,
          line: row.line,
          done: !row.done,
        });
        await utils.entities.list.invalidate({ typeId: "note" });
        await utils.entities.get.invalidate({ id: row.sourceNoteId });
      } catch (err) {
        cancelCompletionExit(row.id);
        showToast(err instanceof Error ? err.message : "Erreur de synchronisation");
      }
    },
    [utils, showToast, viewMode, filter, scheduleCompletionExit, cancelCompletionExit],
  );

  const handleTodoDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event;
      if (!over || active.id === over.id) return;
      // Only standalone todos participate in DnD.
      const standaloneOrder = sortedTodos
        .filter((t) => t.kind === "standalone")
        .map((t) => t.id);
      const oldIdx = standaloneOrder.indexOf(active.id as string);
      const newIdx = standaloneOrder.indexOf(over.id as string);
      if (oldIdx === -1 || newIdx === -1) return;
      const nextOrder = arrayMove(standaloneOrder, oldIdx, newIdx);
      setManualTodoOrder(nextOrder);
      // Persist in background — fire-and-forget with rollback on error.
      void (async () => {
        try {
          await Promise.all(
            nextOrder.map((id, i) =>
              trpcVanillaClient.entities.update.mutate({
                id,
                fields: { sortOrder: (i + 1) * 1000 },
              }),
            ),
          );
          await utils.entities.list.invalidate({ typeId: TODO_TYPE_ID });
        } catch {
          setManualTodoOrder(standaloneOrder);
          showToast("Erreur lors de la sauvegarde de l'ordre");
        }
      })();
    },
    [sortedTodos, utils, showToast],
  );

  const handleCreateManual = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      setShowCreate(false);
      if (!trimmed) return;
      try {
        await trpcVanillaClient.entities.create.mutate({
          typeId: TODO_TYPE_ID,
          fields: {
            text: trimmed,
            done: false,
            priority: 5,
            importance: "medium",
            urgent: false,
          },
        });
        await utils.entities.list.invalidate({ typeId: TODO_TYPE_ID });
        if (noteFilter) clearNoteFilter();
        showToast("Tâche créée");
      } catch {
        showToast("Erreur lors de la création");
      }
    },
    [utils, showToast, noteFilter, clearNoteFilter],
  );

  const handleSaveEdit = useCallback(
    async (row: UiTodoRow, next: EditTodoValues) => {
      try {
        if (row.kind === "standalone") {
          await trpcVanillaClient.entities.update.mutate({
            id: row.id,
            fields: {
              text: next.text,
              done: next.done,
              priority: next.priority,
              importance: next.importance,
              urgent: next.urgent,
              startDate: next.startDate || null,
              dueDate: next.dueDate || null,
              reminderAt: next.reminderAt || null,
              reminderText: next.reminderText || null,
              reminderFiredAt: next.reminderFiredAt || null,
            },
          });
          await utils.entities.list.invalidate({ typeId: TODO_TYPE_ID });
        } else {
          if (!row.sourceNoteId || row.line === null) return;
          await updateTodoMetadata({
            sourceNoteId: row.sourceNoteId,
            cleanText: row.text,
            line: row.line,
            priority: next.priority,
            importance: next.importance,
            urgent: next.urgent,
            startDate: next.startDate || null,
            dueDate: next.dueDate || null,
          });
          // Done state is independent — a separate toggle if it changed.
          if (next.done !== row.done) {
            await toggleTodoDone({
              sourceNoteId: row.sourceNoteId,
              text: row.text,
              line: row.line,
              done: next.done,
            });
          }
          await utils.entities.list.invalidate({ typeId: "note" });
          await utils.entities.get.invalidate({ id: row.sourceNoteId });
        }
        setEditing(null);
        showToast("Tâche mise à jour");
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Erreur lors de la mise à jour");
      }
    },
    [utils, showToast],
  );

  const handleDelete = useCallback(
    async (row: UiTodoRow) => {
      if (row.kind !== "standalone") return; // note-derived: must edit the note
      try {
        await trpcVanillaClient.entities.delete.mutate({ id: row.id });
        await utils.entities.list.invalidate({ typeId: TODO_TYPE_ID });
        setEditing(null);
        offerUndo([row.id], "Tâche supprimée");
      } catch (err) {
        deleteFailed("Suppression impossible", err, () =>
          trpcVanillaClient.entities.delete.mutate({ id: row.id, moveToTrash: false }),
        );
      }
    },
    [utils, offerUndo, deleteFailed],
  );

  // ── Bulk selection ──────────────────────────────────────────────────────
  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
    setSelectionActive(false);
  }, []);

  const toggleSelectionMode = useCallback(() => {
    setSelectionActive((prev) => {
      if (prev) setSelectedIds(new Set());
      return !prev;
    });
  }, []);

  // Mobile long-press: enter selection mode and immediately pick the row.
  const handleRowLongPress = useCallback((id: string) => {
    setSelectionActive(true);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  // Rows currently selected, resolved against the full todo list so the bulk
  // bar stays accurate even if the active filter would hide some of them.
  const selectedRows = useMemo(
    () => resolveSelected(allTodos, selectedIds),
    [allTodos, selectedIds],
  );

  // Prune stale ids whenever the underlying data changes (e.g. a selected
  // standalone todo was deleted elsewhere) so the count never lies.
  useEffect(() => {
    setSelectedIds((prev) => pruneSelection(prev, allTodos));
  }, [allTodos]);

  const bulkAllDone = allSelectedDone(selectedRows);
  const bulkDeletableCount = deletableCount(selectedRows);

  // Mark every selected todo done (or reopen them all when they already are).
  const handleBulkSetDone = useCallback(
    async (done: boolean) => {
      const rows = rowsNeedingDone(selectedRows, done);
      let refusal: string | null = null;
      const failed: string[] = [];
      for (const row of rows) {
        try {
          if (row.kind === "standalone") {
            await trpcVanillaClient.entities.update.mutate({
              id: row.id,
              fields: { done },
            });
          } else if (row.sourceNoteId && row.line !== null) {
            await toggleTodoDone({
              sourceNoteId: row.sourceNoteId,
              text: row.text,
              line: row.line,
              done,
            });
          }
        } catch (err) {
          refusal ??= err instanceof Error ? err.message : String(err);
          failed.push(row.id);
        }
      }
      await invalidateAll();
      if (failed.length > 0) setSelectedIds(new Set(failed));
      else clearSelection();
      showToast(
        failed.length > 0
          ? `Échec sur ${failed.length} tâche${failed.length > 1 ? "s" : ""} sur ${rows.length} : ${refusal}`
          : done ? "Tâches complétées" : "Tâches rouvertes",
      );
    },
    [selectedRows, invalidateAll, clearSelection, showToast],
  );

  // Delete the selected standalone todos. Note-derived rows are skipped (they
  // can only be removed by editing the source note's markdown).
  const handleBulkDelete = useCallback(async () => {
    const rows = rowsToDelete(selectedRows);
    if (rows.length === 0) return;
    const ok = await confirm({
      title: `Supprimer ${rows.length} tâche${rows.length > 1 ? "s" : ""} ?`,
      description: "Elles partent dans la corbeille, où vous pourrez les restaurer pendant 30 jours.",
      destructive: true,
      confirmLabel: "Supprimer",
    });
    if (!ok) return;
    const failed: string[] = [];
    let reason: unknown;
    for (const row of rows) {
      try {
        await trpcVanillaClient.entities.delete.mutate({ id: row.id });
      } catch (err) {
        reason = err;
        failed.push(row.id);
      }
    }
    await utils.entities.list.invalidate({ typeId: TODO_TYPE_ID });
    if (failed.length > 0) setSelectedIds(new Set(failed));
    else clearSelection();
    if (failed.length === 0) return showToast("Tâches supprimées");
    deleteFailed(`${failed.length} tâche${failed.length > 1 ? "s" : ""} sur ${rows.length} non supprimée${failed.length > 1 ? "s" : ""}`, reason, () =>
      Promise.all(failed.map((id) => trpcVanillaClient.entities.delete.mutate({ id, moveToTrash: false }))),
    );
  }, [selectedRows, confirm, utils, clearSelection, showToast, deleteFailed]);

  const handleQuickImportance = useCallback(
    async (row: UiTodoRow, importance: TodoImportance) => {
      try {
        if (row.kind === "standalone") {
          await trpcVanillaClient.entities.update.mutate({
            id: row.id,
            fields: { importance },
          });
          await utils.entities.list.invalidate({ typeId: TODO_TYPE_ID });
        } else if (row.sourceNoteId && row.line !== null) {
          await updateTodoMetadata({
            sourceNoteId: row.sourceNoteId,
            cleanText: row.text,
            line: row.line,
            priority: row.priority ?? 5,
            importance,
            urgent: row.urgent ?? false,
            startDate: row.startDate,
            dueDate: row.dueDate,
          });
          await utils.entities.list.invalidate({ typeId: "note" });
          await utils.entities.get.invalidate({ id: row.sourceNoteId });
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Erreur lors de la mise à jour");
      }
    },
    [utils, showToast],
  );

  // Eisenhower matrix drag — a card dropped in another quadrant rewrites its
  // urgency flag and (when it crossed the importance axis) its importance.
  const handleMatrixMove = useCallback(
    async (rowArg: TodoRowData, target: { urgent: boolean; important: boolean }) => {
      const row = rowArg as UiTodoRow;
      const nextImportance = importanceForAxis(row.importance, target.important);
      // Drop the card into the target quadrant immediately.
      setMatrixOverride((prev) => {
        const next = new Map(prev);
        next.set(row.id, { urgent: target.urgent, importance: nextImportance });
        return next;
      });
      // Clear only if the override still matches THIS move — guards against a
      // rapid second drag of the same card clobbering its newer optimistic
      // placement when an earlier mutation settles.
      const clearOverride = () =>
        setMatrixOverride((prev) => {
          const cur = prev.get(row.id);
          if (!cur || cur.urgent !== target.urgent || cur.importance !== nextImportance) {
            return prev;
          }
          const next = new Map(prev);
          next.delete(row.id);
          return next;
        });
      try {
        if (row.kind === "standalone") {
          await trpcVanillaClient.entities.update.mutate({
            id: row.id,
            fields: { urgent: target.urgent, importance: nextImportance },
          });
          await utils.entities.list.invalidate({ typeId: TODO_TYPE_ID });
        } else if (row.sourceNoteId && row.line !== null) {
          await updateTodoMetadata({
            sourceNoteId: row.sourceNoteId,
            cleanText: row.text,
            line: row.line,
            priority: row.priority ?? 5,
            importance: nextImportance,
            urgent: target.urgent,
            startDate: row.startDate,
            dueDate: row.dueDate,
          });
          await utils.entities.list.invalidate({ typeId: "note" });
          await utils.entities.get.invalidate({ id: row.sourceNoteId });
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Erreur lors du déplacement");
      } finally {
        // On success the refetched row already carries the new fields, so
        // dropping the override is visually a no-op; on error it rolls back.
        clearOverride();
      }
    },
    [utils, showToast],
  );

  const ctxMenu = useContextMenu();
  const openTodoContextMenu = useCallback(
    (e: React.MouseEvent, row: UiTodoRow) => {
      e.preventDefault();
      const importanceDot = (level: TodoImportance) => (
        <span
          className="inline-block h-2.5 w-2.5 rounded-full"
          style={{ backgroundColor: importanceColor(level) }}
        />
      );
      const items: ContextMenuItemDef[] = [
        ...(["critical", "high", "medium", "low"] as const).map((lvl) => ({
          key: `imp-${lvl}`,
          label: `Importance : ${importanceLabel(lvl)}`,
          icon: importanceDot(lvl),
          onPress: () => void handleQuickImportance(row, lvl),
        })),
        { key: "sep1", label: "", separator: true },
        {
          key: "toggle",
          label: row.done ? "Marquer comme non faite" : "Marquer comme faite",
          icon: <Check size={14} />,
          onPress: () => void handleToggle(row),
        },
        {
          key: "edit",
          label: "Modifier (priorité, échéance, texte…)",
          icon: <Pencil size={14} />,
          onPress: () => setEditing(row),
        },
        {
          key: "schedule",
          label: "Planifier…",
          icon: <CalendarPlus size={14} />,
          onPress: () => setScheduling({ ref: taskRefOf(row), title: row.text }),
        },
        { key: "sep2", label: "", separator: true },
        {
          key: "delete",
          label: "Supprimer",
          icon: <Trash size={14} />,
          isDanger: true,
          isDisabled: row.kind !== "standalone",
          onPress: () => void handleDelete(row),
        },
      ];
      ctxMenu.open(e, items);
    },
    [ctxMenu, handleQuickImportance, handleToggle, handleDelete],
  );

  const openMailContextMenu = useCallback(
    (e: React.MouseEvent, row: TodoRowData) => {
      ctxMenu.open(e, [
        {
          key: "schedule",
          label: "Planifier…",
          icon: <CalendarPlus size={14} />,
          onPress: () => setScheduling({ ref: taskRefOf(row), title: row.text }),
        },
        { key: "open", label: "Ouvrir le fil", icon: <Envelope size={14} />, onPress: () => openMailThread(row) },
      ]);
    },
    [ctxMenu, openMailThread],
  );

  const toMailable = useCallback(
    (row: UiTodoRow): MailableTodo => ({
      text: row.text,
      done: row.done,
      priority: row.priority,
      importance: row.importance,
      dueDate: row.dueDate,
      sourceNoteId: row.sourceNoteId,
      sourceNoteName: row.sourceNoteTitle,
    }),
    [],
  );

  const handleEmailOne = useCallback(
    (row: UiTodoRow) => {
      const baseHref =
        typeof window !== "undefined" ? window.location.origin : undefined;
      const url = composeTodoMailto(toMailable(row), {
        to: readDefaultEmail() || undefined,
        baseHref,
      });
      window.location.href = url;
    },
    [toMailable],
  );

  const handleEmailAll = useCallback(() => {
    if (sortedTodos.length === 0) return;
    const baseHref = typeof window !== "undefined" ? window.location.origin : undefined;
    const url = composeAllTodosMailto(sortedTodos.map(toMailable), {
      to: readDefaultEmail() || undefined,
      baseHref,
    });
    window.location.href = url;
  }, [sortedTodos, toMailable]);

  /**
   * Force-refresh both queries — the new model has no rescan-style action
   * (the markdown IS the source of truth), but the user may still want to
   * pull the freshest data after editing files outside the app.
   */
  const handleRefresh = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    showToast("Actualisation…");
    try {
      await invalidateAll();
      await utils.entities.list.refetch({ typeId: "note", limit: 5000, offset: 0 });
      await utils.entities.list.refetch({ typeId: TODO_TYPE_ID, limit: 5000, offset: 0 });
      showToast("À jour");
    } finally {
      setBusy(false);
    }
  }, [busy, utils, invalidateAll, showToast]);

  const handleMigrate = useCallback(async () => {
    if (migrating) return;
    setMigrating(true);
    showToast("Migration des anciennes tâches en cours…");
    let outcome: MigrationOutcome | null = null;
    try {
      outcome = await migrateLegacyTodos();
      await invalidateAll();
      showToast(
        `Migration terminée — ${outcome.notesUpdated} note(s), ${outcome.entitiesDeleted} entité(s) nettoyée(s), ${outcome.duplicatesMerged} doublon(s) fusionné(s).`,
      );
      try {
        window.localStorage.setItem(
          "supernote.todos.migrationCompletedAt",
          new Date().toISOString(),
        );
      } catch {
        /* storage disabled — fine, the legacy count will simply hit zero */
      }
    } catch (err) {
      showToast(
        `Erreur de migration : ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setMigrating(false);
    }
  }, [migrating, invalidateAll, showToast]);

  // Auto-run the migration ONCE per browser when legacy entities are
  // detected. Without this the user has to click a button while the new
  // build is in production behind a service-worker cache that may have
  // also cached the previous (button-less) page. Guard against re-running
  // by stamping a localStorage key on success and against double-firing
  // inside the same session via a ref.
  const autoMigrationFiredRef = useRef(false);
  useEffect(() => {
    if (autoMigrationFiredRef.current) return;
    if (migrating) return;
    if (legacyCount === 0) return;
    if (typeof window === "undefined") return;
    let alreadyMigrated = false;
    try {
      alreadyMigrated = !!window.localStorage.getItem(
        "supernote.todos.migrationCompletedAt",
      );
    } catch {
      /* storage disabled — we'll rely on the visible button instead */
    }
    if (alreadyMigrated) return;
    autoMigrationFiredRef.current = true;
    void handleMigrate();
  }, [legacyCount, migrating, handleMigrate]);

  const totalAll = allTodos.length;
  const totalPending = allTodos.filter((t) => !t.done).length;
  const totalDone = totalAll - totalPending;
  const scopedPending = scopedTodos.filter((t) => !t.done).length;
  const totalUrgent = allTodos.filter(
    (t) => !t.done && (t.importance === "critical" || (t.priority !== null && t.priority <= 3)),
  ).length;

  // Inbox-zéro : quand la dernière todo en attente vient d'être cochée (et que
  // sa sortie animée est terminée), petit arpège « celebrate » — max 1×/jour
  // (garde localStorage) et uniquement après un check dans la session (jamais
  // au simple chargement d'une liste déjà vide).
  const queriesLoaded = !notesLoading && !todosQuery.isLoading;
  useEffect(() => {
    const inboxZero =
      queriesLoaded && totalAll > 0 && totalPending === 0 && justCompletedIds.size === 0;
    if (!inboxZero) {
      celebrationFiredRef.current = false;
      return;
    }
    if (celebrationFiredRef.current || !hasCheckedThisSessionRef.current) return;
    celebrationFiredRef.current = true;
    const today = new Date().toLocaleDateString("fr-CA"); // YYYY-MM-DD local
    let alreadyToday = false;
    try {
      alreadyToday = window.localStorage.getItem(CELEBRATED_AT_KEY) === today;
      if (!alreadyToday) window.localStorage.setItem(CELEBRATED_AT_KEY, today);
    } catch {
      /* stockage indisponible → la garde de session suffit */
    }
    if (alreadyToday) return;
    document.dispatchEvent(
      new CustomEvent("supernote:ui-sound", { detail: { kind: "celebrate" } }),
    );
  }, [queriesLoaded, totalAll, totalPending, justCompletedIds]);

  // Mobile chrome — title carries the count, FAB triggers the create modal,
  // header actions surface refresh / email / view-toggle / group toggle. The
  // dense desktop toolbar below is hidden in `md:flex` mode (see header
  // wrapper className) so the mobile shell stays uncluttered.
  const isMobile = useIsMobile();
  useMobileTitle(
    isMobile ? "Todos" : null,
    isMobile ? `${scopedPending} / ${scopedTodos.length}` : null,
  );
  useMobileFab(
    isMobile ? { icon: Plus, label: "Nouvelle tâche", onPress: () => setShowCreate(true) } : null,
  );
  const mobileActions: MobileHeaderAction[] = useMemo(() => {
    if (!isMobile) return [];
    const actions: MobileHeaderAction[] = [];
    actions.push({
      id: "view-toggle",
      icon: viewMode === "matrix" ? GridFour : viewMode === "list" ? List : CalendarBlank,
      label:
        viewMode === "matrix"
          ? "Vue matrice (cliquer pour liste)"
          : viewMode === "list"
            ? "Vue liste (cliquer pour calendrier)"
            : "Vue calendrier (cliquer pour matrice)",
      onPress: cycleViewMode,
    });
    if (viewMode === "list") {
      actions.push({
        id: "group-toggle",
        icon: ListBullets,
        label: groupByNote ? "Vue à plat" : "Grouper par note",
        onPress: toggleGroupByNote,
        active: groupByNote,
      });
      actions.push({
        id: "select-toggle",
        icon: Checks,
        label: selectionActive ? "Annuler la sélection" : "Sélectionner des tâches",
        onPress: toggleSelectionMode,
        active: selectionActive,
      });
    }
    actions.push({
      id: "refresh",
      icon: ArrowsClockwise,
      label: "Actualiser",
      onPress: () => void handleRefresh(),
    });
    actions.push({
      id: "email-all",
      icon: Envelope,
      label: "Tout envoyer par email",
      onPress: handleEmailAll,
    });
    return actions;
  }, [
    isMobile,
    viewMode,
    cycleViewMode,
    groupByNote,
    toggleGroupByNote,
    selectionActive,
    toggleSelectionMode,
    handleRefresh,
    handleEmailAll,
  ]);
  useMobileHeaderActions(mobileActions);

  const cendres = (
    <TodoCendres
      rows={ashedTodos}
      onRekindle={(row) => void rekindleTodo(row).catch(() => showToast("Rallumage impossible"))}
      onToggle={(row) => void handleToggle(row)}
      onEdit={(row) => setEditing(row)}
    />
  );

  return (
    <AppShell>
      <div className="flex h-full flex-col">
        {/* Desktop header — hidden on mobile (title and actions live in the
            top bar instead). FilterTabs are rendered separately below for
            both layouts because they need horizontal scroll on phones. */}
        <div
          className="hidden items-center justify-between border-b px-8 py-3 md:flex"
          style={{ borderColor: "var(--border-subtle)", backgroundColor: "var(--surface-0)" }}
        >
          <div className="flex items-center gap-3">
            <CheckSquare size={18} style={{ color: "var(--accent)" }} />
            <h1 className="text-lg font-semibold" style={{ color: "var(--text-primary)" }}>
              Todos
            </h1>
            <span
              className="whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium"
              style={{ backgroundColor: "var(--surface-3)", color: "var(--text-muted)" }}
            >
              {scopedPending} / {scopedTodos.length}
            </span>
          </div>
          {/* Deux groupes : contrôles de vue (gauche) / actions (droite).
              Le gap-4 sépare visuellement « configurer la vue » de « agir ». */}
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
            {/* View mode toggle */}
            <div
              className="flex items-center gap-0.5 rounded-md p-0.5"
              style={{ backgroundColor: "var(--surface-2)" }}
            >
              {([
                { mode: "matrix" as const, icon: GridFour, label: "Matrice" },
                { mode: "list" as const, icon: List, label: "Liste" },
                { mode: "calendar" as const, icon: CalendarBlank, label: "Calendrier" },
              ]).map(({ mode, icon: Icon, label }) => (
                <Button
                  key={mode}
                  size="sm"
                  variant="ghost"
                  onPress={() => viewMode !== mode && selectViewMode(mode)}
                  className="sn-hit flex h-auto min-w-0 items-center gap-1 rounded px-2 py-1 text-xs font-medium transition-colors"
                  style={
                    viewMode === mode
                      ? { backgroundColor: "var(--surface-0)", color: "var(--text-primary)" }
                      : { color: "var(--text-muted)" }
                  }
                >
                  <Icon size={12} />
                  {label}
                </Button>
              ))}
            </div>
            {/* FilterTabs + tri : rangée dédiée sous le header (voir plus bas)
                — dans le header ils faisaient déborder la rangée dès que le
                panneau droit était ouvert */}
            {/* Grouper / Sélectionner : boutons icône + Tooltip — les libellés
                textuels faisaient déborder la rangée sous 1536px */}
            {viewMode === "list" && (
              <Tooltip content={groupByNote ? "Dégrouper (par note)" : "Grouper par note"}>
                <Button
                  size="sm"
                  variant="outline"
                  onPress={toggleGroupByNote}
                  aria-label={groupByNote ? "Dégrouper (par note)" : "Grouper par note"}
                  aria-pressed={groupByNote}
                  className="flex items-center rounded-md border px-2 py-1.5 min-w-0 h-auto transition-colors"
                  style={{
                    borderColor: groupByNote
                      ? "var(--accent)"
                      : "var(--border-subtle)",
                    backgroundColor: groupByNote
                      ? "var(--accent-subtle, var(--surface-2))"
                      : "var(--surface-1)",
                    color: groupByNote ? "var(--accent)" : "var(--text-secondary)",
                  }}
                >
                  <ListBullets size={14} />
                </Button>
              </Tooltip>
            )}
            {viewMode === "list" && (
              <Tooltip content={selectionActive ? "Annuler la sélection" : "Sélectionner des tâches"}>
                <Button
                  size="sm"
                  variant="outline"
                  onPress={toggleSelectionMode}
                  aria-label={selectionActive ? "Annuler la sélection" : "Sélectionner des tâches"}
                  aria-pressed={selectionActive}
                  className="flex items-center rounded-md border px-2 py-1.5 min-w-0 h-auto transition-colors"
                  style={{
                    borderColor: selectionActive ? "var(--accent)" : "var(--border-subtle)",
                    backgroundColor: selectionActive
                      ? "var(--accent-subtle, var(--surface-2))"
                      : "var(--surface-1)",
                    color: selectionActive ? "var(--accent)" : "var(--text-secondary)",
                  }}
                >
                  <Checks size={14} />
                </Button>
              </Tooltip>
            )}
            </div>

            <div className="flex items-center gap-2">
              {/* « Nouvelle » : seul bouton plein de la rangée — l'action
                  primaire domine au squint test. Les actions secondaires
                  (Tout envoyer, Actualiser) vivent dans le menu ⋯. */}
              <Button
                size="sm"
                variant="primary"
                onPress={() => setShowCreate(true)}
                className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-opacity hover:opacity-90 min-w-0 h-auto"
                style={{ backgroundColor: "var(--btn-primary-bg)", color: "var(--btn-primary-fg)" }}
              >
                <Plus size={13} />
                Nouvelle
              </Button>
              <DropdownMenu
                trigger={
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label="Autres actions"
                    className="flex items-center rounded-md border px-2 py-1.5 min-w-0 h-auto"
                    style={{
                      borderColor: "var(--border-subtle)",
                      color: "var(--text-secondary)",
                      backgroundColor: "var(--surface-1)",
                    }}
                  >
                    <DotsThree size={16} weight="bold" />
                  </Button>
                }
                items={[
                  {
                    key: "email-all",
                    label: "Tout envoyer par email",
                    startContent: <Envelope size={14} />,
                    isDisabled: sortedTodos.length === 0,
                    onPress: handleEmailAll,
                  },
                  {
                    key: "refresh",
                    label: busy ? "Actualisation…" : "Actualiser",
                    startContent: (
                      <ArrowsClockwise size={14} className={busy ? "animate-spin" : ""} />
                    ),
                    isDisabled: busy,
                    onPress: () => void handleRefresh(),
                  },
                ]}
              />
            </div>
          </div>
        </div>

        {/* Mobile sub-header — horizontal scroll of filter chips so the user
            can switch between "En attente / Urgentes / Aujourd'hui …" with a
            swipe. Sort menu sits to the right. Only rendered in list mode.
            Sert aussi le desktop : une rangée dédiée ne déborde jamais, quel
            que soit l'état du panneau droit. */}
        {viewMode === "list" && (
          <div
            className="flex shrink-0 items-center gap-2 border-b px-4 py-2 md:px-8"
            style={{ borderColor: "var(--border-subtle)", backgroundColor: "var(--surface-0)" }}
          >
            <div className="flex flex-1 items-center gap-1.5 overflow-x-auto [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <FilterTabs
                value={filter}
                onChange={setFilter}
                counts={{
                  pending: scopedTodos.filter((t) => !t.done).length,
                  done: scopedTodos.filter((t) => t.done).length,
                  all: scopedTodos.length,
                  urgent: scopedTodos.filter(
                    (t) => !t.done && (t.importance === "critical" || (t.priority !== null && t.priority <= 3)),
                  ).length,
                }}
              />
            </div>
            <SortMenu value={sortKey} onChange={setSortKey} />
          </div>
        )}

        {/* Migration banner — surfaces only when legacy entities are present */}
        {legacyCount > 0 && !migrationDismissed && (
          <div
            className="flex items-center justify-between gap-3 border-b px-4 py-2.5 text-sm md:px-8"
            style={{
              backgroundColor: "oklch(0.95 0.05 60 / 0.55)",
              color: "oklch(0.35 0.15 60)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <div className="flex items-center gap-2">
              <ArrowsClockwise size={14} />
              <span>
                <strong>{legacyCount}</strong> ancienne(s) tâche(s) issue(s) du système précédent
                détectée(s). Cliquez pour les fusionner dans les notes (gère aussi les doublons).
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="primary"
                onPress={() => void handleMigrate()}
                isDisabled={migrating}
                className="rounded-md px-3 py-1 text-xs font-medium transition-opacity hover:opacity-90 min-w-0 h-auto"
                style={{
                  backgroundColor: "oklch(0.45 0.18 60)",
                  color: "white",
                }}
              >
                {migrating ? "Migration en cours…" : "Migrer maintenant"}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onPress={() => setMigrationDismissed(true)}
                isDisabled={migrating}
                className="text-xs underline min-w-0 h-auto p-0"
                style={{ color: "oklch(0.4 0.12 60)" }}
              >
                plus tard
              </Button>
            </div>
          </div>
        )}

        {noteFilter && (
          <div className="border-b px-4 py-2 md:px-8" style={{ borderColor: "var(--border-subtle)" }}>
            <Button
              size="sm"
              variant="outline"
              onPress={clearNoteFilter}
              aria-label="Retirer le filtre par note"
              className="flex h-auto min-h-8 max-w-full items-center gap-1.5 rounded-full px-3 text-xs font-medium"
            >
              <span className="truncate">
                Note : {scopedTodos[0]?.sourceNoteTitle ?? "sélectionnée"}
              </span>
              <X size={12} />
            </Button>
          </div>
        )}

        {/* Tag filter row — en mode liste, les chips s'alignent sur l'île de
            contenu max-w-3xl au lieu de flotter en pleine largeur */}
        {availableTags.length > 0 && (
          <div className="border-b px-4 py-2 md:px-8" style={{ borderColor: "var(--border-subtle)" }}>
            <div
              className={`flex flex-wrap items-center gap-1.5 ${viewMode === "list" ? "mx-auto max-w-3xl" : ""}`}
            >
              <span
                className="sn-eyebrow flex items-center gap-1">
                <Tag size={11} />
                Tags
              </span>
              {availableTags.map((tag) => {
                const active = tagFilter.has(tag);
                return (
                  <Button
                    key={tag}
                    size="sm"
                    variant={active ? "primary" : "outline"}
                    onPress={() => toggleTag(tag)}
                    className="rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors min-w-0 h-auto"
                    style={
                      active
                        ? {
                            backgroundColor: "var(--btn-primary-bg)",
                            color: "var(--btn-primary-fg)",
                            border: "1px solid var(--accent)",
                          }
                        : {
                            backgroundColor: "var(--surface-1)",
                            color: "var(--text-secondary)",
                            border: "1px solid var(--border-subtle)",
                          }
                    }
                  >
                    {tag}
                  </Button>
                );
              })}
              {tagFilter.size > 0 && (
                <Button
                  size="sm"
                  variant="ghost"
                  onPress={() => setTagFilter(new Set())}
                  className="ml-1 text-[11px] underline min-w-0 h-auto p-0"
                  style={{ color: "var(--text-muted)" }}
                >
                  effacer
                </Button>
              )}
            </div>
          </div>
        )}

        {/* Toast */}
        {toast && (
          <div
            className="mx-4 mt-3 rounded-md px-4 py-2 text-sm font-medium md:mx-8"
            style={{
              backgroundColor: "oklch(0.93 0.05 150 / 0.20)",
              color: "oklch(0.45 0.16 150)",
            }}
          >
            {toast}
          </div>
        )}

        {/* Matrix view (Eisenhower) */}
        {viewMode === "matrix" && (
          <div className="flex-1 overflow-y-auto px-4 py-6 md:px-8">
            {notesLoading || todosQuery.isLoading ? (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-44 animate-pulse rounded-xl"
                    style={{ backgroundColor: "var(--surface-3)" }}
                  />
                ))}
              </div>
            ) : (
              <TodoMatrix
                todos={tagFilter.size > 0 || noteFilter ? matrixTodos : [...matrixTodos, ...withScheduledAt(mailTodos.rows, blocks)]}
                onMove={(row, target) =>
                  mailThreadIdOf(row.id)
                    ? mailTodos.move(row.id, target)
                    : void handleMatrixMove(row, target)
                }
                onToggle={(row) =>
                  mailThreadIdOf(row.id)
                    ? mailTodos.markDone(row.id)
                    : void handleToggle(row as UiTodoRow)
                }
                onEdit={(row) =>
                  mailThreadIdOf(row.id) ? openMailThread(row) : setEditing(row as UiTodoRow)
                }
                onEmail={(row) =>
                  mailThreadIdOf(row.id) ? openMailThread(row) : handleEmailOne(row as UiTodoRow)
                }
                onContextMenu={(e, row) =>
                  mailThreadIdOf(row.id) ? openMailContextMenu(e, row) : openTodoContextMenu(e, row as UiTodoRow)
                }
              />
            )}
            {cendres}
          </div>
        )}

        {/* Calendar view */}
        {viewMode === "calendar" && (
          <div className="flex flex-1 overflow-hidden">
            <TodoCalendarView
              todos={liveTodos}
              onEdit={(row) => setEditing(row as UiTodoRow)}
              onUpdateDates={async (row, { startDate: sd, dueDate: dd }) => {
                try {
                  if ((row as UiTodoRow).kind === "standalone") {
                    await trpcVanillaClient.entities.update.mutate({
                      id: row.id,
                      fields: { startDate: sd, dueDate: dd },
                    });
                    await utils.entities.list.invalidate({ typeId: TODO_TYPE_ID });
                  } else {
                    const r = row as UiTodoRow;
                    if (!r.sourceNoteId || r.line === null) return;
                    await updateTodoMetadata({
                      sourceNoteId: r.sourceNoteId,
                      cleanText: r.text,
                      line: r.line,
                      priority: r.priority ?? 5,
                      importance: r.importance ?? "medium",
                      urgent: r.urgent ?? false,
                      startDate: sd,
                      dueDate: dd,
                    });
                    await utils.entities.list.invalidate({ typeId: "note" });
                    await utils.entities.get.invalidate({ id: r.sourceNoteId });
                  }
                } catch (err) {
                  showToast(err instanceof Error ? err.message : "Erreur de mise à jour");
                }
              }}
            />
          </div>
        )}

        {/* List view content */}
        <div className={`flex-1 overflow-y-auto px-4 py-6 md:px-8 ${viewMode !== "list" ? "hidden" : ""}`}>
          {(filter === "pending" || filter === "all") &&
            tagFilter.size === 0 &&
            !noteFilter &&
            mailTodos.rows.length > 0 && (
              <section className="mx-auto mb-5 max-w-3xl" aria-label="Emails à traiter">
                <header className="sn-eyebrow mb-1.5 flex items-center gap-1.5">
                  <Envelope size={11} />
                  <span>Emails</span>
                  <span className="font-normal" style={{ color: "var(--text-muted)" }}>
                    · {mailTodos.rows.length}
                  </span>
                </header>
                <ul className="flex flex-col gap-1">
                  {mailTodos.rows.map((row) => (
                    <TodoRow
                      key={row.id}
                      row={row}
                      onToggle={() => mailTodos.markDone(row.id)}
                      onEdit={() => openMailThread(row)}
                    />
                  ))}
                </ul>
              </section>
            )}
          {notesLoading || todosQuery.isLoading ? (
            <div className="mx-auto max-w-3xl space-y-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className="h-10 animate-pulse rounded-lg"
                  style={{ backgroundColor: "var(--surface-3)" }}
                />
              ))}
            </div>
          ) : sortedTodos.length === 0 ? (
            filter === "pending" &&
            totalAll > 0 &&
            totalPending === 0 &&
            mailTodos.rows.length === 0 ? (
              // Inbox-zéro : tout est coché (≠ « aucun todo n'existe »).
              // Variante célébration — sobre, mais avec le sourire.
              <EmptyState
                icon={
                  <span
                    className="flex h-14 w-14 items-center justify-center rounded-[inherit]"
                    style={{
                      backgroundColor: "var(--accent-subtle)",
                      color: "var(--accent)",
                    }}
                  >
                    <Sparkle size={28} weight="fill" />
                  </span>
                }
                title="Tout est fait"
                description="Plus rien en attente. Savourez le vide — il ne durera pas."
                action={{
                  label: "Nouvelle tâche",
                  onClick: () => setShowCreate(true),
                }}
                className="sn-pop-in py-24"
              />
            ) : (
              <EmptyState
                icon={<CheckSquare size={28} />}
                title={
                  filter === "pending"
                    ? "Aucune todo en attente"
                    : filter === "done"
                      ? "Aucune todo terminée"
                      : filter === "today"
                        ? "Aucune échéance aujourd'hui"
                        : filter === "thisWeek"
                          ? "Aucune tâche cette semaine"
                          : filter === "urgent"
                            ? "Aucune priorité urgente"
                            : "Aucune todo"
                }
                description="Cliquez sur « Nouvelle » pour créer une tâche, ou ajoutez des cases « - [ ] » dans vos notes pour les voir apparaître automatiquement."
                action={{
                  label: "Nouvelle tâche",
                  onClick: () => setShowCreate(true),
                }}
                className="py-24"
              />
            )
          ) : (
            <div className="mx-auto max-w-3xl">
              {groupByNote ? (
                (() => {
                  const groups = new Map<string, UiTodoRow[]>();
                  const STANDALONE = "__standalone__";
                  for (const row of sortedTodos) {
                    const k = row.sourceNoteId ?? STANDALONE;
                    const list = groups.get(k);
                    if (list) list.push(row);
                    else groups.set(k, [row]);
                  }
                  const orderedKeys = Array.from(groups.keys()).filter(
                    (k) => k !== STANDALONE,
                  );
                  if (groups.has(STANDALONE)) orderedKeys.push(STANDALONE);
                  return (
                    <div className="flex flex-col gap-5">
                      {orderedKeys.map((k) => {
                        const rows = groups.get(k)!;
                        const title =
                          k === STANDALONE
                            ? "Sans note source"
                            : (rows[0]?.sourceNoteTitle ?? "Note inconnue");
                        return (
                          <section key={k}>
                            <header className="sn-eyebrow mb-1.5 flex items-center gap-1.5">
                              <FileText size={11} />
                              {k === STANDALONE ? (
                                <span>{title}</span>
                              ) : (
                                <Link
                                  href={`/notes/${k}`}
                                  className="hover:underline"
                                  style={{ color: "var(--text-muted)" }}
                                >
                                  {title}
                                </Link>
                              )}
                              <span className="font-normal" style={{ color: "var(--text-muted)" }}>
                                · {rows.length}
                              </span>
                            </header>
                            <ul className="flex flex-col gap-1">
                              {rows.map((row) => (
                                <li
                                  key={row.id}
                                  className="sn-row-collapse"
                                  data-open={
                                    filter === "pending" && collapsingIds.has(row.id)
                                      ? "false"
                                      : "true"
                                  }
                                >
                                  <div className="sn-row-collapse__inner">
                                    <TodoRow
                                      as="div"
                                      row={row}
                                      onToggle={() => void handleToggle(row)}
                                      onEdit={() => setEditing(row)}
                                      onEmail={() => handleEmailOne(row)}
                                      onContextMenu={(e) => openTodoContextMenu(e, row)}
                                      selectionMode={selectionActive}
                                      selected={selectedIds.has(row.id)}
                                      onToggleSelect={() => toggleSelect(row.id)}
                                      onLongPress={() => handleRowLongPress(row.id)}
                                    />
                                  </div>
                                </li>
                              ))}
                            </ul>
                          </section>
                        );
                      })}
                    </div>
                  );
                })()
              ) : sortKey === "manual" ? (
                <DndContext
                  sensors={todoDndSensors}
                  collisionDetection={closestCenter}
                  onDragEnd={handleTodoDragEnd}
                >
                  <SortableContext
                    items={sortedTodos.filter((t) => t.kind === "standalone").map((t) => t.id)}
                    strategy={verticalListSortingStrategy}
                  >
                    <ul className="flex flex-col gap-1">
                      {sortedTodos.map((row) => (
                        <SortableTodoRow
                          key={row.id}
                          row={row}
                          sortable={row.kind === "standalone" && !selectionActive}
                          collapsing={filter === "pending" && collapsingIds.has(row.id)}
                          onToggle={() => void handleToggle(row)}
                          onEdit={() => setEditing(row)}
                          onEmail={() => handleEmailOne(row)}
                          onContextMenu={(e) => openTodoContextMenu(e, row)}
                          selectionMode={selectionActive}
                          selected={selectedIds.has(row.id)}
                          onToggleSelect={() => toggleSelect(row.id)}
                          onLongPress={() => handleRowLongPress(row.id)}
                        />
                      ))}
                    </ul>
                  </SortableContext>
                </DndContext>
              ) : (
                <ul className="flex flex-col gap-1">
                  {sortedTodos.map((row) => (
                    <li
                      key={row.id}
                      className="sn-row-collapse"
                      data-open={
                        filter === "pending" && collapsingIds.has(row.id) ? "false" : "true"
                      }
                    >
                      <div className="sn-row-collapse__inner">
                        <TodoRow
                          as="div"
                          row={row}
                          onToggle={() => void handleToggle(row)}
                          onEdit={() => setEditing(row)}
                          onEmail={() => handleEmailOne(row)}
                          onContextMenu={(e) => openTodoContextMenu(e, row)}
                          selectionMode={selectionActive}
                          selected={selectedIds.has(row.id)}
                          onToggleSelect={() => toggleSelect(row.id)}
                          onLongPress={() => handleRowLongPress(row.id)}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {viewMode === "list" && <div className="mx-auto max-w-3xl">{cendres}</div>}
        </div>
      </div>

      <PromptModal
        open={showCreate}
        title="Nouvelle tâche"
        placeholder="Texte de la tâche"
        confirmLabel="Créer"
        onConfirm={(v) => void handleCreateManual(v)}
        onCancel={() => setShowCreate(false)}
      />

      {editing && (
        <EditTodoModal
          open
          initial={{
            text: editing.text,
            done: editing.done,
            priority: editing.priority ?? 5,
            importance: editing.importance ?? "medium",
            urgent: editing.urgent ?? false,
            startDate: editing.startDate ?? "",
            dueDate: editing.dueDate ?? "",
            reminderAt: editing.reminderAt ?? "",
            reminderText: editing.reminderText ?? "",
            reminderFiredAt: editing.reminderFiredAt ?? "",
          }}
          readonlyText={editing.kind === "note"}
          onSave={(next) => void handleSaveEdit(editing, next)}
          onCancel={() => setEditing(null)}
          onDelete={editing.kind === "standalone" ? () => void handleDelete(editing) : undefined}
          onSchedule={() => {
            setScheduling({ ref: taskRefOf(editing), title: editing.text });
            setEditing(null);
          }}
        />
      )}

      <ContextMenu state={ctxMenu.state} onClose={ctxMenu.close} />

      {scheduling && <ScheduleTaskSheet task={scheduling} onClose={() => setScheduling(null)} />}

      <TodoBulkActionBar
        selectedCount={selectedIds.size}
        allDone={bulkAllDone}
        deletableCount={bulkDeletableCount}
        onClear={clearSelection}
        onComplete={() => void handleBulkSetDone(true)}
        onReopen={() => void handleBulkSetDone(false)}
        onDelete={() => void handleBulkDelete()}
      />
    </AppShell>
  );
}

interface FilterTabsProps {
  value: Filter;
  onChange: (next: Filter) => void;
  counts: { pending: number; done: number; all: number; urgent: number };
}

function FilterTabs({ value, onChange, counts }: FilterTabsProps) {
  const tabs: Array<{ key: Filter; label: string; count?: number }> = [
    { key: "pending", label: "En attente", count: counts.pending },
    { key: "urgent", label: "Urgentes", count: counts.urgent },
    { key: "today", label: "Aujourd'hui" },
    { key: "thisWeek", label: "Cette semaine" },
    { key: "done", label: "Faites", count: counts.done },
    { key: "all", label: "Toutes", count: counts.all },
  ];
  return (
    <div
      className="flex items-center gap-0.5 rounded-md p-0.5"
      style={{ backgroundColor: "var(--surface-2)" }}
    >
      {tabs.map((tab) => {
        const active = value === tab.key;
        return (
          <Button
            key={tab.key}
            size="sm"
            variant="ghost"
            onPress={() => onChange(tab.key)}
            className="sn-hit flex h-auto min-w-0 items-center gap-1 rounded px-2 py-1 text-xs font-medium transition-colors"
            style={
              active
                ? { backgroundColor: "var(--surface-0)", color: "var(--text-primary)" }
                : { color: "var(--text-muted)" }
            }
          >
            {tab.label}
            {tab.count !== undefined && (
              <span
                className="rounded-full px-1 text-[10px]"
                style={{
                  backgroundColor: active ? "var(--accent-subtle)" : "var(--surface-3)",
                  color: active ? "var(--accent)" : "var(--text-muted)",
                }}
              >
                {tab.count}
              </span>
            )}
          </Button>
        );
      })}
    </div>
  );
}

interface SortMenuProps {
  value: SortKey;
  onChange: (next: SortKey) => void;
}

// ── SortableTodoRow ────────────────────────────────────────────────────────────
// Wraps TodoRow with useSortable for manual reordering. The drag handle
// is only shown for standalone todos (notes-derived rows are fixed).

interface SortableTodoRowProps {
  row: UiTodoRow;
  sortable: boolean;
  /** Sortie douce en cours — replie la rangée (.sn-row-collapse). */
  collapsing?: boolean;
  onToggle: () => void;
  onEdit: () => void;
  onEmail: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
  selectionMode: boolean;
  selected: boolean;
  onToggleSelect: () => void;
  onLongPress: () => void;
}

function SortableTodoRow({
  row,
  sortable,
  collapsing = false,
  onToggle,
  onEdit,
  onEmail,
  onContextMenu,
  selectionMode,
  selected,
  onToggleSelect,
  onLongPress,
}: SortableTodoRowProps) {
  const [hovered, setHovered] = useState(false);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: row.id,
    disabled: !sortable,
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
    position: "relative",
  };

  return (
    <li
      ref={setNodeRef}
      style={style}
      {...attributes}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {sortable && hovered && (
        <Button
          {...listeners}
          aria-label="Réordonner"
          size="icon"
          variant="ghost"
          isIconOnly
          className="absolute left-0 top-1/2 z-10 -translate-y-1/2 flex h-6 w-5 items-center justify-center rounded cursor-grab active:cursor-grabbing min-w-0 p-0"
          style={{ color: "var(--text-muted)" }}
          onMouseDown={(e: React.MouseEvent) => e.stopPropagation()}
        >
          <DotsSixVertical size={13} />
        </Button>
      )}
      {/* Le wrapper de sortie douce vit DANS le <li> (le ref dnd-kit doit
          rester sur le nœud draggable) ; TodoRow rend un <div>. */}
      <div className="sn-row-collapse" data-open={collapsing ? "false" : "true"}>
        <div className="sn-row-collapse__inner">
          <TodoRow
            as="div"
            row={row}
            onToggle={onToggle}
            onEdit={onEdit}
            onEmail={onEmail}
            onContextMenu={onContextMenu}
            selectionMode={selectionMode}
            selected={selected}
            onToggleSelect={onToggleSelect}
            onLongPress={onLongPress}
          />
        </div>
      </div>
    </li>
  );
}

function SortMenu({ value, onChange }: SortMenuProps) {
  const options: Array<{ value: SortKey; label: string }> = [
    { value: "priority", label: "Priorité" },
    { value: "importance", label: "Importance" },
    { value: "dueDate", label: "Échéance" },
    { value: "createdAt", label: "Créée le" },
    { value: "manual", label: "Manuel (glisser)" },
  ];
  return (
    <div
      // Le select prend la largeur de son option la plus longue (« Manuel
      // (glisser) ») : 186px sur un écran de 390, soit la moitié de la rangée
      // pour un contrôle secondaire — il ne restait que 164px aux filtres, qui
      // se coupaient au milieu du deuxième onglet. Plafonné au doigt, libre au
      // desktop.
      // Pas de cadre ici : le select porte déjà le sien.
      className="flex max-w-[132px] shrink-0 items-center gap-1.5 text-xs md:max-w-none [&>select]:w-full [&>select]:min-w-0"
      style={{ color: "var(--text-secondary)" }}
      title="Tri"
    >
      <SortAscending size={12} />
      <NativeSelect
        value={value}
        onChange={(v) => onChange(v as SortKey)}
        options={options}
      />
    </div>
  );
}
