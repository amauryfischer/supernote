"use client";

import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { Sparkle, X } from "@phosphor-icons/react";
import { Spinner } from "@heroui/react";
import { Button, Tooltip } from "@supernote/ui";
import { useMobileBottomBar } from "@/components/shell/shell-chrome-context";
import { useIsMobile } from "@/hooks/useIsMobile";
import { senderTint } from "@/components/mail/EmailThreadView";
import { classifyBubble, type ThreadListItem } from "@/lib/gmail";
import { spanLabel } from "@/lib/mail-age";
import { formatMailDateTime } from "@/lib/mail-date";

/**
 * Ce que la liste sait déjà d'un fil dont le contenu arrive. Les hauteurs suivent
 * l'en-tête et la bulle d'`EmailThreadView` : le vrai fil prend sa place sans saut.
 */
export function ThreadPreview({
  item,
  title,
  selfEmail,
  summary,
  onClose,
  tunnel = false,
  error,
  onRetry,
  children,
}: {
  item: ThreadListItem | null;
  title: string;
  selfEmail: string;
  /** Résumé IA de la liste ; `undefined` quand l'IA est éteinte (le fil n'aura pas ce bandeau). */
  summary?: string;
  onClose?: () => void;
  tunnel?: boolean;
  /** Le contenu n'est pas arrivé : le dire sous ce que la liste sait déjà. */
  error?: string | null;
  onRetry: () => void;
  children?: ReactNode;
}) {
  const isMobile = useIsMobile();
  const bottomSlot = useMobileBottomBar(isMobile && !tunnel);
  const mine = item !== null && classifyBubble(item.from.email, selfEmail) === "mine";
  const tint = item && !mine ? senderTint(item.from.email || item.from.name) : null;
  return (
    <div className={`flex flex-col gap-2${tunnel ? "" : " min-h-full"}`} aria-busy={!error}>
      {bottomSlot && createPortal(<div className="h-[52px]" />, bottomSlot)}
      <div
        className={`-mx-4 flex flex-col gap-1.5 border-b px-4 pb-1.5 ${tunnel ? "pt-5" : "pt-1"} max-md:contents`}
        style={{ borderColor: "var(--border-subtle)" }}
      >
        <div className="flex min-w-0 items-center gap-1.5 md:mb-1 md:min-h-8">
          {onClose && (
            <Tooltip content="Fermer · Échap">
              <Button
                variant="ghost"
                size="icon"
                aria-label="Fermer l'email"
                className="-ml-1.5 h-8 min-h-8 w-8 min-w-8 shrink-0"
                onPress={onClose}
              >
                <X size={15} aria-hidden />
              </Button>
            </Tooltip>
          )}
          <h2
            className={`line-clamp-2 min-w-0 flex-1 font-semibold ${tunnel ? "text-[19px] leading-tight tracking-[-0.015em] md:text-[22px]" : "text-base max-md:sr-only md:truncate"}`}
            style={{ color: "var(--text-primary)" }}
          >
            {title}
          </h2>
        </div>
        <div className="flex h-6 max-md:h-8 min-w-0 items-center gap-x-0.5 pl-0.5 text-xs" style={{ color: "var(--text-muted)" }}>
          {item && !mine && (
            <>
              <span className="mr-0.5 shrink-0">De</span>
              <span className="truncate px-1 font-mono text-[11px]" style={{ color: "var(--text-secondary)" }}>
                {item.from.email}
              </span>
            </>
          )}
        </div>
        <div className="h-5 max-md:h-8" />
      </div>
      {children}
      {summary !== undefined && (
        <div className="flex min-h-[30px] items-center gap-1.5 rounded-md border pl-2 pr-1" style={{ borderColor: "var(--border-subtle)" }}>
          <Sparkle size={12} aria-hidden className="shrink-0" style={{ color: "var(--text-muted)" }} />
          <span className="shrink-0 font-mono text-[10.5px] uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
            Résumé IA
          </span>
          <span className="min-w-0 flex-1 truncate text-[12.5px]" style={{ color: "var(--text-secondary)" }}>
            {summary}
          </span>
        </div>
      )}
      {item && (
        <div className="flex flex-col">
          <div className="mb-2 flex flex-col gap-[3px] px-0.5 font-mono leading-none tabular-nums" style={{ color: "var(--text-muted)" }}>
            <span className="text-[9px] uppercase tracking-[0.08em]">{mine ? "sans réponse depuis" : "attend ta réponse depuis"}</span>
            <span className="text-[15px] font-semibold" style={{ color: mine ? "var(--text-secondary)" : "var(--sn-ember-ink)" }}>
              {spanLabel(Date.now() - new Date(item.date).getTime()) || "—"}
            </span>
          </div>
          <div className="pb-2 pl-6">
            <div
              className="rounded-lg border px-3 py-2"
              style={{ backgroundColor: tint?.bg ?? "var(--accent-subtle)", borderColor: tint?.border ?? "var(--border-subtle)" }}
            >
              <div className="mb-1 flex items-baseline justify-between gap-3 text-xs font-medium">
                <span className="truncate" style={{ color: tint?.ink ?? "var(--text-primary)" }}>
                  {mine ? "Moi" : item.from.name || item.from.email}
                </span>
                <span className="shrink-0 font-mono text-[11px] font-normal tabular-nums" style={{ color: "var(--text-muted)" }}>
                  {formatMailDateTime(item.date)}
                </span>
              </div>
              <p className="break-words text-sm leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                {item.snippet}
              </p>
            </div>
          </div>
        </div>
      )}
      {error ? (
        <div role="alert" className="flex flex-col items-center gap-2 px-6 py-4 text-center">
          <p className="text-sm" style={{ color: "var(--danger)" }}>
            {error}
          </p>
          <Button size="sm" variant="ghost" className="max-md:min-h-10" onPress={onRetry}>
            Réessayer
          </Button>
        </div>
      ) : (
        <div className="flex justify-center py-2">
          <Spinner size="sm" aria-label="Chargement de l'email" />
        </div>
      )}
    </div>
  );
}
