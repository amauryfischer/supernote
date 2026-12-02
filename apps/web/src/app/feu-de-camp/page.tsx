"use client";

/**
 * /feu-de-camp — ce qui a refroidi depuis le dernier feu (ou tout l'arriéré).
 * Tout est coché : on décoche ou on rallume ce qu'on garde, le reste part en Cendres
 * (label Gmail qui garde INBOX, champ de tâche, dossier Inbox/Cendres). Rien n'est archivé.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button, Checkbox, Tooltip } from "@supernote/ui";
import { ArrowArcLeft, CheckSquare, EnvelopeSimple, Fire, NoteBlank, Footprints, ArrowCounterClockwise } from "@phosphor-icons/react";
import { useIsMobile } from "@/hooks/useIsMobile";
import { AppShell } from "@/components/shell";
import { useMobileBottomBar, useMobileFab, useMobileTitle } from "@/components/shell/shell-chrome-context";
import { Campfire } from "@/components/cooling/Campfire";
import { useCoolingData, type CampfireScope } from "@/components/cooling/useCoolingData";
import { useCoolingActions } from "@/components/cooling/useCoolingActions";
import { FeedbackIcon, useActionFeedback } from "@/lib/action-feedback";
import { idleDays, type CoolItem, type CoolKind } from "@/lib/cooling";

const GROUPS: ReadonlyArray<{ kind: CoolKind; label: string; Icon: typeof EnvelopeSimple }> = [
  { kind: "mail", label: "Mails", Icon: EnvelopeSimple },
  { kind: "todo", label: "Tâches", Icon: CheckSquare },
  { kind: "note", label: "Notes Inbox", Icon: NoteBlank },
];
const SLICE = 200;
const UNDO_MS = 6000;
const ASH_MS = 520;
const STAGGER_MS = 30;
const MAX_STAGGERED = 12;

const keyOf = (i: CoolItem) => `${i.kind}:${i.id}`;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export default function FeuDeCampPage() {
  const [params, setParams] = useSearchParams();
  const scope: CampfireScope = params.get("scope") === "all" ? "all" : "week";
  const data = useCoolingData(scope);
  const actions = useCoolingActions();
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const bottomSlot = useMobileBottomBar(isMobile && data.items.length > 0);
  useMobileTitle("Feu de camp");
  // Le bouton « + » du shell recouvrait « Laisser mourir » dans la barre du bas.
  useMobileFab(false);

  const [unchecked, setUnchecked] = useState<ReadonlySet<string>>(new Set());
  const [leaving, setLeaving] = useState<ReadonlyMap<string, "ash" | "rekindle">>(new Map());
  const [shown, setShown] = useState<Record<CoolKind, number>>({ mail: SLICE, todo: SLICE, note: SLICE });
  const [flare, setFlare] = useState(false);
  const [undo, setUndo] = useState<CoolItem[] | null>(null);
  // Annulés : tâches et notes ont été retouchées (updatedAt), elles ne reviendraient pas d'elles-mêmes dans la liste.
  const [restored, setRestored] = useState<readonly CoolItem[]>([]);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Le feu n'est clos qu'à l'expiration de l'Annuler : annuler doit rendre la liste telle quelle.
  const closePending = useRef(false);
  const burn = useActionFeedback();
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  useEffect(
    () => () => {
      clearTimeout(undoTimer.current);
      if (closePending.current) void actionsRef.current.closeCampfire();
    },
    [],
  );

  const items = useMemo(() => {
    if (restored.length === 0) return data.items;
    const seen = new Set(data.items.map(keyOf));
    return [...data.items, ...restored.filter((i) => !seen.has(keyOf(i)))];
  }, [data.items, restored]);
  const byKind = useMemo(() => {
    const m: Record<CoolKind, CoolItem[]> = { mail: [], todo: [], note: [] };
    for (const it of items) m[it.kind].push(it);
    return m;
  }, [items]);
  const checked = useMemo(
    () => items.filter((i) => !unchecked.has(keyOf(i)) && !leaving.has(keyOf(i))),
    [items, unchecked, leaving],
  );
  const total = items.length;

  const toggle = useCallback((k: string) => {
    setUnchecked((prev) => {
      const next = new Set(prev);
      if (!next.delete(k)) next.add(k);
      return next;
    });
  }, []);
  const toggleGroup = useCallback(
    (items: readonly CoolItem[], on: boolean) => {
      setUnchecked((prev) => {
        const next = new Set(prev);
        for (const it of items) (on ? next.delete(keyOf(it)) : next.add(keyOf(it)));
        return next;
      });
    },
    [],
  );

  const letDie = useCallback(() => {
    const doomed = checked;
    if (doomed.length === 0) return;
    const kept = items.filter((i) => unchecked.has(keyOf(i)) && !leaving.has(keyOf(i)));
    setLeaving((prev) => new Map([...prev, ...doomed.map((i) => [keyOf(i), "ash"] as const)]));
    setFlare(true);
    setTimeout(() => setFlare(false), 1100);
    void burn.run(async () => {
      // L'animation et l'écriture courent ensemble ; la liste se recharge quand les deux sont finies.
      await Promise.all([
        actions.ash(doomed),
        actions.keep(kept),
        wait(ASH_MS + STAGGER_MS * Math.min(doomed.length, MAX_STAGGERED)),
      ]);
      // Les marques sont réactives, pas les sources : cendres et dossiers ne se voient qu'en relisant.
      setRestored([]);
      data.reload();
      setUndo(doomed);
      closePending.current = scope === "week";
      clearTimeout(undoTimer.current);
      undoTimer.current = setTimeout(() => {
        setUndo(null);
        if (closePending.current) {
          closePending.current = false;
          void actions.closeCampfire();
        }
      }, UNDO_MS);
    }, () => setLeaving(new Map()));
  }, [actions, burn, checked, data, items, leaving, scope, unchecked]);

  const cancelDeath = useCallback(async () => {
    if (!undo) return;
    clearTimeout(undoTimer.current);
    closePending.current = false;
    setUndo(null);
    await actions.unash(undo);
    setRestored((r) => [...r, ...undo]);
    setLeaving(new Map());
    data.reload();
  }, [actions, data, undo]);

  const rekindle = useCallback(
    (item: CoolItem) => {
      setLeaving((prev) => new Map(prev).set(keyOf(item), "rekindle"));
      void Promise.all([actions.rekindle(item), wait(560)]).catch(() =>
        setLeaving((prev) => {
          const next = new Map(prev);
          next.delete(keyOf(item));
          return next;
        }),
      );
    },
    [actions],
  );

  const setScope = (next: CampfireScope) => {
    const p = new URLSearchParams(params);
    if (next === "all") p.set("scope", "all");
    else p.delete("scope");
    setParams(p, { replace: true });
    setUnchecked(new Set());
  };
  const oneByOne = () => navigate(`/tunnel?mode=campfire${scope === "all" ? "&scope=all" : ""}`);

  const since = data.lastCampfireAt
    ? `depuis le ${new Date(data.lastCampfireAt).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })}`
    : "depuis une semaine";

  const actionBar = (
    <div className="flex items-center justify-center gap-3 px-4 py-3 md:gap-6 md:px-0 md:py-0">
      <Button
        variant="outline"
        onPress={oneByOne}
        isDisabled={total === 0}
        className="sn-pressable flex h-11 items-center gap-2 px-4 md:h-10"
      >
        <Footprints size={16} aria-hidden />
        Un par un
      </Button>
      {!isMobile && <Campfire flare={flare} width={124} />}
      <Button
        onPress={letDie}
        isDisabled={checked.length === 0 || burn.isPending}
        className="sn-pressable flex h-11 items-center gap-2 px-4 md:h-10"
        style={{ backgroundColor: "var(--sn-ember)", color: "oklch(0.18 0.03 45)" }}
      >
        <FeedbackIcon state={burn.state} error={burn.error} idle={<Fire size={16} weight="fill" aria-hidden />} />
        Laisser mourir ({checked.length})
      </Button>
    </div>
  );

  return (
    <AppShell>
    <div className="sn-campfire-scene flex h-full flex-col overflow-y-auto">
      <header className="px-4 pb-2 pt-6 md:px-10 md:pt-12">
        <h1 className="text-[32px] font-semibold leading-[1.05] tracking-[-0.02em] md:text-[44px]">Feu de camp</h1>
        <p className="mt-2 max-w-[60ch] text-[15px]" style={{ color: "var(--text-secondary)" }}>
          {scope === "week" ? `Ce qui a refroidi ${since}.` : "Tout ce qui est froid, quel que soit son âge."} Décoche ce que tu
          gardes, le reste part en Cendres, toujours visible.
        </p>
        <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Portée">
          {(["week", "all"] as const).map((s) => (
            <Button
              key={s}
              size="sm"
              variant={scope === s ? "secondary" : "ghost"}
              aria-pressed={scope === s}
              onPress={() => setScope(s)}
              className="h-8"
            >
              {s === "week" ? "Cette semaine" : "Tout l'arriéré"}
            </Button>
          ))}
        </div>
      </header>

      <main className="flex-1 px-4 pb-6 md:px-10">
        {data.status === "unavailable" ? (
          <Empty text="Le feu de camp a besoin du coffre local." />
        ) : data.status === "loading" ? (
          <p className="py-16 text-center text-sm" style={{ color: "var(--text-muted)" }}>
            On ramasse le bois…
          </p>
        ) : total === 0 ? (
          <Empty text={scope === "week" ? "Rien n'a refroidi cette semaine." : "Rien n'est froid."} fire />
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            {GROUPS.map(({ kind, label, Icon }) => {
              const items = byKind[kind];
              if (items.length === 0) return null;
              const allOn = items.every((i) => !unchecked.has(keyOf(i)));
              return (
                <section key={kind} aria-label={label} className="min-w-0">
                  <header className="mb-2 flex items-center gap-2 border-b pb-2" style={{ borderColor: "var(--border)" }}>
                    <Checkbox
                      isSelected={allOn}
                      onChange={() => toggleGroup(items, !allOn)}
                      aria-label={allOn ? `Tout décocher : ${label}` : `Tout cocher : ${label}`}
                    />
                    <Icon size={15} aria-hidden style={{ color: "var(--text-secondary)" }} />
                    <h2 className="text-[14px] font-semibold">{label}</h2>
                    <span className="ml-auto font-mono text-[12px] tabular-nums" style={{ color: "var(--text-muted)" }}>
                      {items.length}
                    </span>
                  </header>
                  <ul className="flex flex-col">
                    {items.slice(0, shown[kind]).map((it, idx) => (
                      <CampfireRow
                        key={keyOf(it)}
                        item={it}
                        checked={!unchecked.has(keyOf(it))}
                        leaving={leaving.get(keyOf(it))}
                        stagger={Math.min(idx, MAX_STAGGERED) * STAGGER_MS}
                        onToggle={() => toggle(keyOf(it))}
                        onRekindle={() => rekindle(it)}
                      />
                    ))}
                  </ul>
                  {items.length > shown[kind] && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="mt-1 h-8"
                      onPress={() => setShown((s) => ({ ...s, [kind]: s[kind] + SLICE }))}
                    >
                      Afficher plus ({items.length - shown[kind]})
                    </Button>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </main>

      {undo && (
        <div className="sticky bottom-24 z-10 mx-auto mb-2 flex items-center gap-3 rounded-full border px-4 py-1.5 text-sm md:bottom-28" style={{ background: "var(--surface-2)", borderColor: "var(--border)" }}>
          <span>{undo.length} en cendres</span>
          <Button variant="ghost" size="sm" className="flex h-8 items-center gap-1.5" onPress={() => void cancelDeath()}>
            <ArrowCounterClockwise size={14} aria-hidden />
            Annuler
          </Button>
        </div>
      )}

      {total === 0 ? null : isMobile ? (
        bottomSlot ? (
          createPortal(
            // Foyer dans la barre, au-dessus des boutons : il ne recouvre jamais la liste.
            <div className="sn-campfire-scene overflow-hidden">
              <div className="-mb-3 flex justify-center pt-1">
                <Campfire flare={flare} width={56} />
              </div>
              {actionBar}
            </div>,
            bottomSlot,
          )
        ) : (
          actionBar
        )
      ) : (
        <footer className="sticky bottom-0 border-t px-10 py-3" style={{ borderColor: "var(--border-subtle)", background: "var(--sn-camp-bg)" }}>
          {actionBar}
        </footer>
      )}
    </div>
    </AppShell>
  );
}

function CampfireRow({
  item,
  checked,
  leaving,
  stagger,
  onToggle,
  onRekindle,
}: {
  item: CoolItem;
  checked: boolean;
  leaving: "ash" | "rekindle" | undefined;
  stagger: number;
  onToggle: () => void;
  onRekindle: () => void;
}) {
  const days = idleDays(item.touchedAt, Date.now());
  return (
    <li
      className={`group flex min-h-11 items-center gap-2.5 rounded-md px-1.5 py-1.5 hover:bg-[var(--surface-2)] ${leaving === "ash" ? "sn-ash-out" : leaving === "rekindle" ? "sn-rekindle-out" : ""}`}
      style={{ "--stagger": `${stagger}ms`, opacity: checked || leaving ? undefined : 0.55 } as CSSProperties}
    >
      <Checkbox isSelected={checked} onChange={onToggle} aria-label={checked ? `Garder : ${item.title}` : `Laisser mourir : ${item.title}`} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[14px] leading-5">{item.title}</p>
        {item.subtitle && (
          <p className="truncate text-[12.5px] leading-5" style={{ color: "var(--text-muted)" }}>
            {item.subtitle}
          </p>
        )}
      </div>
      <span className="shrink-0 font-mono text-[11.5px] tabular-nums" style={{ color: "var(--text-muted)" }} title={`Sans activité depuis ${days} j`}>
        {days} j
      </span>
      <Tooltip content="Rallumer">
        <Button isIconOnly variant="ghost" size="sm" aria-label={`Rallumer : ${item.title}`} onPress={onRekindle} className="sn-hit shrink-0">
          <ArrowArcLeft size={15} style={{ color: "var(--text-secondary)" }} />
        </Button>
      </Tooltip>
    </li>
  );
}

function Empty({ text, fire = false }: { text: string; fire?: boolean }) {
  return (
    <div className="flex flex-col items-center gap-6 py-20 text-center">
      {fire && <Campfire width={150} />}
      <p className="text-[17px]" style={{ color: "var(--text-secondary)" }}>
        {text}
      </p>
    </div>
  );
}
