import { useState, useSyncExternalStore } from "react";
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
import { finishSend, sendLock, sendOnce } from "./once";
import { refreshAfterWrite } from "./queries";
import { NumeriskError } from "./session";

// ── Création ───────────────────────────────────────────────────────────────

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** Clés des tickets d'un epic qui portent ce titre. */
export const ticketsTitled = async (epicKey: string, title: string): Promise<string[]> =>
  (await fetchEpic(epicKey)).tickets.filter((t) => squash(t.title) === squash(title)).map((t) => t.key);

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
  /** Le déplacement a terminé le ticket. */
  finished: boolean;
  /** Il l'a rouvert : l'annuler le termine, donc renvoie un mail. */
  reopened: boolean;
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
  try {
    await moveTicket(ticket.id, columnId, rank);
  } catch (err) {
    // Réponse perdue : on relit au lieu de renvoyer.
    if (!(err instanceof NumeriskError) || !err.uncertain) throw err;
    if ((await fetchTicket(ticket.key).catch(() => null))?.columnId !== columnId) throw err;
  }
}

async function moveTo(key: string, pick: (t: TicketDetail) => Column | undefined): Promise<void> {
  const ticket = await fetchTicket(key);
  const target = pick(ticket);
  if (!target) throw new NumeriskError("refused", "Ce projet n'a pas de colonne pour les tickets terminés.");
  if (target.id === ticket.columnId) return;
  await moveChecked(ticket, target.id, bottomOf(ticket, target.id));
  setUndo(key, { columnId: ticket.columnId, column: ticket.column, rank: ticket.rank, from: target.id, finished: target.category === "TERMINE", reopened: ticket.category === "TERMINE" && target.category !== "TERMINE" });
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

const TICKET_MAIL_TO = "aux porteurs du projet et aux abonnés du ticket";

/** Déplacement d'un ticket : état du bouton, Terminer, autre colonne, Annuler. Terminer passe toujours par `asking`. */
export function useTicketMove(key: string) {
  const client = useQueryClient();
  const feedback = useActionFeedback();
  const undo = useSyncExternalStore(subscribe, () => undos.get(key) ?? null);
  const [question, setQuestion] = useState<{ again: boolean; run: () => Promise<void> } | null>(null);
  const ask = (run: () => Promise<void>, again = false) => !feedback.isPending && setQuestion({ again, run });
  const act = (fn: () => Promise<void>) => {
    if (feedback.isPending) return;
    setQuestion(null);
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
    /** Ce qui s'annule est un « Terminer ». */
    finished: undo?.finished ?? false,
    finish: () => ask(() => moveTo(key, (t) => t.columns.find((c) => (t.category === "TERMINE" ? c.id === t.columnId : c.category === "TERMINE")))),
    move: (column: Column) => (column.category === "TERMINE" ? ask : act)(() => moveTo(key, (t) => t.columns.find((c) => c.id === column.id))),
    undo: () => (undo?.reopened ? ask(() => undoMove(key), true) : act(() => undoMove(key))),
    /** À montrer dans `MailConfirm` : rien ne part avant son « oui ». */
    asking: question && {
      text: `${question.again ? `Remettre ${key} en terminé` : `Terminer ${key}`} envoie un mail ${TICKET_MAIL_TO}. Annuler ne le rattrapera pas.`,
      to: TICKET_MAIL_TO,
      stay: question.again ? "Laisser ouvert" : "Ne pas terminer",
      go: question.again ? "Remettre et envoyer le mail" : "Terminer et envoyer le mail",
      onStay: () => setQuestion(null),
      onGo: () => act(question.run),
    },
  };
}

// ── Commentaire ────────────────────────────────────────────────────────────

/** Un commentaire, une seule fois ; `since` = dernier envoi réussi, ou ouverture de la fiche. */
export function sendComment(ticket: TicketDetail, text: string, since: number): Promise<void> {
  const slot = `comment.${ticket.key}`;
  return sendLock(slot, async () => {
    await sendOnce({
      slot,
      text,
      since,
      list: async () => (await fetchTicket(ticket.key)).comments.filter((c) => squash(c.text) === squash(text)).map((c) => c.id),
      send: async () => {
        await commentTicket(ticket.id, text);
        return "envoyé";
      },
    });
    finishSend(slot);
  });
}
