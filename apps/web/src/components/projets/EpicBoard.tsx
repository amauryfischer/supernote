"use client";

import { useMemo, useState } from "react";
import { Button } from "@supernote/ui";
import { useDebounce } from "@/hooks/useDebounce";
import { EPIC_STATUS, type EpicItem } from "@/lib/numerisk/api";
import { useEpic, useEpics, useMyTickets } from "@/lib/numerisk/queries";
import { matches } from "@/lib/numerisk/text";
import { TicketKey } from "./bits";
import { Failure, Loading, Nothing } from "./states";
import { TrameMini, tally } from "./Trame";

/** Deux lectures par epic, et Numérisk en accepte 120 par minute : au-delà, la trame vient à l'ouverture. */
const WOVEN_MAX = 14;
const WOVEN_STALE_MS = 10 * 60_000;
const TYPING_MS = 400;

function EpicRow({ epic, woven, typing, mine, selected, onOpen }: { epic: EpicItem; woven: boolean; typing: boolean; mine: number; selected: boolean; onOpen: () => void }) {
  const tickets = useEpic(woven ? epic.key : null, { staleTime: WOVEN_STALE_MS, load: !typing }).data?.tickets;
  const sum = tickets && tally(tickets);
  return (
    <Button
      variant="ghost"
      data-kb-item
      aria-current={selected || undefined}
      onPress={onOpen}
      className="h-auto min-h-11 w-full flex-wrap justify-start gap-x-3 gap-y-1 whitespace-normal rounded-none border-b px-2 py-2 text-left font-normal md:grid md:grid-cols-[52px_minmax(0,1fr)_minmax(110px,190px)_52px]"
      style={{ borderColor: "var(--border-subtle)", background: selected ? "var(--accent-subtle)" : undefined }}
    >
      <TicketKey>{epic.key}</TicketKey>
      <span className="flex min-w-0 flex-col max-md:order-first max-md:basis-full">
        <span className="line-clamp-2 text-[13.5px] font-medium leading-snug" style={{ color: "var(--text-primary)" }}>{epic.title}</span>
        <span className="truncate text-[11.5px] max-md:hidden" style={{ color: "var(--text-muted)" }}>
          {[epic.owners.join(", "), mine ? `${mine} à toi` : ""].filter(Boolean).join(" · ")}
        </span>
      </span>
      <span className="flex min-w-0 max-md:flex-1">{tickets && <TrameMini tickets={tickets} />}</span>
      <span className="shrink-0 text-right font-mono text-[12px] tabular-nums" style={{ color: "var(--text-secondary)" }}>
        {sum ? `${sum.done}/${sum.total}` : ""}
      </span>
    </Button>
  );
}

/** Les epics, chacun avec sa trame ; ceux où j'ai des tickets d'abord. */
export function EpicBoard({ q, selected, onOpen }: { q: string; selected: string | null; onOpen: (key: string) => void }) {
  const query = useEpics();
  const typing = useDebounce(q, TYPING_MS) !== q;
  const tickets = useMyTickets().data;
  const [filter, setFilter] = useState("EN_COURS");
  const mine = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of tickets ?? []) if (t.category !== "TERMINE") counts.set(t.epicKey, (counts.get(t.epicKey) ?? 0) + 1);
    return counts;
  }, [tickets]);
  const found = useMemo(
    () =>
      (query.data ?? [])
        .filter((e) => !q || matches(`${e.key} ${e.title} ${e.owners.join(" ")}`, q))
        .sort((a, b) => Number(mine.has(b.key)) - Number(mine.has(a.key))),
    [query.data, q, mine],
  );
  if (!query.data) return query.isFetching ? <Loading /> : query.error ? <Failure error={query.error} /> : null;
  // Une recherche regarde partout : le filtre cacherait l'epic qu'on nomme.
  const shown = q ? found : found.filter((e) => e.status === filter);
  return (
    <>
      {!q && (
        <div role="group" aria-label="Filtrer les epics" className="flex gap-0.5 overflow-x-auto pb-2 [scrollbar-width:none]">
          {EPIC_STATUS.map((s) => {
            const n = found.filter((e) => e.status === s.key).length;
            return n || s.key === filter ? (
              <Button key={s.key} variant={filter === s.key ? "secondary" : "ghost"} aria-pressed={filter === s.key} className="h-9 min-h-9 shrink-0 gap-1.5 px-2.5 text-[12.5px] md:h-7 md:min-h-7" onPress={() => setFilter(s.key)}>
                {s.label}
                <span className="font-mono tabular-nums" style={{ color: "var(--text-muted)" }}>{n}</span>
              </Button>
            ) : null;
          })}
        </div>
      )}
      {!shown.length && <Nothing>{q ? "Aucun epic ne correspond." : "Aucun epic dans cet état."}</Nothing>}
      {shown.map((e, i) => (
        <EpicRow key={e.id} epic={e} woven={i < WOVEN_MAX} typing={typing} mine={mine.get(e.key) ?? 0} selected={e.key === selected} onOpen={() => onOpen(e.key)} />
      ))}
    </>
  );
}
