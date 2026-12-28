"use client";

import { useState, type KeyboardEvent } from "react";
import { ArrowRight, BookmarkSimple, EnvelopeSimple } from "@phosphor-icons/react";
import { Button } from "@supernote/ui";
import type { TicketItem } from "@/lib/numerisk/api";
import { formatAgo } from "@/lib/dateFormat";
import { useEpic, willRetry } from "@/lib/numerisk/queries";
import { DueDate, PriorityMark, StateIcon, TicketKey, errorText } from "./bits";

const DONE = "TERMINE";
/** Au-delà, la fiche de l'epic se lit mieux que son dépliage. */
const MAX_SHOWN = 50;
const STALE_MS = 5 * 60_000;
const LINE = "h-auto min-h-11 w-full justify-start gap-2 whitespace-normal rounded-md px-2 py-1 text-left font-normal md:min-h-8 md:py-0";
const ICON = { width: 14, height: 14, flexShrink: 0 };

function Mails({ n }: { n: number | undefined }) {
  if (!n) return null;
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5 text-[11.5px] tabular-nums" style={{ color: "var(--text-muted)" }} title={n > 1 ? `${n} mails liés` : "1 mail lié"}>
      <EnvelopeSimple size={13} aria-hidden style={{ width: 13, height: 13 }} />
      {n}
    </span>
  );
}
export { Mails as MailCount };

/** ↑ ↓ d'un ticket à l'autre, puis retour au tableau par `onLeave`. */
export function ticketKeys(onLeave: (step: 1 | -1) => void) {
  return (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const lines = [...e.currentTarget.querySelectorAll<HTMLElement>("button")];
    const step = e.key === "ArrowDown" ? 1 : -1;
    const next = lines[lines.indexOf(document.activeElement as HTMLElement) + step];
    e.preventDefault();
    e.stopPropagation();
    if (next) {
      next.focus({ preventScroll: true });
      next.scrollIntoView({ block: "nearest" });
    } else onLeave(step);
  };
}

/** Une epic dépliée : ses user stories avec leurs tickets, puis les tickets hors story. */
export function EpicTickets({ epicKey, selected, mails, onOpen, onOpenEpic }: { epicKey: string; selected: string | null; mails: ReadonlyMap<string, number>; onOpen: (key: string) => void; onOpenEpic: () => void }) {
  const query = useEpic(epicKey, { staleTime: STALE_MS });
  const [showDone, setShowDone] = useState(false);
  const all = query.data?.tickets;
  const failed = query.error && !query.isFetching && (
    <div className="flex flex-wrap items-center gap-x-1 px-2 text-[12.5px]" style={{ color: "var(--color-danger)" }}>
      <span role="status">
        {errorText(query.error)}
        {all && ` Dernière lecture complète ${formatAgo(query.dataUpdatedAt)}.`}
        {willRetry(query.error) && " Nouvel essai dans une minute."}
      </span>
      <Button variant="ghost" className="h-11 min-h-11 px-2 text-[12.5px] md:h-8 md:min-h-8" onPress={() => void query.refetch()}>Réessayer</Button>
    </div>
  );
  if (!all)
    return failed || (
      <p role="status" className="px-2 py-2 text-[12.5px]" style={{ color: "var(--text-muted)" }}>
        {query.isFetching ? "Lecture des tickets…" : "Connecte-toi à Numérisk pour lire ces tickets."}
      </p>
    );
  if (!all.length) return <p className="px-2 py-2 text-[12.5px]" style={{ color: "var(--text-muted)" }}>Pas encore de ticket.</p>;

  const stories = all.filter((t) => t.story);
  const storyIds = new Set(stories.map((s) => s.id));
  const under = (id: string) => all.filter((t) => !t.story && t.parentId === id);
  const open = (t: TicketItem) => showDone || t.category !== DONE;
  const lines = [
    ...stories.flatMap((s) => {
      const own = under(s.id).filter(open);
      return open(s) || own.length ? [{ t: s, inStory: false }, ...own.map((t) => ({ t, inStory: true }))] : [];
    }),
    ...all.filter((t) => !t.story && !storyIds.has(t.parentId) && open(t)).map((t) => ({ t, inStory: false })),
  ];
  const done = all.filter((t) => t.category === DONE).length;
  return (
    <div className="flex flex-col py-1">
      {failed}
      {lines.slice(0, MAX_SHOWN).map(({ t, inStory }) => {
        const own = t.story ? under(t.id) : [];
        return (
          <Button
            key={t.id}
            variant="ghost"
            aria-current={t.key === selected || undefined}
            className={LINE}
            style={{ paddingLeft: inStory ? 30 : 8, background: t.key === selected ? "var(--accent-subtle)" : undefined }}
            onPress={() => onOpen(t.key)}
          >
            {t.story ? <BookmarkSimple size={14} aria-hidden style={{ ...ICON, color: "var(--text-secondary)" }} /> : <StateIcon category={t.category} />}
            <span className="flex min-w-0 flex-1 items-center gap-x-2 max-md:flex-wrap">
              <TicketKey done={t.category === DONE}>{t.key}</TicketKey>
              <span className={`min-w-0 text-[13px] leading-snug md:truncate ${t.story ? "font-semibold" : ""}`} style={{ color: t.category === DONE ? "var(--text-muted)" : "var(--text-primary)" }}>{t.title}</span>
              <Mails n={mails.get(t.key)} />
            </span>
            {t.category !== DONE && <PriorityMark priority={t.priority} />}
            <DueDate date={t.dueDate} done={t.category === DONE} />
            <span className="shrink-0 truncate text-right text-[11.5px] tabular-nums md:w-56 @max-[680px]:w-auto" style={{ color: "var(--text-muted)" }}>
              {own.length > 0 && `${own.filter((o) => o.category === DONE).length} / ${own.length}`}
              <span className="max-md:hidden @max-[680px]:hidden">{[own.length ? " " : "", t.column, t.assignee].filter(Boolean).join(" · ")}</span>
            </span>
          </Button>
        );
      })}
      <div className="flex flex-wrap items-center gap-1">
        {done > 0 && (
          <Button variant="ghost" aria-pressed={showDone} className="h-11 min-h-11 px-2 text-[12.5px] font-normal md:h-8 md:min-h-8" onPress={() => setShowDone((v) => !v)}>
            {showDone ? "Masquer" : "Voir"} {done > 1 ? `les ${done} terminés` : "le terminé"}
          </Button>
        )}
        {lines.length > MAX_SHOWN && (
          <Button variant="ghost" className="h-11 min-h-11 gap-1 px-2 text-[12.5px] font-normal md:h-8 md:min-h-8" onPress={onOpenEpic}>
            {lines.length - MAX_SHOWN} de plus dans la fiche
            <ArrowRight size={13} aria-hidden style={{ width: 13, height: 13 }} />
          </Button>
        )}
      </div>
    </div>
  );
}

/** Tickets et stories qui répondent à la recherche. */
export function TicketHits({ hits, selected, onOpen }: { hits: readonly { key: string; title: string }[]; selected: string | null; onOpen: (key: string) => void }) {
  return (
    <div className="flex flex-col py-1">
      {hits.map((h) => (
        <Button key={h.key} variant="ghost" aria-current={h.key === selected || undefined} className={LINE} style={{ background: h.key === selected ? "var(--accent-subtle)" : undefined }} onPress={() => onOpen(h.key)}>
          <span aria-hidden style={{ color: "var(--text-muted)" }}>↳</span>
          <TicketKey>{h.key}</TicketKey>
          <span className="min-w-0 flex-1 text-[13px] leading-snug md:truncate" style={{ color: "var(--text-primary)" }}>{h.title}</span>
        </Button>
      ))}
    </div>
  );
}
