"use client";

import { ArrowCounterClockwise, CheckCircle, LinkBreak } from "@phosphor-icons/react";
import { useNavigate } from "react-router-dom";
import { Button } from "@supernote/ui";
import { MailConfirm } from "@/components/projets/MailConfirm";
import { PriorityMark, StateIcon, TicketKey, isoDay } from "@/components/projets/bits";
import { FeedbackIcon, useActionFeedback } from "@/lib/action-feedback";
import { formatAgo } from "@/lib/dateFormat";
import { useTicketMove } from "@/lib/numerisk/actions";
import { setLinkOff, type TicketLink } from "@/lib/numerisk/links";
import { useTicket } from "@/lib/numerisk/queries";
import { NumeriskError, useNumerisk } from "@/lib/numerisk/session";
import { Fine, IconTool, Small } from "./parts";

function DueText({ date, done }: { date: string; done: boolean }) {
  const late = !done && date < isoDay(new Date());
  const day = new Date(`${date}T12:00`).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" });
  return <span className="whitespace-nowrap" style={late ? { color: "var(--color-danger)" } : undefined}>{late ? "en retard, " : "pour "}{day}</span>;
}

/** Ticket lié, dans la colonne : tout ce qu'il faut savoir avant de le terminer. */
export function TicketCard({ link, load }: { link: TicketLink; load: boolean }) {
  const navigate = useNavigate();
  const { status } = useNumerisk();
  const query = useTicket(link.key, { load });
  const move = useTicketMove(link.key);
  const unlink = useActionFeedback();
  const detail = query.data;
  const ticket = detail ?? link;
  const done = ticket.category === "TERMINE";
  const lost = query.error instanceof NumeriskError && query.error.kind === "missing";
  const failure = move.error ?? unlink.error ?? (lost ? "Introuvable dans Numérisk : supprimé, déplacé vers un autre projet, ou masqué pour toi." : null);
  const old = status === "expired" || (query.error && !lost);
  const finishing = !move.finished && (!done || move.state !== "idle") && !lost && status === "connected";
  return (
    <div className="my-1 mb-1.5 rounded-lg border px-2.5 py-2" style={{ borderColor: "var(--border)", background: "var(--surface-0)" }}>
      <div className="flex items-start gap-2">
        <span className="flex h-[19px] items-center">
          <StateIcon category={ticket.category} size={16} />
        </span>
        <div className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <TicketKey>{link.key}</TicketKey>
            {detail && <PriorityMark priority={detail.priority} />}
          </span>
          <Button
            variant="ghost"
            aria-label={`Ouvrir le ticket ${link.key} : ${ticket.title}`}
            className="sn-hit -mx-1 h-auto min-h-0 max-w-full justify-start whitespace-normal rounded px-1 py-0 text-left text-[13px] leading-[19px] max-md:min-h-8"
            style={{ fontWeight: done ? 400 : 550, color: done ? "var(--text-secondary)" : "var(--text-primary)" }}
            onPress={() => navigate(`/projets?ticket=${link.key}`, { state: { from: `/mail?thread=${link.threadId}` } })}
          >
            {ticket.title}
          </Button>
          <Small>
            {[ticket.column, ticket.assignee].filter(Boolean).join(" · ")}
            {detail?.dueDate && (
              <>
                {" · "}
                <DueText date={detail.dueDate} done={done} />
              </>
            )}
            {old && query.dataUpdatedAt > 0 && ` · état d'${formatAgo(query.dataUpdatedAt).replace(/^à l'instant$/, "il y a un instant")}`}
          </Small>
        </div>
        <IconTool label={`Délier ${link.key} de ce mail`} icon={<LinkBreak size={14} aria-hidden />} onPress={() => void unlink.run(() => setLinkOff(link, true))} className="-mr-1.5 -mt-1.5" />
      </div>
      {(finishing || move.finished || failure) && (
        <div className="mt-1.5 flex flex-col items-start gap-2 pl-6">
          {move.finished && <Fine role="status">Terminé, le mail est parti : Annuler ne le rattrape pas.</Fine>}
          {failure && <Fine role="alert">{failure}</Fine>}
          {finishing && (
            <Button size="sm" variant="outline" onPress={move.finish} className="px-2.5 text-[13px] max-md:h-10">
              <FeedbackIcon state={move.state} error={move.error} size={14} idle={<CheckCircle size={14} aria-hidden />} />
              Terminer
            </Button>
          )}
          {move.finished && (
            <Button size="sm" variant="outline" onPress={move.undo} aria-label={`Annuler : remettre dans « ${move.undoTo} »`} className="px-2.5 text-[13px] max-md:h-10">
              <FeedbackIcon state={move.state} error={move.error} size={14} idle={<ArrowCounterClockwise size={14} aria-hidden />} />
              Annuler
            </Button>
          )}
        </div>
      )}
      {move.asking && <div className="mt-1.5"><MailConfirm {...move.asking} /></div>}
    </div>
  );
}
