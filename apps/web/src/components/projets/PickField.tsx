"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CaretDown, X } from "@phosphor-icons/react";
import { Button, Input } from "@supernote/ui";
import { matches } from "@/lib/numerisk/text";

const MAX_SHOWN = 30;

export interface PickOption {
  id: string;
  label: string;
  hint?: string;
  icon?: ReactNode;
}

/**
 * Champ à choix qu'on filtre en tapant (↑ ↓ Entrée). La liste s'ouvre dans le flux :
 * flottante, le bas d'une modale ou d'une feuille mobile la couperait.
 */
export function PickField({
  label,
  options,
  value,
  onChange,
  placeholder,
  isLoading = false,
  required = false,
  floating = false,
  onQuery,
}: {
  label: string;
  options: readonly PickOption[];
  value: string;
  onChange: (id: string) => void;
  placeholder: string;
  isLoading?: boolean;
  required?: boolean;
  /** Champ des barres de la page Projets : compact, sa liste par-dessus la suite. */
  floating?: boolean;
  /** Mots tapés, pour des choix qui se cherchent ailleurs. */
  onQuery?: (q: string) => void;
}) {
  const listId = useId();
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const open = query !== null;
  const current = options.find((o) => o.id === value);
  const found = (query?.trim() ? options.filter((o) => matches(`${o.hint ?? ""} ${o.label}`, query)) : options).slice(0, MAX_SHOWN);

  useEffect(() => {
    listRef.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const pick = (id: string) => {
    onChange(id);
    setQuery(null);
    onQuery?.("");
  };

  return (
    <div className={`relative flex min-w-0 flex-col ${floating ? "gap-1.5" : "gap-1"}`}>
      <span className={`text-xs ${floating ? "font-semibold" : "font-medium"}`} style={{ color: floating ? "var(--text-secondary)" : "var(--text-muted)" }}>{label}</span>
      <div className="relative">
        <Input
          role="combobox"
          aria-label={label}
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && found[active] ? `${listId}-${active}` : undefined}
          aria-required={required}
          autoComplete="off"
          value={query ?? current?.label ?? ""}
          placeholder={isLoading && !options.length ? "Chargement…" : placeholder}
          className={`pr-9 max-md:min-h-11 max-md:text-base ${floating ? "h-8 bg-[var(--surface-0)] px-2.5 py-0 text-[13px]" : ""}`}
          onFocus={(e) => e.currentTarget.select()}
          onClick={() => {
            if (open) return;
            setQuery("");
            setActive(0);
          }}
          onBlur={() => setQuery(null)}
          onChange={(e) => {
            setQuery(e.target.value);
            onQuery?.(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.ctrlKey || e.metaKey) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              if (!open) {
                setQuery("");
                setActive(0);
              } else setActive((a) => Math.max(0, Math.min(found.length - 1, a + (e.key === "ArrowDown" ? 1 : -1))));
            } else if (open && e.key === "Enter") {
              e.preventDefault();
              const hit = found[active];
              if (hit) pick(hit.id);
            } else if (open && e.key === "Escape") {
              // Ferme la liste, pas le panneau.
              e.preventDefault();
              e.stopPropagation();
              setQuery(null);
            }
          }}
        />
        {value && !required && !open ? (
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Effacer : ${label}`}
            className="absolute right-0.5 top-1/2 h-8 min-h-8 w-8 min-w-8 -translate-y-1/2"
            onPress={() => onChange("")}
          >
            <X size={12} aria-hidden />
          </Button>
        ) : (
          <CaretDown size={12} aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" style={{ color: "var(--text-muted)" }} />
        )}
      </div>
      {open && (
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label={label}
          className={`overflow-y-auto rounded-[var(--radius-md)] border p-1 ${floating ? "absolute inset-x-0 top-full z-20 mt-1 max-h-72 shadow-[var(--shadow-md)]" : "max-h-48"}`}
          style={{ borderColor: "var(--border-subtle)", background: "var(--surface-1)" }}
        >
          {found.map((o, i) => (
            <div
              key={o.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className="flex min-h-10 cursor-pointer items-center gap-2 rounded-[var(--radius-sm)] px-2 py-1 text-[13px] md:min-h-8"
              style={{ background: i === active ? "var(--surface-2)" : undefined, color: "var(--text-primary)" }}
              // Avant le blur du champ, qui ferme la liste.
              onMouseDown={(e) => {
                e.preventDefault();
                pick(o.id);
              }}
              onMouseMove={() => setActive(i)}
            >
              {o.icon}
              <span className="min-w-0 flex-1 truncate">{o.label}</span>
              {o.hint && <span className="shrink-0 font-mono text-[11px]" style={{ color: "var(--text-muted)" }}>{o.hint}</span>}
            </div>
          ))}
          {!found.length && (
            <p className="px-2 py-2 text-xs" style={{ color: "var(--text-muted)" }}>
              {isLoading ? "Chargement…" : "Rien à ce nom."}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
