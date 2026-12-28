"use client";

import { useEffect, useRef } from "react";
import { ArrowCounterClockwise, Check, LinkBreak } from "@phosphor-icons/react";
import { useNavigate } from "react-router-dom";
import { Button, Tooltip } from "@supernote/ui";
import { FeedbackIcon, useActionFeedback } from "@/lib/action-feedback";
import { useTicketMove } from "@/lib/numerisk/actions";
import { setLinkOff, type TicketLink } from "@/lib/numerisk/links";
import { useTicket } from "@/lib/numerisk/queries";
import { NumeriskError, useNumerisk } from "@/lib/numerisk/session";
import { MailConfirm } from "./MailConfirm";
import { StateIcon, TicketKey } from "./bits";

/** Ticket lié à un mail : son état, le terminer (ou annuler), l'ouvrir, le délier. */
export function LinkedTicket({
  link,
  onLeave,
  autoFocusDone = false,
  narrow = false,
}: {
  link: TicketLink;
  /** Dans le panneau : ferme avant d'ouvrir le ticket. */
  onLeave?: () => void;
  autoFocusDone?: boolean;
  /** Dans une colonne étroite : titre entier, actions dessous. */
  narrow?: boolean;
}) {
  const navigate = useNavigate();
  const { status } = useNumerisk();
  const query = useTicket(link.key);
  const move = useTicketMove(link.key);
  const unlink = useActionFeedback();
  const ticket = query.data ?? link;
  const lost = query.error instanceof NumeriskError && query.error.kind === "missing";
  const done = ticket.category === "TERMINE";
  const failure = move.error ?? unlink.error;
  const sentRef = useRef<HTMLParagraphElement>(null);
  // Le bouton terminé s'en va : le focus passe sur la phrase, pas sur « Annuler » qu'un second Entrée déclencherait.
  useEffect(() => {
    if (move.finished && onLeave) sentRef.current?.focus();
  }, [move.finished, onLeave]);
  return (
    <div className="flex min-w-0 flex-col">
      <div className={`flex min-w-0 items-center gap-1 ${narrow ? "flex-wrap justify-end" : ""}`}>
        <Button
          variant="ghost"
          aria-label={`Ouvrir le ticket ${link.key} : ${ticket.title}`}
          className={`h-auto min-h-9 min-w-0 justify-start gap-2 whitespace-normal rounded-md px-2 py-1 text-left text-[13px] font-normal md:min-h-8 ${narrow ? "basis-full items-start [&>svg]:mt-0.5" : "flex-1"}`}
          onPress={() => {
            onLeave?.();
            navigate(`/projets?ticket=${link.key}`, { state: { from: `/mail?thread=${link.threadId}` } });
          }}
        >
          <StateIcon category={ticket.category} />
          {!narrow && <span className="max-md:hidden"><TicketKey>{link.key}</TicketKey></span>}
          <span className={`min-w-0 leading-snug ${narrow ? "" : "md:truncate"}`} style={{ color: done ? "var(--text-muted)" : "var(--text-primary)" }}>
            <span className={narrow ? "block" : "md:hidden"}><TicketKey>{link.key}</TicketKey> </span>
            {ticket.title}
            {narrow && (
              <span className="block text-[12px]" style={{ color: "var(--text-muted)" }}>
                {[ticket.column, ticket.assignee].filter(Boolean).join(" · ")}
              </span>
            )}
          </span>
          <span className={narrow ? "hidden" : "hidden shrink-0 text-[11.5px] md:inline"} style={{ color: "var(--text-muted)" }}>
            {[ticket.column, ticket.assignee].filter(Boolean).join(" · ")}
          </span>
        </Button>
        {/* Jamais désactivé pendant l'envoi (`act` l'ignore) : un bouton désactivé perd le focus, et Échap avec. */}
        {move.finished ? (
          <Tooltip key="undo" content={`Remettre dans « ${move.undoTo} »`}>
            <Button
              size="sm"
              variant="secondary"
              onPress={move.undo}
              className="shrink-0 px-2.5"
            >
              <FeedbackIcon state={move.state} error={move.error} size={14} idle={<ArrowCounterClockwise size={14} aria-hidden />} />
              Annuler
            </Button>
          </Tooltip>
        ) : (
          (!done || move.state !== "idle") &&
          !lost &&
          status === "connected" && (
            <Tooltip key="finish" content="Passer en terminé dans Numérisk">
              <Button
                size="sm"
                variant="secondary"
                autoFocus={autoFocusDone}
                onPress={move.finish}
                className="shrink-0 px-2.5"
              >
                <FeedbackIcon state={move.state} error={move.error} size={14} idle={<Check size={14} aria-hidden />} />
                Terminer
              </Button>
            </Tooltip>
          )
        )}
        <Tooltip content="Délier de ce mail">
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Délier ${link.key} de ce mail`}
            className="shrink-0"
            onPress={() => void unlink.run(() => setLinkOff(link, true))}
          >
            <LinkBreak size={14} aria-hidden />
          </Button>
        </Tooltip>
      </div>
      {move.asking && <div className="px-2 pb-1"><MailConfirm row {...move.asking} /></div>}
      {move.finished && (
        <p ref={sentRef} role="status" tabIndex={-1} className="px-2 pb-1 text-xs outline-none" style={{ color: "var(--text-muted)" }}>
          Terminé, le mail est parti : Annuler ne le rattrape pas.
        </p>
      )}
      {(failure || lost) && (
        <p role="alert" className="px-2 pb-1 text-xs" style={{ color: "var(--color-danger)" }}>
          {failure ?? "Introuvable dans Numérisk : supprimé, déplacé vers un autre projet, ou masqué pour toi."}
        </p>
      )}
    </div>
  );
}
