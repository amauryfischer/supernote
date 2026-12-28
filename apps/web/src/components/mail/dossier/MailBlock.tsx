"use client";

import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Buildings, CalendarBlank, CalendarCheck, CheckCircle, Checks, DownloadSimple, Kanban, LinkSimple, PencilSimple, WarningCircle } from "@phosphor-icons/react";
import { Button, Checkbox, Kbd } from "@supernote/ui";
import { ConnectNotice, TicketKey, dayIn, errorText } from "@/components/projets/bits";
import { useMailTickets } from "@/components/projets/useMailTickets";
import { FeedbackIcon, useActionFeedback } from "@/lib/action-feedback";
import type { CalEventRow } from "@supernote/ipc";
import { meetingWhen } from "@/lib/mail-agenda";
import { formatAgo } from "@/lib/dateFormat";
import { parseEmailBody } from "@/lib/email-quote";
import type { EmailThread } from "@/lib/gmail";
import { shortcutKey } from "@/lib/mail-shortcuts";
import type { TicketItem } from "@/lib/numerisk/api";
import { pourSlot, whyNotPour, type ClientSheet, type Exchange } from "@/lib/numerisk/clients";
import { linkTicket } from "@/lib/numerisk/links";
import { usePendingSend } from "@/lib/numerisk/once";
import { openClientPanel, openMeetingPanel, openTicketPanel } from "@/lib/numerisk/panel";
import { ROOT, useEpic } from "@/lib/numerisk/queries";
import { NumeriskError, useNumerisk } from "@/lib/numerisk/session";
import { likelyTicket } from "@/lib/numerisk/text";
import { EmailToEventButton } from "../EmailToEventButton";
import type { DossierProps } from "./DossierColumn";
import { TicketCard } from "./TicketCard";
import { ActionRow, DASHED, ICON, IconTool, Offer, QuickAction, Section, Small } from "./parts";
import { sureClient, useSettled, type DossierClient } from "./useDossierClient";
import { pourTarget } from "./pour-target";
import type { useThreadTasks } from "./useThreadTasks";

/** Un ticket ouvert d'un projet du client, quand ses mots recoupent ceux du mail. */
function useProjectTicket(thread: EmailThread, sheet: ClientSheet | undefined, skip: ReadonlySet<string>): TicketItem | null {
  // Deux lectures par projet : on attend que le mail soit vraiment lu.
  const opts = { load: useSettled(thread.id, 1500), staleTime: 30 * 60_000 };
  const first = useEpic(sheet?.projets[0], opts).data;
  const second = useEpic(sheet?.projets[1], opts).data;
  return useMemo(() => {
    const tickets = [...((sheet?.projets[0] && first?.tickets) || []), ...((sheet?.projets[1] && second?.tickets) || [])].filter((t) => !skip.has(t.key));
    if (!sheet || !tickets.length) return null;
    return likelyTicket(tickets, [thread.messages[0]?.subject, ...thread.messages.map((m) => parseEmailBody(m.bodyText || m.snippet).body)].join("\n"), sheet.nom);
  }, [sheet, first, second, thread.messages, skip]);
}

/** Lecture ratée : ce qui reste à l'écran date, et comment relire. */
function Trouble({ error, at }: { error: unknown; at: number }) {
  const client = useQueryClient();
  const retry = useActionFeedback();
  if (!(error instanceof NumeriskError) || ["auth", "missing", "disabled"].includes(error.kind)) return null;
  const denied = error.kind === "forbidden";
  return (
    <div role="status" className="mb-1.5 mt-1 flex items-center gap-2 rounded-lg border py-1.5 pl-2.5 pr-1.5 text-[12.5px] leading-[17px]" style={{ borderColor: "var(--border-strong)", background: "var(--surface-0)" }}>
      <WarningCircle aria-hidden style={{ ...ICON, width: 15, height: 15 }} />
      <p className="min-w-0 flex-1">
        {error.kind === "offline" ? "Tu es hors ligne." : errorText(error)}
        {!denied && at > 0 && ` Ce qui s'affiche date d'${formatAgo(at).replace(/^à l'instant$/, "il y a un instant")}.`}
      </p>
      {!denied && (
        <Button
          size="sm"
          variant="ghost"
          className="shrink-0 px-2 text-[13px] max-md:h-10"
          isDisabled={retry.isPending}
          onPress={() => void retry.run(() => client.refetchQueries({ queryKey: [ROOT], type: "active", predicate: (q) => q.state.status === "error" }))}
        >
          <FeedbackIcon state={retry.isPending ? "pending" : "idle"} size={13} idle={null} />
          Réessayer
        </Button>
      )}
    </div>
  );
}

/** « Ce mail » : ses tickets, ses tâches, et le verser chez le client. */
export function MailBlock({ thread, accountId, note, onTicket, onTask, onArchive, dossier, sheet, exchanges, error, at, tasks, onMeeting, noted, now }: Pick<DossierProps, "accountId" | "note" | "onTicket" | "onTask" | "onArchive"> & {
  thread: EmailThread;
  dossier: DossierClient;
  sheet: ClientSheet | undefined;
  exchanges: readonly Exchange[];
  error: unknown;
  /** Dernière lecture réussie de la fiche. */
  at: number;
  tasks: ReturnType<typeof useThreadTasks>;
  /** Absent tant que l'agenda n'est pas connecté. */
  onMeeting: (() => void) | null;
  /** Réunions dont la description cite déjà ce mail. */
  noted: readonly CalEventRow[];
  now: number;
}) {
  const navigate = useNavigate();
  const { enabled, status } = useNumerisk();
  const { links, cited, stuck, justDone } = useMailTickets(accountId, thread, dossier.settled);
  const linking = useActionFeedback();
  const taken = links.map((l) => l.key).join();
  const skip = useMemo(() => new Set(taken.split(",")), [taken]);
  const likely = useProjectTicket(thread, sheet, skip);
  const offers = cited.length ? cited : likely ? [likely] : [];
  const subject = thread.messages[0]?.subject ?? "";
  const last = thread.messages.at(-1);
  const client = sureClient(dossier);
  const poured = useMemo(() => new Set(exchanges.map((e) => e.messageId).filter(Boolean)), [exchanges]);
  const { message, done } = pourTarget(thread, dossier.self, poured);
  const canPour = enabled && !note && message !== undefined && (dossier.client !== null || dossier.several.length > 0);
  const waiting = usePendingSend(client && message ? pourSlot(client.id, message) : "");
  const pourNote = waiting && !done ? "Parti sans réponse : ouvre pour vérifier." : message && whyNotPour(message) ? "Impossible pour ce message : ouvre pour savoir pourquoi." : null;
  const canAttach = enabled && !dossier.client && !dossier.several.length;
  const offerClient = canAttach && dossier.address !== null && !dossier.finding;
  const attach = () => openClientPanel({ accountId, thread, note, mode: "pick" });
  const bare = !links.length && !stuck && !offers.length && !tasks.tasks.length && !noted.length;
  const today = dayIn(0);
  return (
    <Section
      title={note ? "Cette note" : "Ce mail"}
      aside={
        !bare && (
          <span className="-mr-2 flex">
            {onTicket && <IconTool label="Lier ou créer un ticket" shortcut={shortcutKey("ticket")} icon={<Kanban size={16} aria-hidden />} onPress={onTicket} />}
            {onMeeting && <IconTool label="En parler en réunion" icon={<CalendarBlank size={16} aria-hidden />} onPress={onMeeting} />}
            {last && !onMeeting && (
              <span className="flex [&_button]:!size-8 [&_button]:!min-h-8 max-md:[&_button]:!size-11">
                <EmailToEventButton message={last} size="icon">
                  <span className="sr-only">Rendez-vous</span>
                </EmailToEventButton>
              </span>
            )}
            {onTask && <IconTool label="En tâche, puis ranger" shortcut={shortcutKey("toTask")} icon={<Checks size={16} aria-hidden />} onPress={onTask} />}
            {canAttach && !offerClient && <IconTool label="Choisir le client" shortcut={shortcutKey("client")} icon={<Buildings size={16} aria-hidden />} onPress={attach} />}
          </span>
        )
      }
    >
      {enabled && status !== "connected" && (!note || links.length > 0) && (
        <div className="mb-1.5 mt-1">
          <ConnectNotice compact />
        </div>
      )}
      {status === "connected" && <Trouble error={error} at={at} />}
      {links.map((l) => (
        <TicketCard key={l.key} link={l} load={dossier.settled} />
      ))}
      {stuck && (
        <Offer
          icon={<WarningCircle size={16} aria-hidden style={{ color: "var(--color-danger)" }} />}
          small={stuck.key ? `${stuck.key} créé, il reste une étape` : "ticket parti sans réponse"}
          action={
            <Button size="sm" variant="ghost" className={DASHED} style={{ borderColor: "var(--border-strong)" }} onPress={() => openTicketPanel({ thread: { accountId, threadId: thread.id, subject } })}>
              Reprendre
            </Button>
          }
        >
          {stuck.text}
        </Offer>
      )}
      {offers.map((t) => (
        <Offer
          key={t.key}
          icon={<LinkSimple size={16} aria-hidden style={{ color: "var(--text-muted)" }} />}
          small={cited.length ? "cité dans ce mail, pas lié" : "dans le projet du client, pas lié"}
          action={
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Lier ce mail au ticket ${t.key}`}
              className={DASHED}
              style={{ borderColor: "var(--border-strong)" }}
              isDisabled={linking.isPending}
              onPress={() => void linking.run(() => linkTicket({ accountId, threadId: thread.id, subject }, t))}
            >
              <FeedbackIcon state={linking.state} error={linking.error} size={14} idle={null} />
              Lier
            </Button>
          }
        >
          <TicketKey>{t.key}</TicketKey> {t.title}
        </Offer>
      ))}
      {tasks.tasks.map((t) => {
        const isDone = t.fields["done"] === true;
        const text = typeof t.fields["text"] === "string" ? t.fields["text"] : "Tâche";
        const due = typeof t.fields["dueDate"] === "string" ? t.fields["dueDate"].slice(0, 10) : "";
        return (
          <div key={t.id} className="flex min-h-9 items-start gap-1 py-1 pl-[11px] max-md:min-h-11">
            <Checkbox className="sn-checkbox-outline mt-0.5" isSelected={isDone} onChange={() => void tasks.toggle(t.id, !isDone)} aria-label={isDone ? `Rouvrir la tâche ${text}` : `Tâche faite : ${text}`} />
            <Button
              variant="ghost"
              size="sm"
              onPress={() => navigate("/todos")}
              className="sn-hit h-auto min-h-0 min-w-0 flex-1 justify-start whitespace-normal rounded-md px-1 py-0 text-left text-[13px] font-medium leading-[19px]"
              style={{ color: isDone ? "var(--text-muted)" : "var(--text-primary)" }}
            >
              <span>
                {text}
                {due && !isDone && (
                  <small className="block text-[12px] font-normal" style={{ color: due < today ? "var(--color-danger)" : "var(--text-muted)" }}>
                    {due < today ? "en retard, " : "pour "}
                    {due === today ? "aujourd'hui" : due === dayIn(1) ? "demain" : new Date(`${due}T12:00`).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" })}
                  </small>
                )}
              </span>
            </Button>
          </div>
        );
      })}
      {noted.map((e) => (
        <div key={e.id} className="flex items-start gap-2 py-1.5 pl-[11px]">
          <CalendarCheck size={16} aria-hidden className="mt-px shrink-0" style={{ color: "var(--color-success)" }} />
          <p className="min-w-0 flex-1">
            {e.summary || "(sans titre)"}
            <Small>à l'ordre du jour, {meetingWhen(e.startAt, now)}</Small>
          </p>
          <IconTool label="Modifier la réunion" icon={<PencilSimple size={14} aria-hidden />} onPress={() => openMeetingPanel({ accountId, thread, note, eventId: e.id })} className="-mr-2 -mt-1.5" />
        </div>
      ))}
      {bare && (
        <div className="flex gap-1.5 pt-1 [&_button]:h-8 [&_button]:min-h-8 [&_button]:flex-auto [&_button]:justify-center [&_button]:gap-1.5 [&_button]:border [&_button]:px-1.5 [&_button]:text-[13px] [&_button]:font-medium [&_svg]:m-0 max-md:[&_button]:h-11 max-md:[&_button]:min-h-11">
          {onTicket && <QuickAction text="Ticket" label="Lier ou créer un ticket" shortcut={shortcutKey("ticket")} icon={<Kanban style={ICON} aria-hidden />} onPress={onTicket} />}
          {onTask && <QuickAction text="Tâche" label="En tâche, puis ranger" shortcut={shortcutKey("toTask")} icon={<Checks style={ICON} aria-hidden />} onPress={onTask} />}
          {onMeeting ? (
            <QuickAction text="Réunion" label="Noter ce sujet dans une réunion, en caler ou en proposer une" icon={<CalendarBlank style={ICON} aria-hidden />} onPress={onMeeting} />
          ) : (
            last && <EmailToEventButton message={last}>Rendez-vous</EmailToEventButton>
          )}
        </div>
      )}
      {canPour && (
        <div className="mt-1.5">
          <Button
            variant="ghost"
            size="sm"
            className="h-8 min-h-8 w-full justify-center gap-1.5 border px-2 text-[13px] font-medium [&>svg]:m-0 max-md:h-11 max-md:min-h-11"
            onPress={() => openClientPanel({ accountId, thread, note, mode: "pour" })}
          >
            {done ? <CheckCircle weight="fill" aria-hidden style={{ ...ICON, color: "var(--color-success)" }} /> : <DownloadSimple aria-hidden style={ICON} />}
            {done ? "Versé dans les Échanges" : "Verser dans les Échanges"}
            <Kbd className="h-[18px] min-h-0 min-w-[18px] justify-center px-1 py-0 max-md:hidden">{shortcutKey("pour")}</Kbd>
          </Button>
          {pourNote && <Small>{pourNote}</Small>}
        </div>
      )}
      {(bare ? canAttach : offerClient) && <ActionRow icon={<Buildings style={ICON} aria-hidden />} label="Choisir le client" shortcut={shortcutKey("client")} onPress={attach} />}
      {justDone && onArchive && (
        <div className="flex items-center justify-between gap-2 pl-[11px] text-xs" style={{ color: "var(--text-muted)" }}>
          <span>Le mail reste dans ta boîte.</span>
          <Button size="sm" variant="ghost" className="px-2 text-[13px] max-md:h-10" onPress={onArchive}>
            <CheckCircle size={14} aria-hidden />
            Ranger
            <Kbd className="max-md:hidden">{shortcutKey("archive")}</Kbd>
          </Button>
        </div>
      )}
    </Section>
  );
}
