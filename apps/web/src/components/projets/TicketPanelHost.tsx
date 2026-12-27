"use client";

import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useEarlyKeys } from "@/hooks/useEarlyKeys";
import { TICKET_PANEL_EVENT, type TicketPanelTarget } from "@/lib/numerisk/panel";
import { forgetQueries } from "@/lib/numerisk/queries";
import { useNumerisk } from "@/lib/numerisk/session";

const load = () => import("./TicketPanel").then((m) => ({ default: m.TicketPanel }));
const TicketPanel = lazy(load);

/** Monté une fois au-dessus des pages : le panneau s'ouvre du mail, de la palette ou de la page Projets. */
export function TicketPanelHost() {
  const { enabled, status } = useNumerisk();
  const client = useQueryClient();
  const [target, setTarget] = useState<TicketPanelTarget | null>(null);
  const { hold, release } = useEarlyKeys("[data-ticket-panel]", () => close());
  const close = useCallback(() => {
    release();
    setTarget(null);
  }, [release]);
  useEffect(() => {
    if (!enabled) return undefined;
    void load().catch(() => undefined);
    const open = (e: Event) => {
      hold();
      setTarget((e as CustomEvent<TicketPanelTarget>).detail);
    };
    window.addEventListener(TICKET_PANEL_EVENT, open);
    return () => window.removeEventListener(TICKET_PANEL_EVENT, open);
  }, [enabled, hold]);
  // Déconnecté, ici ou dans un autre onglet : rien de Numérisk ne reste à l'écran.
  useEffect(() => {
    if (status === "none") forgetQueries(client);
  }, [status, client]);
  if (!target) return null;
  return (
    <Suspense fallback={null}>
      <TicketPanel key={`${target.thread?.threadId}:${target.mode}`} target={target} onClose={close} />
    </Suspense>
  );
}
