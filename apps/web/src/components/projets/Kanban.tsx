"use client";

import { useMemo, useState, type ReactNode } from "react";
import { DndContext, DragOverlay, MouseSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors } from "@dnd-kit/core";
import { CalendarBlank, DotsThree, Lock, Rows, User, UsersThree } from "@phosphor-icons/react";
import { Link } from "react-router-dom";
import { Button, DropdownMenu } from "@supernote/ui";
import { formatDateFull } from "@/lib/dateFormat";
import { useCardMoves } from "@/lib/numerisk/actions";
import { PRIORITIES, type Column, type Person, type TicketItem } from "@/lib/numerisk/api";
import { useNumerisk } from "@/lib/numerisk/session";
import { MailConfirm } from "./MailConfirm";
import { isoDay } from "./bits";
import { OVER } from "./chrome";
import { CategoryMark, Initials, PoleTags, PriorityIcon, PriorityTag, SignalIcon } from "./epicCells";

const DONE = "TERMINE";
const ORDER = ["A_FAIRE", "EN_COURS", DONE];
const RED = "var(--color-danger)";
const small = { width: 14, height: 14, flexShrink: 0 };

/** Colonnes de plusieurs workflows, une par nom, chacune avec l'icône qu'elle porte dans le sien. */
function merged(tickets: readonly TicketItem[]) {
  const byName = new Map<string, { column: Column; workflow: Column[] }>();
  for (const t of tickets) for (const column of t.columns) if (!byName.has(column.name)) byName.set(column.name, { column, workflow: t.columns });
  return [...byName.values()].sort((a, b) => ORDER.indexOf(a.column.category) - ORDER.indexOf(b.column.category) || a.column.position - b.column.position);
}

const number = (t: TicketItem) => Number(t.key.split("-").at(-1));
const byRank = (a: TicketItem, b: TicketItem) => a.rank - b.rank || number(a) - number(b);
const byDue = (a: TicketItem, b: TicketItem) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999") || byRank(a, b);

function Face({ t, title, category, assignee }: { t: TicketItem; title: ReactNode; category: string; assignee?: ReactNode }) {
  const late = category !== DONE && Boolean(t.dueDate) && t.dueDate < isoDay(new Date());
  const blocked = category !== DONE && t.blockedBy.length > 0;
  return (
    <>
      {title}
      {t.epicTitle && <div className="mt-0.5 truncate text-xs" style={{ color: "var(--text-secondary)" }}>{t.epicTitle}</div>}
      {(t.parent || t.progress || t.poles.length > 0 || blocked) && (
        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs" style={{ color: "var(--text-secondary)" }}>
          {t.parent && <span title={t.parent.story ? "Story" : "Sous-ticket de"} className="max-w-full truncate">↳ {t.parent.story ? t.parent.title : t.parent.key}</span>}
          {t.progress && (
            <span title="Sous-tickets terminés" className="inline-flex items-center gap-1 tabular-nums">
              <Rows size={12} aria-hidden style={{ width: 12, height: 12 }} />
              {t.progress.done}/{t.progress.total}
            </span>
          )}
          <PoleTags codes={t.poles} />
          {blocked && (
            <span title={t.blockedBy.some(Boolean) ? `Bloqué par ${t.blockedBy.join(", ")}` : undefined} className="inline-flex items-center gap-1 font-semibold" style={{ color: RED }}>
              <SignalIcon signal="BLOQUE_RETARD" />
              Bloqué
            </span>
          )}
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs" style={{ color: "var(--text-secondary)" }}>
        <span className="tabular-nums">{t.key}</span>
        {t.visibility === "EQUIPE" && <span title={`Visible du pôle ${t.poleName}`}><UsersThree size={14} style={small} aria-hidden /><span className="sr-only">Visible du pôle</span></span>}
        {t.visibility === "PRIVE" && <span title="Visible de moi uniquement"><Lock size={14} style={small} aria-hidden /><span className="sr-only">Privé</span></span>}
        {t.priority && t.priority !== "NORMALE" && <PriorityTag priority={t.priority} />}
        {t.dueDate && (
          <span title="Échéance" className={`inline-flex items-center gap-1 whitespace-nowrap tabular-nums ${late ? "font-semibold" : ""}`} style={late ? { color: RED } : undefined}>
            {late ? <SignalIcon signal="TICKET_EN_RETARD" /> : <CalendarBlank size={14} style={small} aria-hidden />}
            {formatDateFull(t.dueDate, "DD/MM/YYYY")}
            {late && " en retard"}
          </span>
        )}
        {assignee && <span className="ml-auto">{assignee}</span>}
      </div>
    </>
  );
}

const TITLE = "line-clamp-3 font-medium [overflow-wrap:anywhere]";
const CARD = "relative border p-2.5 text-[13px]";

function Assignee({ t, people, onAssign }: { t: TicketItem; people: readonly Person[]; onAssign: (id: string | null) => void }) {
  const face = t.assignee ? <Initials name={t.assignee} /> : (
    <span className="flex h-[22px] w-[22px] items-center justify-center rounded-full ring-1" style={{ background: "var(--surface-1)", color: "var(--text-muted)", "--tw-ring-color": "var(--border)" } as React.CSSProperties}><User size={13} aria-hidden style={{ width: 13, height: 13 }} /></span>
  );
  if (!people.length) return <span title={t.assignee || "Non assigné"}>{face}<span className="sr-only">{t.assignee || "Non assigné"}</span></span>;
  return (
    <DropdownMenu
      className="projets-root max-h-[50vh] overflow-y-auto"
      trigger={<Button variant="ghost" size="icon" aria-label={`Assigné : ${t.assignee || "personne"}. Modifier`} className="sn-hit h-[22px] min-h-[22px] w-[22px] min-w-[22px] rounded-full p-0 max-md:h-8 max-md:min-h-8 max-md:w-8 max-md:min-w-8">{face}</Button>}
      items={[
        { key: "personne", label: "Non assigné", isDisabled: !t.assignee, onPress: () => onAssign(null) },
        ...people.map((p) => ({ key: p.id, label: p.name, startContent: <Initials name={p.name} />, isDisabled: p.name === t.assignee, onPress: () => onAssign(p.id) })),
      ]}
    />
  );
}

function Card({
  t,
  href,
  workflow,
  current,
  people,
  canEdit,
  moves,
}: {
  t: TicketItem;
  href: string;
  workflow: readonly Column[];
  current: string;
  /** Absent : la carte ne montre pas de responsable. */
  people?: readonly Person[];
  canEdit: boolean;
  moves: ReturnType<typeof useCardMoves>;
}) {
  const asked = moves.asked === t.id;
  const drag = useDraggable({ id: t.id, disabled: !canEdit || asked });
  const category = workflow.find((c) => c.id === current)?.category ?? t.category;
  return (
    <li
      ref={drag.setNodeRef}
      onMouseDown={drag.listeners?.["onMouseDown"] as React.MouseEventHandler | undefined}
      onTouchStart={drag.listeners?.["onTouchStart"] as React.TouchEventHandler | undefined}
      data-card={t.key}
      className={`${CARD} group ${canEdit ? "cursor-grab" : ""} ${drag.isDragging ? "border-dashed opacity-40" : ""}`}
      style={{ background: "var(--surface-0)", borderColor: drag.isDragging ? "var(--text-muted)" : "var(--border)" }}
    >
      {canEdit && (
        <DropdownMenu
          className="projets-root max-h-[60vh] overflow-y-auto"
          trigger={
            <Button variant="ghost" size="icon" aria-label={`Actions du ticket ${t.key}`} className="absolute right-1 top-1 h-6 min-h-6 w-6 min-w-6 opacity-0 focus-visible:opacity-100 aria-expanded:opacity-100 group-hover:opacity-100 max-md:h-8 max-md:min-h-8 max-md:w-8 max-md:min-w-8 max-md:opacity-100">
              <DotsThree size={18} weight="bold" aria-hidden style={{ width: 18, height: 18 }} />
            </Button>
          }
          sections={[
            { key: "colonne", items: workflow.map((c) => ({ key: c.id, label: `Déplacer vers « ${c.name} »`, startContent: <CategoryMark category={c.category} column={c.id} workflow={workflow} />, isDisabled: c.id === current, onPress: () => moves.move(t, c) })) },
            { key: "priorite", items: PRIORITIES.map((p) => ({ key: p.key, label: `Priorité ${p.label.toLowerCase()}`, startContent: <PriorityIcon priority={p.key} />, isDisabled: p.key === t.priority, onPress: () => moves.patch(t, { priority: p.key }) })) },
          ]}
        />
      )}
      <Face
        t={t}
        category={category}
        title={<Link to={href} state={OVER} draggable={false} title={t.title} className={`${TITLE} pr-6 hover:text-[var(--projets-lien)] hover:underline max-md:min-h-8`}>{t.title}</Link>}
        assignee={people && <Assignee t={t} people={canEdit ? people : []} onAssign={(assigneeId) => moves.patch(t, { assigneeId })} />}
      />
      {asked && moves.asking && <div className="mt-2 border-t pt-2" style={{ borderColor: "var(--border)" }} onMouseDown={(e) => e.stopPropagation()} onTouchStart={(e) => e.stopPropagation()}><MailConfirm {...moves.asking} /></div>}
      {moves.failed?.id === t.id && <p role="alert" className="mt-1 text-xs" style={{ color: RED }}>{moves.failed.text}</p>}
    </li>
  );
}

function Lane({ id, title, icon, count, narrow, children }: { id: string; title: string; icon: ReactNode; count: number; narrow: boolean; children: ReactNode }) {
  const drop = useDroppable({ id });
  return (
    <section ref={drop.setNodeRef} aria-label={title} data-lane={title} className={`flex flex-col gap-2 border-r px-3 py-2.5 last:border-r-0 ${narrow ? "w-[176px] shrink-0" : "min-w-[13.5rem] flex-1"}`} style={{ borderColor: "var(--border)", background: drop.isOver ? "var(--accent-subtle)" : undefined }}>
      <h3 className="flex items-center gap-2 whitespace-nowrap text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--text-secondary)" }}>
        {icon}
        <span className="flex min-w-0 gap-1">
          <span className="truncate" title={title}>{title}</span>
          <span>· {count}</span>
        </span>
      </h3>
      <ul className="grid min-h-24 grid-cols-1 content-start gap-2">{children}</ul>
    </section>
  );
}

/** Kanban de /admin/projets. Sans `columns`, les tickets viennent de plusieurs workflows (Mes tickets). */
export function Kanban({
  tickets,
  columns,
  people,
  hrefOf,
  aligned = false,
}: {
  tickets: readonly TicketItem[];
  columns?: readonly Column[];
  people?: readonly Person[];
  hrefOf: (t: TicketItem) => string;
  /** Kanbans empilés : une colonne vide garde sa largeur pour rester sous celle du dessus. */
  aligned?: boolean;
}) {
  const { status } = useNumerisk();
  const moves = useCardMoves(tickets);
  const [dragged, setDragged] = useState<TicketItem | null>(null);
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }));
  const lanes = useMemo(() => (columns ? columns.map((column) => ({ column, workflow: columns })) : merged(tickets)), [columns, tickets]);
  const workflowOf = (t: TicketItem) => columns ?? t.columns;
  const laneOf = (t: TicketItem) => {
    const id = moves.columnOf(t);
    return workflowOf(t).find((c) => c.id === id)?.name ?? t.column;
  };
  return (
    <DndContext
      sensors={sensors}
      onDragStart={({ active }) => setDragged(tickets.find((t) => t.id === active.id) ?? null)}
      onDragCancel={() => setDragged(null)}
      onDragEnd={({ over }) => {
        setDragged(null);
        const lane = lanes.find((l) => l.column.id === over?.id);
        if (!dragged || !lane) return;
        const own = workflowOf(dragged);
        // Colonne qu'il n'a pas dans son workflow : la première de même état.
        const target = own.find((c) => c.name === lane.column.name) ?? own.find((c) => c.category === lane.column.category);
        if (target) moves.move(dragged, target);
      }}
    >
      <div className="flex overflow-x-auto border" style={{ borderColor: "var(--border)", background: "var(--surface-1)" }}>
        {lanes.map(({ column, workflow }) => {
          const own = tickets.filter((t) => laneOf(t) === column.name).sort(columns ? byRank : byDue);
          return (
            <Lane key={column.id} id={column.id} title={column.name} icon={<CategoryMark category={column.category} column={column.id} workflow={workflow} />} count={own.length} narrow={!own.length && tickets.length > 0 && !aligned}>
              {own.map((t) => (
                <Card key={t.id} t={t} href={hrefOf(t)} workflow={workflowOf(t)} current={moves.columnOf(t)} people={people} canEdit={status === "connected"} moves={moves} />
              ))}
              {!own.length && tickets.length > 0 && <li className="text-[13px]" style={{ color: "var(--text-muted)" }}>Aucun ticket</li>}
            </Lane>
          );
        })}
      </div>
      <DragOverlay>
        {dragged && (
          <div className={`projets-root ${CARD} rotate-2 shadow-lg motion-reduce:rotate-0`} style={{ background: "var(--surface-0)", borderColor: "var(--accent)" }}>
            <Face t={dragged} category={dragged.category} title={<span className={TITLE}>{dragged.title}</span>} />
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}
