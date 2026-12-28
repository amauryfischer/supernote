import { useSyncExternalStore } from "react";
import type { Board, EpicItem } from "./api";
import { fold } from "./text";

/** Écran Tableau de /admin/projets : colonnes, ordre, compteurs, filtres et valeurs par défaut, repris tels quels. */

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
  { id: "key", label: "ID", width: 84, sort: (e) => e.key },
  { id: "title", label: "Epic", width: 412, sort: (e) => e.title.toLowerCase() },
  { id: "status", label: "Statut", width: 110, sort: (e) => rank(STATUSES, e.status) },
  { id: "owners", label: "Porteur(s)", width: 160, sort: (e) => e.owners[0]?.toLowerCase() || null },
  { id: "urgency", label: "Urgence", width: 100, sort: urgencyRank },
  { id: "priority", label: "Priorité", width: 94, sort: (e) => rank(PRIORITY_ORDER, e.priority) },
  { id: "stories", label: "Stories", width: 88, sort: (e) => (e.stories ? e.stories.done / e.stories.total : null) },
  { id: "startDate", label: "Début", width: 88, sort: (e) => e.startDate || null },
  { id: "targetEnd", label: "Fin cible", width: 172, sort: (e) => e.targetEnd || null },
  { id: "driveUrl", label: "Lien Drive", width: 110, sort: (e) => e.driveUrl || null },
  { id: "lastActivity", label: "Dernière MAJ", width: 112, sort: (e) => e.lastActivity || null },
];

/** Colonnes que Numérisk fournit : les autres n'existent pas à l'écran. */
export const providedColumns = (epics: readonly EpicItem[]) => COLUMNS.filter((c) => epics.some((e) => e[c.id] !== undefined));

const isOpen = (e: EpicItem) => !CLOSED.has(e.status);
export const isLate = (e: EpicItem, today: string) => Boolean(e.targetEnd) && e.targetEnd < today && isOpen(e);
/** Les prestations ont leur propre écran dans Numérisk. */
const isService = (e: EpicItem) => e.key.startsWith("PRE-");

// ── Ce que disent les tickets d'un epic ────────────────────────────────────

export const SIGNALS = [
  { id: "FIN_DEPASSEE", label: "Fin en retard" },
  { id: "TICKET_EN_RETARD", label: "Ticket en retard" },
  { id: "SILENCE", label: "Silence > 30 j" },
  { id: "SANS_ACTION", label: "Sans prochaine action" },
  { id: "BLOQUE_RETARD", label: "Bloqué par un retard" },
] as const;
export type Signal = (typeof SIGNALS)[number]["id"];
const STALE_DAYS = 30;

/** Story ou ticket montré sous son epic. */
export interface ChildLine {
  key: string;
  title: string;
  story: boolean;
  /** Vide quand Numérisk n'a rendu que la clé et le titre. */
  category: string;
  assigneeId: string;
  storyKey: string;
  progress: { done: number; total: number } | null;
}

export interface EpicFacts {
  signals: Signal[];
  lateTickets: number;
  lines: ChildLine[];
  /** Prochain ticket à faire, cherché avec l'epic. */
  next: string;
}

const DONE = "TERMINE";
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
const byKey = new Intl.Collator("fr", { numeric: true }).compare;

function read(e: EpicItem, today: string): EpicFacts {
  const all = e.tickets ?? [];
  const byId = new Map(all.map((t) => [t.id, t]));
  const storyKeyOf = (parentId: string) => {
    // Deux rattachements simultanés peuvent laisser un cycle en base.
    const seen = new Set<string>();
    for (let up = byId.get(parentId); up && !seen.has(up.id); up = byId.get(up.parentId)) {
      if (up.story) return up.key;
      seen.add(up.id);
    }
    return "";
  };
  const line = (t: (typeof all)[number]): ChildLine => ({ key: t.key, title: t.title, story: t.story, category: t.category, assigneeId: t.assigneeId, storyKey: t.story ? "" : storyKeyOf(t.parentId), progress: null });
  const tickets = all.filter((t) => !t.story).map(line);
  const stories = all
    .filter((t) => t.story)
    .map((s) => {
      const own = tickets.filter((t) => t.storyKey === s.key);
      return { ...line(s), progress: own.length ? { done: own.filter((t) => t.category === DONE).length, total: own.length } : null };
    })
    .sort((a, b) => byKey(a.key, b.key));
  const open = all.filter((t) => !t.story && t.category !== DONE);
  const late = open.filter((t) => t.dueDate && t.dueDate < today).length;
  const next = [...open].sort((a, b) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999"))[0];
  const signals: Signal[] = [];
  if (isOpen(e)) {
    if (isLate(e, today)) signals.push("FIN_DEPASSEE");
    if (late) signals.push("TICKET_EN_RETARD");
    if (open.some((t) => t.blockers.some((due) => due && due < today))) signals.push("BLOQUE_RETARD");
    if (e.lastActivity && daysBetween(e.lastActivity, today) > STALE_DAYS) signals.push("SILENCE");
    if (e.tickets && !open.length) signals.push("SANS_ACTION");
  }
  return { signals, lateTickets: late, lines: [...stories, ...tickets], next: next ? `${next.key} ${next.title}` : "" };
}

let memo = new WeakMap<EpicItem, EpicFacts>();
let memoDay = "";
export function factsOf(e: EpicItem, today: string): EpicFacts {
  if (today !== memoDay) {
    memo = new WeakMap();
    memoDay = today;
  }
  const known = memo.get(e) ?? read(e, today);
  memo.set(e, known);
  return known;
}

export type LegendKey = "ouverts" | "en-cours" | "urgents" | "critiques" | "sans-action" | "retard";

export const LEGEND: readonly {
  key: LegendKey;
  label: string;
  one: string;
  /** Se lit dans les tickets, que l'ancien Numérisk ne donne pas. */
  fromTickets?: boolean;
  test: (e: EpicItem, today: string) => boolean;
}[] = [
  { key: "ouverts", label: "epics ouverts", one: "epic ouvert", test: isOpen },
  { key: "en-cours", label: "en cours", one: "en cours", test: (e) => e.status === "EN_COURS" },
  { key: "urgents", label: "urgents", one: "urgent", test: (e) => isOpen(e) && e.urgency === "URGENT" },
  { key: "critiques", label: "critiques", one: "critique", test: (e) => isOpen(e) && e.priority === "CRITIQUE" },
  { key: "sans-action", label: "sans prochaine action", one: "sans prochaine action", fromTickets: true, test: (e, today) => factsOf(e, today).signals.includes("SANS_ACTION") },
  { key: "retard", label: "tickets en retard", one: "ticket en retard", fromTickets: true, test: (e, today) => isOpen(e) && factsOf(e, today).lateTickets > 0 },
];

/** Signaux qu'on peut chercher dans ce que Numérisk a rendu. */
export const providedSignals = (board: Board) => SIGNALS.filter((s) => board.full || s.id === "FIN_DEPASSEE" || (s.id === "SILENCE" && board.epics.some((e) => e.lastActivity !== undefined)));

// ── Réglages ───────────────────────────────────────────────────────────────

export type PageView = "tableau" | "moi";

export interface TablePrefs {
  view: PageView;
  q: string;
  /** Codes de pôle. */
  poles: string[];
  /** Identifiants ; noms tant que Numérisk ne donne pas les identifiants. */
  owners: string[];
  statuses: string[];
  signals: string[];
  legend: string;
  stories: boolean;
  showDone: boolean;
  showOutside: boolean;
  hidden: string[];
  grouped: boolean;
  closedGroups: string[];
  sortBy: string;
  sortDown: boolean;
  /** Derniers filtres repris de Numérisk : ils ne reviennent que s'ils y ont changé. */
  seen: string;
}

export const DEFAULTS: TablePrefs = {
  view: "tableau",
  q: "",
  poles: [],
  owners: [],
  statuses: [],
  signals: [],
  legend: "",
  stories: false,
  showDone: false,
  showOutside: false,
  hidden: ["lastActivity", "driveUrl", "stories"],
  grouped: false,
  closedGroups: [],
  sortBy: "",
  sortDown: false,
  seen: "",
};

export const NO_FILTERS = { q: "", poles: [], owners: [], statuses: [], signals: [], legend: "" } satisfies Partial<TablePrefs>;

/** Filtres de l'adresse de /admin/projets, tels qu'une vue ou le dernier passage les garde. */
export function fromSearch(search: string): Partial<TablePrefs> {
  const sp = new URLSearchParams(search);
  const list = (k: string) => (sp.get(k) ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const only = (xs: string[], allowed: readonly string[]) => xs.filter((x) => allowed.includes(x));
  const [, down, col] = /^(-?)([a-zA-Z]+)$/.exec(sp.get("tri") ?? "") ?? [];
  const shown = list("inclure");
  return {
    q: sp.get("q")?.trim() ?? "",
    poles: list("pole"),
    owners: list("porteur"),
    statuses: only(list("statut"), STATUSES),
    signals: only(list("signal"), SIGNALS.map((s) => s.id)),
    legend: LEGEND.find((l) => l.key === sp.get("legende"))?.key ?? "",
    stories: sp.get("stories") === "1",
    showDone: shown.includes("termines"),
    showOutside: shown.includes("hors-projet"),
    hidden: sp.get("masquer") === null ? DEFAULTS.hidden : list("masquer"),
    grouped: sp.get("groupe") === "theme",
    sortBy: COLUMNS.some((c) => c.id === col) ? col! : "",
    sortDown: Boolean(down),
  };
}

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

export const isFiltered = (p: TablePrefs) => Boolean(p.q.trim() || p.legend || p.poles.length || p.owners.length || p.statuses.length || p.signals.length);

/** Croissant, décroissant, puis retour à l'ordre par défaut. */
export function toggleSort(id: ColId) {
  const p = snapshot();
  if (p.sortBy !== id) setPrefs({ sortBy: id, sortDown: false });
  else if (!p.sortDown) setPrefs({ sortDown: true });
  else setPrefs({ sortBy: "", sortDown: false });
}

// ── Lignes ─────────────────────────────────────────────────────────────────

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

const ownerIn = (e: EpicItem, wanted: readonly string[]) => e.owners.some((name, i) => wanted.includes(e.ownerIds?.[i] ?? name) || wanted.includes(name));

/** Clés des stories et tickets qui répondent à la recherche. */
function hitsOf(e: EpicItem, q: string, today: string): ReadonlySet<string> {
  if (q.length < 2) return new Set();
  // L'ID d'un epic (« DG-14 ») figure dans celui de tous ses tickets : le chercher ne les déplie pas.
  const byId = !fold(e.key).includes(q);
  return new Set(factsOf(e, today).lines.filter((l) => fold(l.title).includes(q) || (byId && fold(l.key).includes(q))).map((l) => l.key));
}

export interface Selection {
  rows: EpicItem[];
  /** Sans le compteur choisi : ce que comptent les compteurs. */
  base: EpicItem[];
  total: number;
  hiddenDone: number;
  hiddenOutside: number;
}

/** `found` : epics dont Numérisk a trouvé un ticket ; `held` : gardés à l'écran, leur case dit encore ce qu'elle devient. */
export function selectEpics(epics: readonly EpicItem[], p: TablePrefs, today: string, found: ReadonlySet<string> = new Set(), held: ReadonlySet<string> = new Set()): Selection {
  const own = epics.filter((e) => !isService(e));
  const q = fold(p.q);
  const legend = LEGEND.find((l) => l.key === p.legend);
  const passes = (e: EpicItem) =>
    held.has(e.key) ||
    ((!p.poles.length || p.poles.includes(poleOf(e)) || (e.associated ?? []).some((x) => p.poles.includes(x.code))) &&
      (!p.owners.length || ownerIn(e, p.owners) || factsOf(e, today).lines.some((l) => l.story && p.owners.includes(l.assigneeId))) &&
      (!p.statuses.length || p.statuses.includes(e.status)) &&
      (!p.signals.length || factsOf(e, today).signals.some((s) => p.signals.includes(s))) &&
      (!q || found.has(e.key) || fold(`${e.title} ${e.key} ${e.objective ?? ""} ${e.theme?.name ?? ""} ${e.owners.join(" ")} ${factsOf(e, today).next}`).includes(q) || hitsOf(e, q, today).size > 0));
  const counted = (e: EpicItem) => !legend || held.has(e.key) || legend.test(e, today);
  const masksDone = !p.showDone && !p.statuses.includes(DONE);
  const isDone = (e: EpicItem) => masksDone && e.status === DONE && !held.has(e.key);
  const isOutside = (e: EpicItem) => !p.showOutside && e.title === "Hors projet" && !held.has(e.key);
  const visible = own.filter((e) => !isDone(e) && !isOutside(e));
  const base = visible.filter(passes);
  const rows = base.filter(counted);
  const column = COLUMNS.find((c) => c.id === p.sortBy);
  rows.sort((a, b) => (column ? compare(column.sort(a), column.sort(b), p.sortDown) : 0) || byDefault(a, b));
  const masked = own.filter((e) => passes(e) && counted(e));
  return { rows, base, total: visible.length, hiddenDone: masked.filter(isDone).length, hiddenOutside: masked.filter(isOutside).length };
}

export function countText({ rows, total, hiddenDone, hiddenOutside }: Selection): string {
  const s = (n: number) => (n > 1 ? "s" : "");
  return [
    rows.length < total && `${rows.length} sur ${total} epics`,
    hiddenDone > 0 && `${hiddenDone} terminé${s(hiddenDone)} masqué${s(hiddenDone)}`,
    hiddenOutside > 0 && `${hiddenOutside} hors projet masqué${s(hiddenOutside)}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

export type Row =
  | { kind: "pole" | "theme"; id: string; code: string; label: string; count: number; closed: boolean }
  | { kind: "epic"; id: string; epic: EpicItem }
  | { kind: "line"; id: string; epic: EpicItem; line: ChildLine };

export const poleOf = (e: EpicItem) => e.key.split("-")[0]!;

/** Stories et tickets à montrer sous un epic : toutes les stories si demandé, sinon ce que le filtre a trouvé. */
export function linesOf(epic: EpicItem, p: TablePrefs, today: string, remote: readonly { key: string; title: string }[] = []): ChildLine[] {
  if (!epic.tickets) return remote.map((h) => ({ ...h, story: false, category: "", assigneeId: "", storyKey: "", progress: null }));
  const { lines } = factsOf(epic, today);
  const hits = hitsOf(epic, fold(p.q), today);
  const found = lines.filter((l) => !l.story && hits.has(l.key));
  return [
    ...lines
      .filter((l) => l.story && (p.stories || p.owners.includes(l.assigneeId) || hits.has(l.key) || found.some((t) => t.storyKey === l.key)))
      .flatMap((s) => [s, ...found.filter((t) => t.storyKey === s.key)]),
    ...found.filter((t) => !t.storyKey),
  ];
}

/** Lignes à l'écran, rangées par pôle et par thème si demandé. */
export function buildRows(rows: readonly EpicItem[], board: Board, p: TablePrefs, linesFor: (e: EpicItem) => readonly ChildLine[]): Row[] {
  const withLines = (list: readonly EpicItem[]): Row[] =>
    list.flatMap((epic): Row[] => [{ kind: "epic", id: epic.key, epic }, ...linesFor(epic).map((line) => ({ kind: "line" as const, id: `${epic.key}/${line.key}`, epic, line }))]);
  if (!p.grouped) return withLines(rows);
  // Sans la liste des pôles, l'ordre des epics rendus par Numérisk est celui des pôles et des thèmes.
  const themes = new Map(
    board.poles.length
      ? board.poles.filter((x) => x.code !== "PRE").flatMap((x) => x.themes.map((t) => [t.id, { code: x.code, pole: x.name, label: t.name }] as const))
      : board.epics.filter((e) => !isService(e)).map((e) => [`${poleOf(e)}/${e.theme?.id ?? ""}`, { code: poleOf(e), pole: e.pole || poleOf(e), label: e.theme?.name || "Sans thème" }] as const),
  );
  const themeOf = (e: EpicItem) => (board.poles.length ? (e.theme?.id ?? "") : `${poleOf(e)}/${e.theme?.id ?? ""}`);
  const byTheme = new Map<string, EpicItem[]>();
  for (const e of rows) byTheme.set(themeOf(e), [...(byTheme.get(themeOf(e)) ?? []), e]);
  const shown = [...themes].filter(([id]) => byTheme.has(id) || !isFiltered(p));
  const poles = [...new Set(shown.map(([, t]) => t.code))];
  return poles.flatMap((code): Row[] => {
    const own = shown.filter(([, t]) => t.code === code);
    const closed = poles.length > 1 && p.closedGroups.includes(code);
    const head: Row[] = poles.length > 1 ? [{ kind: "pole", id: code, code, label: own[0]![1].pole, count: own.reduce((n, [id]) => n + (byTheme.get(id)?.length ?? 0), 0), closed }] : [];
    if (closed) return head;
    return [
      ...head,
      ...own.flatMap(([id, t]): Row[] => {
        const list = byTheme.get(id) ?? [];
        const shut = p.closedGroups.includes(id);
        return [{ kind: "theme", id, code, label: t.label, count: list.length, closed: shut }, ...(shut ? [] : withLines(list))];
      }),
    ];
  });
}

if (import.meta.env.DEV) {
  const e = (key: string, x: Partial<EpicItem>): EpicItem => ({ id: key, key, title: key, status: "EN_COURS", priority: "", targetEnd: "", owners: [], ...x });
  const t = (key: string, x: object = {}) => ({ id: key, key, title: `Fiche ${key}`, story: false, parentId: "", category: "A_FAIRE", dueDate: "", assigneeId: "", visibility: "", blockers: [], ...x });
  const all = [e("DG-10", { priority: "HAUTE" }), e("DG-9", { priority: "HAUTE", tickets: [t("DG-9-1", { story: true }), t("DG-9-2", { parentId: "DG-9-1", dueDate: "2025-01-01" })] }), e("DG-1", { urgency: "URGENT" }), e("DG-2", { status: DONE }), e("PRE-1", {})];
  const day = "2026-01-01";
  const s = selectEpics(all, DEFAULTS, day);
  console.assert(s.rows.map((r) => r.key).join() === "DG-1,DG-9,DG-10" && countText(s) === "1 terminé masqué");
  console.assert(selectEpics(all, { ...DEFAULTS, sortBy: "priority", sortDown: true }, day).rows.at(-1)?.key === "DG-1");
  const searched = { ...DEFAULTS, ...fromSearch("?q=9-2&tri=-title&statut=EN_COURS,NON") };
  console.assert(searched.sortDown && searched.sortBy === "title" && searched.statuses.join() === "EN_COURS");
  console.assert(selectEpics(all, searched, day).rows.map((r) => r.key).join() === "DG-9" && linesOf(all[1]!, searched, day).map((l) => l.key).join() === "DG-9-1,DG-9-2");
  console.assert(factsOf(all[1]!, day).signals.join() === "TICKET_EN_RETARD" && linesOf(all[1]!, DEFAULTS, day).length === 0);
}
