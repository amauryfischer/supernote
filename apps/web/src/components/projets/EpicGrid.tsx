"use client";

import { memo, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { Popover } from "@heroui/react";
import { CaretDown, CaretRight, CircleNotch, Check, WarningCircle } from "@phosphor-icons/react";
import { Button, Kbd } from "@supernote/ui";
import type { EpicItem, Person } from "@/lib/numerisk/api";
import { cellId, dismissError, draftOf, isDate, undoEdit, useEpicEdits, type CellState } from "@/lib/numerisk/epicEdits";
import { toggleSort, type ColId, type Column, type Row, type TablePrefs } from "@/lib/numerisk/tableau";
import { EditNote } from "./EditNote";
import { MailCount } from "./MailCount";
import { EpicCell, FIELD_OF } from "./epicCells";
import { ChildLineText } from "./ChildLineText";
import { FieldEditor, TitleEditor, useSaveField, type Move } from "./epicEditors";

const HEAD = 34;
const ROW = 36;
const HEIGHT = { epic: ROW, line: 30, pole: 44, theme: ROW };
const PAGE = 12;
/** Retrait des epics sous leur thème, puis sous leur pôle. */
const INDENT = 22;

/** Place dans le tableau, retrouvée en revenant sur la page. */
const place = { top: 0, left: 0, row: "", col: "key" as ColId, away: false };

const frozen = (col: ColId) => col === "key" || col === "title";
const widthOf = (c: Column, depth: number) => c.width + (c.id === "key" ? depth * INDENT : 0);

/** Écran plus large que la grille : le surplus se répartit au prorata, sauf sur l'ID, dont la largeur cale le titre figé. */
function box(c: Column, depth: number, columns: readonly Column[]) {
  const w = widthOf(c, depth);
  return {
    flex: `${c.id === "key" ? 0 : w} 0 ${w}px`,
    ...(frozen(c.id) ? { position: "sticky" as const, left: c.id === "key" ? 0 : widthOf(columns[0]!, depth), zIndex: 2 } : {}),
    borderColor: "var(--border)",
    borderRightWidth: c === columns.at(-1) ? 0 : 1,
  };
}

function CellMark({ cell }: { cell: CellState }) {
  const size = { width: 13, height: 13 };
  return (
    <span className="absolute right-1 top-1/2 flex -translate-y-1/2 rounded-full p-0.5" style={{ background: "var(--surface-0)" }} title={cell.message || undefined}>
      {cell.state === "saving" ? (
        <CircleNotch size={13} aria-hidden className="animate-spin" style={size} />
      ) : cell.state === "saved" ? (
        <Check size={13} weight="bold" aria-hidden className="sn-pop-in" style={{ ...size, color: "var(--color-success)" }} />
      ) : (
        <WarningCircle size={13} weight="bold" aria-hidden style={{ ...size, color: "var(--color-danger)" }} />
      )}
      <span className="sr-only">{cell.state === "saving" ? "Enregistrement" : cell.state === "saved" ? "Enregistré" : cell.message}</span>
    </span>
  );
}

function InlineTitle({ epic, seed, onDone }: { epic: EpicItem; seed: string | undefined; onDone: (move: Move, refocus?: boolean) => void }) {
  const [start] = useState(epic);
  const save = useSaveField(start, "title", onDone);
  return <TitleEditor inline epic={start} seed={seed} onSubmit={(v, move) => save(start.title, v, move)} onCancel={(left) => onDone(0, !left)} />;
}

interface RowActs {
  focus: (row: string, col: ColId) => void;
  click: (epic: EpicItem, col: ColId) => void;
  done: (move: Move, refocus?: boolean) => void;
}

/** Mémorisée : au défilement, seules les lignes qui entrent se dessinent. */
const EpicRow = memo(function EpicRow({
  epic,
  columns,
  today,
  canEdit,
  depth,
  here,
  editing,
  mails,
  cells,
  act,
}: {
  epic: EpicItem;
  columns: readonly Column[];
  today: string;
  canEdit: boolean;
  depth: number;
  /** Colonne de la case active, si elle est sur cette ligne. */
  here: ColId | null;
  editing: { col: ColId; seed?: string } | null;
  mails: number | undefined;
  cells: ReadonlyMap<string, CellState>;
  act: RefObject<RowActs>;
}) {
  return columns.map((c) => {
    const field = FIELD_OF[c.id];
    const cell = field && cells.get(cellId(epic.key, field));
    const inEdit = editing?.col === c.id;
    return (
      <div
        key={c.id}
        role="gridcell"
        aria-readonly={!field || !canEdit}
        data-cell={`${epic.key}|${c.id}`}
        data-kb-item={c.id === "key" ? "" : undefined}
        tabIndex={here === c.id ? 0 : -1}
        onFocus={(e) => e.target === e.currentTarget && here !== c.id && act.current.focus(epic.key, c.id)}
        // Un texte sélectionné à la souris est là pour être copié.
        onClick={() => !inEdit && window.getSelection()?.type !== "Range" && act.current.click(epic, c.id)}
        className={`relative flex min-w-0 items-center overflow-hidden border-b bg-[var(--row-bg)] px-2 text-[13px] outline-none! focus-visible:z-[3] focus-visible:shadow-[inset_0_0_0_2px_var(--border-focus)]! ${field && canEdit ? "cursor-text hover:bg-[var(--projets-survol)]" : c.id === "key" ? "cursor-pointer" : ""} ${c.id === "key" ? "before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-[var(--row-mark,transparent)]" : ""}`}
        style={{ ...box(c, depth, columns), ...(c.id === "key" ? { paddingLeft: 24 + depth * INDENT } : {}), ...(cell?.state === "error" ? { boxShadow: "inset 0 0 0 1.5px var(--color-danger)" } : {}) }}
      >
        <EpicCell epic={epic} col={c.id} today={today} />
        {c.id === "title" && <span className="ml-auto pl-2"><MailCount n={mails} /></span>}
        {cell && !inEdit && <CellMark cell={cell} />}
        {inEdit && c.id === "title" && <InlineTitle epic={epic} seed={editing.seed} onDone={(move, refocus) => act.current.done(move, refocus)} />}
      </div>
    );
  });
});

export interface GridProps {
  rows: readonly Row[];
  columns: readonly Column[];
  prefs: TablePrefs;
  today: string;
  canEdit: boolean;
  people: readonly Person[];
  mails: ReadonlyMap<string, number>;
  empty: ReactNode;
  onOpen: (epicKey: string) => void;
  onOpenTicket: (epicKey: string, ticketKey: string) => void;
  onToggleGroup: (id: string) => void;
  onSearch: () => void;
  /** Epic en cours de modification : sa ligne doit rester, même sortie des filtres. */
  onEditing: (epicKey: string | null) => void;
  /** Au bout de la barre d'état. */
  foot: ReactNode;
}

/** Le tableau des epics, une seule case dans l'ordre de tabulation, flèches pour circuler. */
export function EpicGrid({ rows, columns, prefs, today, canEdit, people, mails, empty, foot, onOpen, onOpenTicket, onToggleGroup, onSearch, onEditing }: GridProps) {
  const client = useQueryClient();
  const { cells, last } = useEpicEdits();
  const scroller = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState({ row: place.row, col: place.col });
  const [editing, setEditing] = useState<{ row: string; col: ColId; seed?: string } | null>(null);
  const editedCell = useRef<HTMLElement | null>(null);
  const wantFocus = useRef(place.away);
  const depth = !prefs.grouped ? 0 : rows.some((r) => r.kind === "pole") ? 2 : 1;

  const found = rows.findIndex((r) => r.id === active.row);
  /** Rang de la case active : si sa ligne sort, la main passe à celle qui prend sa place. */
  const lastAt = useRef(0);
  const at = found >= 0 ? found : Math.max(0, Math.min(rows.length - 1, lastAt.current));
  const current = rows[at];
  const col = columns.find((c) => c.id === active.col) ?? columns[0]!;
  const total = columns.reduce((sum, c) => sum + widthOf(c, depth), 0);

  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    getItemKey: (i) => rows[i]!.id,
    estimateSize: (i) => HEIGHT[rows[i]!.kind],
    scrollMargin: HEAD,
    scrollPaddingStart: HEAD,
    initialOffset: place.top,
    overscan: 10,
    // La case active reste montée hors écran, sinon le focus se perdrait au défilement.
    rangeExtractor: (range) => [...new Set([...defaultRangeExtractor(range), at])].filter((i) => i < rows.length).sort((a, b) => a - b),
  });

  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollLeft = place.left;
    place.away = false;
  }, []);
  // Le mode groupé change les hauteurs sous les mêmes rangs.
  useLayoutEffect(() => virtual.measure(), [rows, virtual]);
  const cellOf = (row: string, c: ColId) => scroller.current?.querySelector<HTMLElement>(`[data-cell="${row}|${c}"]`);
  useEffect(() => {
    if (!wantFocus.current || editing) return;
    wantFocus.current = false;
    const el = cellOf(active.row, active.col);
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active, editing]);
  const inside = useRef(false);
  useLayoutEffect(() => {
    if (current) lastAt.current = at;
    if (editing && !(rows.some((r) => r.id === editing.row) && columns.some((c) => c.id === editing.col))) setEditing(null);
    // La case qui avait la main a disparu : sans cela, la frappe suivante irait aux raccourcis de l'application.
    if (current && inside.current && !editing && document.activeElement === document.body) cellOf(current.id, col.id)?.focus({ preventScroll: true });
  });
  const shownTitle = current?.kind === "epic" ? current.epic.title : "";
  // Titre refusé, la main encore sur la case : elle se rouvre avec le texte tapé.
  useEffect(() => {
    if (last?.error && !editing && inside.current && col.id === "title" && current?.kind === "epic" && draftOf(current.epic)?.clash) setEditing({ row: current.id, col: "title" });
  }, [last, shownTitle]);
  const editedRow = editing?.row ?? null;
  useEffect(() => onEditing(editedRow), [editedRow, onEditing]);
  const goTo = (row: Row | undefined, c: ColId) => {
    if (!row) return;
    Object.assign(place, { row: row.id, col: c });
    wantFocus.current = true;
    setActive({ row: row.id, col: c });
  };
  const step = (by: number) => {
    if (by < 0 && at === 0) scroller.current?.querySelector<HTMLElement>(`[data-head="${col.id}"] button`)?.focus();
    else goTo(rows[Math.max(0, Math.min(rows.length - 1, at + by))], col.id);
  };
  const across = (c: ColId, by: number) => columns[Math.max(0, Math.min(columns.length - 1, columns.findIndex((x) => x.id === c) + by))]!.id;

  const edit = (epic: EpicItem, c: ColId, seed?: string) => {
    const field = FIELD_OF[c];
    if (!field || !canEdit || cells.get(cellId(epic.key, field))?.state === "saving") return;
    dismissError(epic.key, field);
    editedCell.current = cellOf(epic.key, c) ?? null;
    Object.assign(place, { row: epic.key, col: c });
    setActive({ row: epic.key, col: c });
    setEditing({ row: epic.key, col: c, seed });
  };
  const done = (move: Move, refocus = true) => {
    if (!editing) return;
    setEditing(null);
    if (!refocus) return;
    wantFocus.current = true;
    setActive({ row: editing.row, col: across(editing.col, move) });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (!(e.target as HTMLElement).dataset["cell"] || !current || editing) return;
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (canEdit && !e.repeat) void undoEdit(client);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const epic = current.kind === "epic" ? current.epic : null;
    const group = current.kind === "pole" || current.kind === "theme";
    const moves: Record<string, () => void> = {
      ArrowDown: () => step(1),
      ArrowUp: () => step(-1),
      ArrowLeft: () => goTo(current, across(col.id, -1)),
      ArrowRight: () => goTo(current, across(col.id, 1)),
      Home: () => goTo(current, columns[0]!.id),
      End: () => goTo(current, columns.at(-1)!.id),
      PageDown: () => step(PAGE),
      PageUp: () => step(-Math.min(PAGE, at)),
      "/": onSearch,
    };
    const act = () => {
      if (current.kind === "line") leave(() => onOpenTicket(current.epic.key, current.line.key));
      else if (!epic) onToggleGroup(current.id);
      else if (col.id === "key") leave(() => onOpen(epic.key));
      else if (col.id === "driveUrl" && epic.driveUrl) window.open(epic.driveUrl, "_blank", "noopener");
      else edit(epic, col.id);
    };
    if (moves[e.key]) moves[e.key]!();
    else if (e.repeat && (e.key === "Enter" || e.key === "F2" || e.key.length === 1)) {
      // Une touche tenue déplace, elle n'ouvre ni ne valide rien.
    } else if (e.key === "Enter" || e.key === "F2") act();
    else if (e.key === " " && group) onToggleGroup(current.id);
    else if (e.key.length === 1 && e.key !== "?" && e.key !== " " && epic && FIELD_OF[col.id] && !isDate(FIELD_OF[col.id]!)) edit(epic, col.id, e.key);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const onHeadKey = (e: KeyboardEvent<HTMLElement>, c: ColId) => {
    const next = e.key === "ArrowLeft" ? across(c, -1) : e.key === "ArrowRight" ? across(c, 1) : null;
    if (next) scroller.current?.querySelector<HTMLElement>(`[data-head="${next}"] button`)?.focus();
    else if (e.key === "ArrowDown") goTo(rows[0], c);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  /** La fiche prend toute la page : au retour, la main revient à la case quittée. */
  const leave = (open: () => void) => {
    place.away = true;
    open();
  };
  const whole = (row: Exclude<Row, { kind: "epic" }>) => ({
    role: "gridcell" as const,
    "aria-readonly": true,
    "aria-colspan": columns.length,
    "data-cell": `${row.id}|${col.id}`,
    tabIndex: current?.id === row.id ? 0 : -1,
    onFocus: () => {
      Object.assign(place, { row: row.id, col: col.id });
      setActive({ row: row.id, col: col.id });
    },
  });
  const WHOLE = "sticky left-0 flex h-full cursor-pointer items-center gap-2 pr-6 outline-none! focus-visible:shadow-[inset_0_0_0_2px_var(--border-focus)]";
  const group = (row: Extract<Row, { kind: "pole" | "theme" }>) => (
    <div {...whole(row)} aria-expanded={!row.closed} onClick={() => onToggleGroup(row.id)} className={WHOLE} style={{ width: "min(100%, var(--grid-view))", paddingLeft: row.kind === "theme" && depth === 2 ? 32 : 16 }}>
      {row.closed ? <CaretRight size={12} aria-hidden /> : <CaretDown size={12} aria-hidden />}
      {row.kind === "pole" && row.code !== row.label && <span className="text-[13px] font-semibold" style={{ color: "var(--text-secondary)" }}>{row.code}</span>}
      <span className={row.kind === "pole" ? "text-[14px] font-semibold" : "text-[13px] font-medium"} style={{ color: row.kind === "theme" ? "var(--text-secondary)" : undefined }}>{row.label}</span>
      <span className="rounded-full px-1.5 text-[12px] tabular-nums" style={{ background: "var(--surface-2)", color: "var(--text-secondary)" }}>{row.count} epic{row.count > 1 ? "s" : ""}</span>
    </div>
  );
  const child = (row: Extract<Row, { kind: "line" }>) => (
    <div {...whole(row)} onClick={() => window.getSelection()?.type !== "Range" && leave(() => onOpenTicket(row.epic.key, row.line.key))} className={`${WHOLE} group text-[13px]`} style={{ width: "min(100%, var(--grid-view))", paddingLeft: row.line.storyKey ? 72 : 48 }}>
      <ChildLineText line={row.line} people={people} />
    </div>
  );

  const act = useRef<RowActs>(null!);
  act.current = {
    focus: (row, c) => {
      Object.assign(place, { row, col: c });
      setActive({ row, col: c });
    },
    click: (epic, c) => (c === "key" ? leave(() => onOpen(epic.key)) : edit(epic, c)),
    done,
  };

  const edited = editing && editing.col !== "title" ? rows.find((r) => r.kind === "epic" && r.id === editing.row) : undefined;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        ref={scroller}
        role="grid"
        aria-label="Epics"
        aria-rowcount={rows.length + 1}
        aria-colcount={columns.length}
        onKeyDown={onKeyDown}
        onFocus={() => (inside.current = true)}
        onBlur={(e) => (inside.current = e.currentTarget.contains(e.relatedTarget))}
        onScroll={(e) => Object.assign(place, { top: e.currentTarget.scrollTop, left: e.currentTarget.scrollLeft })}
        className="min-h-0 flex-1 overflow-auto @container"
        style={{ scrollPaddingTop: HEAD, scrollPaddingLeft: columns.filter((c) => frozen(c.id)).reduce((sum, c) => sum + widthOf(c, depth), 0), "--grid-view": "100cqw" } as React.CSSProperties}
      >
        <div style={{ minWidth: total }}>
          <div role="row" className="sticky top-0 z-[5] flex border-b" style={{ height: HEAD, background: "var(--surface-2)", borderColor: "var(--border)" }}>
            {columns.map((c) => {
              const sorted = prefs.sortBy === c.id;
              return (
                <div key={c.id} role="columnheader" data-head={c.id} aria-sort={sorted ? (prefs.sortDown ? "descending" : "ascending") : "none"} className="flex items-center" style={{ ...box(c, depth, columns), background: "var(--surface-2)" }} onKeyDown={(e) => onHeadKey(e, c.id)}>
                  <Button variant="ghost" excludeFromTabOrder className="h-full min-h-0 w-full justify-start gap-1.5 rounded-none px-2 text-[12.5px] font-semibold hover:bg-[var(--accent-subtle)] hover:text-[var(--projets-lien)]" style={{ color: sorted ? "var(--text-primary)" : undefined, paddingLeft: c.id === "key" ? 24 + depth * INDENT : undefined }} onPress={() => toggleSort(c.id)}>
                    {c.label}
                    {sorted && <span aria-hidden className="border-x-4 border-b-[5px] border-x-transparent" style={{ borderBottomColor: "var(--accent)", rotate: prefs.sortDown ? "180deg" : undefined }} />}
                  </Button>
                </div>
              );
            })}
          </div>
          {!rows.length && <div className="sticky left-0" style={{ width: "var(--grid-view)" }}>{empty}</div>}
          <div className="relative" style={{ height: virtual.getTotalSize() }}>
            {virtual.getVirtualItems().map((item) => {
              const row = rows[item.index]!;
              return (
                <div
                  key={item.key}
                  role="row"
                  aria-rowindex={item.index + 2}
                  data-index={item.index}
                  data-row={row.kind}
                  className={`absolute left-0 top-0 w-full ${row.kind === "epic" ? "flex" : "border-b bg-[var(--row-bg)]"} ${row.kind === "theme" ? "[--row-bg:var(--surface-1)]" : "[--row-bg:var(--surface-0)]"} ${row.kind === "epic" || row.kind === "line" ? "hover:[--row-bg:var(--surface-1)]" : ""} ${row.kind === "epic" ? `focus-within:[--row-bg:var(--accent-subtle)] focus-within:[--row-mark:var(--accent)] ${editing?.row === row.id ? "[--row-bg:var(--accent-subtle)] [--row-mark:var(--accent)]" : ""}` : ""}`}
                  style={{ transform: `translateY(${item.start - HEAD}px)`, height: HEIGHT[row.kind], borderColor: "var(--border)" }}
                >
                  {row.kind === "epic" ? (
                    <EpicRow
                      epic={row.epic}
                      columns={columns}
                      today={today}
                      canEdit={canEdit}
                      depth={depth}
                      here={current?.id === row.id ? col.id : null}
                      editing={editing?.row === row.id ? editing : null}
                      mails={mails.get(row.id)}
                      cells={cells}
                      act={act}
                    />
                  ) : row.kind === "line" ? child(row) : group(row)}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {edited?.kind === "epic" && editing && (
        <Popover.Content
          isOpen
          triggerRef={editedCell}
          placement="bottom start"
          onOpenChange={(o) => !o && done(0)}
          className="projets-root w-64 rounded-[var(--radius-lg)] border p-1.5 [border-color:var(--border)] [box-shadow:var(--shadow-lg)]"
          style={{ background: "var(--surface-0)" }}
        >
          <Popover.Dialog aria-label={`${edited.epic.key} · ${columns.find((c) => c.id === editing.col)?.label}`} className="outline-none">
            <FieldEditor epic={edited.epic} field={FIELD_OF[editing.col]!} seed={editing.seed} onDone={done} onCancel={() => done(0)} />
          </Popover.Dialog>
        </Popover.Content>
      )}
      <div className="flex min-h-8 shrink-0 items-center gap-4 border-t px-6 text-[12px]" style={{ borderColor: "var(--border)", background: "var(--surface-1)", color: "var(--text-muted)" }}>
        <span className="shrink-0 font-medium" style={{ color: "var(--text-secondary)" }}>{current?.kind === "epic" ? `${current.epic.key} · ${col.label}` : current?.kind === "line" ? current.line.key : current?.label}</span>
        <EditNote canEdit={canEdit} keys />
        <span className="ml-auto flex shrink-0 items-center gap-1.5 max-lg:hidden">
          {current && <><Kbd>↵</Kbd> {current.kind === "pole" || current.kind === "theme" ? (current.closed ? "déplier" : "replier") : current.kind === "line" || col.id === "key" ? "ouvrir" : canEdit && FIELD_OF[col.id] ? "modifier" : "lecture seule"}</>}
          <Kbd>/</Kbd> chercher
        </span>
        {foot}
      </div>
    </div>
  );
}
