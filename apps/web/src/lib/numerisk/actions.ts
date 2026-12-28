import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useActionFeedback } from "@/lib/action-feedback";
import {
  commentTicket,
  createTicket,
  fetchEpic,
  fetchMine,
  fetchTicket,
  moveTicket,
  patchTicket,
  type Column,
  type NewTicket,
  type TicketDetail,
  type TicketItem,
  type TicketPatch,
} from "./api";
import { loadText, saveText } from "./draft";
import { finishSend, pendingSend, sendLock, sendOnce } from "./once";
import { patchTicketCache, refreshAfterWrite } from "./queries";
import { NumeriskError } from "./session";

// ── Création ───────────────────────────────────────────────────────────────

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** Clés des tickets d'un epic qui portent ce titre. */
export const ticketsTitled = async (epicKey: string, title: string): Promise<string[]> =>
  (await fetchEpic(epicKey)).tickets.filter((t) => squash(t.title) === squash(title)).map((t) => t.key);

export async function sendDescription(key: string, description: string): Promise<void> {
  const ticket = await fetchTicket(key);
  if (ticket.description.trim()) return;
  await patchTicket(ticket.id, { description });
}

/** Ajout en ligne : titre gardé tant que Numérisk n'a pas confirmé, et jamais envoyé deux fois. */
export function useQuickTicket(slot: string) {
  const client = useQueryClient();
  const feedback = useActionFeedback();
  const [title, setTitle] = useState(() => loadText(slot));
  const [error, setError] = useState("");
  const since = useRef(Date.now());
  const change = (text: string) => {
    setTitle(text);
    setError("");
    saveText(slot, text);
  };
  /** `list` : clés des tickets qui portent déjà ce titre là où il part. */
  const create = async (input: Omit<NewTicket, "title">, scope: string, list: (title: string) => Promise<string[]>): Promise<boolean> => {
    const text = squash(title);
    if (text.length < 2 || feedback.isPending) return false;
    setError("");
    const key = await feedback.run(
      () =>
        sendLock(slot, async () => {
          const made = await sendOnce({ slot, scope, text, since: since.current, list: () => list(text), send: () => createTicket({ ...input, title: text }) });
          finishSend(slot);
          return made;
        }),
      (message) => setError(pendingSend(slot) ? `${message} Le ticket est peut-être créé : renvoie-le, il sera d'abord cherché.` : message),
    );
    if (!key) return false;
    since.current = Date.now();
    change("");
    refreshAfterWrite(client, key);
    return true;
  };
  return { title, change, create, error, state: feedback.state, isPending: feedback.isPending };
}

/** Mes tickets qui portent ce titre. */
export const mineTitled = async (title: string): Promise<string[]> => (await fetchMine()).filter((t) => squash(t.title) === title).map((t) => t.key);

// ── Champs ─────────────────────────────────────────────────────────────────

/** Écritures de la fiche, l'une après l'autre : montrées tout de suite, défaites si Numérisk refuse. */
export function useTicketWrites(key: string) {
  const client = useQueryClient();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(0);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const run = (write: () => Promise<unknown>, shown: Partial<TicketDetail> = {}): Promise<boolean> => {
    setError("");
    setBusy((n) => n + 1);
    const undo = patchTicketCache(client, key, shown);
    const done = chain.current.then(async () => {
      try {
        await write();
        return true;
      } catch (err) {
        undo();
        setError(err instanceof Error ? err.message : String(err));
        return false;
      } finally {
        setBusy((n) => n - 1);
        refreshAfterWrite(client, key);
      }
    });
    chain.current = done;
    return done;
  };
  return { run, error, busy: busy > 0 };
}

/** Un collègue a changé le texte pendant la saisie. */
export class ClashError extends Error {
  constructor(readonly theirs: string, what: string) {
    super(`Un collègue a changé ${what} entre-temps : « ${theirs.length > 120 ? `${theirs.slice(0, 120)}…` : theirs} ». Ton texte est gardé ici ; l'enregistrer de nouveau remplace le sien.`);
  }
}

/** Titre ou description : le texte d'un collègue arrivé pendant la saisie n'est pas écrasé sans le dire. */
export async function patchText(key: string, field: "title" | "description", base: string, text: string): Promise<void> {
  const fresh = await fetchTicket(key);
  if (fresh[field] === text) return;
  if (fresh[field] !== base) throw new ClashError(fresh[field], field === "title" ? "le titre" : "la description");
  await patchTicket(fresh.id, { [field]: text });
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

const TICKET_MAIL_TO = "aux porteurs du projet et aux abonnés du ticket";

const finishAsk = (key: string, again: boolean) => ({
  text: `${again ? `Remettre ${key} en terminé` : `Terminer ${key}`} envoie un mail ${TICKET_MAIL_TO}. Annuler ne le rattrapera pas.`,
  to: TICKET_MAIL_TO,
  stay: again ? "Laisser ouvert" : "Ne pas terminer",
  go: again ? "Remettre et envoyer le mail" : "Terminer et envoyer le mail",
});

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
      ...finishAsk(key, question.again),
      onStay: () => setQuestion(null),
      onGo: () => act(question.run),
    },
  };
}

/** Cartes d'un kanban : elles changent de colonne tout de suite, et y reviennent si Numérisk refuse. */
export function useCardMoves(tickets: readonly TicketItem[]) {
  const client = useQueryClient();
  const [placed, setPlaced] = useState<ReadonlyMap<string, string>>(new Map());
  const [failed, setFailed] = useState<{ id: string; text: string } | null>(null);
  const [question, setQuestion] = useState<{ ticket: TicketItem; column: Column } | null>(null);
  const running = useRef(0);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const place = (id: string, columnId: string | null) =>
    setPlaced((old) => {
      const next = new Map(old);
      if (columnId) next.set(id, columnId);
      else next.delete(id);
      return next;
    });
  useEffect(() => {
    if (!running.current) setPlaced((old) => (old.size ? new Map() : old));
  }, [tickets]);
  const act = (key: string, id: string, fn: () => Promise<unknown>, columnId?: string) => {
    setFailed(null);
    setQuestion(null);
    if (columnId) place(id, columnId);
    running.current += 1;
    chain.current = chain.current.then(async () => {
      try {
        await fn();
      } catch (err) {
        place(id, null);
        setFailed({ id, text: `${key} : ${err instanceof Error ? err.message : String(err)}` });
      } finally {
        running.current -= 1;
        refreshAfterWrite(client, key);
      }
    });
  };
  const go = (t: TicketItem, column: Column) => act(t.key, t.id, () => moveTo(t.key, (d) => d.columns.find((c) => c.id === column.id)), column.id);
  return {
    columnOf: (t: TicketItem) => placed.get(t.id) ?? t.columnId,
    move: (t: TicketItem, column: Column) => {
      if ((placed.get(t.id) ?? t.columnId) === column.id) return;
      setFailed(null);
      if (column.category === "TERMINE") setQuestion({ ticket: t, column });
      else go(t, column);
    },
    patch: (t: TicketItem, patch: TicketPatch) => act(t.key, t.id, () => patchTicket(t.id, patch)),
    failed,
    /** Carte dont on demande si elle est vraiment terminée. */
    asked: question?.ticket.id ?? null,
    asking: question && {
      ...finishAsk(question.ticket.key, false),
      onStay: () => setQuestion(null),
      onGo: () => go(question.ticket, question.column),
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
