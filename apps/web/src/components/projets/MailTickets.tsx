"use client";

import { CheckCircle, LinkSimple, WarningCircle } from "@phosphor-icons/react";
import { Button, Kbd } from "@supernote/ui";
import { FeedbackIcon, useActionFeedback } from "@/lib/action-feedback";
import type { EmailThread } from "@/lib/gmail";
import { linkTicket } from "@/lib/numerisk/links";
import { openTicketPanel } from "@/lib/numerisk/panel";
import { useNumerisk } from "@/lib/numerisk/session";
import { shortcutKey } from "@/lib/mail-shortcuts";
import { ConnectNotice, DoneNotice, TicketKey } from "./bits";
import { LinkedTicket } from "./LinkedTicket";
import { useMailTickets } from "./useMailTickets";

/** Tickets Numérisk d'un fil : ceux qui y sont liés, puis ceux que le mail cite, à lier d'un geste. */
export function MailTickets({
  accountId,
  thread,
  subject,
  onArchive,
}: {
  accountId: string;
  thread: EmailThread;
  subject: string;
  /** Range le mail ; absent quand il l'est déjà. */
  onArchive?: (() => void) | undefined;
}) {
  const { enabled, status } = useNumerisk();
  const { links, cited, stuck, allDone, justDone } = useMailTickets(accountId, thread);
  const linking = useActionFeedback();
  if (!enabled || (!links.length && !cited.length && !stuck)) return null;
  return (
    <section
      aria-label="Tickets Numérisk"
      className="flex flex-col gap-0.5 rounded-lg border px-1.5 py-1"
      style={{ borderColor: "var(--border-subtle)", background: "var(--surface-1)" }}
    >
      {links.map((l) => (
        <LinkedTicket key={l.key} link={l} />
      ))}
      {stuck && (
        <div className="flex min-w-0 items-center gap-2 py-0.5 pl-2 pr-1 text-[13px]">
          <WarningCircle size={14} aria-hidden className="shrink-0" style={{ color: "var(--color-danger)" }} />
          <span className="min-w-0 flex-1 truncate" style={{ color: "var(--text-secondary)" }}>
            {stuck.key ? `${stuck.key} créé, il reste une étape` : "Ticket parti sans réponse"} : {stuck.text}
          </span>
          <Button
            size="sm"
            variant="ghost"
            className="shrink-0 px-2.5"
            onPress={() => openTicketPanel({ thread: { accountId, threadId: thread.id, subject } })}
          >
            Reprendre
          </Button>
        </div>
      )}
      {links.length > 0 && !allDone && status === "connected" && <DoneNotice />}
      {links.length > 0 && status === "expired" && <ConnectNotice compact />}
      {cited.map((t) => (
        <div key={t.key} className="flex min-w-0 items-center gap-2 py-0.5 pl-2 pr-1 text-[13px]">
          <LinkSimple size={14} aria-hidden className="shrink-0" style={{ color: "var(--text-muted)" }} />
          <TicketKey>{t.key}</TicketKey>
          <span className="min-w-0 flex-1 truncate" style={{ color: "var(--text-secondary)" }}>{t.title}</span>
          <Button
            size="sm"
            variant="ghost"
            className="shrink-0 px-2.5"
            aria-label={`Lier ce mail au ticket ${t.key}`}
            isDisabled={linking.isPending}
            onPress={() => void linking.run(() => linkTicket({ accountId, threadId: thread.id, subject }, t))}
          >
            <FeedbackIcon state={linking.state} error={linking.error} size={14} idle={null} />
            Lier
          </Button>
        </div>
      ))}
      {justDone && onArchive && (
        <div className="flex items-center justify-end gap-2 px-1 pb-0.5 text-xs" style={{ color: "var(--text-muted)" }}>
          <span>Le mail reste dans ta boîte.</span>
          <Button size="sm" variant="ghost" className="px-2.5" onPress={onArchive}>
            <CheckCircle size={14} aria-hidden />
            Ranger le mail
            <Kbd className="max-md:hidden">{shortcutKey("archive")}</Kbd>
          </Button>
        </div>
      )}
    </section>
  );
}
