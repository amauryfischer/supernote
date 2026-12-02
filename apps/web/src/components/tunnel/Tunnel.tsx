"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { Button, Tooltip } from "@supernote/ui";
import { ArrowArcLeft, Check, CheckSquare, EnvelopeSimple, Fire, NoteBlank, X } from "@phosphor-icons/react";
import { usePrefersReducedMotion } from "@/lib/motion";
import { useCoolingActions } from "@/components/cooling/useCoolingActions";
import type { CampfireScope } from "@/components/cooling/useCoolingData";
import { ownsHorizontalTouch } from "@/components/mail/SwipeableRow";
import { TODO_TYPE_ID } from "@/hooks/useTodoSync";
import { dueLabel, idleDays } from "@/lib/cooling";
import { trpc, trpcVanillaClient } from "@/lib/trpc/client";
import {
  entryKey,
  useActiveTunnelSource,
  useCampfireTunnelSource,
  useTunnelQueue,
  type TunnelEntry,
  type TunnelMode,
  type TunnelQueue,
} from "./useTunnelQueue";

const LEAVE_MS = 320;
const DEPTH = 3;
const SWIPE_RATIO = 0.3;
const MAX_TILT = 6;
const ENGAGE_PX = 10;
// Actions du fil laissées au clavier de /mail : répondre, transférer, étoiler, labelliser, écrire, annuler, aide.
const PASS_KEYS = new Set(["r", "a", "f", "s", "l", "c", "z", "?"]);

const COPY: Record<TunnelMode, { title: string; primary: string; secondary: string }> = {
  active: { title: "Tunnel", primary: "Fait", secondary: "Pas maintenant" },
  campfire: { title: "Feu de camp", primary: "Laisser mourir", secondary: "Rallumer" },
};

type Leave = "forward" | "back";

interface TunnelProps {
  mode: TunnelMode;
  queue: TunnelQueue;
  renderThread: (threadId: string) => ReactNode;
  onDone: (e: TunnelEntry) => Promise<void>;
  /** Mode feu de camp : rallumer. En mode actif, « Pas maintenant » ne fait que reculer la carte. */
  onSecondary?: (e: TunnelEntry) => Promise<void>;
  onCurrent?: (e: TunnelEntry | null) => void;
  onExit: () => void;
}

function titleOf(e: TunnelEntry): string {
  return e.kind === "mail" ? e.subject : e.kind === "todo" ? e.text : e.title;
}

function KindIcon({ entry, size = 14 }: { entry: TunnelEntry; size?: number }) {
  const Icon = entry.kind === "mail" ? EnvelopeSimple : entry.kind === "todo" ? CheckSquare : NoteBlank;
  return <Icon size={size} aria-hidden className="shrink-0" style={{ color: "var(--text-muted)" }} />;
}

function isTypingTarget(t: EventTarget | null): boolean {
  return t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
}

/** Un élément à la fois, deux gestes. La file recule vers un point de lumière qui grandit à chaque élément traité. */
export function Tunnel({ mode, queue, renderThread, onDone, onSecondary, onCurrent, onExit }: TunnelProps) {
  const reduced = usePrefersReducedMotion();
  const rootRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const [leaving, setLeaving] = useState<Leave | null>(null);
  const [drag, setDrag] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [doneCount, setDoneCount] = useState(0);
  const busy = useRef(false);
  const swipe = useRef<{ x: number; y: number; engaged: boolean } | null>(null);

  const current = queue.queue[queue.index] ?? null;
  const currentKey = current ? entryKey(current) : null;
  const finished = queue.status === "ready" && queue.total > 0 && queue.index >= queue.total;
  const copy = COPY[mode];

  const latest = useRef({ current, onCurrent });
  latest.current = { current, onCurrent };
  useEffect(() => {
    latest.current.onCurrent?.(latest.current.current);
  }, [currentKey]);

  useEffect(() => {
    rootRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!error) return undefined;
    const t = setTimeout(() => setError(null), 4000);
    return () => clearTimeout(t);
  }, [error]);

  const act = useCallback(
    (dir: Leave) => {
      if (!current || busy.current) return;
      busy.current = true;
      setLeaving(dir);
      setDrag(0);
      // L'écriture part après la sortie de la carte : « Fait » referme le fil, la carte se viderait en plein vol.
      setTimeout(() => {
        const run = dir === "forward" ? onDone(current) : mode === "campfire" ? onSecondary?.(current) : undefined;
        void Promise.resolve(run).catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
        if (dir === "forward") setDoneCount((n) => n + 1);
        if (dir === "back" && mode === "active") queue.later();
        else queue.next();
        setLeaving(null);
        busy.current = false;
      }, reduced ? 0 : LEAVE_MS);
    },
    [current, mode, onDone, onSecondary, queue, reduced],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
      // Menu, liste ou fenêtre ouverts par-dessus : leurs touches leur appartiennent.
      const t = e.target instanceof Element ? e.target : null;
      const widget = t?.closest('[role="menu"],[role="listbox"],[role="dialog"]');
      if (widget && widget !== rootRef.current) return;
      const k = e.key;
      const own = k === "Escape" || k === "e" || k === "n" || k === "ArrowRight";
      if (own) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (k === "Escape") onExit();
        else if (!finished) act(k === "e" ? "forward" : "back");
        return;
      }
      // Les autres raccourcis de /mail changeraient de fil ou le trieraient sous la carte.
      if ((k.length === 1 && k !== " " && !PASS_KEYS.has(k)) || k === "ArrowLeft" || k === "ArrowUp" || k === "ArrowDown") {
        e.stopImmediatePropagation();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [act, finished, onExit]);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" || leaving || !cardRef.current) return;
    if (ownsHorizontalTouch(e.target, cardRef.current)) return;
    swipe.current = { x: e.clientX, y: e.clientY, engaged: false };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const s = swipe.current;
    if (!s) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (!s.engaged) {
      if (Math.abs(dy) > ENGAGE_PX && Math.abs(dy) > Math.abs(dx)) {
        swipe.current = null;
        return;
      }
      if (Math.abs(dx) < ENGAGE_PX) return;
      s.engaged = true;
      cardRef.current?.setPointerCapture(e.pointerId);
    }
    setDrag(dx);
  };
  const onPointerEnd = (e: PointerEvent<HTMLDivElement>) => {
    const s = swipe.current;
    swipe.current = null;
    if (!s?.engaged) return;
    const width = cardRef.current?.offsetWidth ?? window.innerWidth;
    if (e.type === "pointerup" && Math.abs(drag) > width * SWIPE_RATIO) act(drag > 0 ? "forward" : "back");
    else setDrag(0);
  };

  const width = cardRef.current?.offsetWidth ?? 1;
  const pull = Math.min(1, Math.abs(drag) / (width * SWIPE_RATIO));
  const tilt = Math.max(-MAX_TILT, Math.min(MAX_TILT, (drag / width) * MAX_TILT * 2));
  const progress = queue.total > 0 ? queue.done / queue.total : 0;
  const visible = queue.queue.slice(queue.index, queue.index + 1 + DEPTH);

  const scene = (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={copy.title}
      tabIndex={-1}
      className="sn-tunnel outline-none"
      data-mode={mode}
      data-finished={finished || undefined}
      style={{ "--p": progress } as CSSProperties}
    >
      <div className="sn-tunnel-light" aria-hidden />
      <header className="relative z-10 flex h-14 shrink-0 items-center gap-3 px-4 md:px-6">
        <span className="text-[13px] font-semibold tracking-[-0.01em]">{copy.title}</span>
        {queue.total > 0 && !finished && (
          <span className="font-mono text-[12px] tabular-nums" style={{ color: "var(--text-muted)" }}>
            {Math.min(queue.index + 1, queue.total)} / {queue.total}
          </span>
        )}
        {error && (
          <span role="alert" className="truncate text-[12px]" style={{ color: "var(--color-danger)" }}>
            Échec : {error}
          </span>
        )}
        <Tooltip content="Sortir (Échap)">
          <Button size="icon" variant="ghost" aria-label="Sortir du tunnel" onPress={onExit} className="sn-hit ml-auto">
            <X size={16} />
          </Button>
        </Tooltip>
      </header>

      <div className="sn-tunnel-stage">
        {queue.status === "loading" && <Notice text="On allume le tunnel…" />}
        {queue.status === "unavailable" && <Notice text="Le Tunnel a besoin du coffre local." onExit={onExit} />}
        {queue.status === "ready" && queue.total === 0 && <Notice text="Rien à traverser." onExit={onExit} />}
        {finished && (
          <Notice
            text={mode === "campfire" ? "Feu de camp terminé" : "Tunnel traversé"}
            detail={tallyLine(mode, doneCount, queue.total - doneCount)}
            onExit={onExit}
            lit
          />
        )}
        {!finished &&
          visible.map((entry, i) => {
            const isCurrent = i === 0;
            const depth = leaving && !isCurrent ? i - 1 : i;
            const dragging = isCurrent && drag !== 0;
            return (
              <div
                key={entryKey(entry)}
                ref={isCurrent ? cardRef : undefined}
                className="sn-tunnel-card"
                data-depth={depth}
                data-leave={isCurrent ? (leaving ?? undefined) : undefined}
                data-dragging={dragging || undefined}
                aria-hidden={isCurrent ? undefined : true}
                style={
                  {
                    "--k": depth,
                    zIndex: DEPTH + 1 - i,
                    ...(dragging
                      ? {
                          transform: `translate3d(${drag}px, 0, 0) rotate(${tilt}deg)`,
                          "--tint": drag > 0 ? "var(--sn-ember)" : "var(--sn-frost)",
                          "--pull": pull,
                        }
                      : null),
                  } as CSSProperties
                }
                onPointerDown={isCurrent ? onPointerDown : undefined}
                onPointerMove={isCurrent ? onPointerMove : undefined}
                onPointerUp={isCurrent ? onPointerEnd : undefined}
                onPointerCancel={isCurrent ? onPointerEnd : undefined}
              >
                {isCurrent ? <CurrentCard entry={entry} renderThread={renderThread} /> : depth <= 1 && <CardPeek entry={entry} />}
              </div>
            );
          })}
        {current && !finished && (
          <p className="sr-only" aria-live="polite">
            {queue.index + 1} sur {queue.total} : {titleOf(current)}
          </p>
        )}
      </div>

      {current && !finished && (
        <footer className="relative z-10 flex shrink-0 items-center justify-center gap-3 border-t px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]" style={{ borderColor: "var(--border-subtle)", background: "var(--surface-0)" }}>
          <Button
            variant="outline"
            onPress={() => act("back")}
            isDisabled={leaving !== null}
            className="sn-pressable flex h-12 min-w-[9rem] flex-1 items-center justify-center gap-2 md:flex-none"
          >
            <ArrowArcLeft size={16} aria-hidden />
            {copy.secondary}
            <kbd className="sn-tunnel-kbd">n</kbd>
          </Button>
          <Button
            onPress={() => act("forward")}
            isDisabled={leaving !== null}
            className="sn-pressable flex h-12 min-w-[9rem] flex-1 items-center justify-center gap-2 md:flex-none"
            style={
              mode === "campfire"
                ? { backgroundColor: "var(--sn-ember)", color: "oklch(0.18 0.03 45)" }
                : { backgroundColor: "var(--accent)", color: "var(--accent-foreground)" }
            }
          >
            {mode === "campfire" ? <Fire size={16} weight="fill" aria-hidden /> : <Check size={16} weight="bold" aria-hidden />}
            {copy.primary}
            <kbd className="sn-tunnel-kbd">e</kbd>
          </Button>
        </footer>
      )}
    </div>
  );

  return createPortal(scene, document.body);
}

function tallyLine(mode: TunnelMode, done: number, rest: number): string {
  const s = (n: number) => (n > 1 ? "s" : "");
  return mode === "campfire"
    ? `${done} en cendres · ${rest} rallumé${s(rest)}`
    : `${done} fait${s(done)} · ${rest} pour plus tard`;
}

function CurrentCard({ entry, renderThread }: { entry: TunnelEntry; renderThread: (threadId: string) => ReactNode }) {
  // Sous md, l'en-tête du fil se dissout (`contents`) : l'air au-dessus du titre vient d'ici.
  if (entry.kind === "mail") return <div className="min-h-0 flex-auto overflow-y-auto px-2 pt-4 md:px-4 md:pt-0">{renderThread(entry.threadId)}</div>;
  const href = entry.kind === "todo" ? `/todos?edit=${encodeURIComponent(entry.id)}` : `/notes/${encodeURIComponent(entry.id)}`;
  // Ce qui aide à trancher : l'échéance et le temps passé sans y toucher.
  const facts = [
    entry.kind === "todo" ? (entry.cool ? entry.cool.subtitle : dueLabel(entry.dueDate)) : null,
    entry.cool ? `Sans activité depuis ${idleDays(entry.cool.touchedAt, Date.now())}\u00a0j` : null,
  ].filter((f): f is string => Boolean(f));
  return (
    <div className="flex min-h-0 flex-auto flex-col justify-center gap-4 overflow-y-auto px-6 py-10 md:px-16">
      <div className="flex items-center gap-2 text-[12px]" style={{ color: "var(--text-muted)" }}>
        <KindIcon entry={entry} />
        {entry.kind === "todo" ? "Tâche" : "Note Inbox"}
      </div>
      <h2 className="text-[26px] font-semibold leading-[1.15] tracking-[-0.02em] md:text-[34px]">{titleOf(entry)}</h2>
      {entry.kind === "note" && entry.excerpt && (
        <p className="max-w-[62ch] text-[15px] leading-relaxed" style={{ color: "var(--text-secondary)" }}>
          {entry.excerpt}
        </p>
      )}
      {facts.length > 0 && (
        <p className="font-mono text-[12.5px] tabular-nums" style={{ color: "var(--text-secondary)" }}>
          {facts.join(" · ")}
        </p>
      )}
      <Link to={href} className="mt-2 w-fit text-[13px] underline underline-offset-4" style={{ color: "var(--text-secondary)" }}>
        {entry.kind === "todo" ? "Ouvrir la tâche" : "Ouvrir la note"}
      </Link>
    </div>
  );
}

function CardPeek({ entry }: { entry: TunnelEntry }) {
  return (
    // Un murmure de la suite, pas un second titre au-dessus du courant.
    <div className="flex items-center gap-2 px-5 py-2.5 text-[12px]" style={{ color: "var(--text-muted)" }}>
      <KindIcon entry={entry} size={12} />
      <span className="truncate">{titleOf(entry)}</span>
      {entry.kind === "mail" && (
        <span className="ml-auto shrink-0 truncate" style={{ color: "var(--text-muted)" }}>
          {entry.from}
        </span>
      )}
    </div>
  );
}

function Notice({ text, detail, onExit, lit = false }: { text: string; detail?: string; onExit?: () => void; lit?: boolean }) {
  return (
    <div className={`absolute inset-0 z-20 flex flex-col items-center justify-center gap-5 px-6 text-center ${lit ? "sn-tunnel-done" : ""}`}>
      <div className="flex flex-col items-center gap-1.5">
        <p className="text-[20px] font-semibold tracking-[-0.01em] md:text-[24px]">{text}</p>
        {detail && <p className="font-mono text-[13px] tabular-nums opacity-75">{detail}</p>}
      </div>
      {onExit && (
        <Button variant={lit ? "primary" : "outline"} onPress={onExit} className="h-11 px-5">
          Sortir
        </Button>
      )}
    </div>
  );
}

/** Mode actif : la page fournit les mails déjà classés et l'archivage (« Fait ») ; les tâches se cochent ici. */
export function ActiveTunnel({
  mails,
  mailsOnly,
  onMailDone,
  ...rest
}: {
  mails: readonly TunnelEntry[] | null;
  /** Dépilage : la pile seule, sans les tâches du jour. */
  mailsOnly?: boolean;
  onMailDone: (threadId: string) => Promise<void>;
  renderThread: TunnelProps["renderThread"];
  onCurrent: TunnelProps["onCurrent"];
  onExit: () => void;
}) {
  const queue = useTunnelQueue(useActiveTunnelSource(mails, mailsOnly));
  const utils = trpc.useUtils();
  const onDone = useCallback(
    async (e: TunnelEntry) => {
      if (e.kind === "mail") return onMailDone(e.threadId);
      if (e.kind !== "todo") return;
      await trpcVanillaClient.entities.update.mutate({ id: e.id, fields: { done: true } });
      void utils.entities.list.invalidate({ typeId: TODO_TYPE_ID });
    },
    [onMailDone, utils],
  );
  return <Tunnel mode="active" queue={queue} onDone={onDone} {...rest} />;
}

/** Feu de camp un par un : laisser mourir met en Cendres, rallumer remet à chaud. */
export function CampfireTunnel({
  scope,
  ...rest
}: {
  scope: CampfireScope;
  renderThread: TunnelProps["renderThread"];
  onCurrent: TunnelProps["onCurrent"];
  onExit: () => void;
}) {
  const queue = useTunnelQueue(useCampfireTunnelSource(scope));
  const actions = useCoolingActions();
  const onDone = useCallback(async (e: TunnelEntry) => (e.cool ? actions.ash([e.cool]) : undefined), [actions]);
  const onSecondary = useCallback(async (e: TunnelEntry) => (e.cool ? actions.rekindle(e.cool) : undefined), [actions]);
  return <Tunnel mode="campfire" queue={queue} onDone={onDone} onSecondary={onSecondary} {...rest} />;
}
