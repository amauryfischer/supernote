"use client";

import { memo, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { Popover } from "@heroui/react";
import { ArrowDown, ArrowUp, CaretDown, CaretRight, CircleNotch, Check, WarningCircle } from "@phosphor-icons/react";
import { Button, Kbd } from "@supernote/ui";
import type { EpicItem } from "@/lib/numerisk/api";
import { cellId, dismissError, draftOf, undoEdit, useEpicEdits, type CellState } from "@/lib/numerisk/epicEdits";
import { COLUMNS, toggleSort, type ColId, type Column, type Row, type TablePrefs } from "@/lib/numerisk/tableau";
import { EditNote } from "./EditNote";
import { EpicTickets, MailCount, TicketHits, ticketKeys } from "./EpicTickets";
import { EpicCell, FIELD_OF } from "./epicCells";
import { FieldEditor, TitleEditor, useSaveField, type Move } from "./epicEditors";

const HEAD = 34;
const ROW = 36;
const GROUP = 40;
const KEY_WIDTH = COLUMNS[0]!.width;
const PAGE = 12;

/** Place dans le tableau, retrouvée en revenant sur la page. */
const place = { top: 0, left: 0, row: "", col: "key" as ColId };

const frozen = (col: ColId) => col === "key" || col === "title";
const widthOf = (c: Column, narrow: boolean) => (c.id === "title" && narrow ? 260 : c.width);

function box(c: Column, narrow: boolean) {
  return {
    flex: `${c.id === "title" ? 1 : 0} 0 ${widthOf(c, narrow)}px`,
    ...(frozen(c.id) ? { position: "sticky" as const, left: c.id === "key" ? 0 : KEY_WIDTH, zIndex: 2 } : {}),
    ...(c.id === "title" ? { boxShadow: "inset -1px 0 0 var(--border-subtle)" } : {}),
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
  toggle: (epicKey: string) => void;
  done: (move: Move, refocus?: boolean) => void;
}

/** Mémorisée : au défilement, seules les lignes qui entrent se dessinent. */
const EpicRow = memo(function EpicRow({
  epic,
  columns,
  today,
  canEdit,
  narrow,
  chosen,
  here,
  editing,
  unfolded,
  mails,
  cells,
  act,
}: {
  epic: EpicItem;
  columns: readonly Column[];
  today: string;
  canEdit: boolean;
  narrow: boolean;
  chosen: boolean;
  /** Colonne de la case active, si elle est sur cette ligne. */
  here: ColId | null;
  editing: { col: ColId; seed?: string } | null;
  unfolded: boolean;
  mails: number | undefined;
  cells: ReadonlyMap<string, CellState>;
  act: RefObject<RowActs>;
}) {
  const ground = chosen ? "color-mix(in oklab, var(--accent) 9%, var(--surface-0))" : "var(--row-bg)";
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
        className={`relative flex min-w-0 items-center overflow-hidden border-b px-2 text-[13px] outline-none! focus-visible:z-[3] focus-visible:shadow-[inset_0_0_0_2px_var(--border-focus)]! ${field && canEdit ? "cursor-text" : c.id === "key" ? "cursor-pointer" : ""}`}
        style={{ ...box(c, narrow), background: ground, borderColor: "var(--border-subtle)", ...(cell?.state === "error" ? { boxShadow: "inset 0 0 0 1.5px var(--color-danger)" } : {}) }}
      >
        {c.id === "key" && (
          <Button
            variant="ghost"
            size="icon"
            excludeFromTabOrder
            aria-label={unfolded ? `Replier ${epic.key}` : `Déplier ${epic.key} : stories et tickets`}
            aria-expanded={unfolded}
            className="-ml-1.5 h-7 min-h-7 w-6 min-w-6 shrink-0"
            onClick={(e) => e.stopPropagation()}
            onPress={() => act.current.toggle(epic.key)}
          >
            {unfolded ? <CaretDown size={12} aria-hidden style={{ width: 12, height: 12 }} /> : <CaretRight size={12} aria-hidden style={{ width: 12, height: 12 }} />}
          </Button>
        )}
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
  /** Fiche ouverte à côté : epic ou ticket. */
  epicKey: string | null;
  ticketKey: string | null;
  open: ReadonlySet<string>;
  hits: ReadonlyMap<string, readonly { key: string; title: string }[]>;
  mails: ReadonlyMap<string, number>;
  empty: ReactNode;
  onOpen: (epicKey: string) => void;
  onOpenTicket: (epicKey: string, ticketKey: string) => void;
  onToggle: (epicKey: string) => void;
  onToggleGroup: (id: string) => void;
  onSearch: () => void;
  /** Epic en cours de modification : sa ligne doit rester, même sortie des filtres. */
  onEditing: (epicKey: string | null) => void;
}

/** Le tableau des epics, une seule case dans l'ordre de tabulation, flèches pour circuler. */
export function EpicGrid({ rows, columns, prefs, today, canEdit, epicKey, ticketKey, open, hits, mails, empty, onOpen, onOpenTicket, onToggle, onToggleGroup, onSearch, onEditing }: GridProps) {
  const client = useQueryClient();
  const { cells, last } = useEpicEdits();
  const scroller = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState({ row: place.row, col: place.col });
  const [editing, setEditing] = useState<{ row: string; col: ColId; seed?: string } | null>(null);
  const editedCell = useRef<HTMLElement | null>(null);
  const wantFocus = useRef(false);
  const narrow = Boolean(epicKey);

  const found = rows.findIndex((r) => r.id === active.row);
  /** Rang de la case active : si sa ligne sort, la main passe à celle qui prend sa place. */
  const lastAt = useRef(0);
  const near = Math.max(0, Math.min(rows.length - 1, lastAt.current));
  const at = found >= 0 ? found : rows[near]?.kind === "tickets" ? near - 1 : near;
  const current = rows[at];
  const col = columns.find((c) => c.id === active.col) ?? columns[0]!;
  const total = columns.reduce((sum, c) => sum + widthOf(c, narrow), 0);

  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    getItemKey: (i) => rows[i]!.id,
    estimateSize: (i) => (rows[i]!.kind === "epic" ? ROW : rows[i]!.kind === "tickets" ? 4 * ROW : GROUP),
    scrollMargin: HEAD,
    scrollPaddingStart: HEAD,
    initialOffset: place.top,
    overscan: 10,
    // La case active reste montée hors écran, sinon le focus se perdrait au défilement.
    rangeExtractor: (range) => [...new Set([...defaultRangeExtractor(range), at])].filter((i) => i < rows.length).sort((a, b) => a - b),
  });

  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollLeft = place.left;
  }, []);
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
  const wasOpen = useRef(narrow);
  useEffect(() => {
    // Fiche fermée au clavier : la main revient à la case quittée.
    if (current && wasOpen.current && !narrow && document.activeElement === document.body) cellOf(current.id, col.id)?.focus({ preventScroll: true });
    wasOpen.current = narrow;
  });

  const goTo = (row: Row | undefined, c: ColId) => {
    if (!row) return;
    Object.assign(place, { row: row.id, col: c });
    wantFocus.current = true;
    setActive({ row: row.id, col: c });
  };
  /** Vers le haut ou le bas ; un dépliage se traverse ticket par ticket. */
  const step = (from: number, by: number) => {
    let i = Math.max(0, Math.min(rows.length - 1, from + by));
    if (rows[i]?.kind === "tickets") {
      const lines = scroller.current?.querySelectorAll<HTMLElement>(`[data-tickets="${rows[i]!.id}"] button`);
      const line = by > 0 ? lines?.[0] : lines?.[lines.length - 1];
      if (line) {
        line.focus({ preventScroll: true });
        line.scrollIntoView({ block: "nearest" });
        return;
      }
      i += Math.sign(by);
    }
    if (by < 0 && from === 0) scroller.current?.querySelector<HTMLElement>(`[data-head="${col.id}"] button`)?.focus();
    else goTo(rows[i], col.id);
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
    const toggle = () => (epic ? onToggle(epic.key) : onToggleGroup(current.id));
    const moves: Record<string, () => void> = {
      ArrowDown: () => step(at, 1),
      ArrowUp: () => step(at, -1),
      ArrowLeft: () => goTo(current, across(col.id, -1)),
      ArrowRight: () => goTo(current, across(col.id, 1)),
      Home: () => goTo(current, columns[0]!.id),
      End: () => goTo(current, columns.at(-1)!.id),
      PageDown: () => step(at, PAGE),
      PageUp: () => step(at, -Math.min(PAGE, at)),
      "/": onSearch,
    };
    const act = () => {
      if (!epic) toggle();
      else if (col.id === "key") onOpen(epic.key);
      else if (col.id === "driveUrl" && epic.driveUrl) window.open(epic.driveUrl, "_blank", "noopener");
      else edit(epic, col.id);
    };
    if (moves[e.key]) moves[e.key]!();
    else if (e.repeat && (e.key === "Enter" || e.key === "F2" || e.key.length === 1)) {
      // Une touche tenue déplace, elle n'ouvre ni ne valide rien.
    } else if (e.key === "Enter" || e.key === "F2") act();
    else if (e.key === " " && (!epic || col.id === "key")) toggle();
    else if (e.key.length === 1 && e.key !== "?" && e.key !== " " && epic && FIELD_OF[col.id] && col.id !== "targetEnd") edit(epic, col.id, e.key);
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

  const tickets = (row: Extract<Row, { kind: "tickets" }>, index: number) => {
    const leave = ticketKeys((by) => goTo(rows[index + by] ?? rows[index - 1], "key"));
    const { key } = row.epic;
    return (
      <div role="gridcell" aria-readonly aria-colspan={columns.length} data-tickets={row.id} onKeyDown={leave} className="sticky left-0 border-b pr-3" style={{ width: "min(100%, var(--grid-view))", paddingLeft: KEY_WIDTH - 8, borderColor: "var(--border-subtle)", background: "var(--surface-1)" }}>
        {open.has(key) ? (
          <EpicTickets epicKey={key} selected={ticketKey} mails={mails} onOpen={(t) => onOpenTicket(key, t)} onOpenEpic={() => onOpen(key)} />
        ) : (
          <TicketHits hits={hits.get(key) ?? []} selected={ticketKey} onOpen={(t) => onOpenTicket(key, t)} />
        )}
      </div>
    );
  };

  const group = (row: Extract<Row, { kind: "pole" | "theme" }>) => (
    <div
      role="gridcell"
      aria-readonly
      aria-colspan={columns.length}
      aria-expanded={!row.closed}
      data-cell={`${row.id}|${col.id}`}
      tabIndex={current?.id === row.id ? 0 : -1}
      onFocus={() => setActive({ row: row.id, col: col.id })}
      onClick={() => onToggleGroup(row.id)}
      className="sticky left-0 flex h-full cursor-pointer items-center gap-2 border-b px-2 outline-none! focus-visible:shadow-[inset_0_0_0_2px_var(--border-focus)]"
      style={{ width: "min(100%, var(--grid-view))", paddingLeft: row.kind === "theme" ? 20 : 8, borderColor: "var(--border-subtle)", background: row.kind === "pole" ? "var(--surface-2)" : "var(--surface-1)" }}
    >
      {row.closed ? <CaretRight size={12} aria-hidden /> : <CaretDown size={12} aria-hidden />}
      <span className={row.kind === "pole" ? "text-[14px] font-semibold" : "text-[13px] font-medium"}>{row.label}</span>
      <span className="text-[12px] tabular-nums" style={{ color: "var(--text-muted)" }}>{row.count} epic{row.count > 1 ? "s" : ""}</span>
    </div>
  );

  const act = useRef<RowActs>(null!);
  act.current = {
    focus: (row, c) => {
      Object.assign(place, { row, col: c });
      setActive({ row, col: c });
    },
    click: (epic, c) => (c === "key" ? onOpen(epic.key) : edit(epic, c)),
    toggle: onToggle,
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
        style={{ scrollPaddingTop: HEAD, scrollPaddingLeft: KEY_WIDTH + widthOf(COLUMNS[1]!, narrow), "--grid-view": "100cqw" } as React.CSSProperties}
      >
        <div style={{ minWidth: total }}>
          <div role="row" className="sticky top-0 z-[5] flex border-b" style={{ height: HEAD, background: "var(--surface-1)", borderColor: "var(--border)" }}>
            {columns.map((c) => {
              const sorted = prefs.sortBy === c.id;
              return (
                <div key={c.id} role="columnheader" data-head={c.id} aria-sort={sorted ? (prefs.sortDown ? "descending" : "ascending") : "none"} className="flex items-center" style={{ ...box(c, narrow), background: "var(--surface-1)" }} onKeyDown={(e) => onHeadKey(e, c.id)}>
                  <Button variant="ghost" excludeFromTabOrder className="h-full min-h-0 w-full justify-start gap-1 rounded-none px-2 text-[12px] font-medium" style={{ color: sorted ? "var(--text-primary)" : "var(--text-muted)" }} onPress={() => toggleSort(c.id)}>
                    {c.label}
                    {sorted && (prefs.sortDown ? <ArrowDown size={11} aria-hidden style={{ width: 11, height: 11 }} /> : <ArrowUp size={11} aria-hidden style={{ width: 11, height: 11 }} />)}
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
                  aria-selected={row.kind === "epic" ? row.epic.key === epicKey : undefined}
                  data-index={item.index}
                  ref={row.kind === "tickets" ? virtual.measureElement : undefined}
                  className={`absolute left-0 top-0 w-full ${row.kind === "epic" ? "flex [--row-bg:var(--surface-0)] hover:[--row-bg:var(--surface-1)]" : ""}`}
                  style={{ transform: `translateY(${item.start - HEAD}px)`, height: row.kind === "tickets" ? undefined : row.kind === "epic" ? ROW : GROUP }}
                >
                  {row.kind === "epic" ? (
                    <EpicRow
                      epic={row.epic}
                      columns={columns}
                      today={today}
                      canEdit={canEdit}
                      narrow={narrow}
                      chosen={row.epic.key === epicKey}
                      here={current?.id === row.id ? col.id : null}
                      editing={editing?.row === row.id ? editing : null}
                      unfolded={open.has(row.id)}
                      mails={mails.get(row.id)}
                      cells={cells}
                      act={act}
                    />
                  ) : row.kind === "tickets" ? tickets(row, item.index) : group(row)}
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
          className="w-64 rounded-[var(--radius-lg)] border p-1.5 [border-color:var(--border)] [box-shadow:var(--shadow-lg)]"
          style={{ background: "var(--surface-0)" }}
        >
          <Popover.Dialog aria-label={`${edited.epic.key} · ${columns.find((c) => c.id === editing.col)?.label}`} className="outline-none">
            <FieldEditor epic={edited.epic} field={FIELD_OF[editing.col]!} seed={editing.seed} onDone={done} onCancel={() => done(0)} />
          </Popover.Dialog>
        </Popover.Content>
      )}
      <div className="flex min-h-8 shrink-0 items-center gap-4 border-t px-3 text-[12px]" style={{ borderColor: "var(--border-subtle)", color: "var(--text-muted)" }}>
        <span className="shrink-0 font-medium" style={{ color: "var(--text-secondary)" }}>{current?.kind === "epic" ? `${current.epic.key} · ${col.label}` : (current?.kind === "pole" || current?.kind === "theme") && current.label}</span>
        <EditNote canEdit={canEdit} keys />
        <span className="ml-auto flex shrink-0 items-center gap-1.5 max-lg:hidden">
          <Kbd>↵</Kbd> {col.id === "key" ? "ouvrir" : canEdit && FIELD_OF[col.id] ? "modifier" : "lecture seule"}
          {col.id === "key" && <><Kbd>Espace</Kbd> déplier</>}
          <Kbd>/</Kbd> chercher
        </span>
      </div>
    </div>
  );
}
