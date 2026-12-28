import { useEffect, useMemo, useState } from "react";
import type { EmailThread } from "@/lib/gmail";
import { useLinksOf } from "@/lib/numerisk/links";
import { usePendingSend } from "@/lib/numerisk/once";
import { useNumerisk } from "@/lib/numerisk/session";
import { useCitedTickets } from "./useCitedTickets";

/** Tickets d'un fil : liés, cités sans être liés, création restée sans réponse. */
export function useMailTickets(accountId: string, thread: EmailThread, load = true) {
  const { enabled } = useNumerisk();
  const links = useLinksOf(accountId, thread.id);
  const text = useMemo(
    () => (enabled ? [thread.messages[0]?.subject ?? "", ...thread.messages.map((m) => m.bodyText || m.snippet)].join("\n") : ""),
    [enabled, thread.messages],
  );
  const cited = useCitedTickets(text, load).filter((t) => !links.some((l) => l.key === t.key));
  const stuck = usePendingSend(`ticket.${thread.id}`);
  const allDone = links.length > 0 && links.every((l) => l.category === "TERMINE");
  // Ranger ne se propose qu'à celui qui vient de terminer ici, pas à chaque relecture du mail.
  const [wasOpen, setWasOpen] = useState(false);
  useEffect(() => setWasOpen(false), [thread.id]);
  useEffect(() => {
    if (links.length > 0 && !allDone) setWasOpen(true);
  }, [links.length, allDone]);
  return { links, cited, stuck, allDone, justDone: allDone && wasOpen };
}
