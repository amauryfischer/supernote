"use client";

/**
 * ReplyGrid — les questions du dernier message, une ligne chacune, au-dessus de
 * la réponse. Une touche tranche la question active (o oui · n non · l plus tard
 * · 1-3 créneau · e écrire), la réponse s'écrit dans le corps sous la question
 * citée, et le curseur passe à la suivante. Le corps reste la seule vérité : une
 * question est tranchée quand sa citation y porte une réponse.
 *
 * Seule la ligne active montre ses boutons : quatre questions tiennent sur
 * quatre lignes, la lecture du fil garde sa place.
 */

import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { Check, ListChecks, PencilSimple, X } from "@phosphor-icons/react";
import { Button, Tooltip } from "@supernote/ui";
import { heldText } from "@/components/command/HeldKeys";
import { answerOf, isDateQuestion, laterAnswer, slotAnswer, slotLabel } from "@/lib/mail-parapheur";

/** Silence qui sépare deux touches d'un même mot (« non ») de deux réponses (n, puis o). */
const WORD_MS = 400;

const MODIFIERS = new Set(["Shift", "Control", "Alt", "AltGraph", "Meta", "CapsLock"]);

/** Le champ a pris la suite de la grille : la fin exacte du mot choisi n'y entre pas, tout autre texte y entre en entier. */
function swallowRest(rest: string, at: number) {
  let typed = "";
  let timer: number | undefined;
  const stop = () => {
    window.clearTimeout(timer);
    document.removeEventListener("keydown", onKey, true);
    document.removeEventListener("pointerdown", stop, true);
    if (typed && document.activeElement instanceof HTMLTextAreaElement) document.execCommand("insertText", false, typed);
  };
  const onKey = (e: globalThis.KeyboardEvent) => {
    if (MODIFIERS.has(e.key)) return;
    if (e.ctrlKey || e.metaKey || e.altKey || e.timeStamp - at > WORD_MS || e.key.toLowerCase() !== rest[typed.length]) {
      stop();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    typed += e.key;
    at = e.timeStamp;
    window.clearTimeout(timer);
    if (typed.length < rest.length) timer = window.setTimeout(stop, WORD_MS);
    else {
      typed = "";
      stop();
    }
  };
  document.addEventListener("keydown", onKey, true);
  document.addEventListener("pointerdown", stop, true);
}

export interface ReplyGridHandle {
  /** Focalise la première question sans réponse (ou la première). */
  focus: () => void;
}

interface Choice {
  key: string;
  /** Le choix tapé en toutes lettres. */
  word: string;
  label: string;
  answer: string;
  hint: string;
}

export const ReplyGrid = forwardRef<
  ReplyGridHandle,
  {
    questions: readonly string[];
    body: string;
    form: "tu" | "vous";
    /** Créneaux libres de l'agenda ; vide sans agenda connecté. */
    slots: readonly Date[];
    onAnswer: (index: number, answer: string, opts: { edit: boolean }) => void;
    /** Retour au texte libre (Échap, fin de la grille), avec ce qui a déjà été tapé pour lui. */
    onDone: (typed?: string) => void;
    onSend: () => void;
    onDismiss: () => void;
    isMobile: boolean;
  }
>(function ReplyGrid({ questions, body, form, slots, onAnswer, onDone, onSend, onDismiss, isMobile }, ref) {
  const answers = useMemo(() => questions.map((q) => answerOf(body, q)), [questions, body]);
  const firstOpen = () => {
    const i = answers.findIndex((a) => !a);
    return i < 0 ? 0 : i;
  };
  const [active, setActive] = useState(firstOpen);
  const rowsRef = useRef<(HTMLLIElement | null)[]>([]);
  const answered = answers.filter(Boolean).length;

  useEffect(() => {
    if (active >= questions.length) setActive(0);
  }, [active, questions.length]);

  const focusRow = (i: number) => {
    setActive(i);
    rowsRef.current[i]?.focus();
  };

  useImperativeHandle(ref, () => ({
    focus: () => {
      const typed = heldText() ?? "";
      focusRow(firstOpen());
      // Rejouée touche par touche : les premières lettres peuvent répondre, la suite aller au texte.
      if (typed)
        queueMicrotask(() => {
          for (const key of typed) {
            const e = new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
            flushSync(() => document.activeElement?.dispatchEvent(e));
            if (!e.defaultPrevented) document.execCommand("insertText", false, key);
          }
        });
    },
  }));

  const choicesFor = (q: string): Choice[] => [
    { key: "o", word: "oui", label: "Oui", answer: "Oui.", hint: "o" },
    { key: "n", word: "non", label: "Non", answer: "Non.", hint: "n" },
    { key: "l", word: "plus tard", label: "Plus tard", answer: laterAnswer(form), hint: "l" },
    ...(isDateQuestion(q)
      ? slots.map((d, k) => ({ key: String(k + 1), word: String(k + 1), label: slotLabel(d), answer: slotAnswer(d, form), hint: String(k + 1) }))
      : []),
  ];

  /** Après une réponse : la question suivante encore ouverte, sinon le texte libre. */
  const advance = (from: number, rest: string, at: number) => {
    const open = (i: number) => i !== from && !answers[i];
    const next = questions.findIndex((_, i) => i > from && open(i));
    const wrap = next >= 0 ? next : questions.findIndex((_, i) => open(i));
    held.current = { typed: "", rest, at };
    if (wrap >= 0) focusRow(wrap);
    // Sur téléphone, le clavier ne s'ouvre pas tout seul : on envoie souvent sans rien ajouter.
    else if (!isMobile) {
      onDone();
      if (rest) swallowRest(rest, at);
    }
  };

  const pick = (i: number, c: Choice, rest = "", at = 0) => {
    onAnswer(i, c.answer, { edit: false });
    advance(i, rest, at);
  };
  const write = (i: number) => onAnswer(i, "", { edit: true });

  /** Lettres en attente : fin du mot qui vient de répondre (`rest`), ou début d'un autre. `pending` : choix qu'un silence confirme. */
  const held = useRef<{ typed: string; rest: string; at: number; timer?: number; pending?: Choice }>({ typed: "", rest: "", at: 0 });
  useEffect(() => () => window.clearTimeout(held.current.timer), []);
  const live = useRef({ active, pick });
  live.current = { active, pick };

  const hold = (typed: string, rest: string, pending?: Choice) => {
    held.current = { typed, rest, at: held.current.at, pending };
    if (pending) held.current.timer = window.setTimeout(() => live.current.pick(live.current.active, pending, restOf(pending), performance.now()), WORD_MS);
  };
  const restOf = (c: Choice) => c.word.slice(c.word.indexOf(c.key) + 1);

  const type = (ch: string, shift: boolean, now: number) => {
    const { typed: before, rest, at, pending } = held.current;
    const key = ch.toLowerCase();
    const typed = before + ch;
    const word = typed.trimStart().toLowerCase();
    const choices = choicesFor(questions[active]!);
    const choice = choices.find((c) => c.key === word);
    if (key === rest[before.length] && (before || !choice || now - at < WORD_MS)) {
      if (typed.length === rest.length) hold("", "");
      else hold(typed, rest, choice);
      return;
    }
    const prefix = choices.some((c) => c.word.startsWith(word));
    const whole = choices.find((c) => c.word === word);
    if (choice && (!before || !prefix)) pick(active, choice, restOf(choice), now);
    else if (whole) pick(active, whole);
    else if (prefix) hold(typed, "", choice);
    else if (pending && before.length === 1 && choices.some((c) => c.key === key)) {
      // « n », « o », « l » à la suite : trois réponses, et non un mot.
      flushSync(() => pick(active, pending));
      const e = new window.KeyboardEvent("keydown", { key: ch, bubbles: true, cancelable: true });
      document.activeElement?.dispatchEvent(e);
      if (!e.defaultPrevented) document.execCommand("insertText", false, ch);
    } else if (!before && !shift && key === "e") write(active);
    else if (!before && !shift && key === "j") move(1);
    else if (!before && !shift && key === "k") move(-1);
    else {
      hold("", "");
      onDone(typed);
    }
  };

  const move = (step: number) => {
    hold("", "");
    if (questions[active + step] !== undefined) focusRow(active + step);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLLIElement>) => {
    if (e.nativeEvent.isComposing || MODIFIERS.has(e.key)) return;
    const send = (e.metaKey || e.ctrlKey) && e.key === "Enter";
    if ((e.metaKey || e.ctrlKey || e.altKey) && !send) return;
    window.clearTimeout(held.current.timer);
    const { typed, pending } = held.current;
    const printable = e.key.length === 1;
    let handled = true;
    if (printable) type(e.key, e.shiftKey, e.timeStamp);
    else if (pending) pick(active, pending);
    else if (send) onSend();
    else if (e.key === "Enter") write(active);
    else if (e.key === "ArrowDown") move(1);
    else if (e.key === "ArrowUp") move(-1);
    else if (e.key === "Tab" && (e.shiftKey || active + 1 < questions.length)) move(e.shiftKey ? -1 : 1);
    else if (e.key === "Tab" || e.key === "Escape") onDone(typed);
    else handled = false;
    if (!printable) hold("", "");
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const chip = "h-9 min-h-9 gap-1 px-2.5 text-xs md:h-7 md:min-h-7";

  return (
    <section
      aria-label="Questions du message"
      className="mb-1.5 overflow-hidden rounded-md border"
      style={{ borderColor: "var(--border-subtle)", background: "var(--surface-0, var(--background))" }}
    >
      <header className="flex h-8 items-center gap-2 pl-2.5 pr-1 text-xs" style={{ color: "var(--text-muted)" }}>
        <ListChecks size={14} aria-hidden />
        <span style={{ color: "var(--text-secondary)" }}>Questions</span>
        <span className="font-mono tabular-nums" aria-label={`${answered} sur ${questions.length} tranchées`}>
          {answered}/{questions.length}
        </span>
        {!isMobile && (
          <span className="ml-1 hidden truncate font-mono text-[11px] lg:inline">o oui · n non · l plus tard · e écrire · Échap texte</span>
        )}
        <Tooltip content="Masquer les questions">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Masquer les questions"
            className="sn-hit ml-auto h-7 min-h-7 w-7 min-w-7"
            onPress={onDismiss}
          >
            <X size={12} />
          </Button>
        </Tooltip>
      </header>
      <ol className="max-h-[38vh] overflow-y-auto border-t" style={{ borderColor: "var(--border-subtle)" }}>
        {questions.map((q, i) => {
          const isActive = i === active;
          const answer = answers[i];
          return (
            <li
              key={q}
              ref={(el) => {
                rowsRef.current[i] = el;
              }}
              tabIndex={isActive ? 0 : -1}
              aria-label={`Question ${i + 1} : ${q}${answer ? ` — réponse : ${answer}` : ""}`}
              aria-current={isActive ? "true" : undefined}
              data-answered={answer ? "true" : undefined}
              onKeyDown={onKeyDown}
              onFocus={() => setActive(i)}
              onClick={() => {
                if (!isActive) focusRow(i);
              }}
              className="cursor-default px-2.5 py-1 outline-none focus-visible:bg-[var(--surface-2)]"
              style={{
                background: isActive ? "var(--surface-2)" : undefined,
                boxShadow: isActive ? "inset 3px 0 0 var(--text-primary)" : undefined,
              }}
            >
              <div className="flex min-h-7 items-center gap-2 text-sm">
                <span className="w-4 shrink-0 font-mono text-[11px] tabular-nums" style={{ color: "var(--text-muted)" }}>
                  {i + 1}
                </span>
                <span
                  className={`min-w-0 flex-1 ${isActive ? "line-clamp-2" : "truncate"}`}
                  style={{ color: answer ? "var(--text-muted)" : "var(--text-primary)" }}
                  title={q}
                >
                  {q}
                </span>
                {answer && (
                  <span
                    className="flex max-w-[40%] shrink-0 items-center gap-1 truncate text-xs"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    <Check size={12} weight="bold" aria-hidden />
                    <span className="truncate">{answer}</span>
                  </span>
                )}
              </div>
              {isActive && (
                <div role="group" aria-label={`Répondre à la question ${i + 1}`} className="flex flex-wrap gap-1 pb-1 pl-6">
                  {choicesFor(q).map((c) => (
                    <Button
                      key={c.key}
                      size="sm"
                      variant={answer === c.answer ? "secondary" : "outline"}
                      aria-pressed={answer === c.answer}
                      excludeFromTabOrder
                      className={chip}
                      onPress={() => pick(i, c)}
                    >
                      <span className={c.key.length === 1 && /\d/.test(c.key) ? "font-mono" : undefined}>{c.label}</span>
                      {!isMobile && (
                        <kbd aria-hidden className="font-mono text-[10px] opacity-60">
                          {c.hint}
                        </kbd>
                      )}
                    </Button>
                  ))}
                  <Button size="sm" variant="ghost" excludeFromTabOrder className={chip} onPress={() => write(i)}>
                    <PencilSimple size={12} aria-hidden />
                    Écrire
                    {!isMobile && (
                      <kbd aria-hidden className="font-mono text-[10px] opacity-60">
                        e
                      </kbd>
                    )}
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
});
