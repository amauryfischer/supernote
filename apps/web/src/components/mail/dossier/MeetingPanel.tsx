"use client";

import { useEffect, useMemo, useState } from "react";
import { CalendarBlank, CalendarCheck, CalendarPlus, Check, MagnifyingGlass, PencilSimple } from "@phosphor-icons/react";
import type { CalEventRow } from "@supernote/ipc";
import { Button, Checkbox, Input, Textarea } from "@supernote/ui";
import { canEditCalendar } from "@/components/agenda/EventBlock";
import { EventEditorModal } from "@/components/agenda/EventEditorModal";
import { useEventWrites, type EventDraft } from "@/components/agenda/useEventWrites";
import { PanelFrame } from "@/components/projets/PanelFrame";
import { useIsMobile } from "@/hooks/useIsMobile";
import { FeedbackIcon, useActionFeedback } from "@/lib/action-feedback";
import { appendTopic, mailTopic, plainDescription } from "@/lib/agenda/description";
import { formatDayLong, formatSpan } from "@/lib/agenda/dates";
import { buildEventDraft } from "@/lib/email-to-event";
import type { EmailThread } from "@/lib/gmail";
import { meetingWhen } from "@/lib/mail-agenda";
import { addressForm, freeSlots, slotsAnswer } from "@/lib/mail-parapheur";
import { MEETING_PANEL_EVENT, type MeetingPanelTarget } from "@/lib/numerisk/panel";
import { Fine, Small } from "./parts";
import { eventsWith, useDossierClient } from "./useDossierClient";
import { useUpcoming } from "./useUpcoming";

const HOUR_MS = 3_600_000;
const SHOWN = 8;
const ROW = "h-auto min-h-9 w-full justify-start gap-2 whitespace-normal rounded-md px-2 py-1 text-left text-[13px] font-medium max-md:min-h-11";
const DAY = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

type Tab = "existing" | "new" | "propose";

interface HostProps {
  selfAddresses: readonly string[];
  openThreadId: string | null;
  onArchive: (() => void) | undefined;
  onDraft: (threadId: string, text: string) => void;
}

/** Monté une fois : la colonne peut être repliée quand le panneau s'ouvre. */
export function MeetingPanelHost(props: HostProps) {
  const [target, setTarget] = useState<MeetingPanelTarget | null>(null);
  useEffect(() => {
    const open = (e: Event) => setTarget((e as CustomEvent<MeetingPanelTarget>).detail);
    window.addEventListener(MEETING_PANEL_EVENT, open);
    return () => window.removeEventListener(MEETING_PANEL_EVENT, open);
  }, []);
  return target && <MeetingPanel key={target.thread.id} {...props} target={target} onClose={() => setTarget(null)} />;
}

function otherParty(thread: EmailThread, self: readonly string[]): string | null {
  const mine = new Set(self.map((a) => a.toLowerCase()));
  const recent = [...thread.messages].reverse();
  return [...recent.map((m) => m.from), ...recent.flatMap((m) => m.to)].find((p) => p.email.includes("@") && !mine.has(p.email.toLowerCase()))?.email ?? null;
}

function MeetingPanel({ target, selfAddresses, openThreadId, onArchive, onDraft, onClose }: HostProps & { target: MeetingPanelTarget; onClose: () => void }) {
  const { thread, accountId, note } = target;
  const isMobile = useIsMobile();
  const [now] = useState(() => Date.now());
  const upcoming = useUpcoming(now);
  const writes = useEventWrites(upcoming.accountId);
  const dossier = useDossierClient(thread, accountId, note);
  const subject = (thread.messages[0]?.subject ?? "").replace(/^(?:(?:re|fwd?|tr)\s*:\s*)+/i, "").trim();
  const party = otherParty(thread, selfAddresses);
  const [tab, setTab] = useState<Tab>("existing");
  const [eventId, setEventId] = useState(target.eventId ?? null);
  const [topic, setTopic] = useState(subject ? `• ${subject}` : "");
  const [editing, setEditing] = useState<{ event: CalEventRow | null; startAt: number } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const slots = useMemo(() => freeSlots(upcoming.events, new Date(now), 5), [upcoming.events, now]);
  const event = upcoming.events.find((e) => e.id === eventId) ?? null;
  const archive = openThreadId === thread.id ? onArchive : undefined;
  const text = mailTopic(topic, thread.id);

  if (editing) {
    const ev = editing.event;
    return (
      <EventEditorModal
        isOpen
        isMobile={isMobile}
        mode={ev ? "edit" : "create"}
        calendars={upcoming.calendars}
        initial={
          ev
            ? {
                calendarId: ev.calendarId,
                summary: ev.summary,
                description: appendTopic(ev.description, text),
                location: ev.location,
                allDay: ev.allDay,
                startAt: ev.startAt,
                endAt: ev.endAt,
                attendees: ev.attendees.filter((a) => !a.self).map((a) => a.email),
              }
            : { summary: subject, description: text, startAt: editing.startAt, endAt: editing.startAt + HOUR_MS, attendees: party ? [party] : [] }
        }
        onClose={() => setEditing(null)}
        onSave={async (draft: EventDraft) => {
          if (ev) await writes.update(ev, draft);
          else await writes.create(draft);
          setDone(`${ev ? "Réunion modifiée" : "Réunion calée"} : ${draft.summary || "(sans titre)"}, ${meetingWhen(draft.startAt, now)}.`);
        }}
      />
    );
  }

  const tabs: [Tab, string][] = [["existing", "Déjà prévue"], ["new", "En caler une"], ...(party && !note ? [["propose", "Proposer"] as [Tab, string]] : [])];
  return (
    <PanelFrame title="En parler en réunion" icon={<CalendarBlank size={15} aria-hidden className="shrink-0" style={{ color: "var(--text-muted)" }} />} subtitle={subject} onClose={onClose}>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-4 pt-3 text-[13px]">
        {done ? (
          <>
            <p role="status" className="flex items-center gap-2 font-medium">
              <Check size={15} weight="bold" aria-hidden style={{ color: "var(--color-success)" }} />
              {done}
            </p>
            <Fine>Le lien vers ce mail est dans sa description : tu le rouvriras depuis l'agenda.</Fine>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" className="max-md:h-11" onPress={onClose}>Garder le mail ici</Button>
              {archive && (
                <Button
                  variant="primary"
                  className="max-md:h-11"
                  onPress={() => {
                    onClose();
                    archive();
                  }}
                >
                  Classer le mail
                </Button>
              )}
            </div>
          </>
        ) : event ? (
          <TopicForm
            event={event}
            now={now}
            topic={topic}
            onTopic={setTopic}
            onBack={() => setEventId(null)}
            onEdit={() => setEditing({ event, startAt: event.startAt })}
            onSave={(notify) => writes.addTopic(event, text, notify)}
            onClose={onClose}
            onArchive={archive}
          />
        ) : (
          <>
            <div role="group" aria-label="Comment en parler" className="flex gap-0.5 rounded-[var(--radius-md)] p-0.5" style={{ background: "var(--surface-2)" }}>
              {tabs.map(([key, label]) => (
                <Button
                  key={key}
                  variant="ghost"
                  aria-pressed={tab === key}
                  className="h-10 min-h-10 min-w-0 flex-1 px-1 text-[12.5px] md:h-8 md:min-h-8"
                  style={tab === key ? { background: "var(--surface-1)", color: "var(--text-primary)", boxShadow: "var(--shadow-sm)" } : { color: "var(--text-muted)" }}
                  onPress={() => setTab(key)}
                >
                  <span className="truncate">{label}</span>
                </Button>
              ))}
            </div>
            {tab === "existing" ? (
              <EventPicker
                events={upcoming.events.filter((e) => canEditCalendar(upcoming.calendars, e.calendarId) && !e.id.startsWith("local-"))}
                near={new Set(eventsWith(upcoming.events, now, thread, dossier, undefined).map((e) => e.id))}
                loading={upcoming.loading}
                now={now}
                onPick={setEventId}
              />
            ) : tab === "new" ? (
              <NewMeeting thread={thread} slots={slots} now={now} onPick={(startAt) => setEditing({ event: null, startAt })} />
            ) : (
              <Propose
                slots={slots}
                onUse={(chosen) => {
                  onClose();
                  onDraft(thread.id, slotsAnswer(chosen, addressForm(thread.messages.at(-1)?.bodyText ?? "")));
                }}
              />
            )}
          </>
        )}
      </div>
    </PanelFrame>
  );
}

function EventPicker({ events, near, loading, now, onPick }: { events: readonly CalEventRow[]; near: ReadonlySet<string>; loading: boolean; now: number; onPick: (id: string) => void }) {
  const [query, setQuery] = useState("");
  const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const q = fold(query.trim());
  const series = new Set<string>();
  // Sans recherche, une réunion récurrente ne montre que sa prochaine date.
  const hits = q
    ? events.filter((e) => fold(`${e.summary} ${e.attendees.map((a) => `${a.name} ${a.email}`).join(" ")}`).includes(q))
    : events.filter((e) => !e.recurringEventId || (!series.has(e.recurringEventId) && series.add(e.recurringEventId)));
  const shown = [...hits.filter((e) => near.has(e.id)), ...hits.filter((e) => !near.has(e.id))].slice(0, SHOWN);
  return (
    <>
      <Input
        autoFocus
        aria-label="Chercher une réunion"
        placeholder="Titre ou personne"
        value={query}
        startContent={<MagnifyingGlass size={14} aria-hidden />}
        className="max-md:min-h-11 max-md:text-base"
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.repeat || !q || !shown[0]) return;
          e.preventDefault();
          onPick(shown[0].id);
        }}
      />
      <div className="flex flex-col">
        {shown.map((e) => (
          <Button key={e.id} variant="ghost" className={ROW} onPress={() => onPick(e.id)}>
            <CalendarBlank aria-hidden style={{ width: 15, height: 15, color: "var(--text-muted)" }} />
            <span className="min-w-0 flex-1">
              {e.summary || "(sans titre)"}
              {near.has(e.id) && <Small>avec les personnes de ce mail</Small>}
            </span>
            <span className="shrink-0 text-[12px] font-normal" style={{ color: "var(--text-muted)" }}>{meetingWhen(e.startAt, now)}</span>
          </Button>
        ))}
        {!shown.length && <p className="px-2 py-1" style={{ color: "var(--text-muted)" }}>{loading ? "Lecture de l'agenda…" : q ? "Aucune réunion de ce nom dans les 60 jours." : "Aucune réunion modifiable dans les 60 jours."}</p>}
        {hits.length > SHOWN && <p className="px-2 py-1 text-[12px]" style={{ color: "var(--text-muted)" }}>Les {SHOWN} premières sur {hits.length}. Cherche pour trouver les autres.</p>}
      </div>
    </>
  );
}

function TopicForm({ event, now, topic, onTopic, onBack, onEdit, onSave, onClose, onArchive }: {
  event: CalEventRow;
  now: number;
  topic: string;
  onTopic: (text: string) => void;
  onBack: () => void;
  onEdit: () => void;
  onSave: (notify: boolean) => Promise<void>;
  onClose: () => void;
  onArchive: (() => void) | undefined;
}) {
  const isMobile = useIsMobile();
  const [notify, setNotify] = useState(false);
  const save = useActionFeedback();
  const guests = event.attendees.filter((a) => !a.self).length;
  const host = event.attendees.find((a) => a.organizer && !a.self);
  const current = plainDescription(event.description);
  const submit = (then?: () => void) => {
    if (save.isPending || !topic.trim()) return;
    void save.run(async () => {
      await onSave(notify);
      onClose();
      then?.();
    });
  };
  return (
    <>
      <div className="flex items-start gap-2 max-md:flex-wrap">
        <p className="min-w-0 flex-1 font-semibold max-md:basis-full">
          {event.summary || "(sans titre)"}
          <Small>
            {formatDayLong(event.startAt)}, {formatSpan(event)}
            {event.recurringEventId ? ". Réunion récurrente : seule cette date change." : ""}
          </Small>
        </p>
        <Button size="sm" variant="ghost" className="shrink-0 px-2 text-[13px] max-md:-ml-2 max-md:h-11" onPress={onBack}>Une autre</Button>
        <Button size="sm" variant="ghost" className="shrink-0 px-2 text-[13px] max-md:h-11" onPress={onEdit}>
          <PencilSimple size={14} aria-hidden />
          Tout modifier
        </Button>
      </div>
      {current && (
        <p className="max-h-36 overflow-y-auto whitespace-pre-wrap rounded-lg px-2.5 py-2 text-[12.5px] leading-[18px] [overflow-wrap:anywhere]" style={{ background: "var(--surface-2)", color: "var(--text-secondary)" }}>
          {current}
        </p>
      )}
      <Textarea
        aria-label="Sujet à ajouter à la description"
        autoFocus={!isMobile}
        value={topic}
        rows={3}
        className="min-h-20 text-[13px] leading-5 max-md:text-base"
        onChange={(e) => onTopic(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey)) return;
          e.preventDefault();
          submit(onArchive);
        }}
      />
      <Fine>
        Ajouté à la fin de la description, avec le lien vers ce mail.
        {guests > 0 && ` ${guests > 1 ? `Les ${guests} invités pourront` : "L'invité pourra"} le lire, mais pas ouvrir le mail.`}
        {host && ` Organisée par ${host.name || host.email} : ton ajout peut rester dans ta copie, ou être refusé.`}
      </Fine>
      {guests > 0 && !host && (
        <Checkbox className="sn-checkbox-outline" isSelected={notify} onChange={setNotify}>Prévenir les invités par e-mail</Checkbox>
      )}
      {save.error && <Fine role="alert">Rien n'a été ajouté : {save.error}</Fine>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant={onArchive ? "ghost" : "primary"} className="max-md:h-11" isDisabled={!topic.trim() || save.isPending} onPress={() => submit()}>
          Ajouter
        </Button>
        {onArchive && (
          <Button variant="primary" className="max-md:h-11" isDisabled={!topic.trim() || save.isPending} onPress={() => submit(onArchive)}>
            <FeedbackIcon state={save.state} error={save.error} size={14} idle={<CalendarCheck size={14} aria-hidden />} />
            Ajouter et classer le mail
          </Button>
        )}
      </div>
    </>
  );
}

function NewMeeting({ thread, slots, now, onPick }: { thread: EmailThread; slots: readonly Date[]; now: number; onPick: (startAt: number) => void }) {
  const cited = useMemo(() => {
    const last = thread.messages.at(-1);
    const at = last ? buildEventDraft(last).start?.getTime() : undefined;
    return at && at > now ? at : null;
  }, [thread, now]);
  const row = (at: number, small?: string) => (
    <Button key={`${small ?? ""}${at}`} variant="ghost" className={ROW} onPress={() => onPick(at)}>
      <CalendarPlus aria-hidden style={{ width: 15, height: 15, color: "var(--text-muted)" }} />
      <span className="min-w-0 flex-1 first-letter:uppercase">
        {DAY.format(at)}
        {small && <Small>{small}</Small>}
      </span>
    </Button>
  );
  return (
    <div className="flex flex-col">
      {cited && row(cited, "date citée dans le mail")}
      {slots.map((d) => row(d.getTime()))}
      <Button variant="ghost" className={ROW} style={{ color: "var(--text-secondary)" }} onPress={() => onPick(slots[0]?.getTime() ?? now + HOUR_MS)}>
        <PencilSimple aria-hidden style={{ width: 15, height: 15 }} />
        Une autre date
      </Button>
      <p className="px-2 pt-1 text-[12px]" style={{ color: "var(--text-muted)" }}>Une heure libre dans ton agenda. Tu relis tout avant que l'invitation parte.</p>
    </div>
  );
}

function Propose({ slots, onUse }: { slots: readonly Date[]; onUse: (chosen: Date[]) => void }) {
  const [off, setOff] = useState<ReadonlySet<number>>(() => new Set([3, 4]));
  const chosen = slots.filter((_, i) => !off.has(i));
  return (
    <>
      <div className="flex flex-col">
        {slots.map((d, i) => (
          <Checkbox
            key={d.getTime()}
            className="sn-checkbox-outline min-h-9 px-2 max-md:min-h-11"
            isSelected={!off.has(i)}
            onChange={(on) =>
              setOff((prev) => {
                const next = new Set(prev);
                if (on) next.delete(i);
                else next.add(i);
                return next;
              })
            }
          >
            <span className="inline-block first-letter:uppercase">{DAY.format(d)}</span>
          </Checkbox>
        ))}
      </div>
      <Fine>Des heures libres dans ton agenda. Le texte se met dans ta réponse : rien ne part tant que tu n'envoies pas.</Fine>
      <div className="flex justify-end">
        <Button variant="primary" className="max-md:h-11" isDisabled={!chosen.length} onPress={() => onUse(chosen)}>Mettre dans la réponse</Button>
      </div>
    </>
  );
}
