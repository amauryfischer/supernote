"use client";

import { useState, type CSSProperties } from "react";
import { Button } from "@supernote/ui";
import { Paperclip } from "@phosphor-icons/react";
import { classifyBubble, type EmailMessage } from "@/lib/gmail";
import { spanLabel } from "@/lib/mail-age";
import { senderHue } from "@/lib/mail-avatar";
import { formatMailDate } from "@/lib/mail-date";
import { stripQuotedTail, useMessageBody, useOpenMessages, type ThreadFeedProps } from "../EmailThreadView";
import { PersonFace } from "./ConversationList";

const FULL_DATE = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
const timeOf = (m: EmailMessage | undefined) => Date.parse(m?.date ?? "") || 0;

const FOLD_BUTTON = "h-8 min-h-8 min-w-0 gap-1.5 rounded-none text-[13px] font-normal max-md:h-11 max-md:min-h-11";

/** « Dimanche 13 décembre, 19:05 » */
function fullDate(iso: string): string {
  const at = Date.parse(iso);
  if (!at) return "";
  const text = FULL_DATE.format(at).replace(/ (?:à )?(\d\d:\d\d)$/, ", $1");
  return text[0]!.toUpperCase() + text.slice(1);
}

/** Les messages d'un fil : une ligne pour ceux qu'on a lus, le dernier ouvert, une couleur par personne. */
export function ThreadFeed({ feed }: { feed: ThreadFeedProps }) {
  const { messages, selfEmail, highlights, focus } = feed;
  const { open, toggle, openAll, listRef, marksOf } = useOpenMessages({ messages, highlights, focus });
  const [older, setOlder] = useState(false);
  // Un seul message masqué ne vaut pas la ligne qui le remplacerait ; un message ouvert par un saut doit se voir.
  const middle = messages.slice(1, -2);
  const folded = !older && middle.length > 1 && !middle.some((m) => open.has(m.id));
  const closed = messages.filter((m) => !open.has(m.id)).length;
  const shown = folded ? [messages[0]!, ...messages.slice(-2)] : messages;

  return (
    <ol ref={listRef} className="flex flex-col gap-0.5">
      {shown.map((m, i) => (
        <MessageItem
          key={m.id}
          message={m}
          previous={messages[messages.indexOf(m) - 1]}
          feed={feed}
          selfEmail={selfEmail}
          marks={marksOf(m.id)}
          isOpen={open.has(m.id)}
          isLast={m === messages.at(-1)}
          onToggle={() => toggle(m.id)}
          after={
            i === 0 && (folded || closed > 2) ? (
              <div className="my-[3px] flex border-y" style={{ borderColor: "var(--border-subtle)" }}>
                {folded && (
                  <Button variant="ghost" onPress={() => setOlder(true)} className={`${FOLD_BUTTON} flex-1`} style={{ color: "var(--text-secondary)" }}>
                    <b className="font-semibold">{middle.length}</b> messages plus anciens
                  </Button>
                )}
                <Button
                  variant="ghost"
                  onPress={() => {
                    setOlder(true);
                    openAll();
                  }}
                  className={`${FOLD_BUTTON} ml-auto px-3`}
                  style={{ color: "var(--text-muted)" }}
                >
                  Tout déplier
                </Button>
              </div>
            ) : null
          }
        />
      ))}
    </ol>
  );
}

function MessageItem({ message, previous, feed, selfEmail, marks, isOpen, isLast, onToggle, after }: {
  message: EmailMessage;
  previous: EmailMessage | undefined;
  feed: ThreadFeedProps;
  selfEmail: string | undefined;
  marks: string;
  isOpen: boolean;
  isLast: boolean;
  onToggle: () => void;
  after: React.ReactNode;
}) {
  const kind = classifyBubble(message.from.email, selfEmail);
  const mine = kind === "mine";
  const name = mine ? "Moi" : message.from.name || message.from.email;
  // Délai de réponse : seulement quand la parole change de camp.
  const reply =
    previous && (classifyBubble(previous.from.email, selfEmail) === "mine") !== mine ? spanLabel(timeOf(message) - timeOf(previous)) : "";
  const hasFile = message.attachments.some((a) => !a.inline);
  return (
    <li data-message-id={message.id} data-last-message={isLast || undefined}>
      <div
        className={`sn-voice rounded-r-md ${isOpen ? "my-1.5" : ""}`}
        data-open={isOpen || undefined}
        data-mine={mine || undefined}
        style={{ "--voice-h": senderHue(message.from.email || message.from.name) } as CSSProperties}
      >
          <Button
            variant="ghost"
            aria-expanded={isOpen}
            aria-label={`${isOpen ? "Replier" : "Déplier"} le message de ${mine ? "moi" : name}`}
            onPress={onToggle}
            className={`w-full min-w-0 justify-start gap-2.5 rounded-l-none rounded-r-md px-0 pl-3 text-left text-[13px] font-normal max-md:min-h-11 ${isOpen ? "h-10 min-h-10 bg-transparent pr-10 hover:bg-transparent" : "h-9 min-h-9 pr-2.5"}`}
          >
            <PersonFace address={message.from} self={mine} size={24} />
            <span
              className={`sn-voice-name truncate font-semibold ${isOpen ? "max-w-[64%] shrink-0" : "max-w-[40%] shrink-0"}`}
              title={kind === "internal" ? `${message.from.email} · collègue interne` : message.from.email}
            >
              {name}
            </span>
            <span className={`min-w-0 flex-1 truncate ${isOpen ? "max-md:invisible" : ""}`} style={{ color: "var(--text-muted)" }}>
              {isOpen ? message.from.email : stripQuotedTail(message.snippet)}
            </span>
            {!isOpen && hasFile && (
              <Paperclip size={13} aria-label="Pièce jointe" className="shrink-0" style={{ width: 13, height: 13, color: "var(--text-secondary)" }} />
            )}
            <time
              className="shrink-0 whitespace-nowrap text-[12px] tabular-nums"
              style={{ color: "var(--text-muted)" }}
              dateTime={message.date}
              title={`${fullDate(message.date)}${reply ? ` · réponse en ${reply}` : ""}`}
            >
              {isOpen ? (
                <>
                  {reply && <span className="mr-1.5 max-md:hidden">↩ {reply} ·</span>}
                  <span className="max-md:hidden">{fullDate(message.date)}</span>
                  <span className="md:hidden">{formatMailDate(message.date)}</span>
                </>
              ) : (
                formatMailDate(message.date)
              )}
            </time>
          </Button>
        {isOpen && <MessageBody message={message} feed={feed} marks={marks} />}
      </div>
      {after}
    </li>
  );
}

function MessageBody({ message, feed, marks }: { message: EmailMessage; feed: ThreadFeedProps; marks: string }) {
  const { onHighlight } = feed;
  const { content, actions, templated } = useMessageBody({
    message,
    clientId: feed.clientId,
    forwardNotes: feed.forwardNotes(message.id),
    marks,
    onHighlight: onHighlight ? (text) => onHighlight(message.id, text) : undefined,
    onTicket: feed.onTicket,
    prose: true,
  });
  return (
    // Un mail mis en page garde sa largeur ; un texte s'aligne sous le nom.
    <div className={`relative pb-3 pt-0.5 max-md:pb-3.5 max-md:pr-1 ${templated ? "px-3" : "pl-[46px] pr-3 max-md:pl-3"}`}>
      {/* Dans la rangée du nom ; les gestes de la sélection passent par-dessus la date. */}
      <div
        className="absolute -top-9 right-2.5 flex h-8 items-center gap-1 rounded-md pl-1.5 [&:has(>:nth-child(2))]:bg-[var(--surface-0)] max-md:-top-[38px]"
        style={{ color: "var(--text-muted)" }}
      >
        {actions}
      </div>
      {content}
    </div>
  );
}
