"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, X } from "@phosphor-icons/react";
import { Button, Input } from "@supernote/ui";
import { useIsMobile } from "@/hooks/useIsMobile";
import { fetchEpic, type EpicField, type EpicItem, type Person } from "@/lib/numerisk/api";
import { FIELD_LABEL, MAIL_TO, dismissError, draftOf, editEpic, keepTitle, sendsMail, type EditValue } from "@/lib/numerisk/epicEdits";
import { usePeople } from "@/lib/numerisk/queries";
import { fold, matches } from "@/lib/numerisk/text";
import { MailConfirm } from "./MailConfirm";
import { errorText } from "./bits";
import { PRIORITY_OPTIONS, STATUS_OPTIONS, URGENCY_OPTIONS, personOption } from "./epicCells";

export interface PickItem {
  id: string;
  label: string;
  icon?: ReactNode;
  hint?: string;
}

/** Après une validation : reste, ou passe à la case suivante ou précédente. */
export type Move = -1 | 0 | 1;

const tabMove = (e: KeyboardEvent): Move => (e.shiftKey ? -1 : 1);

/** Liste à choix au clavier ; en choix multiple, rien ne part avant « Enregistrer ». */
function PickList({
  label,
  options,
  selected,
  multiple = false,
  seed = "",
  loading = "",
  onSubmit,
  onCancel,
}: {
  label: string;
  options: readonly PickItem[];
  selected: readonly string[];
  multiple?: boolean;
  /** Première lettre tapée dans la case. */
  seed?: string;
  /** Choix encore en lecture : on peut déjà chercher, pas valider. */
  loading?: string;
  onSubmit: (ids: string[], move: Move) => void;
  onCancel: () => void;
}) {
  const listId = useId();
  const isMobile = useIsMobile();
  const root = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState(multiple ? seed : "");
  const [touched, setPicked] = useState<ReadonlySet<string> | null>(null);
  const picked = touched ?? new Set(selected);
  const starting = (letter: string, from = 0) => {
    const at = (i: number) => (from + i) % options.length;
    const hit = options.findIndex((_, i) => fold(options[at(i)]!.label).startsWith(fold(letter)));
    return hit < 0 ? -1 : at(hit);
  };
  const [active, setActive] = useState(() => {
    if (multiple) return seed ? 0 : -1;
    const seeded = seed ? starting(seed) : -1;
    // Case vide : aucun choix d'avance, sinon Entrée deux fois en écrirait un.
    return seeded >= 0 ? seeded : options.findIndex((o) => selected.includes(o.id));
  });
  const [first] = useState(active);
  const shown = query.trim() ? options.filter((o) => matches(o.label, query)) : options;

  useEffect(() => {
    // Au doigt, le clavier couvrirait la liste avant même qu'on l'ait vue.
    root.current?.querySelector<HTMLElement>(multiple && !isMobile ? "input" : "[role=listbox]")?.focus({ preventScroll: true });
  }, [multiple, isMobile]);
  useEffect(() => {
    root.current?.querySelector(`#${CSS.escape(`${listId}-${active}`)}`)?.scrollIntoView({ block: "nearest" });
  }, [active, listId]);

  const press = (id: string) => {
    if (!multiple) return onSubmit([id], 0);
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    setPicked(next);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest("button")) return;
    if ((loading || e.repeat) && (e.key === "Enter" || e.key === "Tab")) return e.preventDefault();
    const hit = shown[active];
    if (e.key === "ArrowDown" || e.key === "ArrowUp") setActive((a) => Math.max(0, Math.min(shown.length - 1, a + (e.key === "ArrowDown" ? 1 : -1))));
    else if (e.key === "Enter") {
      if (multiple && (e.ctrlKey || e.metaKey)) onSubmit([...picked], 0);
      else if (hit) press(hit.id);
    } else if (e.key === "Tab") onSubmit(multiple ? [...picked] : hit && (seed || active !== first) ? [hit.id] : [...selected], tabMove(e));
    else if (!multiple && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const next = starting(e.key, active + 1);
      if (next >= 0) setActive(next);
    } else return;
    e.preventDefault();
  };
  const list = {
    id: listId,
    role: "listbox",
    "aria-label": label,
    "aria-multiselectable": multiple || undefined,
  };
  const pointer = shown[active] ? `${listId}-${active}` : undefined;
  return (
    <div ref={root} onKeyDown={onKeyDown} className="flex min-h-0 flex-col gap-1">
      {multiple && (
        <Input
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={pointer}
          aria-label={`Chercher : ${label}`}
          placeholder="Chercher une personne"
          autoComplete="off"
          value={query}
          className="py-1.5 text-[13px] max-md:min-h-11 max-md:text-base"
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(e.target.value.trim() ? 0 : -1);
          }}
        />
      )}
      <div {...list} tabIndex={multiple ? -1 : 0} aria-activedescendant={multiple ? undefined : pointer} className="max-h-64 min-h-0 overflow-y-auto shadow-none! outline-none! max-md:max-h-none">
        {shown.map((o, i) => {
          const on = picked.has(o.id);
          return (
            <div
              key={o.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={on}
              className="flex min-h-11 cursor-pointer items-center gap-2 rounded-[var(--radius-sm)] px-2 py-1 text-[13px] hover:bg-[var(--surface-2)] max-md:text-[15px] md:min-h-8"
              style={{ background: i === active ? "var(--surface-2)" : undefined, color: "var(--text-primary)" }}
              onClick={() => press(o.id)}
            >
              {o.icon ?? <span className="w-[14px] shrink-0" />}
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate">{o.label}</span>
                {o.hint && <span className="text-[11.5px] leading-snug" style={{ color: "var(--text-muted)" }}>{o.hint}</span>}
              </span>
              {on && <Check size={14} weight="bold" aria-hidden style={{ width: 14, height: 14, flexShrink: 0 }} />}
            </div>
          );
        })}
        {!shown.length && <p role="status" className="px-2 py-2 text-xs" style={{ color: "var(--text-muted)" }}>{loading || "Personne à ce nom."}</p>}
      </div>
      {multiple && !loading && (
        <>
          <p role="status" className="border-t px-2 pt-1.5 text-[12px] leading-snug" style={{ borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }}>
            {picked.size ? options.filter((o) => picked.has(o.id)).map((o) => o.label).join(", ") : "Personne"}
          </p>
          <SaveBar onSave={() => onSubmit([...picked], 0)} onCancel={onCancel} />
        </>
      )}
    </div>
  );
}

function SaveBar({ onSave, onCancel, children }: { onSave: () => void; onCancel: () => void; children?: ReactNode }) {
  return (
    <div className="flex items-center gap-1 pt-1 max-md:sticky max-md:-bottom-4 max-md:bg-[var(--surface-1)] max-md:py-2">
      {children}
      <Button size="sm" variant="ghost" className="ml-auto max-md:h-11 max-md:min-h-11" onPress={onCancel}>Annuler</Button>
      <Button size="sm" variant="primary" className="max-md:h-11 max-md:min-h-11" onPress={onSave}>Enregistrer</Button>
    </div>
  );
}

function DateEditor({ label, value, onSubmit, onCancel }: { label: string; value: string; onSubmit: (v: string, move: Move) => void; onCancel: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  useEffect(() => input.current?.focus(), []);
  const save = (move: Move) => {
    const el = input.current!;
    // Une date à moitié tapée rend une valeur vide : la lire telle quelle effacerait l'échéance.
    if (el.validity.badInput) setError("Date incomplète.");
    else onSubmit(el.value, move);
  };
  return (
    <div className="flex flex-col gap-1">
      <Input
        ref={input}
        type="date"
        aria-label={label}
        defaultValue={value}
        errorMessage={error}
        className="py-1.5 text-[13px] max-md:min-h-11 max-md:text-base"
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== "Tab") return;
          e.preventDefault();
          if (!e.repeat) save(e.key === "Tab" ? tabMove(e) : 0);
        }}
      />
      <SaveBar onSave={() => save(0)} onCancel={onCancel}>
        {value && <Button size="sm" variant="ghost" className="max-md:h-11 max-md:min-h-11" onPress={() => onSubmit("", 0)}>Retirer</Button>}
      </SaveBar>
    </div>
  );
}

export function TitleEditor({ epic, seed, inline = false, onSubmit, onCancel }: { epic: EpicItem; seed?: string; inline?: boolean; onSubmit: (v: string, move: Move) => void; onCancel: (left?: boolean) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [restored] = useState(() => (seed ? null : draftOf(epic)));
  const [text, setText] = useState(seed ?? restored?.text ?? epic.title);
  const [error, setError] = useState("");
  useEffect(() => {
    const input = box.current?.querySelector("input");
    input?.focus();
    if (!seed) input?.select();
  }, [seed]);
  const save = (move: Move) => {
    if (text === epic.title) return onSubmit(text, move);
    const title = text.replace(/\s+/g, " ").trim();
    if (title.length < 3) return setError("Au moins 3 caractères.");
    keepTitle(epic, text);
    onSubmit(title, move);
  };
  const cancel = () => {
    keepTitle(epic, epic.title);
    dismissError(epic.key, "title");
    onCancel();
  };
  return (
    <div
      ref={box}
      className={inline ? "absolute inset-0 z-10 flex items-center gap-0.5 px-1" : "flex flex-col gap-1"}
      style={inline ? { background: "var(--surface-0)", boxShadow: `inset 0 0 0 2px ${error ? "var(--color-danger)" : "var(--border-focus)"}` } : undefined}
      onBlur={(e) => {
        if (!inline || e.currentTarget.contains(e.relatedTarget)) return;
        onCancel(true);
      }}
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).tagName !== "INPUT" || e.nativeEvent.isComposing) return;
        if (e.key === "Escape") cancel();
        else if (e.key === "Enter" || (inline && e.key === "Tab")) {
          if (!e.repeat) save(e.key === "Tab" ? tabMove(e) : 0);
        } else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <Input
        aria-label="Titre de l'epic"
        value={text}
        maxLength={300}
        isInvalid={Boolean(error)}
        errorMessage={inline ? undefined : error}
        title={error || undefined}
        wrapperClassName={inline ? "min-w-0 flex-1" : ""}
        className={inline ? "h-8 rounded-none border-0 bg-transparent px-1 py-0 text-[13px] font-medium focus:ring-0" : "min-h-11 text-base"}
        onChange={(e) => {
          setText(e.target.value);
          keepTitle(epic, e.target.value);
          setError("");
        }}
      />
      {restored && text === restored.text && (
        <span role="status" title={restored.clash ? `Un collègue a mis « ${epic.title} » entre-temps. Échap garde son titre.` : "Texte tapé plus tôt et jamais enregistré."} className={inline ? "shrink-0 px-1 text-[11.5px]" : "text-[13px]"} style={{ color: "var(--sn-ember-ink)" }}>
          {restored.clash
            ? inline ? "Changé par un collègue" : `Un collègue a mis « ${epic.title} » entre-temps : ton texte est gardé ici, pas encore enregistré. Annuler garde le sien.`
            : inline ? "Brouillon repris" : "Brouillon repris, pas encore enregistré. Annuler revient au titre actuel."}
        </span>
      )}
      {inline ? (
        <>
          <Button variant="ghost" size="icon" aria-label="Enregistrer le titre" className="h-7 min-h-7 w-7 min-w-7" onPress={() => save(0)}><Check size={14} weight="bold" aria-hidden /></Button>
          <Button variant="ghost" size="icon" aria-label="Annuler" className="h-7 min-h-7 w-7 min-w-7" onPress={cancel}><X size={14} aria-hidden /></Button>
        </>
      ) : (
        <SaveBar onSave={() => save(0)} onCancel={cancel} />
      )}
    </div>
  );
}

function OwnersEditor({ epic, seed, onSubmit, onCancel }: { epic: EpicItem; seed?: string; onSubmit: (from: Person[], to: Person[], move: Move) => void; onCancel: () => void }) {
  const people = usePeople();
  /** Relus à l'ouverture : la liste envoyée remplace l'ancienne tout entière. */
  const [team, setTeam] = useState<Person[] | null>(null);
  /** Figés : une relecture pendant le choix décalerait la personne sous Entrée. */
  const [known, setKnown] = useState<ReadonlyMap<string, Person> | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let here = true;
    fetchEpic(epic.key).then((e) => here && setTeam(e.team), (err: unknown) => here && setError(errorText(err)));
    return () => {
      here = false;
    };
  }, [epic.key]);
  useEffect(() => {
    if (team && people.data) setKnown((old) => old ?? new Map([...team, ...people.data].map((p) => [p.id, p])));
  }, [team, people.data]);
  const failed = error || (people.error && !people.data ? errorText(people.error) : "");
  if (failed) return <p role="alert" className="px-2 py-3 text-[13px]" style={{ color: "var(--color-danger)" }}>{failed}</p>;
  return (
    <PickList
      label="Porteur(s)"
      multiple
      seed={seed}
      loading={known ? "" : "Lecture des porteurs…"}
      options={[...(known?.values() ?? [])].map((p) => personOption(p.id, p.name))}
      selected={(known && team ? team : []).map((p) => p.id)}
      onSubmit={(ids, move) => team && known && onSubmit(team, ids.flatMap((id) => known.get(id) ?? []), move)}
      onCancel={onCancel}
    />
  );
}

/** Dit avant le choix : c'est le seul changement qui prévienne quelqu'un. */
const DONE_HINT = `Envoie un mail ${MAIL_TO}.`;

/** L'éditeur du champ, hors du tableau : fenêtre sous la case ou feuille sur téléphone. */
export function FieldEditor({ epic, field, seed, onDone, onCancel }: { epic: EpicItem; field: EpicField; seed?: string; onDone: (move: Move) => void; onCancel: () => void }) {
  // Figé à l'ouverture : une relecture pendant la saisie ne doit pas passer pour ce qu'on avait sous les yeux.
  const [start] = useState(epic);
  const [finishing, setFinishing] = useState(false);
  const save = useSaveField(start, field, onDone);
  if (field === "title") return <TitleEditor epic={start} onSubmit={(v, move) => save(start.title, v, move)} onCancel={() => onCancel()} />;
  if (field === "ownerIds") return <OwnersEditor epic={start} seed={seed} onSubmit={save} onCancel={onCancel} />;
  const value = start[field] ?? "";
  if (field === "targetEnd") return <DateEditor label={FIELD_LABEL[field]} value={value} onSubmit={(v, move) => save(value, v, move)} onCancel={onCancel} />;
  if (finishing)
    return (
      <MailConfirm
        to={MAIL_TO}
        text={`Terminer ${start.key} envoie un mail ${MAIL_TO}. Annuler ne le rattrapera pas.`}
        stay="Ne pas terminer"
        go="Terminer et envoyer le mail"
        onStay={onCancel}
        onGo={() => save(value, "TERMINE", 0)}
      />
    );
  const options =
    field === "status"
      ? STATUS_OPTIONS.map((o) => (sendsMail({ field, from: value, to: o.id }) ? { ...o, hint: DONE_HINT } : o))
      : field === "urgency"
        ? URGENCY_OPTIONS
        : PRIORITY_OPTIONS;
  const submit = ([v = value]: string[], move: Move) => {
    if (!sendsMail({ field, from: value, to: v })) save(value, v, move);
    // Tab passe à la case suivante : il ne vaut jamais « Terminé ».
    else if (move) onDone(move);
    else setFinishing(true);
  };
  return <PickList label={FIELD_LABEL[field]} options={options} selected={[value]} seed={seed} onSubmit={submit} onCancel={onCancel} />;
}

export function useSaveField(epic: EpicItem, field: EpicField, onDone: (move: Move) => void) {
  const client = useQueryClient();
  return (from: EditValue, to: EditValue, move: Move) => {
    void editEpic(client, { epicId: epic.id, epicKey: epic.key, field, from, to });
    onDone(move);
  };
}
