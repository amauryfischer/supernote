"use client";

import type { ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import type { CalEventRow } from "@supernote/ipc";
import { Button, Checkbox, Kbd, Tooltip } from "@supernote/ui";
import { CalendarBlank, CaretRight, Checks, Kanban, SidebarSimple, X } from "@phosphor-icons/react";
import { MailTickets } from "@/components/projets/MailTickets";
import { StateIcon } from "@/components/projets/bits";
import { TodayPanel } from "@/components/agenda/TodayPanel";
import { TODO_TYPE_ID } from "@/hooks/useTodoSync";
import type { EntityRef } from "@/lib/dossier";
import type { EmailThread } from "@/lib/gmail";
import { meetingWhen, type MeetingAgenda } from "@/lib/mail-agenda";
import { shortcutKey } from "@/lib/mail-shortcuts";
import { useLinksOf } from "@/lib/numerisk/links";
import { trpc, trpcVanillaClient } from "@/lib/trpc/client";
import { EmailToEventButton } from "../EmailToEventButton";
import { ThreadDossier } from "../ThreadDossier";

/**
 * Colonne de droite de l'écran mail. Contenu provisoire : l'écran n'en connaît que
 * `DossierColumn`, `DossierRail` et `DossierGist`, à remplacer ensemble.
 */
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

function useThreadTasks(threadId: string | undefined) {
  const todos = trpc.entities.list.useQuery({ typeId: TODO_TYPE_ID, limit: 2000 }, { enabled: !!threadId, staleTime: 60_000 });
  const utils = trpc.useUtils();
  const tasks = (todos.data?.items ?? []).filter((e) => threadId && e.fields["mailThreadId"] === threadId);
  const toggle = async (id: string, done: boolean) => {
    await trpcVanillaClient.entities.update.mutate({ id, fields: { done } });
    await utils.entities.list.invalidate({ typeId: TODO_TYPE_ID });
  };
  return { tasks, toggle };
}

function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-t px-3.5 pb-3 pt-2.5 first:border-t-0" style={{ borderColor: "var(--border-subtle)" }}>
      <h3 className="flex min-h-7 items-center gap-2 text-[12.5px] font-semibold" style={{ color: "var(--text-secondary)" }}>
        {title}
        <span className="ml-auto flex items-center gap-0.5 font-normal">{aside}</span>
      </h3>
      {children}
    </section>
  );
}

function ActionRow({ icon, label, shortcut, onPress }: { icon: ReactNode; label: string; shortcut: string; onPress: () => void }) {
  return (
    <Button
      variant="ghost"
      onPress={onPress}
      className="-mx-2 h-9 min-h-9 w-[calc(100%+16px)] justify-start gap-2 rounded-md px-2 text-[13px] font-medium max-md:h-11 max-md:min-h-11"
    >
      {icon}
      <span className="flex-1 text-left">{label}</span>
      <Kbd className="h-[18px] min-h-0 min-w-[18px] justify-center px-1 py-0 max-md:hidden">{shortcut}</Kbd>
    </Button>
  );
}

const ICON = { width: 16, height: 16, color: "var(--text-secondary)" };

export function DossierColumn({ thread, accountId, note, contact, agendas, events, now, onOpenThread, onTicket, onTask, onArchive }: DossierProps) {
  const navigate = useNavigate();
  const { tasks, toggle } = useThreadTasks(thread?.id);
  if (!thread) return <TodayPanel />;
  const people = new Set(thread.messages.flatMap((m) => [m.from, ...m.to]).map((a) => a.email.toLowerCase()));
  const meetings = agendas.filter((a) => thread.labelIds.includes(a.labelId));
  const planned = events.filter(
    (e) => e.endAt > now && !meetings.some((a) => a.event.id === e.id) && e.attendees.some((a) => !a.self && people.has(a.email.toLowerCase())),
  );
  const last = thread.messages.at(-1);
  return (
    <div className="pb-5 text-[13px] leading-[19px]" style={{ color: "var(--text-primary)" }}>
      <Section title={note ? "Cette note" : "Ce mail"}>
        <MailTickets narrow accountId={accountId} thread={thread} subject={thread.messages[0]?.subject ?? ""} onArchive={onArchive} />
        {tasks.map((t) => {
          const done = t.fields["done"] === true;
          const text = typeof t.fields["text"] === "string" ? t.fields["text"] : "Tâche";
          return (
            <div key={t.id} className="flex min-h-9 items-center gap-2 max-md:min-h-11">
              <Checkbox className="[&_.checkbox\_\_control]:border [&_.checkbox\_\_control]:border-[var(--border-strong)]" isSelected={done} onChange={() => void toggle(t.id, !done)} aria-label={done ? `Rouvrir la tâche ${text}` : `Tâche faite : ${text}`} />
              <Button
                variant="ghost"
                size="sm"
                onPress={() => navigate("/todos")}
                className="h-auto min-h-8 min-w-0 flex-1 justify-start whitespace-normal rounded-md px-1 text-left text-[13px] font-medium"
                style={{ color: done ? "var(--text-muted)" : undefined }}
              >
                {text}
              </Button>
            </div>
          );
        })}
        <div className="mt-1 flex flex-col">
          {onTicket && <ActionRow icon={<Kanban style={ICON} aria-hidden />} label="Lier ou créer un ticket" shortcut={shortcutKey("ticket")} onPress={onTicket} />}
          {onTask && tasks.length === 0 && <ActionRow icon={<Checks style={ICON} aria-hidden />} label="En tâche, puis ranger" shortcut={shortcutKey("toTask")} onPress={onTask} />}
          {last && (
            <span className="-mx-2 flex [&_button]:w-full [&_button]:justify-start [&_button]:px-2 max-md:[&_button]:h-11">
              <EmailToEventButton message={last}>
                <span className="text-[13px] font-medium">Rendez-vous</span>
              </EmailToEventButton>
            </span>
          )}
        </div>
      </Section>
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
      {planned.length > 0 && (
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
      {contact && (
        <section className="border-t" style={{ borderColor: "var(--border-subtle)" }}>
          <ThreadDossier contact={contact} />
        </section>
      )}
    </div>
  );
}

/** Dossier replié : le rouvrir, et ses gestes. */
export function DossierRail({ onOpen, onTicket, onTask, thread }: Pick<DossierProps, "onTicket" | "onTask" | "thread"> & { onOpen: () => void }) {
  const last = thread?.messages.at(-1);
  const tool = (label: string, icon: ReactNode, onPress: () => void) => (
    <Tooltip content={label} placement="left">
      <Button variant="ghost" size="icon" aria-label={label} onPress={onPress} className="h-8 min-h-8 w-8 min-w-8" style={{ color: "var(--text-secondary)" }}>
        {icon}
      </Button>
    </Tooltip>
  );
  return (
    <aside
      aria-label="Dossier replié"
      className="flex w-11 shrink-0 flex-col items-center gap-1 border-l py-1.5"
      style={{ borderColor: "var(--border)", background: "var(--surface-0)" }}
    >
      {tool(`Ouvrir le dossier (${shortcutKey("foldDossier")})`, <SidebarSimple size={16} style={{ transform: "scaleX(-1)" }} />, onOpen)}
      {thread && <hr className="my-0.5 w-[18px]" style={{ borderColor: "var(--border)" }} />}
      {onTicket && tool(`Lier ou créer un ticket (${shortcutKey("ticket")})`, <Kanban size={16} />, onTicket)}
      {onTask && tool(`En tâche, puis ranger (${shortcutKey("toTask")})`, <Checks size={16} />, onTask)}
      {last && (
        <EmailToEventButton message={last} size="icon">
          <span className="sr-only">Rendez-vous</span>
        </EmailToEventButton>
      )}
    </aside>
  );
}

/** Sans colonne de droite, l'essentiel du dossier tient sous l'objet et l'ouvre. */
export function DossierGist({ thread, accountId, note, onOpen }: Pick<DossierProps, "accountId" | "note"> & { thread: EmailThread; onOpen: () => void }) {
  const tickets = useLinksOf(accountId, thread.id);
  const { tasks } = useThreadTasks(thread.id);
  const ticket = tickets.find((t) => t.category !== "TERMINE") ?? tickets[0];
  const open = tasks.filter((t) => t.fields["done"] !== true).length;
  if (note && !ticket && open === 0) return null;
  return (
    <Button
      variant="outline"
      onPress={onOpen}
      aria-label="Ouvrir le dossier"
      className="-mt-1 mb-3 h-10 min-h-10 w-full justify-start gap-2.5 rounded-lg px-2.5 text-[13px] font-normal max-md:h-[52px] max-md:min-h-[52px] max-md:text-[14px]"
      style={{ background: "var(--surface-1)", color: "var(--text-secondary)" }}
    >
      {ticket ? (
        <>
          <StateIcon category={ticket.category} size={13} />
          <span className="shrink-0 font-mono text-[11.5px]">{ticket.key}</span>
          <span className="min-w-0 truncate" style={{ color: "var(--text-primary)" }}>{ticket.title}</span>
        </>
      ) : (
        <b className="font-semibold" style={{ color: "var(--text-primary)" }}>Ticket, tâche, agenda</b>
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
