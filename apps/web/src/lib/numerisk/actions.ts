import { useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useActionFeedback } from "@/lib/action-feedback";
import {
  commentTicket,
  describeTicket,
  fetchEpic,
  fetchTicket,
  moveTicket,
  type Column,
  type TicketDetail,
} from "./api";
import { refreshAfterWrite } from "./queries";
import { NumeriskError } from "./session";

/** L'horloge de l'appareil peut avancer sur celle de Numérisk. */
const CLOCK_SKEW_MS = 2 * 60_000;

/**
 * Écriture dont la réponse peut se perdre : en cas de doute on relit au lieu de renvoyer.
 * `check` rend le résultat si l'écriture a bien eu lieu, `null` sinon.
 */
async function writeOnce<T>(write: () => Promise<T>, check: () => Promise<T | null>): Promise<T> {
  try {
    return await write();
  } catch (err) {
    if (!(err instanceof NumeriskError) || !err.uncertain) throw err;
    const done = await check().catch(() => null);
    if (done === null) throw err;
    return done;
  }
}

// ── Création ───────────────────────────────────────────────────────────────

/** Le ticket parti à `sentAt` s'il existe chez Numérisk ; lève si on ne peut pas le savoir. */
export async function findCreated(epicKey: string, title: string, sentAt: number): Promise<string | null> {
  const epic = await fetchEpic(epicKey);
  const same = epic.tickets.filter((t) => t.title.trim() === title.trim()).slice(-5);
  for (const t of same.reverse()) {
    const ticket = await fetchTicket(t.key);
    if (Date.parse(ticket.createdAt) >= sentAt - CLOCK_SKEW_MS) return ticket.key;
  }
  return null;
}

export async function sendDescription(key: string, description: string): Promise<void> {
  const ticket = await fetchTicket(key);
  if (ticket.description.trim()) return;
  await describeTicket(ticket.id, description);
}

// ── Colonnes ───────────────────────────────────────────────────────────────

interface Undo {
  columnId: string;
  column: string;
  rank: number;
  from: string;
}

let undos: ReadonlyMap<string, Undo> = new Map();
const listeners = new Set<() => void>();
function setUndo(key: string, undo: Undo | null) {
  const next = new Map(undos);
  if (undo) next.set(key, undo);
  else next.delete(key);
  undos = next;
  listeners.forEach((l) => l());
}
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => void listeners.delete(cb);
};

/** Rang entier (l'outil n'en accepte pas d'autre) qui garde la place entre les deux voisins. */
export function rankBetween(before: number | undefined, after: number | undefined, wanted: number): number {
  const low = before === undefined ? -Infinity : Math.floor(before) + 1;
  const high = after === undefined ? Infinity : Math.ceil(after) - 1;
  const rounded = Math.round(wanted);
  return low > high ? rounded : Math.min(high, Math.max(low, rounded));
}

if (import.meta.env.DEV) {
  console.assert(rankBetween(1000, 1002, 1000.5) === 1001 && rankBetween(1000, 1001, 1000.5) === 1001 && rankBetween(undefined, 5.5, 9) === 5);
}

const bottomOf = (ticket: TicketDetail, columnId: string) =>
  Math.ceil(Math.max(0, ...ticket.siblings.filter((s) => s.columnId === columnId && s.id !== ticket.id).map((s) => s.rank))) + 1000;

async function moveChecked(ticket: TicketDetail, columnId: string, rank: number): Promise<void> {
  await writeOnce<unknown>(
    () => moveTicket(ticket.id, columnId, rank),
    async () => ((await fetchTicket(ticket.key)).columnId === columnId ? true : null),
  );
}

async function moveTo(key: string, pick: (t: TicketDetail) => Column | undefined): Promise<void> {
  const ticket = await fetchTicket(key);
  const target = pick(ticket);
  if (!target) throw new NumeriskError("refused", "Ce projet n'a pas de colonne pour les tickets terminés.");
  if (target.id === ticket.columnId) return;
  await moveChecked(ticket, target.id, bottomOf(ticket, target.id));
  setUndo(key, { columnId: ticket.columnId, column: ticket.column, rank: ticket.rank, from: target.id });
}

async function undoMove(key: string): Promise<void> {
  const undo = undos.get(key);
  if (!undo) return;
  const ticket = await fetchTicket(key);
  if (ticket.columnId !== undo.from) {
    setUndo(key, null);
    if (ticket.columnId === undo.columnId) return;
    throw new NumeriskError("refused", `Ce ticket a changé de colonne entre-temps (« ${ticket.column} ») : je n'y touche pas.`);
  }
  const ranks = ticket.siblings.filter((s) => s.columnId === undo.columnId).map((s) => s.rank).sort((a, b) => a - b);
  const rank = rankBetween(ranks.filter((r) => r < undo.rank).at(-1), ranks.find((r) => r >= undo.rank), undo.rank);
  await moveChecked(ticket, undo.columnId, rank);
  setUndo(key, null);
}

/** Tickets dont le dernier déplacement peut encore s'annuler. */
export const useRecentMoves = () => useSyncExternalStore(subscribe, () => undos);

/** Déplacement d'un ticket : état du bouton, Terminer, autre colonne, Annuler. */
export function useTicketMove(key: string) {
  const client = useQueryClient();
  const feedback = useActionFeedback();
  const undo = useSyncExternalStore(subscribe, () => undos.get(key) ?? null);
  const act = (fn: () => Promise<void>) => {
    if (feedback.isPending) return;
    void feedback.run(async () => {
      try {
        await fn();
      } finally {
        refreshAfterWrite(client, key);
      }
    });
  };
  return {
    state: feedback.state,
    error: feedback.error,
    isPending: feedback.isPending,
    /** Colonne d'origine tant qu'on peut encore annuler. */
    undoTo: undo?.column ?? null,
    finish: () => act(() => moveTo(key, (t) => t.columns.find((c) => (t.category === "TERMINE" ? c.id === t.columnId : c.category === "TERMINE")))),
    move: (columnId: string) => act(() => moveTo(key, (t) => t.columns.find((c) => c.id === columnId))),
    undo: () => act(() => undoMove(key)),
  };
}

// ── Commentaire ────────────────────────────────────────────────────────────

export async function sendComment(ticket: TicketDetail, text: string): Promise<void> {
  const known = new Set(ticket.comments.map((c) => c.id));
  await writeOnce<unknown>(
    () => commentTicket(ticket.id, text),
    async () => ((await fetchTicket(ticket.key)).comments.some((c) => !known.has(c.id) && c.text.trim() === text.trim()) ? true : null),
  );
}
