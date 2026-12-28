"use client";

import { useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Button, Kbd, Tooltip } from "@supernote/ui";
import {
  ArrowBendDoubleUpLeft,
  ArrowBendUpLeft,
  ArrowBendUpRight,
  Checks,
  Kanban,
  ListChecks,
  MagicWand,
  Star,
  Tag,
  X,
} from "@phosphor-icons/react";
import { useMobileBottomBar } from "@/components/shell/shell-chrome-context";
import { useIsMobile } from "@/hooks/useIsMobile";
import type { EmailMessage, ThreadListItem } from "@/lib/gmail";
import { spanLabel } from "@/lib/mail-age";
import { isSelfAddress } from "@/lib/mail-awaiting";
import { shortcutKey } from "@/lib/mail-shortcuts";
import { shortName } from "@/lib/mail-tour";
import { EmailToEventButton } from "../EmailToEventButton";
import type { ThreadParts } from "../EmailThreadView";
import { labelTagStyle, labelText } from "./ConversationList";
import { isSelfNote, WaitHeadline, waitOf } from "./MailWait";
import { ThreadFeed } from "./ThreadFeed";

/** Colonne de lecture : le même gabarit pour le fil et pour son aperçu. */
function ReadingColumn({ scrollRef, children }: { scrollRef: RefObject<HTMLDivElement | null>; children: ReactNode }) {
  return (
    <div ref={scrollRef} tabIndex={-1} aria-label="Contenu de l'email" className="min-h-0 flex-1 overflow-y-auto outline-none">
      <div className="mx-auto flex max-w-[760px] flex-col px-5 pb-7 pt-5 min-[1360px]:px-7 max-md:px-4 max-md:pt-3">{children}</div>
    </div>
  );
}

function Title({ children }: { children: ReactNode }) {
  return (
    <h1 className="min-w-0 break-words text-[20px] font-[650] leading-[1.3] tracking-[-0.01em] max-md:text-[19px]" style={{ color: "var(--text-primary)" }}>
      {children}
    </h1>
  );
}

/** Ce que la liste sait du fil, en tête : l'attente. */
function Waiting({ item, selfEmails, selfNoteIds, children }: {
  item: ThreadListItem;
  selfEmails: readonly string[];
  selfNoteIds?: ReadonlySet<string>;
  children?: ReactNode;
}) {
  const people = item.digest?.people.filter((p) => !isSelfAddress(p.email, selfEmails)) ?? [];
  return (
    <WaitHeadline
      wait={waitOf(item, selfEmails, selfNoteIds)}
      who={people.length === 1 ? shortName(people[0]!) : "On"}
      note={isSelfNote(item, selfEmails, selfNoteIds)}
      lastAt={Date.parse(item.date)}
    >
      {children}
    </WaitHeadline>
  );
}

export function ThreadFrame({ parts, item, messages, selfEmails, selfNoteIds, scrollRef, moreSlot, gist, onTicket, onTask }: {
  parts: ThreadParts;
  /** Le fil vu comme sa ligne : mêmes règles d'attente que la liste. */
  item: ThreadListItem;
  messages: readonly EmailMessage[];
  selfEmails: readonly string[];
  selfNoteIds?: ReadonlySet<string>;
  scrollRef: RefObject<HTMLDivElement | null>;
  /** Place du menu « … » dans la barre d'outils, hors de ce cadre. */
  moreSlot: HTMLElement | null;
  /** Ligne qui ouvre le dossier quand il n'est pas en colonne. */
  gist: ReactNode;
  onTicket: (() => void) | null;
  onTask: (() => void) | null;
}) {
  const isMobile = useIsMobile();
  const [addresses, setAddresses] = useState(false);
  const { labels, composer } = parts;
  const note = isSelfNote(item, selfEmails, selfNoteIds);
  const count = messages.length;
  const people = new Set(messages.map((m) => m.from.email.toLowerCase())).size;
  const span = spanLabel(Date.parse(item.date) - Date.parse(messages[0]?.date ?? ""));
  const bottomSlot = useMobileBottomBar(isMobile);
  const writing = composer?.writing ?? false;

  const action = (label: string, key: string, icon: ReactNode, onPress: () => void) => (
    <Button
      variant="outline"
      size="sm"
      onPress={onPress}
      className="h-8 min-h-8 gap-[7px] rounded-md px-3 text-[13px] font-medium max-md:h-10 max-md:min-h-10 max-md:flex-1"
    >
      {icon}
      {label}
      <Kbd className="h-[18px] min-h-0 min-w-[18px] justify-center px-1 py-0 max-md:hidden">{key}</Kbd>
    </Button>
  );
  const quiet = (label: string, key: string, icon: ReactNode, onPress: () => void, busy = false) => (
    <Tooltip content={`${label} (${key})`}>
      <Button
        variant="ghost"
        size="icon"
        aria-label={label}
        isLoading={busy}
        onPress={onPress}
        className="h-8 min-h-8 w-8 min-w-8 max-md:h-10 max-md:min-h-10 max-md:w-9 max-md:min-w-9"
        style={{ color: "var(--text-secondary)" }}
      >
        {icon}
      </Button>
    </Tooltip>
  );
  const ic = { width: 15, height: 15 };
  const reply = composer && { run: composer.reply, key: shortcutKey("reply"), icon: <ArrowBendUpLeft size={15} aria-hidden style={ic} /> };
  const forward = composer?.forward && { run: composer.forward, key: shortcutKey("forward"), icon: <ArrowBendUpRight size={15} aria-hidden style={ic} /> };
  const event = messages.at(-1);
  const bar = (
    <div className={`flex w-full items-center gap-2 ${note ? "max-md:gap-1 max-md:[&_button]:gap-1 max-md:[&_button]:px-1.5" : ""}`} role="toolbar" aria-label={note ? "Ce que devient cette note" : "Répondre au fil"}>
      {note ? (
        <>
          {onTicket && action("Ticket", shortcutKey("ticket"), <Kanban size={15} aria-hidden style={ic} />, onTicket)}
          {onTask && action("Tâche", shortcutKey("toTask"), <Checks size={15} aria-hidden style={ic} />, onTask)}
          {event && (
            <EmailToEventButton message={event} variant="outline" size="sm">
              <span className="text-[13px] font-medium">{isMobile ? "Agenda" : "Rendez-vous"}</span>
            </EmailToEventButton>
          )}
          <span className="flex-1 max-md:hidden" />
          {reply && quiet("Répondre", reply.key, reply.icon, reply.run)}
          {forward && quiet("Transférer", forward.key, forward.icon, forward.run)}
        </>
      ) : (
        <>
          {reply && action("Répondre", reply.key, reply.icon, reply.run)}
          {forward && action("Transférer", forward.key, forward.icon, forward.run)}
          <span className="flex-1 max-md:hidden" />
          {composer?.questions ? (
            <Tooltip content={`Répondre question par question (${shortcutKey("reply")})`}>
              <Button variant="ghost" size="sm" className="h-8 min-h-8 gap-1.5 px-2 text-[12.5px] max-md:hidden" style={{ color: "var(--text-secondary)" }} onPress={composer.reply}>
                <ListChecks size={14} aria-hidden style={{ width: 14, height: 14 }} />
                <span className="font-mono tabular-nums">{composer.questions}</span>
                {composer.questions > 1 ? "questions" : "question"}
              </Button>
            </Tooltip>
          ) : null}
          {composer?.replyAll && quiet("Répondre à tous", shortcutKey("replyAll"), <ArrowBendDoubleUpLeft size={16} aria-hidden />, composer.replyAll)}
          {composer?.aiDraft && quiet("Brouillon IA", shortcutKey("aiDraft"), <MagicWand size={16} aria-hidden />, composer.aiDraft.run, composer.aiDraft.busy)}
        </>
      )}
    </div>
  );

  return (
    <div className="flex h-full min-w-0 flex-col">
      {moreSlot &&
        createPortal(
          <>
            {parts.quadrantPicker}
            {parts.moreMenu}
          </>,
          moreSlot,
        )}
      <ReadingColumn scrollRef={scrollRef}>
        <div className="flex items-start gap-1.5">
          <Title>{parts.title}</Title>
          <Tooltip content={`${parts.starred ? "Retirer l'étoile" : "Étoiler"} (${shortcutKey("star")})`}>
            <Button
              variant="ghost"
              size="icon"
              aria-label={parts.starred ? "Retirer l'étoile" : "Étoiler"}
              aria-pressed={parts.starred}
              onPress={parts.toggleStar}
              className="-my-0.5 h-8 min-h-8 w-8 min-w-8 shrink-0"
              style={{ color: parts.starred ? "var(--sn-ember)" : "var(--text-muted)" }}
            >
              <Star size={16} weight={parts.starred ? "fill" : "regular"} />
            </Button>
          </Tooltip>
        </div>
        <div className="mb-3 mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5">
          <Waiting item={item} selfEmails={selfEmails} selfNoteIds={selfNoteIds}>
            {(count > 1 || !note) && (
              <span className="inline-flex items-baseline" style={{ color: "var(--text-muted)" }}>
                {count > 1 && <span><span className="max-md:hidden">· </span>{count} messages&nbsp;</span>}
                {parts.addressList && !note && (
                  <Tooltip content={addresses ? "Masquer les adresses" : "Voir les adresses"}>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-expanded={addresses}
                      onPress={() => setAddresses((v) => !v)}
                      className="sn-hit h-auto min-h-0 min-w-0 items-baseline rounded px-0.5 py-0 text-[13px] font-normal"
                      style={{ color: "var(--text-muted)" }}
                    >
                      · {people > 1 ? `${people} personnes` : "adresses"}
                    </Button>
                  </Tooltip>
                )}
                {count > 1 && span && <span>&nbsp;· sur {span}</span>}
              </span>
            )}
          </Waiting>
          <span className="inline-flex flex-wrap items-center gap-1.5">
            {labels.items.map((l) => (
              <span key={l.id} title={l.name} className="inline-flex h-[22px] items-center rounded-[4px] text-[12px] font-medium" style={labelTagStyle(l.name, l.color)}>
                {/* Clic sur le nom : couleur et style, gardés dans la couleur Gmail. */}
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Changer la couleur et le style du label ${l.name}`}
                  onPress={(e) => labels.edit(l, e.target.getBoundingClientRect())}
                  className="sn-hit h-[22px] min-h-0 min-w-0 max-w-[12rem] rounded-r-none bg-transparent pl-[7px] pr-0.5 text-[12px] font-medium hover:bg-transparent hover:opacity-70"
                  style={{ color: "inherit" }}
                >
                  <span className="truncate">{labelText(l.name)}</span>
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Retirer le label ${l.name}`}
                  onPress={() => labels.remove(l.id)}
                  className="sn-hit h-[22px] min-h-0 w-5 min-w-5 rounded-l-none bg-transparent p-0 hover:bg-transparent hover:opacity-70"
                  style={{ color: "inherit" }}
                >
                  <X size={10} style={{ width: 10, height: 10 }} />
                </Button>
              </span>
            ))}
            <Tooltip content={`Ajouter un label (${shortcutKey("label")})`}>
              <Button
                ref={labels.addRef}
                variant="ghost"
                size="icon"
                aria-label="Ajouter un label"
                onPress={labels.add}
                className="h-7 min-h-7 w-7 min-w-7 max-md:h-9 max-md:min-h-9 max-md:w-9 max-md:min-w-9"
                style={{ color: "var(--text-secondary)" }}
              >
                <Tag size={14} style={{ width: 14, height: 14 }} />
              </Button>
            </Tooltip>
          </span>
          {addresses && (
            <span className="flex basis-full flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs" style={{ color: "var(--text-muted)" }}>
              {parts.addressList}
            </span>
          )}
        </div>
        {gist}
        <div className="mb-3 flex flex-col gap-2 empty:hidden">
          {parts.annotationBlock}
          {parts.highlightBlock}
          {parts.topSlot}
          {parts.summaryBlock}
          {parts.tourBlock}
        </div>
        <ThreadFeed feed={parts.feed} />
        <div className="mt-3 flex flex-col gap-2 empty:hidden">{parts.afterThread}</div>
      </ReadingColumn>
      {(!isMobile || writing) && (composer || note) && (
        <div
          ref={composer?.ref}
          className={
            composer?.overlay
              ? "fixed inset-x-0 z-[var(--z-sticky)] flex flex-col border-t px-4 pb-2 pt-[calc(env(safe-area-inset-top)+0.5rem)]"
              : "shrink-0 border-t px-5 py-2.5 min-[1360px]:px-7 max-md:px-3 max-md:py-2"
          }
          style={{ background: "var(--surface-0)", borderColor: "var(--border-subtle)", ...composer?.overlay }}
        >
          <div className={`mx-auto w-full max-w-[704px] ${composer?.overlay ? "flex min-h-0 flex-1 flex-col" : ""}`}>{writing ? composer!.body : bar}</div>
        </div>
      )}
      {bottomSlot && createPortal(<div className={writing ? "h-0" : "flex min-h-[56px] items-center px-3"}>{!writing && bar}</div>, bottomSlot)}
      {parts.dialogs}
    </div>
  );
}

/** Ce que la liste sait déjà d'un fil dont le contenu arrive, à la place exacte qu'il prendra. */
export function ThreadFramePreview({ item, title, selfEmails, selfNoteIds, scrollRef, error, onRetry, children }: {
  item: ThreadListItem | null;
  title: string;
  selfEmails: readonly string[];
  selfNoteIds?: ReadonlySet<string>;
  scrollRef: RefObject<HTMLDivElement | null>;
  error: string | null;
  onRetry: () => void;
  children?: ReactNode;
}) {
  const isMobile = useIsMobile();
  const bottomSlot = useMobileBottomBar(isMobile);
  return (
    <div className="flex h-full min-w-0 flex-col" aria-busy={!error}>
      <ReadingColumn scrollRef={scrollRef}>
        <Title>{title}</Title>
        <div className="mb-3 mt-1 min-h-7">{item && <Waiting item={item} selfEmails={selfEmails} selfNoteIds={selfNoteIds} />}</div>
        {children}
        {item && (
          <p className="break-words border-l-2 py-2 pl-[46px] pr-3 text-[15px] leading-[1.62] max-md:pl-3" style={{ borderColor: "var(--border)", color: "var(--text-secondary)" }}>
            {item.snippet}
          </p>
        )}
        {error ? (
          <div role="alert" className="flex flex-col items-center gap-2 px-6 py-6 text-center">
            <p className="text-sm" style={{ color: "var(--danger)" }}>{error}</p>
            <Button size="sm" variant="outline" className="max-md:min-h-10" onPress={onRetry}>Réessayer</Button>
          </div>
        ) : (
          <p className="py-4 text-[12.5px]" role="status" style={{ color: "var(--text-muted)" }}>Chargement du message…</p>
        )}
      </ReadingColumn>
      {!isMobile && <div className="h-[53px] shrink-0 border-t" style={{ borderColor: "var(--border-subtle)" }} />}
      {bottomSlot && createPortal(<div className="h-[56px]" />, bottomSlot)}
    </div>
  );
}
