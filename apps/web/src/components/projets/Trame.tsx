"use client";

import type { CSSProperties } from "react";
import { Button, Tooltip } from "@supernote/ui";
import { isoDay } from "./bits";

/** Ce qu'une maille montre d'un ticket ; vient de la liste d'un epic ou de la fiche d'un de ses tickets. */
export interface Stitch {
  id: string;
  key: string;
  title: string;
  category: string;
  parentId: string;
  story: boolean;
  assignee: string;
  dueDate?: string;
}

const ORDER: Record<string, number> = { TERMINE: 0, EN_COURS: 1, A_FAIRE: 2 };
const byState = (a: Stitch, b: Stitch) => (ORDER[a.category] ?? 3) - (ORDER[b.category] ?? 3);

const isLate = (t: Stitch) => Boolean(t.dueDate) && t.category !== "TERMINE" && t.dueDate! < isoDay(new Date());

function stitchStyle(t: Stitch): CSSProperties {
  const ink = isLate(t) ? "var(--color-danger)" : "var(--sn-ember)";
  if (t.category === "TERMINE") return { background: "var(--accent)" };
  if (t.category === "EN_COURS") return { background: ink };
  return { boxShadow: `inset 0 0 0 1px ${isLate(t) ? "var(--color-danger)" : "color-mix(in oklab, var(--text-muted) 60%, transparent)"}` };
}

export function tally(tickets: readonly Stitch[]) {
  const work = tickets.filter((t) => !t.story);
  const count = (c: string) => work.filter((t) => t.category === c).length;
  return { total: work.length, done: count("TERMINE"), doing: count("EN_COURS"), late: work.filter(isLate).length };
}

const spoken = (tickets: readonly Stitch[]) => {
  const { total, done, doing, late } = tally(tickets);
  return `${done} terminés sur ${total}, ${doing} en cours${late ? `, ${late} en retard` : ""}`;
};

/** La trame d'un epic en petit : une maille par ticket, le fait à gauche. */
export function TrameMini({ tickets }: { tickets: readonly Stitch[] }) {
  const work = tickets.filter((t) => !t.story).sort(byState);
  return (
    <span role="img" aria-label={spoken(tickets)} title={spoken(tickets)} className="flex h-3 w-full min-w-0 gap-px">
      {work.map((t) => (
        <span key={t.id} className="h-full min-w-px max-w-2 flex-1 rounded-[1px]" style={stitchStyle(t)} />
      ))}
    </span>
  );
}

/**
 * La trame en grand : un segment par user story, une maille par ticket.
 * Sur téléphone elle se regarde seulement : une maille y est plus étroite qu'un doigt.
 */
export function Trame({
  tickets,
  current,
  dim,
  onOpen,
}: {
  tickets: readonly Stitch[];
  current?: string;
  /** Mailles à estomper (tri par personne). */
  dim?: (t: Stitch) => boolean;
  onOpen: (key: string) => void;
}) {
  const stories = tickets.filter((t) => t.story);
  const work = tickets.filter((t) => !t.story);
  const known = new Set(stories.map((s) => s.id));
  const segments = [
    ...stories.map((s) => ({ id: s.id, label: s.title, list: work.filter((t) => t.parentId === s.id) })),
    { id: "", label: stories.length ? "Hors user story" : "", list: work.filter((t) => !known.has(t.parentId)) },
  ].filter((s) => s.list.length);
  if (!segments.length) return null;
  return (
    <div role="group" aria-label={spoken(tickets)} className="flex w-full gap-2.5">
      {segments.map((s) => (
        <div key={s.id} className="flex min-w-0 flex-col gap-1" style={{ flexGrow: s.list.length, flexBasis: 0 }}>
          <div className="flex h-5 gap-0.5 max-md:pointer-events-none">
            {[...s.list].sort(byState).map((t) => (
              <Tooltip key={t.id} content={`${t.key} · ${t.title}${t.assignee ? ` · ${t.assignee}` : ""}`}>
                <Button
                  variant="ghost"
                  aria-label={`${t.key} ${t.title}`}
                  aria-current={t.key === current || undefined}
                  className="h-full min-h-0 min-w-0 flex-1 rounded-[3px] p-0 hover:brightness-90"
                  style={{
                    ...stitchStyle(t),
                    opacity: dim?.(t) ? 0.18 : 1,
                    ...(t.key === current ? { outline: "2px solid var(--text-primary)", outlineOffset: 2 } : {}),
                  }}
                  onPress={() => onOpen(t.key)}
                />
              </Tooltip>
            ))}
          </div>
          {s.label && (
            <span className="truncate text-[11px] max-md:hidden" style={{ color: "var(--text-muted)" }} title={s.label}>
              {s.label}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}
