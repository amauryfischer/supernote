"use client";

import type { CSSProperties, ReactNode } from "react";
import {
  Alarm, CaretDoubleUp, CaretDown, CaretUp, CheckCircle, Circle, ClipboardText, DotsThreeCircle, Equals, FolderOpen, Lightning, Moon, PauseCircle, PlayCircle, Prohibit, XCircle, type Icon,
} from "@phosphor-icons/react";
import { formatDateFull } from "@/lib/dateFormat";
import { EPIC_STATUS, PRIORITIES, epicUrl, priorityLabel, type Column, type EpicField, type EpicItem } from "@/lib/numerisk/api";
import { SIGNALS, STATUSES, URGENCIES, isLate, type ColId, type LegendKey, type Signal } from "@/lib/numerisk/tableau";
import { dayIn } from "./bits";
import type { PickItem } from "./epicEditors";

/** Mêmes teintes que Numérisk, assombries comme là-bas pour rester lisibles en petit. */
const ink = (token: string) => `color-mix(in oklab, var(${token}) 62%, var(--text-primary))`;
export const BLUE = `var(--projets-lien, ${ink("--info")})`;
const GREEN = ink("--color-success");
const RED = "var(--color-danger)";
const MUTED = "var(--text-muted)";

const STATUS_MARK: Record<string, { icon: Icon; tone: string }> = {
  A_LANCER: { icon: Circle, tone: MUTED },
  EN_COURS: { icon: PlayCircle, tone: BLUE },
  EN_PAUSE: { icon: PauseCircle, tone: "var(--text-secondary)" },
  TERMINE: { icon: CheckCircle, tone: GREEN },
  ABANDONNE: { icon: XCircle, tone: MUTED },
};
const PRIORITY_MARK: Record<string, { icon: Icon; tone: string }> = {
  CRITIQUE: { icon: CaretDoubleUp, tone: RED },
  HAUTE: { icon: CaretUp, tone: "var(--text-primary)" },
  NORMALE: { icon: Equals, tone: MUTED },
  BASSE: { icon: CaretDown, tone: BLUE },
};

function Mark({ of }: { of: { icon: Icon; tone: string } | undefined }) {
  if (!of) return null;
  const style: CSSProperties = { width: 14, height: 14, flexShrink: 0, color: of.tone };
  return <of.icon size={14} weight="bold" aria-hidden style={style} />;
}

/** État d'un ticket par la catégorie de sa colonne ; la seconde colonne « en cours » a son icône, comme dans Numérisk. */
export function CategoryMark({ category, column, workflow = [] }: { category: string; column?: string; workflow?: readonly Column[] }) {
  if (category === "TERMINE") return <Mark of={STATUS_MARK["TERMINE"]} />;
  if (category !== "EN_COURS") return <Mark of={STATUS_MARK["A_LANCER"]} />;
  const first = workflow.find((c) => c.category === "EN_COURS");
  return <Mark of={first && column && first.id !== column ? { icon: DotsThreeCircle, tone: BLUE } : STATUS_MARK["EN_COURS"]} />;
}
export const CATEGORY_NAMES: Record<string, string> = { A_FAIRE: "À faire", EN_COURS: "En cours", TERMINE: "Terminé" };
export const PriorityIcon = ({ priority }: { priority: string }) => <Mark of={PRIORITY_MARK[priority]} />;

const SIGNAL_ICON: Record<Signal, Icon> = { FIN_DEPASSEE: Alarm, TICKET_EN_RETARD: Alarm, SILENCE: Moon, SANS_ACTION: ClipboardText, BLOQUE_RETARD: Prohibit };
export const SignalIcon = ({ signal, tone = "currentColor" }: { signal: Signal; tone?: string }) => <Mark of={{ icon: SIGNAL_ICON[signal], tone }} />;
export const LEGEND_ICON: Record<LegendKey, ReactNode> = {
  ouverts: <Mark of={{ icon: FolderOpen, tone: "var(--text-secondary)" }} />,
  "en-cours": <Mark of={STATUS_MARK["EN_COURS"]} />,
  urgents: <Lightning size={14} weight="fill" aria-hidden style={{ width: 14, height: 14, flexShrink: 0, color: "var(--text-primary)" }} />,
  critiques: <Mark of={PRIORITY_MARK["CRITIQUE"]} />,
  "sans-action": <SignalIcon signal="SANS_ACTION" tone="var(--text-primary)" />,
  retard: <SignalIcon signal="TICKET_EN_RETARD" tone={RED} />,
};

const Bolt = () => <Lightning size={14} weight="fill" aria-hidden style={{ width: 14, height: 14, flexShrink: 0 }} />;

const Tag = ({ icon, children }: { icon: ReactNode; children: ReactNode }) => (
  <span className="inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-[5px] px-1.5 text-[12.5px]" style={{ background: "var(--surface-2)", color: "var(--text-primary)" }}>
    {icon}
    {children}
  </span>
);

export const Dash = () => <span style={{ color: MUTED }}>—</span>;
const Plain = ({ children }: { children: ReactNode }) => <span style={{ color: "var(--text-secondary)" }}>{children}</span>;

const STATUS_NAMES = new Map(EPIC_STATUS.map((s) => [s.key, s.label]));

export function StatusTag({ status }: { status: string }) {
  return status ? <Tag icon={<Mark of={STATUS_MARK[status]} />}>{STATUS_NAMES.get(status) ?? status}</Tag> : <Dash />;
}

export function UrgencyTag({ urgency }: { urgency: string | undefined }) {
  if (urgency === "URGENT") return <Tag icon={<Bolt />}>Urgent</Tag>;
  return urgency ? <Plain>{urgency === "NON_URGENT" ? "Non urgent" : urgency}</Plain> : <Dash />;
}

export function PriorityTag({ priority }: { priority: string }) {
  if (!priority) return <Dash />;
  const label = priorityLabel(priority) || priority;
  return priority === "NORMALE" ? <Plain>{label}</Plain> : <Tag icon={<Mark of={PRIORITY_MARK[priority]} />}>{label}</Tag>;
}

export function PoleTags({ codes, prefix = "" }: { codes: readonly string[]; prefix?: string }) {
  return codes.map((c) => (
    <span key={c} className="inline-flex h-4 shrink-0 items-center rounded-[4px] border px-1 text-[11px] font-medium leading-none" style={{ borderColor: "var(--border)", color: "var(--text-secondary)" }}>{prefix}{c}</span>
  ));
}

export function Initials({ name }: { name: string }) {
  const words = name.trim().split(/\s+/);
  return (
    <span aria-hidden className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full text-[10px] font-semibold uppercase leading-none" style={{ background: "var(--surface-3)", color: "var(--text-primary)" }}>
      {words[0]?.[0]}
      {words.length > 1 ? words.at(-1)?.[0] : words[0]?.[1]}
    </span>
  );
}

export function Owners({ names }: { names: readonly string[] }) {
  const [first, ...rest] = names;
  if (!first) return <Dash />;
  return (
    <span title={names.join(", ")} className="flex min-w-0 items-center gap-1.5">
      <Initials name={first} />
      <span className="truncate">{first}</span>
      {rest.length > 0 && (
        <span className="shrink-0 text-xs font-semibold" style={{ color: "var(--text-secondary)" }}>
          <span aria-hidden>+{rest.length}</span>
          <span className="sr-only">, {rest.join(", ")}</span>
        </span>
      )}
    </span>
  );
}

const Day = ({ date }: { date: string | undefined }) => (date ? <span className="tabular-nums">{formatDateFull(date, "DD/MM/YYYY")}</span> : <Dash />);

export function TargetEnd({ epic, today }: { epic: EpicItem; today: string }) {
  if (!isLate(epic, today)) return <Day date={epic.targetEnd} />;
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap font-semibold" style={{ color: RED }}>
      <Alarm size={14} weight="bold" aria-hidden style={{ width: 14, height: 14, flexShrink: 0 }} />
      <Day date={epic.targetEnd} /> en retard
    </span>
  );
}

export function EpicCell({ epic, col, today }: { epic: EpicItem; col: ColId; today: string }) {
  switch (col) {
    case "key":
      return (
        <a
          href={epicUrl(epic.key)}
          tabIndex={-1}
          className="whitespace-nowrap text-[12.5px] font-medium tabular-nums hover:underline"
          style={{ color: BLUE }}
          // Un clic simple ouvre la fiche ici ; Ctrl ou clic du milieu, dans Numérisk.
          onClick={(e) => (e.ctrlKey || e.metaKey || e.shiftKey ? e.stopPropagation() : e.preventDefault())}
        >
          {epic.key}
        </a>
      );
    case "title":
      return (
        <span className="flex min-w-0 items-center gap-1.5" title={epic.title}>
          <span className="truncate font-medium">{epic.title}</span>
          <PoleTags codes={(epic.associated ?? []).map((p) => p.code)} prefix="+" />
        </span>
      );
    case "status":
      return <StatusTag status={epic.status} />;
    case "owners":
      return <Owners names={epic.owners} />;
    case "urgency":
      return <UrgencyTag urgency={epic.urgency} />;
    case "priority":
      return <PriorityTag priority={epic.priority} />;
    case "stories":
      return epic.stories ? <span className="tabular-nums">{epic.stories.done} / {epic.stories.total}</span> : <Dash />;
    case "startDate":
      return <Day date={epic.startDate} />;
    case "targetEnd":
      return <TargetEnd epic={epic} today={today} />;
    case "driveUrl":
      return epic.driveUrl ? (
        <a href={epic.driveUrl} target="_blank" rel="noopener noreferrer" tabIndex={-1} className="hover:underline" style={{ color: BLUE }} onClick={(e) => e.stopPropagation()}>
          Dossier ↗
        </a>
      ) : (
        <Dash />
      );
    case "lastActivity": {
      const silent = Boolean(epic.lastActivity) && epic.lastActivity! < dayIn(-30);
      return <span className={silent ? "font-semibold" : ""} title={silent ? "Silence de plus de 30 jours" : undefined}><Day date={epic.lastActivity} /></span>;
    }
  }
}

/** Rend la main à la case active du tableau, s'il est à l'écran. */
export const focusGrid = () => document.querySelector<HTMLElement>("[role=grid] [data-cell][tabindex='0']")?.focus();

/** Champ modifiable d'une colonne. */
export const FIELD_OF: Partial<Record<ColId, EpicField>> = {
  title: "title",
  status: "status",
  owners: "ownerIds",
  urgency: "urgency",
  priority: "priority",
  startDate: "startDate",
  targetEnd: "targetEnd",
};

export const STATUS_OPTIONS: readonly PickItem[] = STATUSES.map((s) => ({ id: s, label: STATUS_NAMES.get(s) ?? s, icon: <Mark of={STATUS_MARK[s]} /> }));
export const URGENCY_OPTIONS: readonly PickItem[] = URGENCIES.map((u) => ({
  id: u.key,
  label: u.label,
  icon: u.key === "URGENT" ? <Bolt /> : undefined,
}));
export const PRIORITY_OPTIONS: readonly PickItem[] = PRIORITIES.map((p) => ({ id: p.key, label: p.label, icon: p.key === "NORMALE" ? undefined : <Mark of={PRIORITY_MARK[p.key]} /> }));
export const SIGNAL_OPTIONS: readonly PickItem[] = SIGNALS.map((x) => ({ id: x.id, label: x.label, icon: <SignalIcon signal={x.id} /> }));
export const personOption = (id: string, name: string): PickItem => ({
  id,
  label: name,
  icon: <Initials name={name} />,
});
