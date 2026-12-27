"use client";

import { useMemo, useState } from "react";
import { Button } from "@supernote/ui";
import { useRecentMoves } from "@/lib/numerisk/actions";
import type { TicketItem } from "@/lib/numerisk/api";
import { useMyTickets } from "@/lib/numerisk/queries";
import { matches } from "@/lib/numerisk/text";
import { isoDay } from "./bits";
import { Failure, Loading, Nothing } from "./states";
import { TicketRow } from "./TicketRow";

const DAY_MS = 86_400_000;
const noon = (iso: string) => new Date(`${iso}T12:00`).getTime();
const short = (iso: string) => new Date(`${iso}T12:00`).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });

/** Trait d'aujourd'hui : au-dessus le retard, dessous ce qui vient. */
function Now() {
  return (
    <div className="flex items-center gap-2 py-2" style={{ color: "var(--sn-ember-ink)" }}>
      <span className="w-14 shrink-0 text-right font-mono text-[11px] font-semibold uppercase">Auj.</span>
      <span aria-hidden className="h-px flex-1" style={{ background: "var(--sn-ember)" }} />
      <span className="font-mono text-[11px]">{new Date().toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" })}</span>
    </div>
  );
}

function Day({ date, days, children }: { date: string; days: number; children: React.ReactNode }) {
  return (
    <section aria-label={date ? short(date) : "Sans échéance"} className="flex items-start gap-2 py-0.5">
      <div className="flex w-14 shrink-0 flex-col items-end pt-1 font-mono tabular-nums">
        <span className="text-[17px] font-medium leading-5" style={{ color: days < 0 ? "var(--color-danger)" : date ? "var(--text-primary)" : "var(--text-muted)" }}>
          {!date ? "–" : days === 0 ? "0 j" : `${days < 0 ? "−" : "+"}${Math.abs(days)} j`}
        </span>
        <span className="whitespace-nowrap text-[10.5px]" style={{ color: "var(--text-muted)" }}>{date ? short(date) : "sans date"}</span>
      </div>
      <div className="min-w-0 flex-1">{children}</div>
    </section>
  );
}

/** Mes tickets posés dans le temps. */
export function Echeancier({ q, selected, onOpen }: { q: string; selected: string | null; onOpen: (key: string) => void }) {
  const query = useMyTickets();
  const recent = useRecentMoves();
  const [showDone, setShowDone] = useState(false);
  const found = useMemo(() => (query.data ?? []).filter((t) => !q || matches(`${t.key} ${t.title} ${t.epicTitle}`, q)), [query.data, q]);
  if (!query.data) return query.isFetching ? <Loading /> : query.error ? <Failure error={query.error} /> : null;
  if (!found.length) return <Nothing>{q ? "Aucun de tes tickets ne correspond." : "Aucun ticket ne t'est attribué."}</Nothing>;

  // Un ticket terminé à l'instant garde sa place : c'est là qu'on l'annule.
  const closed = found.filter((t) => t.category === "TERMINE" && !recent.has(t.key));
  const open = found.filter((t) => !closed.includes(t));
  const today = noon(isoDay(new Date()));
  const days = (date: string) => Math.round((noon(date) - today) / DAY_MS);
  const dates = [...new Set(open.map((t) => t.dueDate).filter(Boolean))].sort();
  const row = (t: TicketItem) => (
    <TicketRow key={t.id} ticket={t} context={t.epicTitle} showDue={false} selected={t.key === selected} onPress={() => onOpen(t.key)} />
  );
  const group = (date: string) => (
    <Day key={date} date={date} days={date ? days(date) : 0}>
      {open.filter((t) => t.dueDate === date).map(row)}
    </Day>
  );
  return (
    <>
      {dates.filter((d) => days(d) < 0).map(group)}
      <Now />
      {dates.filter((d) => days(d) >= 0).map(group)}
      {open.some((t) => !t.dueDate) && group("")}
      {closed.length > 0 && (
        <div className="pl-16 pt-1">
          {!q && (
            <Button variant="ghost" aria-expanded={showDone} className="h-9 min-h-9 px-2 text-[12.5px]" onPress={() => setShowDone((v) => !v)}>
              {showDone ? "Masquer" : "Voir"} {closed.length > 1 ? `les ${closed.length} terminés` : "le ticket terminé"}
            </Button>
          )}
          {(showDone || q) && closed.map(row)}
        </div>
      )}
    </>
  );
}
