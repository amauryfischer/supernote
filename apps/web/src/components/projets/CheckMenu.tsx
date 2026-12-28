"use client";

import type { ReactNode } from "react";
import { Popover } from "@heroui/react";
import { CaretDown } from "@phosphor-icons/react";
import { Button, Checkbox } from "@supernote/ui";
import { CONTROL } from "./chrome";

export interface CheckOption {
  id: string;
  label: string;
  icon?: ReactNode;
}

/** Case vide : son contour se perdrait sur fond blanc. */
export const BOX = "[&:not([data-selected])_[data-slot=checkbox-control]]:shadow-[inset_0_0_0_1px_var(--text-muted)]";

const flip = (list: readonly string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

export function CheckGroup({ label, options, value, onChange }: { label: string; options: readonly CheckOption[]; value: readonly string[]; onChange: (ids: string[]) => void }) {
  return (
    <div role="group" aria-label={label} className="flex flex-col">
      {options.map((o) => (
        <Checkbox key={o.id} isSelected={value.includes(o.id)} onChange={() => onChange(flip(value, o.id))} className={`min-h-11 min-w-0 px-2 md:min-h-8 ${BOX}`}>
          <span className="flex min-w-0 items-center gap-2 text-[15px] md:text-[13px]">
            {o.icon}
            <span className="truncate">{o.label}</span>
          </span>
        </Checkbox>
      ))}
    </div>
  );
}

/** Commande à chevron qui ouvre un panneau sous elle. */
export function BarMenu({ label, count = 0, width = "w-60", children }: { label: string; count?: number; width?: string; children: ReactNode }) {
  return (
    <Popover>
      <Button variant="outline" className={CONTROL} aria-label={count ? `${label}, ${count}` : label}>
        {label}
        {count > 0 && <span className="rounded-full px-1.5 text-[11px] font-semibold tabular-nums" style={{ background: "var(--btn-primary-bg)", color: "var(--btn-primary-fg)" }}>{count}</span>}
        <CaretDown size={12} aria-hidden style={{ width: 12, height: 12 }} />
      </Button>
      <Popover.Content placement="bottom start" className={`projets-root ${width} p-1`}>
        <Popover.Dialog aria-label={label} className="flex max-h-[60vh] flex-col overflow-y-auto outline-none">{children}</Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}

/** Filtre à choix multiple ; il porte le nombre de choix actifs. */
export const CheckMenu = ({ count, ...group }: { label: string; options: readonly CheckOption[]; value: readonly string[]; onChange: (ids: string[]) => void; count?: number }) => (
  <BarMenu label={group.label} count={count ?? group.value.length}><CheckGroup {...group} /></BarMenu>
);
