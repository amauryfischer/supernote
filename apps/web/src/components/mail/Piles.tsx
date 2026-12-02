"use client";

import { Archive, Spiral, Stack } from "@phosphor-icons/react";
import { Button, Tooltip } from "@supernote/ui";
import { isAwakeNow, wakeText, type Pile } from "@/lib/mail-piles";

// La règle svg du Button étire les icônes à 24 px : taille posée en ligne.
const ICON = { width: 16, height: 16 };

interface PileActions {
  onOpen: (pile: Pile) => void;
  onDepile: (pile: Pile) => void;
}

function PileLine({ pile, now, onOpen, onDepile, onRelease }: { pile: Pile; now: number; onRelease?: (pile: Pile) => void } & PileActions) {
  const awake = isAwakeNow(pile, now);
  const asleep = !pile.wake && pile.kind === "person";
  const n = pile.items.length;
  return (
    <div className="flex items-center gap-0.5">
      <Button
        variant="ghost"
        className="h-auto min-h-11 min-w-0 flex-1 justify-start gap-2.5 px-2 py-1.5 text-left"
        onPress={() => onOpen(pile)}
        aria-label={`Ouvrir la pile ${pile.name}, ${n} fil${n > 1 ? "s" : ""}, ${wakeText(pile, now)}`}
      >
        <Stack aria-hidden style={{ ...ICON, color: awake ? "var(--sn-ember-ink)" : "var(--text-muted)" }} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="truncate text-sm font-semibold" style={{ color: "var(--text-primary)" }}>
              {pile.name}
            </span>
            <span className="font-mono text-[11px] tabular-nums" style={{ color: "var(--text-secondary)" }}>
              {n}
            </span>
          </span>
          <span
            className="truncate text-xs"
            style={{ color: awake || asleep ? "var(--sn-ember-ink)" : "var(--text-muted)", fontWeight: awake ? 600 : undefined }}
          >
            {wakeText(pile, now)}
            {pile.oldestDays >= 7 && <span style={{ color: "var(--text-muted)", fontWeight: 400 }}> · le plus vieux a {pile.oldestDays} j</span>}
          </span>
        </span>
      </Button>
      <Tooltip content="Dépiler : un fil à la fois">
        <Button variant="ghost" size="icon" aria-label={`Dépiler ${pile.name}`} className="sn-hit h-10 min-h-10 w-10 min-w-10 shrink-0" onPress={() => onDepile(pile)}>
          <Spiral aria-hidden style={{ ...ICON, color: "var(--text-secondary)" }} />
        </Button>
      </Tooltip>
      {onRelease && (
        <Tooltip content="Sortir la pile : tout archiver, label gardé">
          <Button variant="ghost" size="icon" aria-label={`Sortir la pile ${pile.name}`} className="sn-hit h-10 min-h-10 w-10 min-w-10 shrink-0" onPress={() => onRelease(pile)}>
            <Archive aria-hidden style={{ ...ICON, color: "var(--text-secondary)" }} />
          </Button>
        </Tooltip>
      )}
    </div>
  );
}

/** En tête de « À trier » : les piles dont c'est le moment aujourd'hui. */
export function PilesNow({ piles, now, ...actions }: { piles: readonly Pile[]; now: number } & PileActions) {
  const awake = piles.filter((p) => isAwakeNow(p, now));
  if (awake.length === 0) return null;
  return (
    <section
      aria-label="Piles dont c'est le moment"
      className="flex flex-col px-2 pb-1 pt-2"
      style={{ borderBottom: "1px solid var(--border-subtle)", background: "var(--surface-1)" }}
    >
      <h2 className="px-2 pb-0.5 text-[11px] font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--text-muted)" }}>
        Maintenant
      </h2>
      {awake.map((p) => (
        <PileLine key={p.labelId} pile={p} now={now} {...actions} />
      ))}
    </section>
  );
}

/** Onglet Établi : toutes les piles, avec leur prochain réveil. */
export function Etabli({
  piles,
  now,
  onRelease,
  ...actions
}: { piles: readonly Pile[]; now: number; onRelease: (pile: Pile) => void } & PileActions) {
  if (piles.length === 0) {
    return (
      <p className="px-4 py-10 text-center text-sm" style={{ color: "var(--text-muted)" }}>
        Aucune pile. Range un fil dans un de tes labels : il quitte « À trier » et attend ici son moment.
      </p>
    );
  }
  const threads = piles.reduce((sum, p) => sum + p.items.length, 0);
  return (
    <div className="flex flex-col px-2 pb-4 pt-3">
      <p className="px-2 pb-2 text-xs" style={{ color: "var(--text-muted)" }}>
        {piles.length} pile{piles.length > 1 ? "s" : ""} · {threads} fil{threads > 1 ? "s" : ""}, tous encore dans ta boîte
      </p>
      {piles.map((p) => (
        <PileLine key={p.labelId} pile={p} now={now} onRelease={onRelease} {...actions} />
      ))}
    </div>
  );
}
