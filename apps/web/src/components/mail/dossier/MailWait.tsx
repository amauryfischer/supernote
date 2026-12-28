"use client";

import type { CSSProperties, ReactNode } from "react";
import { Button } from "@supernote/ui";
import { CaretDown, CaretRight } from "@phosphor-icons/react";
import type { EmailThread, ThreadListItem } from "@/lib/gmail";
import { heatLevel, spanLabel, type Heat } from "@/lib/mail-age";
import { awaitsMyReply, isClosingMessage, isSelfAddress } from "@/lib/mail-awaiting";
import { digestOf } from "@/lib/mail-digest";
import { subjectTally } from "@/lib/mail-tour";

/** Qui doit répondre, et depuis quand. Tout le dessin de « À toi » et « On attend » tient dans ce fichier. */
export interface Wait {
  side: "me" | "them";
  /** Absent quand on ne connaît que le dernier message : l'attente a pu commencer avant lui. */
  since?: number;
  heat: Heat;
}

const ember = (percent: number, over = "var(--surface-0)") => `color-mix(in oklab, var(--sn-ember) ${percent}%, ${over})`;

/** Fil dont je suis la seule personne, destinataires compris : une note envoyée à moi-même. */
export function isSelfNote(item: ThreadListItem, selfEmails: readonly string[], selfNoteIds?: ReadonlySet<string>): boolean {
  if (!item.digest) return selfNoteIds?.has(item.id) ?? false;
  const emails = [...item.digest.people.map((p) => p.email), ...(item.digest.to ?? [])];
  return item.labelIds.includes("INBOX") && emails.every((email) => isSelfAddress(email, selfEmails));
}

export function waitOf(item: ThreadListItem, selfEmails: readonly string[], selfNoteIds?: ReadonlySet<string>): Wait | null {
  if (isSelfNote(item, selfEmails, selfNoteIds)) return null;
  const mine = awaitsMyReply(item, selfEmails);
  const theirs =
    !mine &&
    item.labelIds.includes("INBOX") &&
    // Ni condensé ni relevé des notes : mon dernier message a pu n'aller qu'à moi.
    Boolean(item.digest ?? selfNoteIds) &&
    (Boolean(subjectTally(item.id)) || (isSelfAddress(item.from.email, selfEmails) && !isClosingMessage(item.snippet)));
  if (!mine && !theirs) return null;
  const since = item.digest && (item.digest.turnAt || Date.parse(item.date));
  return { side: mine ? "me" : "them", since, heat: heatLevel(Date.now() - (since ?? Date.parse(item.date))) };
}

/** Le fil ouvert vu comme sa ligne de liste : même règle, que la ligne soit chargée ou non. */
export function itemOfThread(thread: EmailThread, selfEmails: readonly string[]): ThreadListItem | null {
  const last = thread.messages.at(-1);
  if (!last) return null;
  return {
    id: thread.id,
    subject: thread.messages[0]?.subject ?? "",
    from: last.from,
    date: last.date ?? "",
    snippet: last.snippet,
    labelIds: thread.labelIds,
    digest: digestOf(
      thread.messages.map((m) => ({
        from: m.from,
        to: JSON.stringify([m.to, m.cc]),
        at: Date.parse(m.date ?? "") || 0,
        mine: isSelfAddress(m.from.email, selfEmails),
        unread: false,
        file: false,
      })),
    ),
  };
}

/** Ligne « à toi » : barre au bord dès la première heure, pleine après 4 h, fond teinté après 3 jours. */
export function waitRow(wait: Wait | null, hovered: boolean): { bar?: CSSProperties; background?: string } {
  if (wait?.side !== "me") return {};
  return {
    bar: { width: wait.heat === 4 ? 4 : 3, background: wait.heat === 1 ? ember(76) : "var(--sn-ember)" },
    ...(wait.heat === 4 ? { background: ember(hovered ? 12 : 7) } : {}),
  };
}

/** Attente sur une ligne de liste : l'âge, surligné après un jour quand c'est à moi. */
export function WaitMark({ wait }: { wait: Wait | null }) {
  if (!wait?.since) return null;
  const age = spanLabel(Date.now() - wait.since);
  const mine = wait.side === "me";
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-[5px] whitespace-nowrap font-mono text-[12px] tabular-nums ${mine ? "font-bold" : "font-medium"} ${mine && wait.heat > 2 ? "rounded-[4px] px-[5px] leading-[17px]" : ""}`}
      style={{
        color: !mine ? "var(--text-muted)" : wait.heat === 4 ? "color-mix(in oklab, var(--sn-ember-ink) 72%, var(--text-primary))" : "var(--sn-ember-ink)",
        background: mine && wait.heat > 2 ? ember(wait.heat === 4 ? 30 : 18) : undefined,
      }}
      title={`${mine ? "Attend ta réponse" : "Tu attends une réponse"} depuis ${age}`}
    >
      {!mine && <span aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ border: "1.5px solid var(--text-muted)" }} />}
      {age}
    </span>
  );
}

/** Filtre « À toi » : une pastille orange, pleine quand il est choisi. */
export function waitFilterStyle(pressed: boolean): CSSProperties {
  return pressed
    ? { background: "var(--sn-ember-ink)", color: "var(--surface-0)" }
    : { background: ember(13), color: "var(--sn-ember-ink)" };
}

export function WaitFilterDot() {
  return (
    <span aria-hidden className="h-[7px] w-[7px] shrink-0 rounded-full" style={{ background: "var(--sn-ember)", boxShadow: `0 0 0 3px ${ember(26, "transparent")}` }} />
  );
}

/** Lecture « en tête » : l'en-tête repliable de ce qui m'attend, puis celui du reste. */
export function WaitSection({ side, count, open, onToggle }: { side: "me" | "rest"; count: number; open?: boolean; onToggle?: () => void }) {
  const className = "h-full w-full gap-2 rounded-none pl-3 pr-3.5 font-mono text-[11.5px] font-semibold uppercase tracking-[0.05em]";
  if (side === "rest") {
    return (
      <div className={`flex items-center border-b ${className} pl-[33px]`} style={{ borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }}>
        Le reste, par date
        <b className="ml-auto tabular-nums">{count}</b>
      </div>
    );
  }
  const Caret = open ? CaretDown : CaretRight;
  return (
    <Button
      variant="ghost"
      aria-expanded={open}
      onPress={onToggle}
      className={`justify-start border-b ${className}`}
      style={{ borderColor: "var(--border-subtle)", color: "var(--sn-ember-ink)" }}
    >
      <Caret size={13} aria-hidden style={{ width: 13, height: 13 }} />
      À toi de répondre
      <b className="ml-auto tabular-nums">{count}</b>
    </Button>
  );
}

/** Attente en tête de conversation. */
export function WaitHeadline({ wait, who, note, lastAt, children }: {
  wait: Wait | null;
  /** Celui dont on attend la réponse. */
  who: string;
  note: boolean;
  lastAt: number;
  children?: ReactNode;
}) {
  const now = Date.now();
  const text = wait
    ? wait.side === "me"
      ? "Attend ta réponse"
      : `${who} te doit une réponse`
    : note
      ? "Note à moi"
      : "Dernier message il y a";
  const age = wait ? (wait.since ? spanLabel(now - wait.since) : "") : note ? "" : spanLabel(now - lastAt);
  return (
    <p className="inline-flex flex-wrap items-center gap-x-[7px] py-1 text-[13px]" style={{ color: "var(--text-secondary)" }}>
      {wait && (
        <span
          aria-hidden
          className="h-[7px] w-[7px] shrink-0 rounded-full"
          style={wait.side === "me" ? { background: "var(--sn-ember)" } : { border: "1.5px solid var(--text-muted)" }}
        />
      )}
      <span>
        {text}
        {wait && age && " depuis"}
        {age && (
          <b
            className="ml-1.5 font-mono text-[13px] font-semibold tabular-nums"
            style={{ color: wait?.side === "me" ? "var(--sn-ember-ink)" : "var(--text-secondary)" }}
          >
            {age}
          </b>
        )}
      </span>
      {children}
    </p>
  );
}
