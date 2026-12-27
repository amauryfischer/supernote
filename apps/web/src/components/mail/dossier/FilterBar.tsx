"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button, Tooltip } from "@supernote/ui";
import { CaretDown, CaretUp, Star, Tag, X } from "@phosphor-icons/react";
import type { GmailLabelColor } from "@/lib/gmail";
import { labelHueCss } from "../LabelMarker";
import { WaitFilterDot, waitFilterStyle } from "./MailWait";
import type { MailFilter, MailFilterLabel, MailFilters } from "./useMailFilters";

const WITH = /^voir avec\s+/i;

/** « voir avec » s'écrit une fois, devant le premier des labels qui le portent. */
function ordered(labels: readonly MailFilterLabel[]): Array<MailFilterLabel & { text: string; lead: boolean }> {
  const seen = labels.filter((l) => WITH.test(l.name));
  return [
    ...labels.filter((l) => !WITH.test(l.name)).map((l) => ({ ...l, text: l.name.replace(/^Supernote\//, ""), lead: false })),
    ...seen.map((l, i) => ({ ...l, text: l.name.replace(WITH, ""), lead: i === 0 })),
  ];
}

export function FilterBar({ filters, active, view, onPick, onLeaveView, labelColors, isMobile, children }: {
  filters: MailFilters;
  /** Faux dans une autre vue (Envoyés, Todo, recherche…) : aucun filtre n'y est enfoncé. */
  active: boolean;
  view: string | null;
  onPick: (filter: MailFilter) => void;
  onLeaveView: () => void;
  labelColors: ReadonlyMap<string, GmailLabelColor>;
  isMobile: boolean;
  children: ReactNode;
}) {
  const { filter, counts, labels } = filters;
  const items = ordered(labels);
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState<ReadonlySet<string>>(new Set());
  const boxRef = useRef<HTMLDivElement>(null);
  const key = items.map((l) => `${l.id}${l.text}${l.count}`).join();

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return undefined;
    const measure = () => {
      const next = new Set(
        open || isMobile ? [] : [...box.querySelectorAll<HTMLElement>("[data-label]")].filter((el) => el.offsetTop > 8).map((el) => el.dataset["label"]!),
      );
      setCut((prev) => (prev.size === next.size && [...next].every((id) => prev.has(id)) ? prev : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    return () => ro.disconnect();
  }, [key, open, isMobile]);

  const pick = (f: MailFilter) => {
    setOpen(false);
    onPick(f);
  };
  const one = (f: MailFilter, label: ReactNode, count: number | undefined, opts: { waiting?: true; aria: string; tip?: string }) => {
    const pressed = active && filter === f;
    const button = (
      <Button
        key={f}
        variant="ghost"
        size="sm"
        aria-pressed={pressed}
        aria-label={count === undefined ? opts.aria : `${opts.aria}, ${count}`}
        onPress={() => pick(f)}
        className={`h-8 min-h-8 min-w-0 shrink-0 gap-1.5 whitespace-nowrap rounded-md px-[7px] text-[13px] max-md:h-10 max-md:min-h-10 max-md:min-w-8 max-md:gap-1 max-md:px-[5px] ${pressed || opts.waiting ? "font-semibold" : "font-normal"}`}
        style={
          opts.waiting
            ? { ...waitFilterStyle(pressed), margin: "0 1px" }
            : { background: pressed ? "var(--nav-active-bg)" : undefined, color: pressed ? "var(--text-primary)" : "var(--text-secondary)" }
        }
      >
        {opts.waiting && <WaitFilterDot />}
        {label}
        {Boolean(count) && (
          <span
            className={`font-mono text-[11.5px] tabular-nums ${opts.waiting ? "font-semibold" : "font-medium max-[379px]:hidden"}`}
            style={{ color: opts.waiting ? "inherit" : pressed ? "var(--text-primary)" : "var(--text-muted)" }}
          >
            {count}
          </span>
        )}
      </Button>
    );
    return opts.tip ? <Tooltip key={f} content={opts.tip}>{button}</Tooltip> : button;
  };

  const showLabels = !isMobile || open;
  const hiddenPick = active && !open && filter.startsWith("l:") ? items.find((l) => filter === `l:${l.id}` && (isMobile || cut.has(l.id))) : undefined;

  return (
    <nav
      aria-label="Filtres"
      className="flex shrink-0 items-start gap-x-1.5 border-b py-[3px] pl-2 pr-2.5 max-md:flex-wrap max-md:justify-between max-md:gap-x-0 max-md:px-2"
      style={{ borderColor: "var(--border-subtle)" }}
    >
      <div className="flex min-w-0 shrink-0 items-center">
        {view !== null && (
          <Button
            variant="ghost"
            size="sm"
            aria-label={`${view}, revenir à la boîte`}
            onPress={onLeaveView}
            className="mr-1 h-8 min-h-8 min-w-0 gap-1.5 rounded-md px-[7px] text-[13px] font-semibold max-md:h-10 max-md:min-h-10"
            style={{ background: "var(--nav-active-bg)", color: "var(--text-primary)" }}
          >
            <span className="max-w-[12rem] truncate max-md:max-w-[6rem]">{view}</span>
            <X size={11} aria-hidden style={{ width: 11, height: 11 }} />
          </Button>
        )}
        {one("all", "Tout", counts.all, {
          aria: "Tout",
          tip: `${counts.all} conversation${counts.all > 1 ? "s" : ""}, ${counts.today} aujourd'hui`,
        })}
        {one("me", "À toi", counts.me, { aria: "À toi de répondre", waiting: true })}
        {one("them", "On attend", counts.them, { aria: "On attend une réponse" })}
        {one("unread", "Non lus", counts.unread, { aria: "Non lus" })}
        {one("star", <Star size={14} aria-hidden style={{ width: 14, height: 14 }} />, counts.star, { aria: "Étoiles", tip: "Étoiles" })}
      </div>

      {showLabels && items.length > 0 && (
        <div
          ref={boxRef}
          className={`relative flex min-w-0 flex-1 flex-wrap items-center overflow-hidden md:border-l md:pl-1.5 max-md:order-3 max-md:basis-full ${open ? "" : "h-8"}`}
          style={{ borderColor: "var(--border)" }}
        >
          {items.map((l) => (
            <span
              key={l.id}
              data-label={l.id}
              className="inline-flex shrink-0 items-center"
              style={cut.has(l.id) ? { visibility: "hidden" } : undefined}
            >
              {l.lead && (
                <span className="pl-1.5 pr-0.5 text-[12px]" style={{ color: "var(--text-muted)" }}>
                  voir avec
                </span>
              )}
              {one(
                `l:${l.id}`,
                <span className="inline-flex items-center gap-[5px] text-[12px] max-md:text-[13px]">
                  <span aria-hidden className="h-2 w-2 shrink-0 rounded-[3px]" style={{ background: labelHueCss(l.name, labelColors.get(l.id)) }} />
                  {l.text}
                </span>,
                l.count,
                { aria: l.name },
              )}
            </span>
          ))}
        </div>
      )}

      <div className="ml-auto flex shrink-0 items-center">
        {(cut.size > 0 || open || (isMobile && items.length > 0)) && (
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={open}
            aria-pressed={Boolean(hiddenPick)}
            aria-label={open ? "Réduire les labels" : isMobile ? "Labels" : `Voir les ${cut.size} autres labels`}
            onPress={() => setOpen((o) => !o)}
            className="h-8 min-h-8 min-w-8 gap-1.5 whitespace-nowrap rounded-md px-[7px] text-[13px] font-normal max-md:h-10 max-md:min-h-10"
            style={{ background: hiddenPick ? "var(--nav-active-bg)" : undefined, color: "var(--text-secondary)" }}
          >
            <Tag size={14} aria-hidden style={{ width: 14, height: 14 }} />
            {hiddenPick ? <span className="max-w-[6rem] truncate">{hiddenPick.text}</span> : isMobile ? null : open ? "Réduire" : `+${cut.size}`}
            {open ? <CaretUp size={11} aria-hidden style={{ width: 11, height: 11 }} /> : <CaretDown size={11} aria-hidden style={{ width: 11, height: 11 }} />}
          </Button>
        )}
        {children}
      </div>
    </nav>
  );
}
