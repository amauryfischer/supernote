"use client";

/**
 * ViewTabs — horizontal tab strip listing every saved view of a Base.
 *
 * One tab per view. The active tab is highlighted; clicking a tab swaps the
 * grid. A small kebab (⋯) on the active tab opens ViewSettingsMenu. A
 * trailing "+" creates a fresh view.
 */

import { useEffect, useState } from "react";
import { Button } from "@supernote/ui";
import { Plus, DotsThree } from "@phosphor-icons/react";
import type { View } from "@supernote/ipc";
import { ViewKindIcon } from "./ViewKindIcon";
import { ViewSettingsMenu } from "./ViewSettingsMenu";

interface ViewTabsProps {
  views: View[];
  activeViewId: string | undefined;
  onSelect: (viewId: string) => void;
  onCreate: () => void;
}

export function ViewTabs({ views, activeViewId, onSelect, onCreate }: ViewTabsProps) {
  const [menuOpenFor, setMenuOpenFor] = useState<string | null>(null);
  // Double-clic sur un onglet → menu ouvert directement en mode renommage.
  const [menuRenaming, setMenuRenaming] = useState(false);
  const activeView = views.find((v) => v.id === menuOpenFor);
  // Position écran de l'onglet au moment de l'ouverture (le menu est en portail).
  const [menuAnchor, setMenuAnchor] = useState<{ left: number; bottom: number } | null>(null);
  const openMenu = (viewId: string, tab: Element | null, renaming: boolean) => {
    const rect = tab?.getBoundingClientRect();
    setMenuAnchor(rect ? { left: rect.left, bottom: rect.bottom } : { left: 16, bottom: 96 });
    setMenuRenaming(renaming);
    setMenuOpenFor(viewId);
  };
  // La bande défile ou la fenêtre change : l'ancre ne vaut plus, on ferme.
  useEffect(() => {
    if (!menuOpenFor) return;
    const close = () => setMenuOpenFor(null);
    window.addEventListener("resize", close);
    return () => window.removeEventListener("resize", close);
  }, [menuOpenFor]);
  return (
    <div
      className="flex items-center gap-0.5 overflow-x-auto border-b px-4 py-2"
      onScroll={() => setMenuOpenFor(null)}
      style={{ borderColor: "var(--border-subtle)" }}
    >
      {views.map((v) => {
        const active = v.id === activeViewId;
        return (
          <div
            key={v.id}
            data-view-tab
            className="relative flex shrink-0 items-center"
            onDoubleClick={(e) => {
              // Renommage rapide (cohérent avec le double-clic header colonne).
              // Le 1ᵉʳ clic a déjà sélectionné la vue via onPress.
              openMenu(v.id, e.currentTarget, true);
            }}
          >
            <Button
              variant="ghost"
              size="sm"
              onPress={() => onSelect(v.id)}
              className="sn-motion-colors sn-pressable flex items-center gap-2 rounded-md px-3 py-1.5 text-[13px] font-medium"
              style={
                active
                  ? { backgroundColor: "var(--surface-2)", color: "var(--text-primary)" }
                  : { color: "var(--text-muted)" }
              }
            >
              <ViewKindIcon kind={v.kind} size={13} />
              <span>{v.name}</span>
            </Button>
            {active && (
              <Button
                variant="ghost"
                size="sm"
                onPress={(e) => {
                  if (menuOpenFor === v.id) setMenuOpenFor(null);
                  else openMenu(v.id, e.target.closest("[data-view-tab]"), false);
                }}
                className="sn-hit sn-motion-colors sn-pressable ml-0.5 rounded p-1 hover:bg-[var(--surface-2)]"
                style={{ color: "var(--text-muted)" }}
                aria-label="Options de la vue"
              >
                <DotsThree size={12} weight="bold" />
              </Button>
            )}
            {menuOpenFor === v.id && activeView && menuAnchor && (
              <ViewSettingsMenu
                view={activeView}
                anchor={menuAnchor}
                initialRenaming={menuRenaming}
                onClose={() => {
                  setMenuOpenFor(null);
                  setMenuRenaming(false);
                }}
                onDeleted={() => {
                  // Caller's onSelect will switch to a fallback once the list
                  // refetches; we just close the menu.
                  setMenuOpenFor(null);
                  setMenuRenaming(false);
                }}
                onDuplicated={(newId) => {
                  onSelect(newId);
                  setMenuOpenFor(null);
                  setMenuRenaming(false);
                }}
              />
            )}
          </div>
        );
      })}
      <Button
        variant="ghost"
        size="sm"
        onPress={onCreate}
        className="sn-hit sn-motion-colors sn-pressable ml-1 flex shrink-0 items-center justify-center gap-1 rounded-md px-2 py-1 text-xs font-medium hover:bg-[var(--surface-2)]"
        style={{ color: "var(--text-muted)" }}
        aria-label="Nouvelle vue"
      >
        <Plus size={12} />
      </Button>
    </div>
  );
}
