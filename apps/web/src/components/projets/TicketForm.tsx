"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BookmarkSimple, CheckCircle, PaperPlaneTilt, WarningCircle } from "@phosphor-icons/react";
import { Button, Checkbox, Input, Kbd, Textarea } from "@supernote/ui";
import { MOD_KEY } from "@/components/shell";
import { FeedbackIcon } from "@/lib/action-feedback";
import { findCreated, sendDescription } from "@/lib/numerisk/actions";
import { PRIORITIES, createTicket, fetchTicket } from "@/lib/numerisk/api";
import { blankDraft, loadDraft, rememberChoices, saveDraft, type TicketDraft } from "@/lib/numerisk/draft";
import { linkTicket, refreshLinks } from "@/lib/numerisk/links";
import { refreshAfterWrite, useEpic, useEpics, usePeople } from "@/lib/numerisk/queries";
import { NumeriskError, useNumerisk } from "@/lib/numerisk/session";
import { readTitle } from "@/lib/numerisk/text";
import { dayIn, errorText, nextFriday } from "./bits";
import { PickField } from "./PickField";

const FREE = "libre";
const CLOSED = new Set(["TERMINE", "ABANDONNE"]);

/** Nouveau ticket : tout ce qui part chez Numérisk est à l'écran, rien d'autre. */
export function TicketForm({
  thread,
  title,
  typed,
  text,
  epic: startEpic,
  onDone,
}: {
  thread?: { accountId: string; threadId: string; subject: string } | undefined;
  /** Titre proposé (objet, sélection ou mots tapés). */
  title: string;
  /** Titre tapé ou sélectionné à l'instant : il passe devant celui d'un brouillon. */
  typed: boolean;
  /** Texte du mail, proposé en description et jamais coché d'avance. */
  text: string;
  epic?: { id: string; key: string } | undefined;
  onDone: (key: string) => void;
}) {
  const client = useQueryClient();
  const { status } = useNumerisk();
  const draftId = thread?.threadId ?? FREE;
  const epics = useEpics();
  const people = usePeople();
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const restored = useRef(false);
  const [draft, setDraft] = useState<TicketDraft>(() => {
    const saved = loadDraft(draftId);
    restored.current = saved !== null;
    if (saved?.sent || saved?.createdKey) return saved;
    const chosen = startEpic ? { epicId: startEpic.id, epicKey: startEpic.key, parentId: "" } : {};
    return { ...(saved ?? blankDraft()), ...(!saved || typed ? { title } : {}), ...chosen };
  });
  const latest = useRef(draft);
  const [phase, setPhase] = useState<"idle" | "pending" | "success">("idle");
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  const change = (patch: Partial<TicketDraft>) => {
    latest.current = { ...latest.current, ...patch };
    setDraft(latest.current);
    saveDraft(draftId, latest.current);
    setError(null);
  };

  // « Léa > script… » : la personne ne se lit qu'une fois la liste arrivée, et jamais par-dessus une saisie.
  const readOnce = useRef(false);
  useEffect(() => {
    if (readOnce.current || restored.current || !people.data) return;
    readOnce.current = true;
    if (latest.current.title !== title) return;
    const guess = readTitle(title, people.data);
    latest.current = { ...latest.current, title: guess.title, ...(guess.assigneeId ? { assigneeId: guess.assigneeId } : {}) };
    setDraft(latest.current);
  }, [people.data, title]);

  // Aussi après un refus : le champ désactivé pendant l'envoi a perdu le focus, et Ctrl+Entrée avec.
  useEffect(() => {
    if (phase === "idle") titleRef.current?.focus();
  }, [phase]);

  const epic = useEpic(draft.epicKey || null);
  const stories = useMemo(() => (epic.data?.tickets ?? []).filter((t) => t.story), [epic.data]);
  const epicOptions = useMemo(
    () =>
      (epics.data ?? [])
        .filter((e) => !CLOSED.has(e.status) || e.id === draft.epicId)
        .map((e) => ({ id: e.id, label: e.title, hint: e.key })),
    [epics.data, draft.epicId],
  );
  const peopleOptions = useMemo(() => (people.data ?? []).map((p) => ({ id: p.id, label: p.name })), [people.data]);
  const story = stories.some((s) => s.id === draft.parentId) ? draft.parentId : "";

  const missing = !draft.title.trim() ? "Il manque un titre." : !epicOptions.some((e) => e.id === draft.epicId) ? "Choisis un epic." : draft.parentId && !epic.data && epic.isFetching ? "Les user stories se chargent encore." : "";

  const create = async (): Promise<string> => {
    const d = latest.current;
    if (d.sent) {
      // Un envoi précédent est resté sans réponse : on regarde avant de renvoyer.
      const found = await findCreated(d.sent.epicKey, d.sent.title, d.sent.at);
      if (found) return found;
    }
    const sent = { at: Date.now(), title: d.title.trim(), epicKey: d.epicKey };
    change({ sent });
    try {
      return await createTicket({
        title: sent.title,
        priority: d.priority,
        epicId: d.epicId,
        parentId: story,
        assigneeId: d.assigneeId,
        dueDate: d.dueDate,
      });
    } catch (err) {
      if (!(err instanceof NumeriskError) || !err.uncertain) {
        change({ sent: undefined });
        throw err;
      }
      const found = await findCreated(sent.epicKey, sent.title, sent.at).catch(() => null);
      if (found) return found;
      throw new Error(`${err.message} Le ticket est peut-être créé : « Vérifier » regarde d'abord, et ne le renvoie que s'il n'y est pas.`);
    }
  };

  const submit = async () => {
    if (busy.current) return;
    if (!draft.createdKey && missing) {
      setError(missing);
      return;
    }
    busy.current = true;
    setPhase("pending");
    setError(null);
    try {
      let key = latest.current.createdKey;
      if (!key) {
        key = await create();
        change({ createdKey: key, sent: undefined });
        rememberChoices(latest.current);
      }
      const d = latest.current;
      if (thread) await linkTicket(thread, { key, title: d.title.trim() });
      if (d.withDescription && d.description.trim()) await sendDescription(key, d.description.trim());
      saveDraft(draftId, null);
      setPhase("success");
      refreshAfterWrite(client, key);
      // Colonne et responsable arrivent sur le lien par une relecture ; son échec ne change rien au ticket créé.
      void fetchTicket(key).then((t) => refreshLinks([t])).catch(() => undefined);
      onDone(key);
    } catch (err) {
      setPhase("idle");
      const { createdKey } = latest.current;
      setError(createdKey ? `${createdKey} est créé, mais il reste une étape : ${errorText(err)}` : errorText(err));
    } finally {
      busy.current = false;
    }
  };

  const doubt = Boolean(draft.sent) && !draft.createdKey && phase === "idle";
  const locked = phase !== "idle" || Boolean(draft.createdKey);
  const action = draft.createdKey ? "Terminer l'envoi" : doubt ? "Vérifier" : thread ? "Créer et lier" : "Créer";

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      // En capture : la case à cocher garde ses touches pour elle.
      onKeyDownCapture={(e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          e.stopPropagation();
          void submit();
        }
      }}
    >
      <fieldset disabled={locked} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3">
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>Titre</span>
          <Textarea
            ref={titleRef}
            value={draft.title}
            maxLength={300}
            rows={2}
            className="min-h-0 resize-none text-[15px] font-medium max-md:text-base"
            onChange={(e) => change({ title: e.target.value.replace(/\n/g, " ") })}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) e.preventDefault();
            }}
          />
        </label>

        <div className="grid gap-3 md:grid-cols-2">
          <PickField
            label="Epic"
            required
            options={epicOptions}
            value={draft.epicId}
            isLoading={epics.isFetching}
            placeholder="Choisir un epic"
            onChange={(id) => change({ epicId: id, epicKey: epics.data?.find((e) => e.id === id)?.key ?? "", parentId: "" })}
          />
          <PickField
            label="Responsable"
            options={peopleOptions}
            value={draft.assigneeId}
            isLoading={people.isFetching}
            placeholder="Personne"
            onChange={(assigneeId) => change({ assigneeId })}
          />
        </div>

        {stories.length > 0 && (
          <PickField
            label="User story"
            options={stories.map((s) => ({ id: s.id, label: s.title, hint: s.key, icon: <BookmarkSimple size={13} aria-hidden style={{ flexShrink: 0, color: "var(--text-muted)" }} /> }))}
            value={story}
            placeholder="Directement dans l'epic"
            onChange={(parentId) => change({ parentId })}
          />
        )}

        <div className="grid gap-3 md:grid-cols-2">
          <div className="flex flex-col gap-1" role="group" aria-label="Priorité">
            <span className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>Priorité</span>
            <div className="flex gap-0.5 rounded-[var(--radius-md)] p-0.5" style={{ background: "var(--surface-2)" }}>
              {PRIORITIES.map((p) => (
                <Button
                  key={p.key}
                  variant="ghost"
                  aria-pressed={draft.priority === p.key}
                  className="h-10 min-h-10 min-w-0 flex-1 px-1 text-[12.5px] md:h-8 md:min-h-8"
                  style={
                    draft.priority === p.key
                      ? { background: "var(--surface-1)", color: "var(--text-primary)", boxShadow: "var(--shadow-sm)" }
                      : { color: "var(--text-muted)" }
                  }
                  onPress={() => change({ priority: p.key })}
                >
                  {p.label}
                </Button>
              ))}
            </div>
          </div>
          <div className="flex min-w-0 flex-col gap-1" role="group" aria-label="Échéance">
            <span className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>Échéance</span>
            <div className="flex min-w-0 items-center gap-1">
              <Input
                type="date"
                aria-label="Échéance"
                value={draft.dueDate}
                wrapperClassName="min-w-0 flex-1"
                className="max-md:min-h-11"
                onChange={(e) => change({ dueDate: e.target.value })}
              />
              {([["Demain", dayIn(1)], ["Vendredi", nextFriday()]] as const).map(([label, date]) => (
                <Button
                  key={label}
                  variant="ghost"
                  aria-pressed={draft.dueDate === date}
                  className="h-10 min-h-10 shrink-0 px-2 text-[12.5px] md:h-8 md:min-h-8"
                  style={draft.dueDate === date ? { background: "var(--surface-2)", color: "var(--text-primary)" } : undefined}
                  onPress={() => change({ dueDate: draft.dueDate === date ? "" : date })}
                >
                  {label}
                </Button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <Checkbox
            isSelected={draft.withDescription}
            isDisabled={locked}
            className="[&_[data-slot=checkbox-control]]:shadow-[inset_0_0_0_1px_var(--text-muted)]"
            onChange={(on: boolean) => change({ withDescription: on, ...(on && !draft.description ? { description: text } : {}) })}
          >
            <span className="text-[13px]" style={{ color: "var(--text-secondary)" }}>
              {text ? "Joindre le texte du mail" : "Ajouter une description"}
              <span style={{ color: "var(--text-muted)" }}> · tes collègues le liront</span>
            </span>
          </Checkbox>
          {draft.withDescription && (
            <Textarea
              aria-label="Description"
              value={draft.description}
              maxLength={20_000}
              rows={6}
              className="text-[13px] max-md:text-base"
              onChange={(e) => change({ description: e.target.value })}
            />
          )}
        </div>
      </fieldset>

      <div className="flex shrink-0 flex-col gap-2 border-t px-4 py-3" style={{ borderColor: "var(--border-subtle)" }}>
        {(error || doubt) && phase === "idle" && (
          <p role="alert" className="flex items-start gap-1.5 text-[13px]" style={{ color: "var(--color-danger)" }}>
            <WarningCircle size={15} aria-hidden className="mt-0.5 shrink-0" />
            <span>{error ?? "Un envoi est resté sans réponse. « Vérifier » regarde chez Numérisk, et ne renvoie que si le ticket n'y est pas."}</span>
          </p>
        )}
        <div className="flex items-center justify-between gap-3">
          <span className="flex min-w-0 items-center gap-1 text-xs max-md:hidden" style={{ color: "var(--text-muted)" }}>
            <Kbd>{MOD_KEY}</Kbd>
            <Kbd>↵</Kbd> pour envoyer
          </span>
          <Button
            type="submit"
            variant="primary"
            isDisabled={status !== "connected" || phase !== "idle"}
            className="max-md:h-11 max-md:w-full"
          >
            {phase === "success" ? (
              <CheckCircle size={15} weight="fill" aria-hidden className="sn-pop-in" />
            ) : (
              <FeedbackIcon state={phase === "pending" ? "pending" : "idle"} size={15} idle={<PaperPlaneTilt size={15} aria-hidden />} />
            )}
            {phase === "success" ? `${draft.createdKey} créé` : action}
          </Button>
        </div>
      </div>
    </form>
  );
}
