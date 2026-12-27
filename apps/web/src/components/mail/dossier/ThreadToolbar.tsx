"use client";

import type { ReactNode } from "react";
import { Button, Kbd, Tooltip } from "@supernote/ui";
import { CaretDown, CaretUp, CheckCircle, Clock, EnvelopeSimple, SidebarSimple, Trash, X } from "@phosphor-icons/react";
import { shortcutKey, type MailActionId } from "@/lib/mail-shortcuts";
import type { MailColumnsState } from "./useMailColumns";

/** Actions sur le fil ouvert. Les mêmes commandes que le clavier ; `moreRef` reçoit le menu du fil une fois chargé. */
export function ThreadToolbar({ handlers, can, position, columns, isMobile, moreRef }: {
  handlers: Partial<Record<MailActionId, () => void>>;
  can: (action: "archive" | "snooze" | "delete") => boolean;
  position: { index: number; total: number } | null;
  columns: MailColumnsState;
  isMobile: boolean;
  moreRef: (el: HTMLElement | null) => void;
}) {
  const tool = (id: MailActionId, label: string, icon: ReactNode, extra?: { pressed?: boolean; off?: boolean }) => (
    <Tooltip content={isMobile ? label : `${label} (${shortcutKey(id)})`}>
      <Button
        variant="ghost"
        size="icon"
        aria-label={label}
        aria-pressed={extra?.pressed}
        isDisabled={extra?.off}
        onPress={() => handlers[id]?.()}
        className="h-8 min-h-8 w-8 min-w-8 max-md:h-10 max-md:min-h-10 max-md:w-10 max-md:min-w-10"
        style={{ color: "var(--text-secondary)" }}
      >
        {icon}
      </Button>
    </Tooltip>
  );
  const flip = { transform: "scaleX(-1)" };
  const index = position?.index ?? 0;
  return (
    <div
      role="toolbar"
      aria-label="Actions sur le mail"
      className="flex h-11 w-full shrink-0 items-center gap-1 border-b px-2.5 max-md:h-full max-md:gap-0 max-md:border-0 max-md:px-0"
      style={{ borderColor: "var(--border-subtle)" }}
    >
      {!isMobile && tool("foldList", columns.listOpen ? "Replier la liste" : "Montrer la liste", <SidebarSimple size={16} />, { pressed: !columns.listOpen })}
      {can("archive") && (
          <Button
            variant="outline"
            size="sm"
            onPress={() => handlers.archive?.()}
            className="mx-1 h-8 min-h-8 gap-[7px] rounded-md px-3 text-[13px] font-medium max-md:h-10 max-md:min-h-10"
          >
            <CheckCircle size={15} aria-hidden style={{ width: 15, height: 15 }} />
            Fait
            <Kbd className="max-md:hidden h-[18px] min-h-0 min-w-[18px] justify-center px-1 py-0">{shortcutKey("archive")}</Kbd>
          </Button>
        )}
      {can("snooze") && tool("snoozeMenu", "Reporter", <Clock size={isMobile ? 20 : 16} />)}
      {!isMobile && tool("markUnread", "Marquer non lu", <EnvelopeSimple size={16} />)}
      {can("delete") && tool("delete", "Supprimer", <Trash size={isMobile ? 20 : 16} />)}
      <span ref={moreRef} className="flex items-center" />
      <span className="flex-1" />
      {position && !isMobile && (
        <span className="mr-1 whitespace-nowrap font-mono text-[12px] tabular-nums" style={{ color: "var(--text-muted)" }}>
          {position.index} sur {position.total}
        </span>
      )}
      {tool("prev", "Mail précédent", <CaretUp size={isMobile ? 18 : 16} />, { off: index <= 1 })}
      {tool("next", "Mail suivant", <CaretDown size={isMobile ? 18 : 16} />, { off: !position || index >= position.total })}
      {!isMobile && tool("close", "Fermer", <X size={16} />)}
      {!isMobile && columns.dossierOpen && !columns.floating && tool("foldDossier", "Replier le dossier", <SidebarSimple size={16} style={flip} />)}
    </div>
  );
}
