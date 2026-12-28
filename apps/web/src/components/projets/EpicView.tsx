"use client";

import { useState } from "react";
import { ArrowSquareOut, BookmarkSimple, Plus } from "@phosphor-icons/react";
import { Button, EmptyState } from "@supernote/ui";
import { EPIC_STATUS, epicUrl, type EpicDetail, type TicketItem } from "@/lib/numerisk/api";
import { useEpicMails } from "@/lib/numerisk/links";
import { openTicketPanel } from "@/lib/numerisk/panel";
import { useEpic } from "@/lib/numerisk/queries";
import { useNumerisk } from "@/lib/numerisk/session";
import { Freshness, StateIcon, TicketKey, errorText } from "./bits";
import { MailLinks } from "./MailLinks";
import { Loading } from "./states";
import { TicketRow } from "./TicketRow";
import { Trame, tally } from "./Trame";

const DONE = "TERMINE";
const NOBODY = "Personne";
const holder = (t: { assignee: string }) => t.assignee || NOBODY;

/** Un epic : sa trame, qui porte quoi, ses user stories avec leurs tickets, puis les tickets hors story. */
export function EpicView({ epicKey, onOpenTicket }: { epicKey: string; onOpenTicket: (key: string) => void }) {
  const query = useEpic(epicKey);
  if (query.data) return <Content key={epicKey} epic={query.data} query={query} onOpenTicket={onOpenTicket} />;
  if (query.error) return <EmptyState title="Epic indisponible" description={errorText(query.error)} action={{ label: "Réessayer", onClick: () => void query.refetch() }} />;
  return query.isFetching ? <Loading /> : <EmptyState title={epicKey} description="Connecte-toi à Numérisk pour lire cet epic : il n'a pas encore été ouvert sur cet appareil." />;
}

function Content({ epic, query, onOpenTicket }: { epic: EpicDetail; query: ReturnType<typeof useEpic>; onOpenTicket: (key: string) => void }) {
  const { status } = useNumerisk();
  const mails = useEpicMails(epic.key);
  const [showDone, setShowDone] = useState(false);
  const [person, setPerson] = useState("");
  const plain = epic.tickets.filter((t) => !t.story);
  const stories = epic.tickets.filter((t) => t.story);
  const storyIds = new Set(stories.map((s) => s.id));
  const sum = tally(epic.tickets);
  const load = new Map<string, number>();
  for (const t of plain) if (t.category !== DONE) load.set(holder(t), (load.get(holder(t)) ?? 0) + 1);
  const people = [...load].sort((a, b) => b[1] - a[1]);
  const visible = (list: TicketItem[]) => list.filter((t) => (showDone || t.category !== DONE) && (!person || holder(t) === person));
  const loose = visible(plain.filter((t) => !storyIds.has(t.parentId)));
  const facts = [EPIC_STATUS.find((s) => s.key === epic.status)?.label ?? epic.status, epic.owners.join(", "), epic.pole].filter(Boolean).join(" · ");
  const row = (t: TicketItem) => <TicketRow key={t.id} ticket={t} context={[t.column, t.assignee].filter(Boolean).join(" · ")} onPress={() => onOpenTicket(t.key)} />;
  return (
    <article className="flex flex-col gap-4">
      <header className="flex flex-col gap-4">
        <div className="flex items-start gap-4">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <h1 className="text-balance text-[22px] font-semibold leading-tight" style={{ color: "var(--text-primary)" }}>{epic.title}</h1>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px]" style={{ color: "var(--text-muted)" }}>
              <TicketKey>{epic.key}</TicketKey>
              <span>{facts}</span>
              <Freshness query={query} />
            </div>
          </div>
          {sum.total > 0 && (
            <p className="shrink-0 whitespace-nowrap text-right font-mono tabular-nums leading-none" aria-label={`${sum.done} tickets terminés sur ${sum.total}`}>
              <span className="text-[34px] font-medium tracking-tight" style={{ color: "var(--text-primary)" }}>{sum.done}</span>
              <span className="text-[17px]" style={{ color: "var(--text-muted)" }}>/{sum.total}</span>
            </p>
          )}
        </div>
        {epic.objective.trim() && (
          <p className="max-w-[70ch] whitespace-pre-wrap text-[13.5px] leading-relaxed" style={{ color: "var(--text-secondary)" }}>{epic.objective}</p>
        )}
        <Trame tickets={epic.tickets} dim={person ? (t) => holder(t) !== person : undefined} onOpen={onOpenTicket} />
        {people.length > 0 && (
          <div role="group" aria-label="Tickets ouverts par personne" className="-mx-2 flex flex-wrap gap-0.5">
            {people.map(([name, n]) => (
              <Button key={name} variant={person === name ? "secondary" : "ghost"} aria-pressed={person === name} className="h-9 min-h-9 gap-1.5 px-2 text-[12.5px] font-normal md:h-7 md:min-h-7" onPress={() => setPerson((p) => (p === name ? "" : name))}>
                {name}
                <span className="font-mono tabular-nums" style={{ color: "var(--text-muted)" }}>{n}</span>
              </Button>
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" className="text-[13px]" isDisabled={status !== "connected"} onPress={() => openTicketPanel({ mode: "create", epic: { id: epic.id, key: epic.key } })}>
            <Plus size={14} aria-hidden />
            Ticket dans cet epic
          </Button>
          <Button size="sm" variant="ghost" className="gap-1.5 px-2 text-[13px]" onPress={() => window.open(epicUrl(epic.key), "_blank", "noopener")}>
            <ArrowSquareOut size={14} aria-hidden />
            Ouvrir dans Numérisk
          </Button>
          {sum.done > 0 && (
            <Button size="sm" variant="ghost" aria-pressed={showDone} className="ml-auto px-2 text-[13px]" onPress={() => setShowDone((v) => !v)}>
              {showDone ? "Masquer" : "Voir"} {sum.done > 1 ? `les ${sum.done} terminés` : "le ticket terminé"}
            </Button>
          )}
        </div>
      </header>

      <MailLinks mails={mails} showTicket />

      {!plain.length && !stories.length && <p className="text-[13px]" style={{ color: "var(--text-muted)" }}>Cet epic n'a pas encore de ticket.</p>}

      {stories.map((s) => {
        const all = plain.filter((t) => t.parentId === s.id);
        const shown = visible(all);
        if (person && !shown.length) return null;
        const closed = all.filter((t) => t.category === DONE).length;
        return (
          <section key={s.id} aria-label={s.title} className="flex flex-col border-t pt-2" style={{ borderColor: "var(--border-subtle)" }}>
            <Button
              variant="ghost"
              data-kb-item
              className="h-auto min-h-11 w-full justify-start gap-2.5 whitespace-normal rounded-md px-2 py-1.5 text-left md:min-h-9"
              onPress={() => onOpenTicket(s.key)}
            >
              <BookmarkSimple size={14} aria-hidden style={{ width: 14, height: 14, flexShrink: 0, color: "var(--text-secondary)" }} />
              <span className="min-w-0 flex-1 text-[13.5px] font-semibold leading-snug" style={{ color: "var(--text-primary)" }}>{s.title}</span>
              {s.category === DONE && <StateIcon category={DONE} />}
              {all.length > 0 && <span className="shrink-0 font-mono text-[12px] tabular-nums" style={{ color: "var(--text-muted)" }}>{closed}/{all.length}</span>}
            </Button>
            {shown.map(row)}
          </section>
        );
      })}

      {loose.length > 0 && (
        <section aria-label="Tickets hors user story" className="flex flex-col border-t pt-2" style={{ borderColor: "var(--border-subtle)" }}>
          {stories.length > 0 && <h2 className="sn-eyebrow px-2 py-1">Hors user story</h2>}
          {loose.map(row)}
        </section>
      )}
    </article>
  );
}
