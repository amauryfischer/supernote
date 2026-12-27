"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { ArrowCounterClockwise, ArrowSquareOut, EnvelopeSimple, PaperPlaneTilt } from "@phosphor-icons/react";
import { Button, EmptyState, Kbd, Skeleton, Textarea } from "@supernote/ui";
import { MOD_KEY } from "@/components/shell";
import { FeedbackIcon, useActionFeedback } from "@/lib/action-feedback";
import { formatAgo } from "@/lib/dateFormat";
import { sendComment, useTicketMove } from "@/lib/numerisk/actions";
import { priorityLabel, ticketUrl, type TicketDetail } from "@/lib/numerisk/api";
import { loadText, saveText } from "@/lib/numerisk/draft";
import { useTicketMails } from "@/lib/numerisk/links";
import { refreshAfterWrite, useTicket } from "@/lib/numerisk/queries";
import { NumeriskError, useNumerisk } from "@/lib/numerisk/session";
import { Trame } from "./Trame";
import { DueDate, Freshness, StateIcon, TicketKey, errorText } from "./bits";

/** Texte brut de Numérisk, adresses cliquables. */
function PlainText({ children }: { children: string }) {
  return (
    <p className="whitespace-pre-wrap break-words text-[14px] leading-relaxed" style={{ color: "var(--text-primary)" }}>
      {children.split(/(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)])/g).map((part, i) =>
        i % 2 ? (
          <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{part}</a>
        ) : (
          part
        ),
      )}
    </p>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h2 className="sn-eyebrow">{title}</h2>
      {children}
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-[11.5px]" style={{ color: "var(--text-muted)" }}>{label}</dt>
      <dd className="truncate text-[13px] [&>span]:text-[13px]" style={{ color: "var(--text-primary)" }}>{children}</dd>
    </div>
  );
}

function Columns({ ticket }: { ticket: TicketDetail }) {
  const { status } = useNumerisk();
  const move = useTicketMove(ticket.key);
  return (
    <div className="flex flex-col gap-1.5">
      <div role="group" aria-label="Colonne du ticket" className="flex flex-wrap items-center gap-1">
        {ticket.columns.map((c) => {
          const current = c.id === ticket.columnId;
          return (
            <Button
              key={c.id}
              variant={current ? "secondary" : "ghost"}
              aria-pressed={current}
              isDisabled={move.isPending || status !== "connected"}
              className="h-10 min-h-10 gap-1.5 px-2.5 text-[13px] md:h-8 md:min-h-8"
              onPress={() => !current && move.move(c.id)}
            >
              <StateIcon category={c.category} />
              {c.name}
            </Button>
          );
        })}
        {(move.undoTo || move.isPending) && (
          <Button variant="ghost" isDisabled={move.isPending} className="h-10 min-h-10 gap-1.5 px-2.5 text-[13px] md:h-8 md:min-h-8" onPress={move.undo}>
            <FeedbackIcon state={move.state} error={move.error} size={14} idle={<ArrowCounterClockwise size={14} aria-hidden />} />
            {move.isPending ? "Déplacement…" : "Annuler"}
          </Button>
        )}
      </div>
      {move.error && <p role="alert" className="text-xs" style={{ color: "var(--color-danger)" }}>{move.error}</p>}
      {ticket.category !== "TERMINE" ? (
        <p className="text-xs" style={{ color: "var(--text-muted)" }}>« Terminé » envoie un mail aux porteurs du projet et aux abonnés du ticket.</p>
      ) : (
        move.finished && <p role="status" className="text-xs" style={{ color: "var(--text-muted)" }}>Le mail est parti : Annuler ne le rattrape pas.</p>
      )}
    </div>
  );
}

function Comments({ ticket }: { ticket: TicketDetail }) {
  const client = useQueryClient();
  const { status } = useNumerisk();
  const [text, setText] = useState(() => loadText(ticket.key));
  const send = useActionFeedback();
  const since = useRef(Date.now());
  const [error, setError] = useState<string | null>(null);
  const change = (value: string) => {
    setText(value);
    setError(null);
    saveText(ticket.key, value);
  };
  const submit = () => {
    if (!text.trim() || send.isPending) return;
    void send.run(async () => {
      setError(null);
      await sendComment(ticket, text.trim(), since.current);
      since.current = Date.now();
      change("");
      refreshAfterWrite(client, ticket.key);
    }, setError);
  };
  return (
    <Section title={ticket.comments.length ? `Commentaires (${ticket.comments.length})` : "Commentaires"}>
      {ticket.comments.map((c) => (
        <article key={c.id} className="flex flex-col gap-0.5 border-t py-2" style={{ borderColor: "var(--border-subtle)" }}>
          <header className="flex items-baseline justify-between gap-2 text-[12px]" style={{ color: "var(--text-muted)" }}>
            <span className="font-medium" style={{ color: "var(--text-primary)" }}>{c.author}</span>
            <span className="font-mono text-[11px]">{formatAgo(Date.parse(c.createdAt))}</span>
          </header>
          <PlainText>{c.text}</PlainText>
        </article>
      ))}
      <Textarea
        aria-label="Nouveau commentaire"
        placeholder="Écrire un commentaire, visible par l'équipe"
        value={text}
        maxLength={10_000}
        rows={2}
        className="min-h-0 text-[14px] max-md:text-base"
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            submit();
          }
        }}
      />
      {error && <p role="alert" className="text-xs" style={{ color: "var(--color-danger)" }}>{error} Ton texte est gardé.</p>}
      <div className="flex items-center justify-end gap-3">
        <span className="flex items-center gap-1 text-xs max-md:hidden" style={{ color: "var(--text-muted)" }}>
          <Kbd>{MOD_KEY}</Kbd><Kbd>↵</Kbd>
        </span>
        <Button size="sm" variant="secondary" isDisabled={!text.trim() || send.isPending || status !== "connected"} onPress={submit}>
          <FeedbackIcon state={send.state} error={send.error} size={14} idle={<PaperPlaneTilt size={14} aria-hidden />} />
          Commenter
        </Button>
      </div>
    </Section>
  );
}

/** Fiche d'un ticket Numérisk. */
export function TicketView({ ticketKey, onOpenTicket, onOpenEpic }: { ticketKey: string; onOpenTicket: (key: string) => void; onOpenEpic: (key: string) => void }) {
  const navigate = useNavigate();
  const query = useTicket(ticketKey);
  const mails = useTicketMails(ticketKey);
  const ticket = query.data;
  useEffect(() => {
    document.querySelector("[data-projets-detail]")?.scrollTo({ top: 0 });
  }, [ticketKey]);

  if (!ticket) {
    const missing = query.error instanceof NumeriskError && query.error.kind === "missing";
    if (query.error)
      return (
        <EmptyState
          title={missing ? `${ticketKey} est introuvable` : "Ticket indisponible"}
          description={missing ? "Il a été supprimé, déplacé vers un autre projet (sa clé change alors), ou il est masqué pour toi." : errorText(query.error)}
          action={{ label: "Réessayer", onClick: () => void query.refetch() }}
        />
      );
    return query.isFetching ? (
      <div className="flex flex-col gap-3" aria-busy="true" aria-label="Chargement du ticket">
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-8 w-1/2" />
        <Skeleton className="h-28 w-full" />
      </div>
    ) : (
      <EmptyState title={ticketKey} description="Connecte-toi à Numérisk pour lire ce ticket : il n'a pas encore été ouvert sur cet appareil." />
    );
  }

  const parent = ticket.siblings.find((s) => s.id === ticket.parentId);
  const children = ticket.siblings.filter((s) => s.parentId === ticket.id);
  return (
    <article className="flex flex-col gap-5">
      <header className="flex flex-col gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-1 text-[12.5px]" style={{ color: "var(--text-muted)" }}>
          <Button variant="ghost" className="-ml-2 h-auto min-h-8 min-w-0 max-w-full whitespace-normal px-2 py-1 text-left text-[12.5px] font-normal" onPress={() => onOpenEpic(ticket.epicKey)}>
            <span className="min-w-0">{ticket.epicTitle}</span>
          </Button>
          {parent && (
            <>
              <span aria-hidden>/</span>
              <Button variant="ghost" className="h-auto min-h-8 min-w-0 max-w-full whitespace-normal px-2 py-1 text-left text-[12.5px] font-normal" onPress={() => onOpenTicket(parent.key)}>
                <span className="min-w-0">{parent.title}</span>
              </Button>
            </>
          )}
        </div>
        <h1 className="text-balance text-[22px] font-semibold leading-tight" style={{ color: "var(--text-primary)" }}>{ticket.title}</h1>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <TicketKey>{ticket.key}</TicketKey>
          {ticket.story && <span className="text-[12px]" style={{ color: "var(--text-muted)" }}>User story</span>}
          <Freshness query={query} />
          <Button size="sm" variant="ghost" className="ml-auto gap-1.5 px-2 text-[12.5px]" onPress={() => window.open(ticketUrl(ticket.key), "_blank", "noopener")}>
            <ArrowSquareOut size={14} aria-hidden />
            Ouvrir dans Numérisk
          </Button>
        </div>
        <Columns ticket={ticket} />
      </header>

      <Trame tickets={ticket.siblings} current={ticket.key} onOpen={onOpenTicket} />

      <dl className="grid grid-cols-2 gap-3 border-y py-3 md:grid-cols-4" style={{ borderColor: "var(--border-subtle)" }}>
        <Fact label="Responsable">{ticket.assignee || "Personne"}</Fact>
        <Fact label="Priorité">{priorityLabel(ticket.priority)}</Fact>
        <Fact label="Échéance">{ticket.dueDate ? <DueDate date={ticket.dueDate} done={ticket.category === "TERMINE"} /> : "Aucune"}</Fact>
        <Fact label="Bloqué par">{ticket.blockedBy.join(", ") || "Rien"}</Fact>
      </dl>

      {ticket.description.trim() ? (
        <PlainText>{ticket.description}</PlainText>
      ) : (
        <p className="text-[13px]" style={{ color: "var(--text-muted)" }}>Pas de description.</p>
      )}

      {children.length > 0 && (
        <Section title={ticket.story ? `Tickets de la story (${children.length})` : `Sous-tickets (${children.length})`}>
          <div className="flex flex-col">
            {children.map((c) => (
              <Button key={c.id} variant="ghost" className="h-auto min-h-10 w-full justify-start gap-2 whitespace-normal px-2 py-1 text-left text-[13px] font-normal md:min-h-8" onPress={() => onOpenTicket(c.key)}>
                <StateIcon category={c.category} />
                <TicketKey>{c.key}</TicketKey>
                <span className="min-w-0 flex-1" style={{ color: "var(--text-primary)" }}>{c.title}</span>
                <span className="shrink-0 text-[11.5px]" style={{ color: "var(--text-muted)" }}>{c.assignee}</span>
              </Button>
            ))}
          </div>
        </Section>
      )}

      {mails.length > 0 && (
        <Section title={mails.length > 1 ? `Mails liés (${mails.length})` : "Mail lié"}>
          <div className="flex flex-col">
            {mails.map((m) => (
              <Button key={`${m.accountId}:${m.threadId}`} variant="ghost" className="h-auto min-h-10 w-full justify-start gap-2 whitespace-normal px-2 py-1 text-left text-[13px] font-normal md:min-h-8" onPress={() => navigate(`/mail?thread=${m.threadId}`)}>
                <EnvelopeSimple size={14} aria-hidden style={{ width: 14, height: 14, flexShrink: 0, color: "var(--text-muted)" }} />
                <span className="min-w-0 flex-1" style={{ color: "var(--text-primary)" }}>{m.subject || "(sans objet)"}</span>
              </Button>
            ))}
          </div>
        </Section>
      )}

      <Comments key={ticket.key} ticket={ticket} />
    </article>
  );
}
