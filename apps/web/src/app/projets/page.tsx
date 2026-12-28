"use client";

import { useCallback, useEffect } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, Kanban as KanbanIcon, Plus } from "@phosphor-icons/react";
import { Button, EmptyState } from "@supernote/ui";
import { AppShell, useMobileBack, useMobileFab, useMobileTitle, useRightPanelClosed } from "@/components/shell";
import { OVER, ProjetsTabs, projetsUrl } from "@/components/projets/chrome";
import { EpicPage } from "@/components/projets/EpicPage";
import { MyTickets } from "@/components/projets/MyTickets";
import { Tableau } from "@/components/projets/Tableau";
import { TicketDrawer } from "@/components/projets/TicketDrawer";
import { useIsMobile } from "@/hooks/useIsMobile";
import { epicKeyOf } from "@/lib/numerisk/api";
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
  const [params] = useSearchParams();
  const remembered = usePageView();
  const asked = params.get("vue");
  const ticket = params.get("ticket");
  const view: PageView = asked === "moi" || (!asked && !ticket && !params.get("epic") && remembered === "moi") ? "moi" : "tableau";
  /** Un ticket s'ouvre par-dessus son epic, sauf depuis Mes tickets. */
  const epic = view === "moi" ? null : (params.get("epic") ?? (ticket ? epicKeyOf(ticket) : null));
  const detail = ticket ?? epic;
  useEffect(() => {
    if (!detail) setPrefs({ view });
  }, [view, detail]);

  const state = location.state as { from?: unknown; over?: unknown } | null;
  // Venu d'un mail, on y retourne.
  const from = typeof state?.from === "string" ? state.from : null;
  const over = state?.over === true;
  const closeTicket = useCallback(() => {
    if (from) navigate(from);
    else if (over) navigate(-1);
    else navigate(projetsUrl(view, { epic }), { replace: true });
  }, [from, over, navigate, view, epic]);
  const leaveEpic = useCallback(() => navigate(from ?? projetsUrl("tableau")), [from, navigate]);
  const hrefOf = (key: string) => projetsUrl(view, { epic: view === "moi" ? null : epicKeyOf(key), ticket: key });
  const openEpic = useCallback((key: string) => navigate(projetsUrl("tableau", { epic: key })), [navigate]);
  const openTicket = useCallback((epicKey: string, key: string) => navigate(projetsUrl("tableau", { epic: epicKey, ticket: key }), { state: OVER }), [navigate]);

  useRightPanelClosed();
  useMobileTitle("Projets", detail);
  // Chaque écran a son adresse : le retour du téléphone y suffit.
  useMobileBack(isMobile ? (ticket ? closeTicket : epic ? leaveEpic : null) : null, { systemBack: false });
  useMobileFab(enabled && status === "connected" && !detail && view === "tableau" && { icon: Plus, label: "Nouveau ticket", onPress: () => void openTicketPanel({ mode: "create" }) });

  if (!enabled) {
    return (
      <AppShell>
        <EmptyState
          icon={<KanbanIcon size={24} aria-hidden />}
          title="Le lien avec Numérisk n'est pas activé"
          description="Ce serveur n'a pas encore d'identifiant d'application Numérisk."
        />
      </AppShell>
    );
  }

  const backToMail = from && !isMobile && (
    <Button variant="ghost" className="h-7 min-h-7 gap-1.5 px-2 text-[12.5px]" onPress={() => navigate(from)}>
      <ArrowLeft size={13} aria-hidden />
      Revenir au mail
    </Button>
  );
  return (
    <AppShell>
      <div className="projets-root flex h-full min-h-0 flex-col" style={{ background: "var(--surface-0)" }}>
        <ProjetsTabs current={view} />
        {view === "tableau" && !epic ? (
          <Tableau isMobile={isMobile} onOpen={openEpic} onOpenTicket={openTicket} />
        ) : (
          <div data-projets-detail className="min-h-0 flex-1 overflow-y-auto max-md:pb-24" style={{ background: "var(--surface-1)" }}>
            {epic ? <EpicPage key={epic} epicKey={epic} isMobile={isMobile} left={backToMail} hrefOf={hrefOf} /> : <MyTickets hrefOf={hrefOf} />}
          </div>
        )}
        <TicketDrawer ticketKey={ticket} closeLabel={from ? "Revenir au mail" : "Fermer le ticket"} onClose={closeTicket} hrefOf={hrefOf} epicHref={(key) => projetsUrl("tableau", { epic: key })} />
      </div>
    </AppShell>
  );
}
