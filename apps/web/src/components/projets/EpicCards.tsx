"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowLeft, CaretDown, CaretRight, CaretUp, CircleNotch, PencilSimple } from "@phosphor-icons/react";
import { Button } from "@supernote/ui";
import { MobileSheet } from "@/components/shell/mobile/MobileSheet";
import type { EpicField, EpicItem } from "@/lib/numerisk/api";
import { FIELD_LABEL, cellId, dismissError, draftOf, useEpicEdits } from "@/lib/numerisk/epicEdits";
import { formatDateFull } from "@/lib/dateFormat";
import { isLate, type ColId, type Column, type Row } from "@/lib/numerisk/tableau";
import { EditNote } from "./EditNote";
import { EpicTickets, MailCount, TicketHits } from "./EpicTickets";
import { BLUE, EpicCell, FIELD_OF, Owners, PriorityTag, StatusTag, TargetEnd, UrgencyTag } from "./epicCells";
import { FieldEditor } from "./epicEditors";

/** Place dans la liste, retrouvée en revenant sur la page. */
let top = 0;

const Caret = ({ closed }: { closed: boolean }) => (closed ? <CaretRight size={14} aria-hidden /> : <CaretDown size={14} aria-hidden />);

function Card({ epic, shows, today, mails, unfolded, canEdit, onOpen, onToggle, onEdit }: { epic: EpicItem; shows: (id: ColId) => boolean; today: string; mails: number | undefined; unfolded: boolean; canEdit: boolean; onOpen: () => void; onToggle: () => void; onEdit: () => void }) {
  const { cells } = useEpicEdits();
  const states = Object.values(FIELD_OF).map((f) => cells.get(cellId(epic.key, f)));
  const failed = states.find((c) => c?.state === "error");
  const facts: ReactNode[] = [
    shows("stories") && epic.stories && `${epic.stories.done} / ${epic.stories.total} stories`,
    shows("startDate") && epic.startDate && `Début ${formatDateFull(epic.startDate, "DD/MM/YYYY")}`,
    shows("lastActivity") && epic.lastActivity && `MAJ ${formatDateFull(epic.lastActivity, "DD/MM/YYYY")}`,
  ].filter(Boolean);
  return (
    <div className="border-b" style={{ borderColor: "var(--border-subtle)" }}>
      <div className="flex items-start">
        <Button variant="ghost" className="h-auto min-h-11 min-w-0 flex-1 flex-col items-start justify-start gap-1.5 whitespace-normal rounded-none py-3 pl-3 pr-1 text-left font-normal" onPress={onOpen}>
          <span className="flex w-full items-center gap-2">
            <span className="font-mono text-[12px] font-medium tabular-nums" style={{ color: BLUE }}>{epic.key}</span>
            <MailCount n={mails} />
            {states.some((c) => c?.state === "saving") && <CircleNotch size={13} aria-label="Enregistrement" className="animate-spin" style={{ width: 13, height: 13 }} />}
          </span>
          {shows("title") && <span className="line-clamp-3 text-[15px] font-medium leading-snug" style={{ color: "var(--text-primary)" }}>{epic.title}</span>}
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
            {shows("status") && <StatusTag status={epic.status} />}
            {shows("urgency") && epic.urgency === "URGENT" && <UrgencyTag urgency={epic.urgency} />}
            {shows("priority") && epic.priority && epic.priority !== "NORMALE" && <PriorityTag priority={epic.priority} />}
          </span>
          <span className="flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[13px]" style={{ color: "var(--text-secondary)" }}>
            {shows("owners") && epic.owners.length > 0 && <Owners names={epic.owners} />}
            {shows("targetEnd") && epic.targetEnd && <span className="inline-flex gap-1">{!isLate(epic, today) && "Fin "}<TargetEnd epic={epic} today={today} /></span>}
            {facts.map((f, i) => <span key={i} className="whitespace-nowrap tabular-nums">{f}</span>)}
          </span>
        </Button>
        <span className="flex shrink-0 flex-col pr-1 pt-1.5">
          <Button variant="ghost" size="icon" aria-expanded={unfolded} aria-label={unfolded ? `Replier ${epic.key}` : `Déplier ${epic.key} : stories et tickets`} className="h-11 w-11" onPress={onToggle}>
            {unfolded ? <CaretUp size={16} aria-hidden /> : <CaretDown size={16} aria-hidden />}
          </Button>
          {canEdit && (
            <Button variant="ghost" size="icon" aria-label={`Modifier ${epic.key}`} className="h-11 w-11" onPress={onEdit}>
              <PencilSimple size={16} aria-hidden />
            </Button>
          )}
        </span>
      </div>
      {shows("driveUrl") && epic.driveUrl && (
        <a href={epic.driveUrl} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center px-3 text-[13px]" style={{ color: BLUE }}>Dossier Drive ↗</a>
      )}
      {failed && <p role="alert" className="px-3 pb-2 text-[13px]" style={{ color: "var(--color-danger)" }}>{failed.message}</p>}
    </div>
  );
}

/** Les champs modifiables d'un epic, un par ligne ; chacun s'ouvre à la place de la liste. */
function EditSheet({ epic, columns, today, onClose }: { epic: EpicItem; columns: readonly Column[]; today: string; onClose: () => void }) {
  const { cells, last } = useEpicEdits();
  const [field, setField] = useState<EpicField | null>(null);
  // Titre refusé : le champ se rouvre avec le texte tapé.
  useEffect(() => {
    if (last?.error && draftOf(epic)?.clash) setField((f) => f ?? "title");
  }, [last, epic.title]);
  const editable = columns.flatMap((c) => (FIELD_OF[c.id] ? [{ col: c.id, field: FIELD_OF[c.id]! }] : []));
  return (
    <MobileSheet isOpen onClose={onClose} title={field ? `${epic.key} · ${FIELD_LABEL[field]}` : `Modifier ${epic.key}`} size={field === "ownerIds" ? "lg" : "md"}>
      {field ? (
        <div className="flex flex-col gap-2">
          <Button variant="ghost" className="-ml-2 h-11 min-h-11 gap-1.5 self-start px-2 text-[14px]" onPress={() => setField(null)}>
            <ArrowLeft size={15} aria-hidden /> Tous les champs
          </Button>
          <FieldEditor epic={epic} field={field} onDone={() => setField(null)} onCancel={() => setField(null)} />
        </div>
      ) : (
        <div className="-mx-2 flex flex-col">
          {editable.map(({ col, field: f }) => {
            const cell = cells.get(cellId(epic.key, f));
            return (
              <div key={f} className="border-b" style={{ borderColor: "var(--border-subtle)" }}>
                <Button
                  variant="ghost"
                  isDisabled={cell?.state === "saving"}
                  className="h-auto min-h-12 w-full justify-start gap-3 whitespace-normal rounded-none px-2 py-2 text-left text-[15px] font-normal"
                  onPress={() => {
                    dismissError(epic.key, f);
                    setField(f);
                  }}
                >
                  <span className="w-24 shrink-0 text-[13px]" style={{ color: "var(--text-muted)" }}>{FIELD_LABEL[f]}</span>
                  <span className="flex min-w-0 flex-1" style={{ color: "var(--text-primary)" }}><EpicCell epic={epic} col={col} today={today} /></span>
                  {cell?.state === "saving" && <CircleNotch size={14} aria-label="Enregistrement" className="animate-spin" style={{ width: 14, height: 14 }} />}
                </Button>
                {cell?.state === "error" && <p role="alert" className="px-2 pb-2 text-[13px]" style={{ color: "var(--color-danger)" }}>{cell.message}</p>}
              </div>
            );
          })}
          <div className="px-2 pt-3 text-[13px] empty:hidden" style={{ color: "var(--text-secondary)" }}><EditNote canEdit /></div>
        </div>
      )}
    </MobileSheet>
  );
}

/** Le tableau sur téléphone : une fiche courte par epic, sans défilement horizontal. */
export function EpicCards({
  rows,
  epics,
  columns,
  today,
  canEdit,
  ticketKey,
  open,
  hits,
  mails,
  empty,
  onOpen,
  onOpenTicket,
  onToggle,
  onToggleGroup,
  onEditing,
}: {
  rows: readonly Row[];
  /** Tous, même hors filtre : la feuille ouverte suit le sien. */
  epics: readonly EpicItem[];
  columns: readonly Column[];
  today: string;
  canEdit: boolean;
  ticketKey: string | null;
  open: ReadonlySet<string>;
  hits: ReadonlyMap<string, readonly { key: string; title: string }[]>;
  mails: ReadonlyMap<string, number>;
  empty: ReactNode;
  onOpen: (epicKey: string) => void;
  onOpenTicket: (epicKey: string, ticketKey: string) => void;
  onToggle: (epicKey: string) => void;
  onToggleGroup: (id: string) => void;
  onEditing: (epicKey: string | null) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<string | null>(null);
  useEffect(() => onEditing(editing), [editing, onEditing]);
  const shows = (id: ColId) => columns.some((c) => c.id === id);
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    getItemKey: (i) => rows[i]!.id,
    estimateSize: (i) => (rows[i]!.kind === "epic" ? 128 : rows[i]!.kind === "tickets" ? 180 : 44),
    initialOffset: top,
    overscan: 6,
    paddingEnd: 140,
  });
  const edited = editing && epics.find((e) => e.key === editing);
  return (
    <>
      <div ref={scroller} role="list" aria-label="Epics" className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden" onScroll={(e) => (top = e.currentTarget.scrollTop)}>
        {!rows.length && empty}
        <div className="relative w-full" style={{ height: virtual.getTotalSize() }}>
          {virtual.getVirtualItems().map((item) => {
            const row = rows[item.index]!;
            return (
              <div key={item.key} role="listitem" data-index={item.index} ref={virtual.measureElement} className="absolute left-0 top-0 w-full" style={{ transform: `translateY(${item.start}px)` }}>
                {row.kind === "epic" ? (
                  <Card
                    epic={row.epic}
                    shows={shows}
                    today={today}
                    mails={mails.get(row.epic.key)}
                    unfolded={open.has(row.epic.key)}
                    canEdit={canEdit}
                    onOpen={() => onOpen(row.epic.key)}
                    onToggle={() => onToggle(row.epic.key)}
                    onEdit={() => setEditing(row.epic.key)}
                  />
                ) : row.kind === "tickets" ? (
                  <div className="border-b px-1" style={{ borderColor: "var(--border-subtle)", background: "var(--surface-1)" }}>
                    {open.has(row.epic.key) ? (
                      <EpicTickets epicKey={row.epic.key} selected={ticketKey} mails={mails} onOpen={(t) => onOpenTicket(row.epic.key, t)} onOpenEpic={() => onOpen(row.epic.key)} />
                    ) : (
                      <TicketHits hits={hits.get(row.epic.key) ?? []} selected={ticketKey} onOpen={(t) => onOpenTicket(row.epic.key, t)} />
                    )}
                  </div>
                ) : (
                  <Button variant="ghost" aria-expanded={!row.closed} className="h-11 min-h-11 w-full justify-start gap-2 rounded-none px-3 text-left text-[14px]" style={{ paddingLeft: row.kind === "theme" ? 20 : 12 }} onPress={() => onToggleGroup(row.id)}>
                    <Caret closed={row.closed} />
                    <span className="truncate" style={{ color: "var(--text-primary)" }}>{row.label}</span>
                    <span className="shrink-0 text-[12.5px] font-normal tabular-nums" style={{ color: "var(--text-muted)" }}>{row.count}</span>
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      </div>
      {edited && <EditSheet epic={edited} columns={columns} today={today} onClose={() => setEditing(null)} />}
    </>
  );
}
