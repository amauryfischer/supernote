"use client";

import type { ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import type { CalEventRow } from "@supernote/ipc";
import { Button, Tooltip } from "@supernote/ui";
import { Buildings, CalendarBlank, CaretRight, Checks, DownloadSimple, Kanban, SidebarSimple, X } from "@phosphor-icons/react";
import { StateIcon } from "@/components/projets/bits";
import { TodayPanel } from "@/components/agenda/TodayPanel";
import type { EntityRef } from "@/lib/dossier";
import type { EmailThread } from "@/lib/gmail";
import { meetingWhen, type MeetingAgenda } from "@/lib/mail-agenda";
import { shortcutKey } from "@/lib/mail-shortcuts";
import type { Exchange } from "@/lib/numerisk/clients";
import { useLinksOf } from "@/lib/numerisk/links";
import { openClientPanel } from "@/lib/numerisk/panel";
import { useNumerisk } from "@/lib/numerisk/session";
import { EmailToEventButton } from "../EmailToEventButton";
import { ThreadDossier } from "../ThreadDossier";
import { ClientBlock, ClientSkeleton } from "./ClientBlock";
import { Exchanges } from "./Exchanges";
import { MailBlock } from "./MailBlock";
import { ICON, IconTool, Section } from "./parts";
import { eventsWith, useClientData, useDossierClient } from "./useDossierClient";
import { useThreadTasks } from "./useThreadTasks";

const NO_EXCHANGES: readonly Exchange[] = [];

/** Colonne de droite de l'écran mail : ce mail, son client, puis les Échanges de l'équipe. */
export interface DossierProps {
  thread: EmailThread | null;
  accountId: string;
  note: boolean;
  contact: EntityRef | null;
  agendas: readonly MeetingAgenda[];
  events: readonly CalEventRow[];
  now: number;
  onOpenThread: (threadId: string) => void;
  /** Absents quand le geste ne s'applique pas (Numérisk éteint, brouillon…). */
  onTicket: (() => void) | null;
  onTask: (() => void) | null;
  onArchive: (() => void) | undefined;
}

export function DossierColumn(props: DossierProps) {
  return props.thread ? <Dossier {...props} thread={props.thread} /> : <TodayPanel />;
}

function Dossier({ thread, accountId, note, contact, agendas, events, now, onOpenThread, onTicket, onTask, onArchive }: DossierProps & { thread: EmailThread }) {
  const navigate = useNavigate();
  const tasks = useThreadTasks(thread.id);
  const dossier = useDossierClient(thread, accountId, note);
  const { sheet, exchanges, denied, error, at } = useClientData(dossier);
  const meetings = agendas.filter((a) => thread.labelIds.includes(a.labelId));
  const planned = eventsWith(events, now, thread, dossier, sheet.data).filter((e) => !meetings.some((a) => a.event.id === e.id));
  const { client } = dossier;
  return (
    <div className="pb-5 text-[13px] leading-[19px] max-md:-mx-3.5" style={{ color: "var(--text-primary)" }}>
      <MailBlock
        thread={thread}
        accountId={accountId}
        note={note}
        onTicket={onTicket}
        onTask={onTask}
        onArchive={onArchive}
        dossier={dossier}
        sheet={sheet.data}
        exchanges={exchanges.data?.items ?? NO_EXCHANGES}
        error={error}
        at={at}
        tasks={tasks}
      />
      {meetings.map((a) => (
        <Section key={`${a.event.id}:${a.labelId}`} title={a.event.summary} aside={<span className="text-[12px]" style={{ color: "var(--text-muted)" }}>{meetingWhen(a.event.startAt, now, a.event.endAt)}</span>}>
          {a.items.slice(0, 7).map((it) => (
            <Button
              key={it.id}
              variant="ghost"
              size="sm"
              aria-current={it.id === thread.id || undefined}
              onPress={() => onOpenThread(it.id)}
              className={`-mx-2 h-8 min-h-8 w-[calc(100%+16px)] justify-start rounded-md px-2 text-[13px] max-md:h-11 max-md:min-h-11 ${it.id === thread.id ? "font-semibold" : "font-normal"}`}
            >
              <span className="truncate">{it.subject || "(sans objet)"}</span>
            </Button>
          ))}
        </Section>
      ))}
      {dossier.finding ? (
        <ClientSkeleton />
      ) : (
        <ClientBlock key={thread.id} thread={thread} accountId={accountId} note={note} dossier={dossier} query={sheet} denied={denied} planned={planned} now={now} contact={contact} />
      )}
      {client && !denied && <Exchanges key={client.id} client={client} sure={!dossier.guess} query={exchanges} />}
      {!client && planned.length > 0 && (
        <Section title="Agenda">
          {planned.slice(0, 3).map((e) => (
            <Button
              key={e.id}
              variant="ghost"
              size="sm"
              onPress={() => navigate(`/agenda?event=${encodeURIComponent(e.id)}&at=${e.startAt}`)}
              className="-mx-2 h-9 min-h-9 w-[calc(100%+16px)] justify-start gap-2 rounded-md px-2 text-[13px] font-normal max-md:h-11 max-md:min-h-11"
            >
              <CalendarBlank style={ICON} aria-hidden />
              <span className="min-w-0 flex-1 truncate text-left">{e.summary || "(sans titre)"}</span>
              <span className="shrink-0 text-[12px]" style={{ color: "var(--text-muted)" }}>{meetingWhen(e.startAt, now)}</span>
            </Button>
          ))}
        </Section>
      )}
      {contact && !sheet.data && (
        <section className="border-t" style={{ borderColor: "var(--border-subtle)" }}>
          <ThreadDossier contact={contact} />
        </section>
      )}
    </div>
  );
}

/** Dossier replié : le rouvrir, et ses gestes. */
export function DossierRail({ onOpen, onTicket, onTask, thread, accountId, note }: Pick<DossierProps, "onTicket" | "onTask" | "thread" | "accountId" | "note"> & { onOpen: () => void }) {
  const { enabled } = useNumerisk();
  const dossier = useDossierClient(thread, accountId, note);
  const last = thread?.messages.at(-1);
  const { client, guess } = dossier;
  return (
    <aside
      aria-label="Dossier replié"
      className="flex w-11 shrink-0 flex-col items-center gap-1 border-l py-1.5"
      style={{ borderColor: "var(--border)", background: "var(--surface-0)" }}
    >
      <IconTool placement="left" label="Ouvrir le dossier" shortcut={shortcutKey("foldDossier")} icon={<SidebarSimple size={16} style={{ transform: "scaleX(-1)" }} />} onPress={onOpen} />
      {thread && <hr className="my-0.5 w-[18px]" style={{ borderColor: "var(--border)" }} />}
      {onTicket && <IconTool placement="left" label="Lier ou créer un ticket" shortcut={shortcutKey("ticket")} icon={<Kanban size={16} />} onPress={onTicket} />}
      {thread && !note && client && !guess && (
        <IconTool placement="left" label="Verser dans les Échanges, visible de l'équipe" shortcut={shortcutKey("pour")} icon={<DownloadSimple size={16} />} onPress={() => openClientPanel({ accountId, thread, note, mode: "pour" })} />
      )}
      {last && (
        <EmailToEventButton message={last} size="icon">
          <span className="sr-only">Rendez-vous</span>
        </EmailToEventButton>
      )}
      {onTask && <IconTool placement="left" label="En tâche, puis ranger" shortcut={shortcutKey("toTask")} icon={<Checks size={16} />} onPress={onTask} />}
      {thread && enabled && (
        <IconTool
          placement="left"
          label={client ? `${guess ? "Client proposé" : "Client"} : ${client.nom}` : "Choisir le client"}
          shortcut={shortcutKey("client")}
          icon={<Buildings size={16} />}
          isOn={Boolean(client && !guess)}
          onPress={() => openClientPanel({ accountId, thread, note, mode: "pick" })}
        />
      )}
    </aside>
  );
}

/** Sans colonne de droite, l'essentiel du dossier tient sous l'objet et l'ouvre. */
export function DossierGist({ thread, accountId, note, events, now, onOpen }: Pick<DossierProps, "accountId" | "note" | "events" | "now"> & { thread: EmailThread; onOpen: () => void }) {
  const { enabled } = useNumerisk();
  const tickets = useLinksOf(accountId, thread.id);
  const { tasks } = useThreadTasks(thread.id);
  const dossier = useDossierClient(thread, accountId, note);
  const { client, guess, several } = dossier;
  const ticket = tickets.find((t) => t.category !== "TERMINE") ?? tickets[0];
  const open = tasks.filter((t) => t.fields["done"] !== true).length;
  const next = client ? eventsWith(events, now, thread, dossier, undefined)[0] : undefined;
  if (note && !ticket && open === 0 && !client) return null;
  const name = client ? `${client.nom}${guess ? " ?" : ""}` : several.length ? "Plusieurs clients possibles" : ticket ? "" : enabled ? "Ticket, tâche, client" : "Tâche, agenda";
  return (
    <Button
      variant="outline"
      onPress={onOpen}
      aria-label={`Ouvrir le dossier${name ? `, ${name}` : ""}`}
      className="-mt-1 mb-3 h-10 min-h-10 w-full justify-start gap-2.5 rounded-lg px-2.5 text-[13px] font-normal max-md:h-[52px] max-md:min-h-[52px] max-md:text-[14px]"
      style={{ background: "var(--surface-1)", color: "var(--text-secondary)" }}
    >
      {name && <b className="min-w-0 truncate font-semibold" style={{ color: "var(--text-primary)" }}>{name}</b>}
      {ticket && (
        <span className="flex min-w-24 items-center gap-1.5 overflow-hidden">
          <StateIcon category={ticket.category} size={13} />
          <span className="shrink-0 font-mono text-[11.5px]">{ticket.key}</span>
          <span className={`min-w-0 truncate text-[12px] ${client ? "max-[400px]:hidden" : ""}`}>{client ? ticket.column.toLowerCase() : ticket.title}</span>
        </span>
      )}
      {next && (
        <span className="inline-flex shrink-0 items-center gap-1 text-[12px] max-[400px]:hidden">
          <CalendarBlank aria-hidden style={{ width: 13, height: 13 }} />
          {meetingWhen(next.startAt, now)}
        </span>
      )}
      {open > 0 && (
        <span className="inline-flex shrink-0 items-center gap-1 text-[12px]">
          <Checks aria-hidden style={{ width: 13, height: 13 }} />
          {open}
        </span>
      )}
      <CaretRight aria-hidden className="ml-auto shrink-0" style={{ width: 13, height: 13 }} />
    </Button>
  );
}

/** Volet du dossier quand trois colonnes ne tiennent pas. */
export function DossierFlyout({ width, onClose, children }: { width: number; onClose: () => void; children: ReactNode }) {
  return (
    <>
      <div aria-hidden onClick={onClose} className="absolute inset-0 z-[19]" style={{ background: "oklch(0.15 0.01 265 / 0.18)" }} />
      <aside
        aria-label="Dossier"
        className="sn-overlay-in absolute inset-y-0 right-0 z-20 max-w-full overflow-y-auto border-l"
        style={{ width, borderColor: "var(--border)", background: "var(--surface-1)", boxShadow: "var(--sn-shadow-lg)" }}
      >
        <div className="flex items-center justify-between py-1.5 pl-3.5 pr-1.5 text-[13px]">
          <b className="font-semibold">Dossier</b>
          <Tooltip content="Fermer (Échap)">
            <Button variant="ghost" size="icon" aria-label="Fermer le dossier" onPress={onClose}>
              <X size={16} />
            </Button>
          </Tooltip>
        </div>
        {children}
      </aside>
    </>
  );
}
