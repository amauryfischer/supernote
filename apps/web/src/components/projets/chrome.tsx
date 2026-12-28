"use client";

import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight } from "@phosphor-icons/react";
import { Button } from "@supernote/ui";
import { webUrl } from "@/lib/numerisk/api";
import type { PageView } from "@/lib/numerisk/tableau";

/** Commande bordée des barres de /admin/projets. */
export const CONTROL =
  "h-8 min-h-8 shrink-0 gap-1.5 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-0)] px-2.5 text-[13px] font-normal text-[var(--text-secondary)] max-md:h-10 max-md:min-h-10";

/** Ce que Supernote ne fait pas s'ouvre dans Numérisk, et le dit. */
export function OutLink({ path, className = "", children }: { path: string; className?: string; children: ReactNode }) {
  return (
    <a href={webUrl(path)} target="_blank" rel="noopener" className={`inline-flex items-center gap-1 whitespace-nowrap ${className}`}>
      {children}
      <ArrowUpRight size={12} aria-hidden className="shrink-0 opacity-70" />
      <span className="sr-only">(ouvre Numérisk dans un nouvel onglet)</span>
    </a>
  );
}

/** Ouvert depuis cette page : le tiroir se referme en revenant en arrière. */
export const OVER = { over: true };
export function projetsUrl(view: PageView, at: { epic?: string | null; ticket?: string | null } = {}) {
  const p = new URLSearchParams({ vue: view });
  if (at.epic) p.set("epic", at.epic);
  if (at.ticket) p.set("ticket", at.ticket);
  return `/projets?${p}`;
}

const TABS: readonly ({ label: string } & ({ view: PageView } | { path: string }))[] = [
  { label: "Tableau", view: "tableau" },
  { label: "Sprint", path: "/sprint" },
  { label: "Prestations", path: "?vue=prestations" },
  { label: "Mes tickets", view: "moi" },
  { label: "Ma charge", path: "/charge" },
  { label: "Pôles", path: "/equipes" },
  { label: "Avancement", path: "/avancement" },
  { label: "Bugs", path: "/bugs" },
];

export function ProjetsTabs({ current }: { current: PageView }) {
  const base = "inline-flex h-11 shrink-0 items-center whitespace-nowrap border-b-2 px-1 text-[13px] font-medium outline-offset-[-2px]";
  return (
    <nav aria-label="Vues Projets" className="flex shrink-0 gap-4 overflow-x-auto border-b px-4 [scrollbar-width:none]" style={{ borderColor: "var(--border)", background: "var(--surface-0)" }}>
      {TABS.map((t) =>
        "view" in t ? (
          <Link
            key={t.label}
            to={projetsUrl(t.view)}
            aria-current={t.view === current ? "page" : undefined}
            className={base}
            style={t.view === current ? { color: "var(--projets-lien)", borderColor: "var(--accent)" } : { color: "var(--text-secondary)", borderColor: "transparent" }}
          >
            {t.label}
          </Link>
        ) : (
          <OutLink key={t.label} path={t.path} className={`${base} border-transparent text-[var(--text-secondary)] hover:text-[var(--projets-lien)]`}>{t.label}</OutLink>
        ),
      )}
    </nav>
  );
}

export function Segmented<K extends string>({ label, options, value, onChange, children }: { label: string; options: readonly { id: K; label: string }[]; value: K; onChange: (id: K) => void; children?: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex shrink-0 overflow-hidden rounded-[var(--radius-md)] border" style={{ borderColor: "var(--border)" }}>
      {options.map((o, i) => (
        <Button
          key={o.id}
          variant="ghost"
          aria-pressed={value === o.id}
          className={`h-[30px] min-h-[30px] rounded-none px-3 text-[13px] focus-visible:ring-inset max-md:h-10 max-md:min-h-10 ${i ? "border-l border-[var(--border)]" : ""} ${value === o.id ? "font-medium" : "font-normal"}`}
          style={value === o.id ? { background: "var(--accent-subtle)", color: "var(--projets-lien)" } : { background: "var(--surface-0)", color: "var(--text-secondary)" }}
          onPress={() => onChange(o.id)}
        >
          {o.label}
        </Button>
      ))}
      {children}
    </div>
  );
}

/** Compteur qui filtre la vue ; un second appui retire le filtre. */
export function Pill({ icon, count, label, active, alert = false, round = false, onPress }: { icon?: ReactNode; count: number; label: string; active: boolean; alert?: boolean; round?: boolean; onPress: () => void }) {
  const shape = round ? "h-7 min-h-7 rounded-full max-md:h-9 max-md:min-h-9" : "h-8 min-h-8 rounded-[var(--radius-md)] border max-md:h-10 max-md:min-h-10";
  const look = round
    ? active ? { background: "var(--text-primary)", color: "var(--surface-0)" } : { background: "var(--surface-2)", color: "var(--text-secondary)" }
    : active ? { background: "var(--accent-subtle)", borderColor: "var(--accent)", color: "var(--projets-lien)" } : { background: "var(--surface-0)", borderColor: "var(--border)", color: "var(--text-secondary)" };
  const number = round && active ? "inherit" : alert && count ? "var(--color-danger)" : "var(--text-primary)";
  return (
    <Button variant="ghost" aria-pressed={active} className={`${shape} shrink-0 gap-1.5 whitespace-nowrap px-2.5 text-[13px] font-normal`} style={look} onPress={onPress}>
      {icon}
      <b className="font-semibold tabular-nums" style={{ color: number }}>{count}</b>
      {label}
    </Button>
  );
}
