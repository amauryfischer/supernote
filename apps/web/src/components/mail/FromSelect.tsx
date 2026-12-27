"use client";

import { Select } from "@supernote/ui";

/** Choix de l'adresse d'envoi. La 1re de `choices` est le compte connecté, rendue par "" (Gmail la met de lui-même). */
export function FromSelect({
  choices,
  value,
  onChange,
}: {
  choices: string[];
  value: string;
  onChange: (from: string) => void;
}) {
  if (choices.length < 2) {
    return (
      <span className="font-mono text-xs" style={{ color: "var(--text-secondary)" }}>
        {choices[0]}
      </span>
    );
  }
  return (
    <Select
      aria-label="Adresse d'envoi"
      options={choices.map((e) => ({ key: e, label: e }))}
      selectedKey={value || choices[0]}
      onSelectionChange={(k) => onChange(k === choices[0] ? "" : k)}
      className="min-w-0 flex-1"
      triggerClassName="h-8 border-0 bg-transparent px-0 font-mono text-xs shadow-none"
    />
  );
}
