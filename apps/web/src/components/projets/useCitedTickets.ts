import { useMemo } from "react";
import { epicKeyOf, type TicketDetail } from "@/lib/numerisk/api";
import { useEpics, useTicket } from "@/lib/numerisk/queries";
import { ticketKeys } from "@/lib/numerisk/text";

const NONE: readonly TicketDetail[] = [];

/** Tickets cités dans un mail, vérifiés chez Numérisk (trois au plus). Proposés, jamais liés seuls. */
export function useCitedTickets(text: string, load = true): readonly TicketDetail[] {
  const found = useMemo(() => ticketKeys(text), [text]);
  const epics = useEpics(load && found.length > 0);
  const keys = useMemo(() => {
    // Un code de pièce ressemble à une clé : seul un epic connu mérite une demande.
    const known = new Set((epics.data ?? []).map((e) => e.key));
    return found.filter((k) => known.has(epicKeyOf(k))).slice(0, 3);
  }, [found, epics.data]);
  const a = useTicket(keys[0], { load }).data;
  const b = useTicket(keys[1], { load }).data;
  const c = useTicket(keys[2], { load }).data;
  return useMemo(() => (a || b || c ? [a, b, c].filter((t): t is TicketDetail => t !== undefined) : NONE), [a, b, c]);
}
