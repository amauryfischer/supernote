"use client";

import type { ReactNode } from "react";
import { Popover } from "@heroui/react";
import { CaretDown } from "@phosphor-icons/react";
import { Button, Checkbox } from "@supernote/ui";

export interface CheckOption {
  id: string;
  label: string;
  icon?: ReactNode;
}

const flip = (list: readonly string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

export function CheckGroup({ label, options, value, onChange }: { label: string; options: readonly CheckOption[]; value: readonly string[]; onChange: (ids: string[]) => void }) {
  return (
    <div role="group" aria-label={label} className="flex flex-col">
      {options.map((o) => (
        <Checkbox key={o.id} isSelected={value.includes(o.id)} onChange={() => onChange(flip(value, o.id))} className="min-h-11 min-w-0 px-2 md:min-h-8 [&:not([data-selected])_[data-slot=checkbox-control]]:shadow-[inset_0_0_0_1px_var(--text-muted)]">
          <span className="flex min-w-0 items-center gap-2 text-[15px] md:text-[13px]">
            {o.icon}
            <span className="truncate">{o.label}</span>
          </span>
        </Checkbox>
      ))}
    </div>
  );
}

/** Bouton de filtre à choix multiple ; il porte le nombre de choix actifs. */
export function CheckMenu({ label, options, value, onChange, count = value.length }: { label: string; options: readonly CheckOption[]; value: readonly string[]; onChange: (ids: string[]) => void; count?: number }) {
  return (
    <Popover>
      <Button variant={count ? "secondary" : "ghost"} className="h-8 min-h-8 gap-1 px-2 text-[13px] font-normal" aria-label={count ? `${label}, ${count}` : label}>
        {label}
        {count > 0 && <span className="font-mono text-[11.5px] font-semibold tabular-nums">{count}</span>}
        <CaretDown size={11} aria-hidden style={{ width: 11, height: 11, color: "var(--text-muted)" }} />
      </Button>
      <Popover.Content placement="bottom start" className="w-60 p-1">
        <Popover.Dialog aria-label={label} className="flex max-h-[60vh] flex-col overflow-y-auto outline-none">
          <CheckGroup label={label} options={options} value={value} onChange={onChange} />
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}
