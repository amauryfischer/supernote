"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { X } from "@phosphor-icons/react";
import { Button, Input, Select } from "@supernote/ui";
import { PRIORITIES, type Person, type Priority } from "@/lib/numerisk/api";
import { Initials, PriorityIcon } from "./epicCells";

/** Champ des formulaires de /admin/projets : libellé au-dessus, 32 px (44 au doigt). */
export const FIELD = "h-8 min-h-8 bg-[var(--surface-0)] px-2.5 py-0 text-[13px] max-md:h-11 max-md:min-h-11 max-md:text-base";
const PICK = `${FIELD} shadow-none!`;
export const HEADING = "text-[13px] font-bold";
const NONE = "aucun";

export function Labeled({ label, className = "", children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div className={`flex min-w-0 flex-col gap-1.5 ${className}`}>
      <span aria-hidden className="text-xs font-semibold" style={{ color: "var(--text-secondary)" }}>{label}</span>
      {children}
    </div>
  );
}

export interface Choice {
  id: string;
  label: string;
  icon?: ReactNode;
  off?: boolean;
}

/** Liste à un choix. */
export function Choose({ label, options, value, placeholder = "", isDisabled = false, onChange }: { label: string; options: readonly Choice[]; value: string; placeholder?: string; isDisabled?: boolean; onChange: (id: string) => void }) {
  return (
    <Select
      aria-label={label}
      options={options.map((o) => ({ key: o.id, label: o.label, startContent: o.icon, isDisabled: o.off }))}
      selectedKey={value}
      placeholder={placeholder}
      isDisabled={isDisabled}
      triggerClassName={PICK}
      renderValue={(o) => (
        <span className="flex min-w-0 items-center gap-1.5 text-[13px] max-md:text-base">
          {o.startContent}
          <span className="truncate">{o.label}</span>
        </span>
      )}
      onSelectionChange={(id) => id !== value && onChange(id)}
    />
  );
}

/** Personne, ou « Non assigné » (`null`). */
export function PersonSelect({ label, people, value, isDisabled, onChange }: { label: string; people: readonly Person[]; value: string; isDisabled?: boolean; onChange: (id: string | null) => void }) {
  return (
    <Choose
      label={label}
      options={[{ id: NONE, label: "Non assigné" }, ...people.map((p) => ({ id: p.id, label: p.name, icon: <Initials name={p.name} /> }))]}
      value={value || NONE}
      isDisabled={isDisabled}
      onChange={(id) => onChange(id === NONE ? null : id)}
    />
  );
}

export const PrioritySelect = ({ value, isDisabled, icons = false, onChange }: { value: string; isDisabled?: boolean; icons?: boolean; onChange: (p: Priority) => void }) => (
  <Choose
    label="Priorité"
    options={PRIORITIES.map((p) => ({ id: p.key, label: p.label, icon: icons ? <PriorityIcon priority={p.key} /> : undefined }))}
    value={value}
    isDisabled={isDisabled}
    onChange={(p) => onChange(p as Priority)}
  />
);

const REST_MS = 700;

/** Date enregistrée au repos : le champ émet un changement par chiffre tapé, dont des années à moitié écrites. */
export function DateField({ label, value, isDisabled, onChange }: { label: string; value: string; isDisabled?: boolean; onChange: (iso: string) => void }) {
  const [text, setText] = useState(value);
  const waiting = useRef<{ iso: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const send = useRef(onChange);
  send.current = onChange;
  useEffect(() => {
    if (!waiting.current) setText(value);
  }, [value]);
  const flush = () => {
    if (!waiting.current) return;
    clearTimeout(waiting.current.timer);
    const { iso } = waiting.current;
    waiting.current = null;
    send.current(iso);
  };
  const flushed = useRef(flush);
  flushed.current = flush;
  useEffect(() => () => flushed.current(), []);
  return (
    <Input
      type="date"
      aria-label={label}
      value={text}
      disabled={isDisabled}
      className={FIELD}
      onChange={(e) => {
        const iso = e.target.value;
        if (waiting.current) clearTimeout(waiting.current.timer);
        waiting.current = null;
        // Vide parce qu'à moitié tapée : rien à écrire.
        if (e.target.validity.badInput) return;
        setText(iso);
        if (iso !== value && (!iso || iso >= "2000")) waiting.current = { iso, timer: setTimeout(() => flushed.current(), REST_MS) };
      }}
      onBlur={flush}
    />
  );
}

/** Suivi d'un epic ou d'un ticket. */
export function FollowSection({ followers, people, me, isDisabled, error, onFollow }: { followers: readonly Person[]; people: readonly Person[]; me: Person | null; isDisabled: boolean; error?: string; onFollow: (person: Person, on: boolean) => void }) {
  const following = followers.some((f) => f.id === me?.id);
  const others = people.filter((p) => !followers.some((f) => f.id === p.id));
  return (
    <section aria-label="Suivi" className="flex flex-col gap-2 border-t pt-4" style={{ borderColor: "var(--border)" }}>
      <div className="flex min-h-8 items-center gap-2">
        <h3 className={HEADING}>Suivi</h3>
        {me && (
          <Button variant="outline" isDisabled={isDisabled} className="ml-auto h-8 min-h-8 bg-[var(--surface-0)] px-3 text-[13px] font-normal max-md:h-10 max-md:min-h-10" onPress={() => onFollow(me, !following)}>
            {following ? "Ne plus suivre" : "Suivre"}
          </Button>
        )}
      </div>
      {followers.length > 0 && (
        <ul className="flex flex-wrap items-center gap-2 text-[13px]">
          {followers.map((f) => (
            <li key={f.id} className="flex items-center gap-1.5 rounded-full border py-0.5 pl-0.5 pr-0.5" style={{ borderColor: "var(--border)" }}>
              <Initials name={f.name} />
              {f.name}
              <Button variant="ghost" size="icon" isDisabled={isDisabled} aria-label={`Retirer ${f.name} du suivi`} className="sn-hit h-6 min-h-6 w-6 min-w-6 rounded-full max-md:h-8 max-md:min-h-8 max-md:w-8 max-md:min-w-8" onPress={() => onFollow(f, false)}>
                <X size={11} aria-hidden style={{ width: 11, height: 11 }} />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Select
        aria-label="Ajouter une personne au suivi"
        placeholder="Ajouter une personne…"
        options={others.map((p) => ({ key: p.id, label: p.name, startContent: <Initials name={p.name} /> }))}
        selectedKey=""
        isDisabled={isDisabled || !others.length}
        triggerClassName={`${PICK} [&_[data-placeholder]]:text-[13px]`}
        onSelectionChange={(id) => {
          const person = others.find((p) => p.id === id);
          if (person) onFollow(person, true);
        }}
      />
      {error && <p role="alert" className="text-xs" style={{ color: "var(--color-danger)" }}>{error}</p>}
    </section>
  );
}
