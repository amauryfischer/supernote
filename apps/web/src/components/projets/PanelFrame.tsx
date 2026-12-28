"use client";

import { useEffect, type ReactNode } from "react";
import { X } from "@phosphor-icons/react";
import { Button, Modal } from "@supernote/ui";
import { MobileSheet } from "@/components/shell";
import { useIsMobile } from "@/hooks/useIsMobile";

/** Panneau rapide : fenêtre sur ordinateur, feuille au téléphone. */
export function PanelFrame({ title, icon, subtitle, onClose, children }: { title: string; icon: ReactNode; subtitle: string; onClose: () => void; children: ReactNode }) {
  const isMobile = useIsMobile();
  useEffect(() => {
    // En capture : l'infobulle du bouton focalisé avalerait Échap, et le bouton resterait armé sous la touche suivante.
    const onKey = (e: KeyboardEvent) => {
      const at = document.activeElement;
      if (e.key !== "Escape" || at?.getAttribute("aria-expanded") === "true" || at?.closest("[data-mail-confirm]")) return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  if (isMobile) {
    return (
      <MobileSheet isOpen onClose={onClose} title={title} size="lg">
        <div data-ticket-panel className="-m-4 flex h-[calc(100%+2rem)] flex-col">{children}</div>
      </MobileSheet>
    );
  }
  return (
    <Modal isOpen onOpenChange={(open) => !open && onClose()} size="lg" className="max-w-xl overflow-hidden p-0">
      <div data-ticket-panel className="-mx-6 -my-4 flex max-h-[min(80vh,680px)] flex-col">
        <div className="flex min-w-0 items-center gap-2 px-4 pt-3">
          {icon}
          <h2 className="shrink-0 text-sm font-semibold" style={{ color: "var(--text-primary)" }}>{title}</h2>
          <span className="min-w-0 flex-1 truncate text-[12.5px]" style={{ color: "var(--text-muted)" }}>{subtitle}</span>
          <Button variant="ghost" size="icon" aria-label="Fermer" className="-mr-1.5 shrink-0" onPress={onClose}>
            <X size={14} aria-hidden />
          </Button>
        </div>
        {children}
      </div>
    </Modal>
  );
}
