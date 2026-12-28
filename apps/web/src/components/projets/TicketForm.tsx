"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BookmarkSimple, CheckCircle, PaperPlaneTilt, WarningCircle } from "@phosphor-icons/react";
import { Button, Checkbox, Input, Kbd, Textarea } from "@supernote/ui";
import { MOD_KEY } from "@/components/shell";
import { FeedbackIcon } from "@/lib/action-feedback";
import { sendDescription, ticketsTitled } from "@/lib/numerisk/actions";
import { PRIORITIES, createTicket, fetchTicket } from "@/lib/numerisk/api";
import { blankDraft, loadDraft, rememberChoices, saveDraft, type TicketDraft } from "@/lib/numerisk/draft";
import { linkTicket, refreshLinks } from "@/lib/numerisk/links";
import { TwinError, dropSend, finishSend, pendingSend, sendLock, sendOnce, settleLeft } from "@/lib/numerisk/once";
import type { PanelThread } from "@/lib/numerisk/panel";
import { refreshAfterWrite, useEpic, useEpics, usePeople } from "@/lib/numerisk/queries";
import { useNumerisk } from "@/lib/numerisk/session";
import { readTitle } from "@/lib/numerisk/text";
import { dayIn, errorText, nextFriday } from "./bits";
import { PickField } from "./PickField";

const FREE = "libre";
const CLOSED = new Set(["TERMINE", "ABANDONNE"]);
/** Un Ctrl+Entrée frappé deux fois dans la liste ne doit pas envoyer un formulaire que personne n'a relu. */
const READ_MS = 500;

/** Nouveau ticket : tout ce qui part chez Numérisk est à l'écran, rien d'autre. */
export function TicketForm({
  threads,
  title,
  typed,
  text,
  epic: startEpic,
  onDone,
}: {
  /** Mails à lier au ticket ; vide = ticket sans mail. */
  threads: readonly PanelThread[];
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
  const thread = threads[0];
  const draftId = thread?.threadId ?? FREE;
  const slot = `ticket.${draftId}`;
  const openedAt = useRef(Date.now());
  /** Envoi sans réponse, ou ticket créé dont il reste une étape : le formulaire se fige sur ce qui est parti. */
  const [pending, setPending] = useState(() => {
    const send = pendingSend(slot);
    const saved = send && loadDraft(draftId);
    return saved && saved.title.trim() === send.text && saved.epicKey === send.scope ? send : null;
  });
  /** Ticket du même titre déjà dans l'epic. */
  const [twin, setTwin] = useState<string | null>(null);
  const [done, setDone] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  const epics = useEpics();
  const people = usePeople();
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const restored = useRef(false);
  const [draft, setDraft] = useState<TicketDraft>(() => {
    const saved = loadDraft(draftId);
    restored.current = saved !== null;
    if (saved && pending) return saved;
    const chosen = startEpic ? { epicId: startEpic.id, epicKey: startEpic.key, parentId: "" } : {};
    return { ...(saved ?? blankDraft()), ...(!saved || typed ? { title } : {}), ...chosen };
  });
  const latest = useRef(draft);
  const [phase, setPhase] = useState<"idle" | "pending" | "abandon" | "success">("idle");
  const [abandoned, setAbandoned] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  const change = (patch: Partial<TicketDraft>) => {
    latest.current = { ...latest.current, ...patch };
    setDraft(latest.current);
    setError(null);
    setTwin(null);
    try {
      saveDraft(draftId, latest.current);
    } catch {
      /* stockage plein : l'envoi le dira */
    }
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
    if (phase !== "idle") return;
    (pending || twin ? formRef.current?.querySelector<HTMLElement>("[data-send]") : titleRef.current)?.focus();
  }, [phase, pending, twin]);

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

  const missing = !draft.title.trim() ? "Il manque un titre." : !epicOptions.some((e) => e.id === draft.epicId) ? "Choisis un epic." : draft.parentId && !epic.data ? (epic.isFetching ? "Les user stories se chargent encore." : "Les user stories n'ont pas pu être lues.") : "";

  /** Le ticket existe : le lier aux mails, puis fermer. */
  const conclude = async (key: string) => {
    for (const t of threads) await linkTicket(t, { key, title: latest.current.title.trim() });
  };
  const succeed = (key: string, made: boolean) => {
    saveDraft(draftId, null);
    setDone(`${key} ${made ? "créé" : "lié"}`);
    setPhase("success");
    refreshAfterWrite(client, key);
    // Colonne et responsable arrivent sur le lien par une relecture ; son échec ne change rien au ticket créé.
    void fetchTicket(key).then((t) => refreshLinks([t])).catch(() => undefined);
    onDone(key);
  };

  const submit = async (choice?: "twin" | "new") => {
    if (busy.current) return;
    if (!pending && choice !== "twin" && missing) {
      setError(missing);
      return;
    }
    busy.current = true;
    setPhase("pending");
    setError(null);
    const d = latest.current;
    const title = d.title.trim();
    try {
      // Gardé avant l'envoi : c'est lui que « Vérifier » reprendra après un rechargement.
      saveDraft(draftId, d);
      if (choice === "twin" && twin) {
        await conclude(twin);
        succeed(twin, false);
        return;
      }
      const key = await sendLock(slot, async () => {
        const made = await sendOnce({
          slot,
          text: title,
          scope: d.epicKey,
          since: openedAt.current,
          refuseTwin: choice !== "new",
          list: () => ticketsTitled(d.epicKey, title),
          send: () => createTicket({ title, priority: d.priority, epicId: d.epicId, parentId: story, assigneeId: d.assigneeId, dueDate: d.dueDate }),
        });
        await conclude(made);
        if (d.withDescription && d.description.trim()) await sendDescription(made, d.description.trim());
        finishSend(slot);
        return made;
      });
      rememberChoices(d);
      succeed(key, true);
    } catch (err) {
      busy.current = false;
      const left = pendingSend(slot);
      setPending(left);
      setTwin(err instanceof TwinError ? err.key : null);
      setPhase("idle");
      setError(
        left?.key
          ? `${left.key} est créé, mais il reste une étape : ${errorText(err)}`
          : left
            ? `${errorText(err)} Le ticket est peut-être créé : « Vérifier » regarde d'abord, et ne le renvoie que s'il n'y est pas.`
            : errorText(err),
      );
    }
  };

  // Abandonner plus tôt laisserait renvoyer un ticket que Numérisk est encore en train de créer.
  const [now, setNow] = useState(Date.now);
  const wait = pending && !pending.key ? Math.ceil(settleLeft(pending.at, now) / 1000) : 0;
  useEffect(() => {
    if (!wait) return undefined;
    const timer = window.setTimeout(() => setNow(Date.now()), 1000);
    return () => window.clearTimeout(timer);
  }, [wait, now]);

  const abandon = async () => {
    if (busy.current || !pending) return;
    busy.current = true;
    setPhase("abandon");
    setError(null);
    try {
      const key = await sendLock(slot, async () => {
        const made = await dropSend(slot, () => ticketsTitled(pending.scope, pending.text));
        if (made) {
          await conclude(made);
          finishSend(slot);
        }
        return made;
      });
      if (key) return succeed(key, !thread);
      setPending(null);
      setAbandoned(true);
    } catch (err) {
      setError(`Envoi gardé, impossible de savoir s'il est arrivé : ${errorText(err)}`);
    }
    busy.current = false;
    setPhase("idle");
  };

  const locked = phase !== "idle" || pending !== null;
  const main = twin ? "twin" : undefined;
  const action = twin
    ? thread ? `Lier ${twin}` : `Ouvrir ${twin}`
    : pending?.key ? "Terminer l'envoi" : pending ? "Vérifier" : thread ? "Créer et lier" : "Créer";

  return (
    <form
      ref={formRef}
      className="flex min-h-0 flex-1 flex-col"
      // Entrée dans un champ (la date) ne vaut pas envoi.
      onSubmit={(e) => e.preventDefault()}
      // En capture : la case à cocher garde ses touches pour elle.
      onKeyDownCapture={(e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat && Date.now() - openedAt.current > READ_MS) void submit(main);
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

        {epic.error && !epic.data && <p role="status" className="text-xs" style={{ color: "var(--text-muted)" }}>Les user stories de cet epic n'ont pas pu être lues.</p>}
        {stories.length > 0 && (
          <PickField
            label="User story"
            options={stories.map((s) => ({ id: s.id, label: s.title, hint: s.key, icon: <BookmarkSimple size={13} aria-hidden style={{ flexShrink: 0, color: "var(--text-muted)" }} /> }))}
            value={story}
            placeholder="Directement dans l'epic"
            onChange={(parentId) => change({ parentId })}
          />
        )}

        <div className="grid gap-3 md:grid-cols-[minmax(0,0.86fr)_minmax(0,1.14fr)]">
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
            <div className="flex min-w-0 flex-wrap items-center gap-1">
              <Input
                type="date"
                aria-label="Échéance"
                value={draft.dueDate}
                wrapperClassName="min-w-[9.75rem] flex-1"
                className="px-2.5 max-md:min-h-11 [[data-theme=dark]_&]:[color-scheme:dark]"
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
        {phase === "pending" && pending && !pending.key && (
          <p role="status" className="text-[13px]" style={{ color: "var(--text-muted)" }}>
            Recherche du ticket chez Numérisk, 30 s au plus…
          </p>
        )}
        {abandoned && phase !== "success" && (
          <p role="alert" className="flex items-start gap-1.5 text-[13px]" style={{ color: "var(--color-danger)" }}>
            <WarningCircle size={15} aria-hidden className="mt-0.5 shrink-0" />
            <span>Envoi abandonné. Un ticket a pu être créé chez Numérisk : regarde là-bas avant d'en créer un autre.</span>
          </p>
        )}
        {(error || pending) && phase === "idle" && (
          <p role="alert" className="flex items-start gap-1.5 text-[13px]" style={{ color: "var(--color-danger)" }}>
            <WarningCircle size={15} aria-hidden className="mt-0.5 shrink-0" />
            <span>
              {error ??
                (pending?.key
                  ? `${pending.key} est créé, mais il reste une étape.`
                  : "Un envoi est resté sans réponse. « Vérifier » regarde chez Numérisk, et ne renvoie que si le ticket n'y est pas.")}
            </span>
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span className="mr-auto flex min-w-0 items-center gap-1 text-xs max-md:hidden" style={{ color: "var(--text-muted)" }}>
            <Kbd>{MOD_KEY}</Kbd>
            <Kbd>↵</Kbd> {!twin ? "pour envoyer" : thread ? "pour lier" : "pour ouvrir"}
          </span>
          {pending && (phase === "idle" || phase === "abandon") && (
            <Button
              variant="ghost"
              className="tabular-nums max-md:h-11 max-md:w-full"
              isDisabled={wait > 0 || phase !== "idle"}
              onPress={() => void abandon()}
            >
              {phase === "abandon" && <FeedbackIcon state="pending" size={15} idle={null} />}
              {phase === "abandon" ? "Dernière vérification…" : wait ? `Abandonner dans ${wait} s` : "Abandonner cet envoi"}
            </Button>
          )}
          {twin && (
            <Button
              variant="secondary"
              isDisabled={status !== "connected" || phase !== "idle"}
              className="max-md:h-11 max-md:w-full"
              onPress={() => void submit("new")}
            >
              Créer quand même
            </Button>
          )}
          <Button
            data-send
            variant="primary"
            isDisabled={status !== "connected" || phase !== "idle"}
            className="max-md:h-11 max-md:w-full"
            onPress={() => void submit(main)}
          >
            {phase === "success" ? (
              <CheckCircle size={15} weight="fill" aria-hidden className="sn-pop-in" />
            ) : (
              <FeedbackIcon state={phase === "pending" ? "pending" : "idle"} size={15} idle={<PaperPlaneTilt size={15} aria-hidden />} />
            )}
            {phase === "success" ? done : action}
          </Button>
        </div>
      </div>
    </form>
  );
}
