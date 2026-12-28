"use client";

import { useCallback, useEffect, useState, type ComponentType } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CircleNotch, X } from "@phosphor-icons/react";
import { Button, Modal } from "@supernote/ui";
import { useEarlyKeys } from "@/hooks/useEarlyKeys";
import { TICKET_PANEL_EVENT, type TicketPanelTarget } from "@/lib/numerisk/panel";
import { forgetEdits } from "@/lib/numerisk/epicEdits";
import { forgetQueries } from "@/lib/numerisk/queries";
import { useNumerisk } from "@/lib/numerisk/session";

type Panel = ComponentType<{ target: TicketPanelTarget; onClose: () => void }>;
let loaded: Panel | null = null;
let missed: string | undefined;

/** ⚠️ Chrome retient l'échec d'un import : sans adresse neuve, « Réessayer » échouerait sans même le réseau. */
async function load() {
  try {
    const retry = missed && (import(/* @vite-ignore */ `${missed}?${Date.now()}`) as Promise<typeof import("./TicketPanel")>);
    loaded = (await (retry || import("./TicketPanel"))).TicketPanel;
  } catch (err) {
    const url = /https?:[^\s?]+\.js/.exec(String(err))?.[0];
    if (url?.startsWith(window.location.origin)) missed = url;
    throw err;
  }
}

/** Le code du panneau arrive : ce qui se tape est retenu, alors l'écran le dit et se laisse fermer. */
function Loading({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[var(--z-modal)] flex items-start justify-center p-4 pt-[20vh]" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        role="dialog"
        aria-label="Ticket Numérisk"
        className="flex items-center gap-2 rounded-xl border py-1.5 pl-4 pr-1.5 text-[13px]"
        style={{ borderColor: "var(--border)", background: "var(--surface-1)", boxShadow: "var(--shadow-lg)", color: "var(--text-secondary)" }}
      >
        <CircleNotch size={15} aria-hidden className="animate-spin" />
        <span role="status">Le panneau se charge. Ce que tu tapes y sera repris.</span>
        <Button variant="ghost" size="icon" aria-label="Fermer" className="max-md:h-11 max-md:w-11" onPress={onClose}>
          <X size={14} aria-hidden />
        </Button>
      </div>
    </div>
  );
}

/** Monté une fois au-dessus des pages : le panneau s'ouvre du mail, de la palette ou de la page Projets. */
export function TicketPanelHost() {
  const { enabled, status } = useNumerisk();
  const client = useQueryClient();
  const [target, setTarget] = useState<TicketPanelTarget | null>(null);
  const [ready, setReady] = useState(loaded !== null);
  const [failed, setFailed] = useState(false);
  const { hold, release } = useEarlyKeys("[data-ticket-panel]", () => close());
  const close = useCallback(() => {
    release();
    setTarget(null);
  }, [release]);
  const fetchPanel = useCallback(() => {
    setFailed(false);
    load().then(
      () => setReady(true),
      () => setFailed(true),
    );
  }, []);
  useEffect(() => {
    if (!enabled) return undefined;
    fetchPanel();
    const open = (e: Event) => {
      hold();
      if (!loaded) fetchPanel();
      setTarget((e as CustomEvent<TicketPanelTarget>).detail);
    };
    window.addEventListener(TICKET_PANEL_EVENT, open);
    return () => window.removeEventListener(TICKET_PANEL_EVENT, open);
  }, [enabled, hold, fetchPanel]);
  // Déconnecté, ici ou dans un autre onglet : rien de Numérisk ne reste à l'écran.
  useEffect(() => {
    if (status !== "none") return;
    forgetEdits();
    forgetQueries(client);
  }, [status, client]);
  if (!target) return null;
  if (ready && loaded) {
    const TicketPanel = loaded;
    return <TicketPanel key={`${target.thread?.threadId}:${target.mode}`} target={target} onClose={close} />;
  }
  if (!failed) return <Loading onClose={close} />;
  return (
    <Modal isOpen onOpenChange={(open) => !open && close()} title="Ticket Numérisk" size="sm">
      <p role="alert" className="text-sm" style={{ color: "var(--text-secondary)" }}>
        Le panneau n'a pas pu se charger. Vérifie ta connexion puis réessaie ; si Supernote vient d'être mis à jour, recharge la page.
      </p>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <Button variant="ghost" className="max-md:h-11" onPress={() => window.location.reload()}>Recharger la page</Button>
        <Button autoFocus variant="primary" className="max-md:h-11" onPress={fetchPanel}>Réessayer</Button>
      </div>
    </Modal>
  );
}
