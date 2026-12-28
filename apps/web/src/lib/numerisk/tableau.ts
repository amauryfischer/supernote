import { useSyncExternalStore } from "react";
import { epicKeyOf, type EpicItem } from "./api";
import { matches } from "./text";

/** Tableau des epics, tel que /admin/projets : colonnes, ordre, filtres et valeurs par défaut. */

export type ColId =
  | "key" | "title" | "status" | "owners" | "urgency" | "priority" | "stories" | "startDate" | "targetEnd" | "driveUrl" | "lastActivity";

export interface Column {
  id: ColId;
  label: string;
  width: number;
  /** Rang de tri ; `null` finit toujours en bas. */
  sort: (e: EpicItem) => string | number | null;
}

export const STATUSES = ["A_LANCER", "EN_COURS", "EN_PAUSE", "TERMINE", "ABANDONNE"] as const;
export const URGENCIES = [
  { key: "URGENT", label: "Urgent" },
  { key: "NON_URGENT", label: "Non urgent" },
] as const;
const PRIORITY_ORDER = ["CRITIQUE", "HAUTE", "NORMALE", "BASSE"];
const DEFAULT_STATUS_ORDER = ["EN_COURS", "A_LANCER", "EN_PAUSE", "TERMINE", "ABANDONNE"];
const CLOSED = new Set(["TERMINE", "ABANDONNE"]);

const rank = (list: readonly string[], v: string | undefined) => (v && list.includes(v) ? list.indexOf(v) : null);
const urgencyRank = (e: EpicItem) => rank(URGENCIES.map((u) => u.key), e.urgency);

export const COLUMNS: readonly Column[] = [
  { id: "key", label: "ID", width: 112, sort: (e) => e.key },
  { id: "title", label: "Epic", width: 412, sort: (e) => e.title.toLowerCase() },
  { id: "status", label: "Statut", width: 116, sort: (e) => rank(STATUSES, e.status) },
  { id: "owners", label: "Porteur(s)", width: 160, sort: (e) => e.owners[0]?.toLowerCase() || null },
  { id: "urgency", label: "Urgence", width: 104, sort: urgencyRank },
  { id: "priority", label: "Priorité", width: 98, sort: (e) => rank(PRIORITY_ORDER, e.priority) },
  { id: "stories", label: "Stories", width: 88, sort: (e) => (e.stories ? e.stories.done / e.stories.total : null) },
  { id: "startDate", label: "Début", width: 96, sort: (e) => e.startDate || null },
  { id: "targetEnd", label: "Fin cible", width: 176, sort: (e) => e.targetEnd || null },
  { id: "driveUrl", label: "Lien Drive", width: 110, sort: (e) => e.driveUrl || null },
  { id: "lastActivity", label: "Dernière MAJ", width: 118, sort: (e) => e.lastActivity || null },
];

/** Colonnes que Numérisk fournit : les autres n'existent pas à l'écran. */
export const providedColumns = (epics: readonly EpicItem[]) => COLUMNS.filter((c) => epics.some((e) => e[c.id] !== undefined));

export const isLate = (e: EpicItem, today: string) => Boolean(e.targetEnd) && e.targetEnd < today && !CLOSED.has(e.status);
const isOutside = (e: EpicItem) => e.title === "Hors projet";
/** Les prestations ont leur propre écran dans Numérisk. */
const isService = (e: EpicItem) => e.key.startsWith("PRE-");

// ── Réglages ───────────────────────────────────────────────────────────────

export type PageView = "tableau" | "moi" | "epics";

export interface TablePrefs {
  view: PageView;
  q: string;
  owners: string[];
  statuses: string[];
  priorities: string[];
  urgencies: string[];
  late: boolean;
  showDone: boolean;
  showOutside: boolean;
  hidden: string[];
  grouped: boolean;
  closedGroups: string[];
  sortBy: string;
  sortDown: boolean;
}

export const DEFAULTS: TablePrefs = {
  view: "tableau",
  q: "",
  owners: [],
  statuses: [],
  priorities: [],
  urgencies: [],
  late: false,
  showDone: false,
  showOutside: false,
  hidden: ["lastActivity", "driveUrl", "stories"],
  grouped: false,
  closedGroups: [],
  sortBy: "",
  sortDown: false,
};

export const NO_FILTERS = { q: "", owners: [], statuses: [], priorities: [], urgencies: [], late: false } satisfies Partial<TablePrefs>;

const KEY = "supernote.numerisk.tableau";
let lastRaw: string | null = null;
let prefs = DEFAULTS;
const listeners = new Set<() => void>();

function parse(raw: string | null): TablePrefs {
  try {
    const saved = JSON.parse(raw ?? "null") as Record<string, unknown> | null;
    if (!saved) return DEFAULTS;
    const valid = Object.entries(DEFAULTS).filter(([k, v]) =>
      Array.isArray(v) ? Array.isArray(saved[k]) && (saved[k] as unknown[]).every((x) => typeof x === "string") : typeof saved[k] === typeof v,
    );
    return { ...DEFAULTS, ...Object.fromEntries(valid.map(([k]) => [k, saved[k]])) };
  } catch {
    return DEFAULTS;
  }
}

function snapshot(): TablePrefs {
  const raw = localStorage.getItem(KEY);
  if (raw !== lastRaw) {
    lastRaw = raw;
    prefs = parse(raw);
  }
  return prefs;
}

export function setPrefs(patch: Partial<TablePrefs>) {
  prefs = { ...snapshot(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* stockage plein : le réglage vaut jusqu'à la fermeture */
  }
  lastRaw = localStorage.getItem(KEY);
  listeners.forEach((l) => l());
}

const listen = (cb: () => void) => {
  listeners.add(cb);
  return () => void listeners.delete(cb);
};
export const usePrefs = () => useSyncExternalStore(listen, snapshot);

/** Seule, pour que la page ne se redessine pas à chaque lettre cherchée. */
export const usePageView = () => useSyncExternalStore(listen, () => snapshot().view);

export const filterCount = (p: TablePrefs) =>
  [p.owners, p.statuses, p.priorities, p.urgencies].filter((l) => l.length).length + Number(p.late);

/** Croissant, décroissant, puis retour à l'ordre par défaut. */
export function toggleSort(id: ColId) {
  const p = snapshot();
  if (p.sortBy !== id) setPrefs({ sortBy: id, sortDown: false });
  else if (!p.sortDown) setPrefs({ sortDown: true });
  else setPrefs({ sortBy: "", sortDown: false });
}

// ── Lignes ─────────────────────────────────────────────────────────────────

const byKey = new Intl.Collator("fr", { numeric: true }).compare;

function compare(a: string | number | null, b: string | number | null, down = false): number {
  if (a === null || b === null) return Number(a === null) - Number(b === null);
  const d = typeof a === "number" && typeof b === "number" ? a - b : byKey(String(a), String(b));
  return down ? -d : d;
}

/** Urgence, priorité, statut, puis numéro. */
const byDefault = (a: EpicItem, b: EpicItem) =>
  compare(urgencyRank(a), urgencyRank(b)) ||
  compare(rank(PRIORITY_ORDER, a.priority), rank(PRIORITY_ORDER, b.priority)) ||
  compare(rank(DEFAULT_STATUS_ORDER, a.status), rank(DEFAULT_STATUS_ORDER, b.status)) ||
  byKey(a.key, b.key);

export interface Selection {
  rows: EpicItem[];
  total: number;
  late: number;
  hiddenDone: number;
  hiddenOutside: number;
}

/** `found` : epics dont un ticket répond à la recherche ; `held` : gardés à l'écran, leur case dit encore ce qu'elle devient. */
export function selectEpics(epics: readonly EpicItem[], p: TablePrefs, today: string, found: ReadonlySet<string> = new Set(), held: ReadonlySet<string> = new Set()): Selection {
  const own = epics.filter((e) => !isService(e));
  const has = (list: string[], v: string | undefined) => !list.length || list.includes(v ?? "");
  const kept = own.filter(
    (e) =>
      held.has(e.key) ||
      (has(p.statuses, e.status) &&
        has(p.priorities, e.priority) &&
        has(p.urgencies, e.urgency) &&
        (!p.owners.length || e.owners.some((o) => p.owners.includes(o))) &&
        (!p.q.trim() || found.has(e.key) || matches(`${e.key} ${e.title} ${e.owners.join(" ")} ${e.theme?.name ?? ""}`, p.q))),
  );
  const hidesDone = !p.showDone && !p.statuses.includes("TERMINE");
  const done = hidesDone ? kept.filter((e) => e.status === "TERMINE" && !held.has(e.key)) : [];
  const outside = p.showOutside ? [] : kept.filter((e) => isOutside(e) && !done.includes(e));
  const open = kept.filter((e) => !done.includes(e) && !outside.includes(e));
  const rows = p.late ? open.filter((e) => held.has(e.key) || isLate(e, today)) : open;
  const column = COLUMNS.find((c) => c.id === p.sortBy);
  rows.sort((a, b) => (column ? compare(column.sort(a), column.sort(b), p.sortDown) : 0) || byDefault(a, b));
  return {
    rows,
    total: own.length,
    late: open.filter((e) => isLate(e, today)).length,
    hiddenDone: p.late ? 0 : done.length,
    hiddenOutside: outside.length,
  };
}

export function countText({ rows, total, hiddenDone, hiddenOutside }: Selection, short = false): string {
  const masked = hiddenDone + hiddenOutside;
  if (short) return `${rows.length} sur ${total}${masked ? ` · ${masked} masqué${masked > 1 ? "s" : ""}` : " epics"}`;
  return [
    rows.length === total ? `${total} epics` : `${rows.length} sur ${total} epics`,
    hiddenDone && `${hiddenDone} terminé${hiddenDone > 1 ? "s" : ""} masqué${hiddenDone > 1 ? "s" : ""}`,
    hiddenOutside && `${hiddenOutside} hors projet masqué${hiddenOutside > 1 ? "s" : ""}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

export type Row =
  | { kind: "pole" | "theme"; id: string; label: string; count: number; closed: boolean }
  | { kind: "epic"; id: string; epic: EpicItem }
  | { kind: "tickets"; id: string; epic: EpicItem };

/** Lignes à l'écran ; `epics` garde l'ordre du serveur, qui est celui des pôles et des thèmes. */
export function buildRows(rows: readonly EpicItem[], epics: readonly EpicItem[], p: TablePrefs, hasTickets: (key: string) => boolean): Row[] {
  const withTickets = (list: readonly EpicItem[]): Row[] =>
    list.flatMap((epic): Row[] => [
      { kind: "epic", id: epic.key, epic },
      ...(hasTickets(epic.key) ? [{ kind: "tickets" as const, id: `${epic.key}/tickets`, epic }] : []),
    ]);
  if (!p.grouped) return withTickets(rows);
  const poleOf = (e: EpicItem) => e.key.split("-")[0]!;
  const themeOf = (e: EpicItem) => `${poleOf(e)}/${e.theme?.id ?? ""}`;
  const poles = [...new Set(epics.map(poleOf))].filter((x) => rows.some((e) => poleOf(e) === x));
  const themes = [...new Map(epics.map((e) => [themeOf(e), e])).entries()];
  return poles.flatMap((pole): Row[] => {
    const inPole = rows.filter((e) => poleOf(e) === pole);
    const closed = poles.length > 1 && p.closedGroups.includes(pole);
    const head: Row[] = poles.length > 1 ? [{ kind: "pole", id: pole, label: inPole[0]?.pole || pole, count: inPole.length, closed }] : [];
    if (closed) return head;
    return [
      ...head,
      ...themes.flatMap(([id, first]): Row[] => {
        const inTheme = inPole.filter((e) => themeOf(e) === id);
        if (!inTheme.length) return [];
        const shut = p.closedGroups.includes(id);
        const label = first.theme?.name || "Sans thème";
        return [{ kind: "theme", id, label, count: inTheme.length, closed: shut }, ...(shut ? [] : withTickets(inTheme))];
      }),
    ];
  });
}

/** Tickets trouvés par la recherche, rangés sous leur epic. */
export function hitsByEpic(hits: readonly { key: string; title: string }[]): Map<string, { key: string; title: string }[]> {
  const map = new Map<string, { key: string; title: string }[]>();
  for (const h of hits) if (epicKeyOf(h.key) !== h.key) map.set(epicKeyOf(h.key), [...(map.get(epicKeyOf(h.key)) ?? []), h]);
  return map;
}

if (import.meta.env.DEV) {
  const e = (key: string, x: Partial<EpicItem>): EpicItem => ({ id: key, key, title: key, status: "EN_COURS", priority: "", targetEnd: "", owners: [], ...x });
  const all = [e("DG-10", { priority: "HAUTE" }), e("DG-9", { priority: "HAUTE" }), e("DG-1", { urgency: "URGENT" }), e("DG-2", { status: "TERMINE" }), e("PRE-1", {})];
  const s = selectEpics(all, DEFAULTS, "2026-01-01");
  console.assert(s.rows.map((r) => r.key).join() === "DG-1,DG-9,DG-10" && countText(s) === "3 sur 4 epics · 1 terminé masqué");
  console.assert(selectEpics(all, { ...DEFAULTS, sortBy: "priority", sortDown: true }, "").rows.at(-1)?.key === "DG-1");
}
