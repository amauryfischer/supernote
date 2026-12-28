"use client";

import { useEffect } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, Kanban, Plus } from "@phosphor-icons/react";
import { Button, EmptyState } from "@supernote/ui";
import { AppShell, useMobileBack, useMobileFab, useMobileTitle, useRightPanelClosed } from "@/components/shell";
import { ProjetsTabs } from "@/components/projets/chrome";
import { Echeancier } from "@/components/projets/Echeancier";
import { EpicView } from "@/components/projets/EpicView";
import { Tableau } from "@/components/projets/Tableau";
import { TicketView } from "@/components/projets/TicketView";
import { useIsMobile } from "@/hooks/useIsMobile";
import { openTicketPanel } from "@/lib/numerisk/panel";
import { useNumerisk } from "@/lib/numerisk/session";
import { setPrefs, usePageView, type PageView } from "@/lib/numerisk/tableau";
import "@/components/projets/projets.css";

/** /projets : l'écran /admin/projets de Numérisk, dans Supernote. */
export default function ProjetsPage() {
  const { enabled, status } = useNumerisk();
  const isMobile = useIsMobile();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const remembered = usePageView();
  const asked = params.get("vue");
  const ticket = params.get("ticket");
  const epic = params.get("epic");
  const view: PageView = asked === "moi" || (!asked && !ticket && !epic && remembered === "moi") ? "moi" : "tableau";
  const detail = ticket ?? epic;
  useEffect(() => {
    if (!detail) setPrefs({ view });
  }, [view, detail]);
  const go = (next: { epic?: string | null; ticket?: string | null }) => {
    const p = new URLSearchParams({ vue: view });
    if (next.epic) p.set("epic", next.epic);
    if (next.ticket) p.set("ticket", next.ticket);
    setParams(p);
  };
  // Venu d'un mail, on y retourne.
  const from = (location.state as { from?: unknown } | null)?.from;
  const back = detail ? () => (typeof from === "string" ? navigate(from) : go(ticket && epic ? { epic } : {})) : null;

  useRightPanelClosed();
  useMobileTitle("Projets", detail);
  useMobileBack(isMobile ? back : null);
  useMobileFab(enabled && status === "connected" && !detail && { icon: Plus, label: "Nouveau ticket", onPress: () => void openTicketPanel({ mode: "create" }) });

  if (!enabled) {
    return (
      <AppShell>
        <EmptyState
          icon={<Kanban size={24} aria-hidden />}
          title="Le lien avec Numérisk n'est pas activé"
          description="Ce serveur n'a pas encore d'identifiant d'application Numérisk."
        />
      </AppShell>
    );
  }

  const sheet = ticket ? (
    <TicketView ticketKey={ticket} onOpenTicket={(key) => go({ epic, ticket: key })} onOpenEpic={(key) => go({ epic: key })} />
  ) : epic ? (
    <EpicView epicKey={epic} onOpenTicket={(key) => go({ epic, ticket: key })} />
  ) : view === "moi" ? (
    <Echeancier q="" selected={ticket} onOpen={(key) => go({ ticket: key })} />
  ) : null;
  return (
    <AppShell>
      <div className="projets-root flex h-full min-h-0 flex-col" style={{ background: "var(--surface-0)" }}>
        <ProjetsTabs current={view} />
        {sheet ? (
          <div data-projets-detail className="min-h-0 flex-1 overflow-y-auto px-4 pb-24 pt-3 md:px-6 md:pb-6">
            {back && !isMobile && (
              <Button variant="ghost" className="-ml-2 mb-2 h-8 min-h-8 gap-1.5 px-2 text-[12.5px]" onPress={back}>
                <ArrowLeft size={13} aria-hidden />
                {typeof from === "string" ? "Revenir au mail" : "Retour"}
              </Button>
            )}
            {sheet}
          </div>
        ) : (
          <Tableau isMobile={isMobile} onOpen={(key) => go({ epic: key })} onOpenTicket={(epicKey, key) => go({ epic: epicKey, ticket: key })} />
        )}
      </div>
    </AppShell>
  );
}
