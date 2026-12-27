"use client";

import { Suspense, lazy, useEffect, useState } from "react";
import { TICKET_PANEL_EVENT, type TicketPanelTarget } from "@/lib/numerisk/panel";
import { useNumerisk } from "@/lib/numerisk/session";

const TicketPanel = lazy(() => import("./TicketPanel").then((m) => ({ default: m.TicketPanel })));

/** Monté une fois au-dessus des pages : le panneau s'ouvre du mail, de la palette ou de la page Projets. */
export function TicketPanelHost() {
  const { enabled } = useNumerisk();
  const [target, setTarget] = useState<TicketPanelTarget | null>(null);
  useEffect(() => {
    if (!enabled) return undefined;
    const open = (e: Event) => setTarget((e as CustomEvent<TicketPanelTarget>).detail);
    window.addEventListener(TICKET_PANEL_EVENT, open);
    return () => window.removeEventListener(TICKET_PANEL_EVENT, open);
  }, [enabled]);
  if (!target) return null;
  return (
    <Suspense fallback={null}>
      <TicketPanel key={`${target.thread?.threadId}:${target.mode}`} target={target} onClose={() => setTarget(null)} />
    </Suspense>
  );
}
