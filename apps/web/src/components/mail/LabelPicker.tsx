"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Input } from "@supernote/ui";
import { Check, CheckSquare, MagnifyingGlass, MinusSquare, Plus, Square, Tag } from "@phosphor-icons/react";
import { MobileSheet } from "@/components/shell";
import { useIsMobile } from "@/hooks/useIsMobile";

const POP_W = 260;
const POP_H = 320;
const MARGIN = 6;

/**
 * Sélecteur de label, au clavier (recherche au focus, ↑/↓, Entrée applique,
 * Échap ferme) comme au doigt : popover ancré sur ordinateur, feuille sur
 * téléphone. Avec `counts`, il porte sur une sélection : chaque label dit sur
 * combien de fils il est posé.
 */
export function LabelPicker({
  open,
  anchorRect,
  labels,
  takenNames,
  counts,
  total = 0,
  title = "Ajouter un label",
  onPick,
  onCreate,
  onClose,
}: {
  open: boolean;
  anchorRect: DOMRect | null;
  labels: { id: string; name: string }[];
  /** Noms (minuscules) de TOUS les labels utilisateur → garde anti-doublon. */
  takenNames: ReadonlySet<string>;
  /** labelId → nombre de fils de la sélection qui le portent. */
  counts?: ReadonlyMap<string, number>;
  /** Taille de la sélection. */
  total?: number;
  title?: string;
  onPick: (id: string) => void;
  onCreate: (name: string) => void;
  onClose: () => void;
}) {
  const isMobile = useIsMobile();
  const popRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (open) {
      setQuery("");
      setActive(0);
    }
  }, [open]);

  useEffect(() => {
    if (!open || isMobile) return undefined;
    const onDown = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) onCloseRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCloseRef.current();
      }
    };
    const id = window.setTimeout(() => document.addEventListener("mousedown", onDown), 0);
    document.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, isMobile]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const posed = (id: string) => ((counts?.get(id) ?? 0) > 0 ? 0 : 1);
    return labels
      .filter((l) => l.name.toLowerCase().includes(q))
      .sort((a, b) => posed(a.id) - posed(b.id) || a.name.localeCompare(b.name));
  }, [labels, query, counts]);

  // Le nom tapé n'existe nulle part (ni appliqué, ni applicable) → on propose la
  // création. Insensible à la casse.
  const trimmed = query.trim();
  const canCreate = trimmed !== "" && !takenNames.has(trimmed.toLowerCase());

  useEffect(() => {
    setActive((a) => Math.min(a, Math.max(0, filtered.length - 1)));
  }, [filtered.length]);

  useEffect(() => {
    popRef.current?.querySelector("[data-active]")?.scrollIntoView({ block: "nearest" });
  }, [active]);

  if (!open || (!isMobile && !anchorRect)) return null;

  const pick = (id: string) => {
    onPick(id);
    onClose();
  };
  const create = () => {
    onCreate(trimmed);
    onClose();
  };

  const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(filtered.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const sel = filtered[active];
      if (sel) pick(sel.id);
      else if (canCreate) create();
    }
  };

  const rowClass = isMobile
    ? "flex h-11 min-h-11 w-full items-center gap-3 px-3 text-left text-sm"
    : "flex h-auto min-h-7 w-full items-center gap-1.5 px-2 py-1 text-left text-xs";
  const iconSize = isMobile ? 18 : 13;

  const body = (
    <>
      <div
        className="flex shrink-0 items-center gap-1.5 border-b px-2 py-1.5"
        style={{ borderColor: "var(--border-subtle)" }}
      >
        <MagnifyingGlass size={iconSize} aria-hidden style={{ color: "var(--text-muted)" }} />
        <Input
          // Au doigt, ouvrir le clavier d'office cacherait la moitié des labels.
          autoFocus={!isMobile}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onInputKeyDown}
          placeholder="Filtrer ou créer un label…"
          aria-label="Filtrer ou créer un label"
          className={`flex-1 bg-transparent outline-none ${isMobile ? "text-base" : "text-xs"}`}
          style={{ color: "var(--text-primary)" }}
        />
      </div>

      <div className="flex-1 overflow-y-auto py-1">
        {filtered.length === 0 && !canCreate && (
          <p className="px-3 py-3 text-center text-xs" style={{ color: "var(--text-muted)" }}>
            {trimmed ? "Aucun résultat." : counts ? "Aucun label. Tape un nom pour en créer un." : "Tous les labels sont appliqués."}
          </p>
        )}
        {filtered.map((l, i) => {
          const n = counts?.get(l.id) ?? 0;
          const state = n === 0 ? "" : n >= total ? "posé" : `${n} sur ${total}`;
          const Icon = !counts ? Tag : n === 0 ? Square : n >= total ? CheckSquare : MinusSquare;
          const highlighted = !isMobile && i === active;
          return (
            <Button
              key={l.id}
              variant="ghost"
              data-active={highlighted || undefined}
              aria-label={counts ? `${n >= total ? "Retirer" : "Poser"} « ${l.name} »${state && `, ${state}`}` : l.name}
              onPress={() => pick(l.id)}
              className={rowClass}
              style={{
                backgroundColor: highlighted ? "var(--surface-2)" : "transparent",
                color: "var(--text-secondary)",
              }}
            >
              <Icon
                size={iconSize}
                weight={n > 0 ? "fill" : "regular"}
                aria-hidden
                style={{ width: iconSize, height: iconSize, color: n > 0 ? "var(--accent)" : "var(--text-muted)" }}
              />
              <span className="flex-1 truncate">{l.name}</span>
              {state && (
                <span className="shrink-0 font-mono text-[11px] tabular-nums" style={{ color: "var(--text-muted)" }}>
                  {state}
                </span>
              )}
              {!counts && highlighted && <Check size={11} aria-hidden style={{ color: "var(--accent)" }} />}
            </Button>
          );
        })}
        {/* Création d'un nouveau label Gmail si le nom tapé n'existe pas. */}
        {canCreate && (
          <Button variant="ghost" onPress={create} className={rowClass} style={{ color: "var(--accent)" }}>
            <Plus size={iconSize} weight="bold" aria-hidden />
            <span className="flex-1 truncate">Créer «&nbsp;{trimmed}&nbsp;»</span>
          </Button>
        )}
      </div>
    </>
  );

  if (isMobile) {
    return (
      <MobileSheet isOpen onClose={onClose} title={title} size="lg">
        <div className="flex h-full flex-col">{body}</div>
      </MobileSheet>
    );
  }

  const left = Math.max(8, Math.min(anchorRect!.left, window.innerWidth - POP_W - 8));
  let top = anchorRect!.bottom + MARGIN;
  if (top + POP_H > window.innerHeight - 8) top = Math.max(8, anchorRect!.top - POP_H - MARGIN);

  return (
    <div
      ref={popRef}
      role="dialog"
      aria-label={title}
      className="fixed z-50 flex flex-col rounded-lg shadow-xl"
      style={{
        left,
        top,
        width: POP_W,
        maxHeight: POP_H,
        backgroundColor: "var(--surface-1)",
        border: "1px solid var(--border-subtle)",
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {body}
    </div>
  );
}
