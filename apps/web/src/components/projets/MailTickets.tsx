"use client";

import { useEffect, useMemo, useState } from "react";
import { CheckCircle, LinkSimple, WarningCircle } from "@phosphor-icons/react";
import { Button, Kbd } from "@supernote/ui";
import { FeedbackIcon, useActionFeedback } from "@/lib/action-feedback";
import type { EmailThread } from "@/lib/gmail";
import { linkTicket, useLinksOf } from "@/lib/numerisk/links";
import { usePendingSend } from "@/lib/numerisk/once";
import { openTicketPanel } from "@/lib/numerisk/panel";
import { useNumerisk } from "@/lib/numerisk/session";
import { shortcutKey } from "@/lib/mail-shortcuts";
import { ConnectNotice, DoneNotice, TicketKey } from "./bits";
import { LinkedTicket } from "./LinkedTicket";
import { useCitedTickets } from "./useCitedTickets";

/** Tickets Numérisk d'un fil : ceux qui y sont liés, puis ceux que le mail cite, à lier d'un geste. */
export function MailTickets({
  accountId,
  thread,
  subject,
  onArchive,
  narrow = false,
}: {
  accountId: string;
  thread: EmailThread;
  subject: string;
  /** Range le mail ; absent quand il l'est déjà. */
  onArchive?: (() => void) | undefined;
  narrow?: boolean;
}) {
  const { enabled, status } = useNumerisk();
  const links = useLinksOf(accountId, thread.id);
  const text = useMemo(
    () => (enabled ? [subject, ...thread.messages.map((m) => m.bodyText || m.snippet)].join("\n") : ""),
    [enabled, subject, thread.messages],
  );
  const cited = useCitedTickets(text).filter((t) => !links.some((l) => l.key === t.key));
  const stuck = usePendingSend(`ticket.${thread.id}`);
  const linking = useActionFeedback();
  const allDone = links.length > 0 && links.every((l) => l.category === "TERMINE");
  // Ranger ne se propose qu'à celui qui vient de terminer ici, pas à chaque relecture du mail.
  const [wasOpen, setWasOpen] = useState(false);
  useEffect(() => setWasOpen(false), [thread.id]);
  useEffect(() => {
    if (links.length > 0 && !allDone) setWasOpen(true);
  }, [links.length, allDone]);
  if (!enabled || (!links.length && !cited.length && !stuck)) return null;
  return (
    <section
      aria-label="Tickets Numérisk"
      className="flex flex-col gap-0.5 rounded-lg border px-1.5 py-1"
      style={{ borderColor: "var(--border-subtle)", background: narrow ? "var(--surface-0)" : "var(--surface-1)" }}
    >
      {links.map((l) => (
        <LinkedTicket key={l.key} link={l} narrow={narrow} />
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
          <span className={`min-w-0 flex-1 ${narrow ? "" : "truncate"}`} style={{ color: "var(--text-secondary)" }}>{t.title}</span>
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
      {allDone && wasOpen && onArchive && (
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
