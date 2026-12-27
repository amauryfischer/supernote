"use client";

import { useState, type CSSProperties } from "react";
import { ArrowsClockwise, CheckCircle, Circle, CircleHalf, PlugsConnected } from "@phosphor-icons/react";
import { Button, Tooltip } from "@supernote/ui";
import { formatAgo } from "@/lib/dateFormat";
import { NumeriskError, connect, useNumerisk } from "@/lib/numerisk/session";

export const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** État d'un ticket par la catégorie de sa colonne. Taille en style : HeroUI étire les svg des boutons. */
export function StateIcon({ category, size = 14 }: { category: string; size?: number }) {
  const style: CSSProperties = { width: size, height: size, flexShrink: 0 };
  if (category === "TERMINE") return <CheckCircle size={size} weight="fill" aria-hidden style={{ ...style, color: "var(--color-success)" }} />;
  if (category === "EN_COURS") return <CircleHalf size={size} weight="fill" aria-hidden style={{ ...style, color: "var(--text-secondary)" }} />;
  return <Circle size={size} aria-hidden style={{ ...style, color: "var(--text-muted)" }} />;
}

export function TicketKey({ children, done = false }: { children: string; done?: boolean }) {
  return (
    <span
      className={`shrink-0 whitespace-nowrap font-mono text-[11px] tabular-nums ${done ? "line-through" : ""}`}
      style={{ color: "var(--text-muted)" }}
    >
      {children}
    </span>
  );
}

export const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function dayIn(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return isoDay(d);
}

/** Prochain vendredi, aujourd'hui exclu. */
export const nextFriday = () => dayIn(((5 - new Date().getDay() + 6) % 7) + 1);

export function DueDate({ date, done = false }: { date: string; done?: boolean }) {
  if (!date) return null;
  const late = !done && date < isoDay(new Date());
  const label =
    date === dayIn(0) ? "aujourd'hui" : date === dayIn(1) ? "demain" : new Date(`${date}T12:00`).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
  return (
    <span
      className="shrink-0 whitespace-nowrap text-[11px] tabular-nums"
      style={{ color: late ? "var(--color-danger)" : "var(--text-muted)" }}
      title={late ? "Échéance dépassée" : "Échéance"}
    >
      {label}
    </span>
  );
}

/** Seules les priorités hautes méritent l'œil. */
export function PriorityMark({ priority }: { priority: string }) {
  if (priority !== "HAUTE" && priority !== "CRITIQUE") return null;
  return (
    <span
      className="shrink-0 rounded-[4px] px-1 text-[10.5px] font-medium leading-4"
      style={
        priority === "CRITIQUE"
          ? { background: "color-mix(in oklab, var(--color-danger) 14%, transparent)", color: "var(--color-danger)" }
          : { background: "var(--surface-3)", color: "var(--text-secondary)" }
      }
    >
      {priority === "CRITIQUE" ? "Critique" : "Haute"}
    </span>
  );
}

/** À lire avant de terminer : Annuler rend la colonne, pas le mail. */
export function DoneNotice() {
  return (
    <p className="px-2 pb-1 text-xs" style={{ color: "var(--text-muted)" }}>
      Terminer envoie un mail aux porteurs du projet et aux abonnés du ticket.
    </p>
  );
}

/** « Se connecter » / « Se reconnecter » ; rend null quand la connexion est bonne. */
export function ConnectNotice({ compact = false }: { compact?: boolean }) {
  const { enabled, status, daysLeft } = useNumerisk();
  const [error, setError] = useState("");
  const ending = status === "connected" && daysLeft !== null && daysLeft <= 3;
  if (!enabled || (status === "connected" && !ending)) return null;
  const text =
    status === "expired"
      ? "Ta connexion à Numérisk a expiré."
      : ending
        ? `Ta connexion à Numérisk s'arrête ${daysLeft === 0 ? "aujourd'hui" : `dans ${daysLeft} j`}.`
        : "Numérisk n'est pas connecté sur cet appareil.";
  return (
    <div
      role="status"
      className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border px-3 ${compact ? "py-1.5" : "py-2.5"} text-[13px]`}
      style={{ borderColor: "var(--border-subtle)", background: "var(--surface-1)", color: "var(--text-secondary)" }}
    >
      <PlugsConnected size={16} aria-hidden className="shrink-0" style={{ color: "var(--text-muted)" }} />
      <span className="min-w-0 flex-1">{error || text}</span>
      <Button
        size="sm"
        variant={ending ? "secondary" : "primary"}
        onPress={() => void connect().catch((err: unknown) => setError(errorText(err)))}
      >
        {status === "none" ? "Se connecter" : "Se reconnecter"}
      </Button>
    </div>
  );
}

/** Âge du dernier état affiché, et relecture à la demande. */
export function Freshness({ query }: { query: { dataUpdatedAt: number; isFetching: boolean; error: unknown; refetch: () => unknown } }) {
  const { status } = useNumerisk();
  const age = query.dataUpdatedAt ? formatAgo(query.dataUpdatedAt) : "";
  // Une connexion perdue se dit une fois, dans ConnectNotice.
  const failed = query.error instanceof NumeriskError && query.error.kind !== "auth" && !query.isFetching;
  const why = !failed ? "" : (query.error as NumeriskError).kind === "offline" ? "hors ligne" : errorText(query.error).replace(/\.$/, "");
  return (
    <span className="inline-flex min-w-0 items-center gap-1 text-[11.5px]" style={{ color: "var(--text-muted)" }}>
      <span className="truncate" title={why || undefined}>
        {[why, age && (failed || status !== "connected" ? `état d'${age.startsWith("à") ? "il y a un instant" : age}` : `à jour ${age}`)].filter(Boolean).join(" · ")}
      </span>
      {status === "connected" && (
        <Tooltip content="Relire dans Numérisk">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Relire dans Numérisk"
            className="sn-hit h-7 min-h-7 w-7 min-w-7"
            isDisabled={query.isFetching}
            onPress={() => void query.refetch()}
          >
            <ArrowsClockwise size={13} aria-hidden className={query.isFetching ? "animate-spin" : ""} />
          </Button>
        </Tooltip>
      )}
    </span>
  );
}
