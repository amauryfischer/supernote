"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, Kanban, MagnifyingGlass, Plus, X } from "@phosphor-icons/react";
import { Button, EmptyState, Input } from "@supernote/ui";
import { AppShell, useMobileBack, useMobileFab, useMobileTitle, useRightPanelClosed } from "@/components/shell";
import { ConnectNotice, Freshness, isoDay } from "@/components/projets/bits";
import { Echeancier } from "@/components/projets/Echeancier";
import { EpicBoard } from "@/components/projets/EpicBoard";
import { EpicView } from "@/components/projets/EpicView";
import { Segments, Tableau } from "@/components/projets/Tableau";
import { TicketView } from "@/components/projets/TicketView";
import { useIsMobile } from "@/hooks/useIsMobile";
import { epicKeyOf } from "@/lib/numerisk/api";
import { openTicketPanel } from "@/lib/numerisk/panel";
import { useMyTickets } from "@/lib/numerisk/queries";
import { useNumerisk } from "@/lib/numerisk/session";
import { setPrefs, usePageView, type PageView } from "@/lib/numerisk/tableau";

const VIEWS: readonly { id: PageView; label: string }[] = [
  { id: "tableau", label: "Tableau" },
  { id: "moi", label: "Mes tickets" },
  { id: "epics", label: "Epics" },
];
const isView = (v: string | null): v is PageView => VIEWS.some((x) => x.id === v);

function Gauge({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div className="flex flex-col">
      <dt className="font-mono text-[10px] uppercase leading-3" style={{ color: "var(--text-muted)" }}>{label}</dt>
      <dd className="font-mono text-[15px] font-semibold leading-5 tabular-nums" style={{ color: value && tone ? tone : "var(--text-primary)" }}>{value}</dd>
    </div>
  );
}

/** /projets : le tableau des epics de Numérisk, mes tickets dans le temps, et les fiches. */
export default function ProjetsPage() {
  const { enabled, status } = useNumerisk();
  const isMobile = useIsMobile();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const remembered = usePageView();
  const asked = params.get("vue");
  const view = isView(asked) ? asked : remembered;
  const ticket = params.get("ticket");
  const epic = params.get("epic");
  const mine = useMyTickets();
  const sum = useMemo(() => {
    const open = (mine.data ?? []).filter((t) => t.category !== "TERMINE");
    const today = isoDay(new Date());
    return {
      late: open.filter((t) => t.dueDate && t.dueDate < today).length,
      doing: open.filter((t) => t.category === "EN_COURS").length,
      todo: open.filter((t) => t.category === "A_FAIRE").length,
    };
  }, [mine.data]);
  const go = (next: { vue?: PageView; epic?: string | null; ticket?: string | null }) => {
    const p = new URLSearchParams();
    p.set("vue", next.vue ?? view);
    if (next.epic) p.set("epic", next.epic);
    if (next.ticket) p.set("ticket", next.ticket);
    setParams(p);
  };
  const detail = ticket ?? epic;
  // Venu d'un mail, on y retourne ; sinon, du ticket, on remonte à l'epic d'où l'on vient ; de l'epic, à la liste.
  const from = (location.state as { from?: unknown } | null)?.from;
  const fromMail = typeof from === "string";
  const back = detail ? () => (fromMail ? navigate(from) : go(ticket && epic ? { epic } : {})) : null;
  const backLabel = fromMail ? "Revenir au mail" : ticket && epic ? "Revenir à l'epic" : view === "tableau" ? "Fermer la fiche" : "Tous les epics";
  const choose = (id: string) => {
    if (!isView(id)) return;
    setPrefs({ view: id });
    go({ vue: id });
  };

  useRightPanelClosed();
  useMobileTitle("Projets", detail);
  useMobileBack(isMobile ? back : null);
  useMobileFab(
    enabled && status === "connected" && !detail && { icon: Plus, label: "Nouveau ticket", onPress: () => void openTicketPanel({ mode: "create" }) },
  );
  useEffect(() => {
    if (!back || isMobile) return undefined;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.key !== "Escape" || e.defaultPrevented || el.closest("input, textarea, [role=dialog]") || document.querySelector("[role=dialog]")) return;
      back();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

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

  const q = search.trim();
  const field = (
    <Input
      value={search}
      startContent={<MagnifyingGlass size={14} aria-hidden />}
      placeholder="Filtrer tickets et epics"
      aria-label="Filtrer tickets et epics"
      wrapperClassName="min-w-0 flex-1 md:max-w-sm"
      className="py-1.5 max-md:min-h-11 max-md:text-base"
      onChange={(e) => setSearch(e.target.value)}
    />
  );
  const schedule = <Echeancier q={q} selected={ticket} onOpen={(key) => go({ ticket: key })} />;
  const board = <EpicBoard q={q} selected={epic ?? (ticket ? epicKeyOf(ticket) : null)} onOpen={(key) => go({ epic: key })} />;
  const sheet = ticket ? (
    <TicketView ticketKey={ticket} onOpenTicket={(key) => go({ epic, ticket: key })} onOpenEpic={(key) => go({ vue: view === "tableau" ? view : "epics", epic: key })} />
  ) : epic ? (
    <EpicView epicKey={epic} onOpenTicket={(key) => go({ epic, ticket: key })} />
  ) : null;

  const table = (lead: ReactNode) => (
    <Tableau lead={lead} isMobile={isMobile} epicKey={epic ?? (ticket ? epicKeyOf(ticket) : null)} ticketKey={ticket} onOpen={(key) => go({ epic: key })} onOpenTicket={(epicKey, key) => go({ epic: epicKey, ticket: key })} />
  );

  if (isMobile) {
    const segments = <Segments label="Vue" options={VIEWS} value={view} onChange={choose} />;
    return (
      <AppShell>
        <div className="relative h-full min-h-0">
          {/* La liste reste montée sous la fiche : on y revient au même endroit. */}
          <div inert={Boolean(sheet)} className="h-full min-h-0">
            {view === "tableau" ? (
              table(segments)
            ) : (
              <div className="flex h-full min-h-0 flex-col">
                <div className="flex shrink-0 flex-col gap-2 border-b px-3 py-2.5" style={{ borderColor: "var(--border-subtle)" }}>
                  {segments}
                  {field}
                  <Freshness query={mine} />
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-24 pt-2">
                  <div className="pb-2 empty:hidden"><ConnectNotice /></div>
                  {view === "moi" ? schedule : board}
                </div>
              </div>
            )}
          </div>
          {sheet && (
            <div data-projets-detail className="absolute inset-0 z-10 overflow-y-auto px-4 pb-24 pt-3" style={{ background: "var(--surface-0)" }}>{sheet}</div>
          )}
        </div>
      </AppShell>
    );
  }

  const selector = <Segments label="Vue" options={VIEWS.slice(0, 2)} value={view === "tableau" ? view : "moi"} onChange={choose} />;
  if (view === "tableau") {
    return (
      <AppShell>
        <div className="flex h-full min-h-0">
          <div className="min-w-0 flex-1">{table(selector)}</div>
          {sheet && back && (
            <section data-projets-detail aria-label={detail ?? undefined} className="w-[46%] max-w-[760px] shrink-0 overflow-y-auto border-l px-6 py-3" style={{ borderColor: "var(--border)" }}>
              <Button variant="ghost" className="-ml-2 mb-2 h-7 min-h-7 gap-1.5 px-2 text-[12.5px]" onPress={back}>
                {backLabel === "Fermer la fiche" ? <X size={13} aria-hidden /> : <ArrowLeft size={13} aria-hidden />}
                {backLabel}
              </Button>
              {sheet}
            </section>
          )}
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex shrink-0 items-center gap-3 border-b px-4 py-2" style={{ borderColor: "var(--border-subtle)" }}>
          {selector}
          {field}
          <Freshness query={mine} />
          <dl className="ml-auto flex gap-5">
            <Gauge label="En retard" value={sum.late} tone="var(--color-danger)" />
            <Gauge label="En cours" value={sum.doing} tone="var(--sn-ember-ink)" />
            <Gauge label="À faire" value={sum.todo} />
          </dl>
          <Button size="sm" variant="secondary" className="text-[13px]" isDisabled={status !== "connected"} onPress={() => openTicketPanel({ mode: "create" })}>
            <Plus size={14} aria-hidden />
            Nouveau ticket
          </Button>
        </div>
        <div className="px-4 pt-3 empty:hidden"><ConnectNotice /></div>
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(320px,2fr)_minmax(0,3fr)]">
          <section aria-label="Mes tickets" className="min-h-0 overflow-y-auto border-r py-3 pl-2 pr-3" style={{ borderColor: "var(--border-subtle)" }}>
            {schedule}
          </section>
          <section data-projets-detail aria-label={detail ?? "Epics"} className="min-h-0 overflow-y-auto px-6 py-3">
            {sheet && back ? (
              <>
                <Button variant="ghost" className="-ml-2 mb-2 h-7 min-h-7 gap-1.5 px-2 text-[12.5px]" onPress={back}>
                  <ArrowLeft size={13} aria-hidden />
                  {backLabel}
                </Button>
                {sheet}
              </>
            ) : (
              board
            )}
          </section>
        </div>
      </div>
    </AppShell>
  );
}
