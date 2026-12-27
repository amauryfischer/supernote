"use client";

import { ArrowCounterClockwise, Check } from "@phosphor-icons/react";
import { Button } from "@supernote/ui";
import { FeedbackIcon } from "@/lib/action-feedback";
import { useTicketMove } from "@/lib/numerisk/actions";
import type { TicketItem } from "@/lib/numerisk/api";
import { useNumerisk } from "@/lib/numerisk/session";
import { DueDate, PriorityMark, StateIcon, TicketKey } from "./bits";

/** Ligne de ticket de la page Projets ; au survol ou au clavier, on le termine sans l'ouvrir. */
export function TicketRow({
  ticket,
  context,
  showDue = true,
  selected = false,
  onPress,
}: {
  ticket: TicketItem;
  /** Ce qui situe le ticket : son epic dans mes tickets, colonne et responsable dans un epic. */
  context: string;
  showDue?: boolean;
  selected?: boolean;
  onPress: () => void;
}) {
  const { status } = useNumerisk();
  const move = useTicketMove(ticket.key);
  const done = ticket.category === "TERMINE";
  const undo = move.finished;
  return (
    <div className="group flex min-w-0 flex-col rounded-md" style={{ background: selected ? "var(--accent-subtle)" : undefined }}>
      <div className="relative flex min-w-0 items-center">
        <Button
          variant="ghost"
          data-kb-item
          aria-current={selected || undefined}
          aria-label={`${ticket.key} ${ticket.title}${ticket.column ? `, ${ticket.column}` : ""}`}
          onPress={onPress}
          className={`h-auto min-h-11 min-w-0 flex-1 justify-start gap-2.5 whitespace-normal rounded-md px-2 py-1 text-left font-normal md:min-h-10 ${undo ? "" : "md:group-focus-within:pr-[13rem] md:group-hover:pr-[13rem]"}`}
        >
          <StateIcon category={ticket.category} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-[13px] leading-snug max-md:line-clamp-2 max-md:whitespace-normal" style={{ color: done ? "var(--text-muted)" : "var(--text-primary)" }}>
              {ticket.title}
            </span>
            <span className="flex min-w-0 items-center gap-1.5 text-[11.5px]" style={{ color: "var(--text-muted)" }}>
              <TicketKey>{ticket.key}</TicketKey>
              {context && <span className="truncate">{context}</span>}
            </span>
          </span>
          {!done && <PriorityMark priority={ticket.priority} />}
          {showDue && <DueDate date={ticket.dueDate} done={done} />}
        </Button>
        {status === "connected" && (undo || (!done && ticket.category !== "")) && (
          <Button
            key={undo ? "undo" : "finish"}
            variant="secondary"
            size="sm"
            aria-label={undo ? `Annuler : remettre ${ticket.key} dans « ${move.undoTo} »` : `Terminer ${ticket.key} : envoie un mail aux porteurs et abonnés`}
            onPress={undo ? move.undo : move.finish}
            className={`mx-1 shrink-0 gap-1.5 px-2 text-[12px] ${undo || move.state !== "idle" ? "" : "max-md:hidden md:absolute md:right-0 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100"}`}
          >
            <FeedbackIcon state={move.state} error={move.error} size={14} idle={undo ? <ArrowCounterClockwise size={14} aria-hidden /> : <Check size={14} aria-hidden />} />
            {undo ? "Annuler" : "Terminer, mail aux porteurs"}
          </Button>
        )}
      </div>
      {move.error && <p role="alert" className="px-2 pb-1 text-xs" style={{ color: "var(--color-danger)" }}>{move.error}</p>}
    </div>
  );
}
