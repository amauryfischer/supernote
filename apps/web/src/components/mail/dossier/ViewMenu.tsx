"use client";

import type { ReactNode } from "react";
import { MobileSheet } from "@/components/shell";
import { Button, DropdownMenu, type DropdownMenuItem } from "@supernote/ui";
import { Faders, Tray } from "@phosphor-icons/react";

/** Tout ce qui n'est pas un filtre : les autres boîtes et vues, puis les options de l'écran. */
export function ViewMenu({ views, options, alert }: {
  views: DropdownMenuItem[];
  options: DropdownMenuItem[];
  /** Quelque chose attend dans les options (règles proposées, mails à classer). */
  alert: boolean;
}) {
  const menu = (label: string, icon: ReactNode, items: DropdownMenuItem[]) => (
    <DropdownMenu
      trigger={
        <Button
          size="icon"
          variant="ghost"
          aria-label={label}
          className="relative h-8 min-h-8 w-8 min-w-8"
          style={{ color: "var(--text-secondary)" }}
        >
          {icon}
        </Button>
      }
      items={items}
    />
  );
  return (
    <span className="flex shrink-0 items-center">
      {menu("Boîtes et vues", <Tray size={16} />, views)}
      {menu(
        alert ? "Options du mail, des propositions attendent" : "Options du mail",
        <>
          <Faders size={16} />
          {alert && <span aria-hidden className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full" style={{ background: "var(--accent)" }} />}
        </>,
        options,
      )}
    </span>
  );
}

/** Le même contenu au doigt, ouvert depuis la barre du haut. */
export function ViewSheet({ title, items, onClose }: { title: string; items: DropdownMenuItem[]; onClose: () => void }) {
  return (
    <MobileSheet isOpen onClose={onClose} title={title} size="lg">
      <div className="flex flex-col px-2 pb-4">
        {items.map((it) => (
          <div key={it.key} className={it.separator ? "mt-1 border-t pt-1" : ""} style={{ borderColor: "var(--border-subtle)" }}>
            <Button
              variant="ghost"
              isDisabled={it.isDisabled}
              onPress={() => {
                onClose();
                it.onPress?.();
              }}
              className="h-11 min-h-11 w-full justify-start gap-3 rounded-md px-3 text-[14px] font-normal"
            >
              {it.startContent}
              <span className="min-w-0 flex-1 truncate text-left">{it.label}</span>
              {it.endContent}
            </Button>
          </div>
        ))}
      </div>
    </MobileSheet>
  );
}
