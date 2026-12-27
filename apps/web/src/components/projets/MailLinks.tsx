"use client";

import { useNavigate } from "react-router-dom";
import { EnvelopeSimple } from "@phosphor-icons/react";
import { Button } from "@supernote/ui";
import type { TicketLink } from "@/lib/numerisk/links";

/** Mails liés, un par fil ; rend null quand il n'y en a pas. */
export function MailLinks({ mails, showTicket = false }: { mails: readonly TicketLink[]; showTicket?: boolean }) {
  const navigate = useNavigate();
  if (!mails.length) return null;
  return (
    <section className="flex flex-col gap-1.5">
      <h2 className="sn-eyebrow">{mails.length > 1 ? `Mails liés (${mails.length})` : "Mail lié"}</h2>
      <div className="flex flex-col">
        {mails.map((m) => (
          <Button key={`${m.accountId}:${m.threadId}:${m.key}`} variant="ghost" className="h-auto min-h-10 w-full justify-start gap-2 whitespace-normal px-2 py-1 text-left text-[13px] font-normal md:min-h-8" onPress={() => navigate(`/mail?thread=${m.threadId}`)}>
            <EnvelopeSimple size={14} aria-hidden style={{ width: 14, height: 14, flexShrink: 0, color: "var(--text-muted)" }} />
            <span className="min-w-0 flex-1" style={{ color: "var(--text-primary)" }}>{m.subject || "(sans objet)"}</span>
            {showTicket && <span className="shrink-0 font-mono text-[11px]" style={{ color: "var(--text-muted)" }}>{m.key}</span>}
          </Button>
        ))}
      </div>
    </section>
  );
}
