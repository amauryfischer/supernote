import { useSyncExternalStore } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { formatDateFull } from "@/lib/dateFormat";
import { EPIC_STATUS, EPIC_VISIBILITY, fetchEpic, patchEpic, priorityLabel, type EpicDetail, type EpicField, type EpicItem, type Person } from "./api";
import { sendLock } from "./once";
import { patchEpicCache } from "./queries";
import { NumeriskError, sessionStamp } from "./session";
import { URGENCIES } from "./tableau";

/** Une modification d'epic : relue avant d'écrire, refusée si un collègue est passé, annulable. */

export type EditValue = string | readonly Person[];

export interface Change {
  epicId: string;
  epicKey: string;
  field: EpicField;
  from: EditValue;
  to: EditValue;
}

export interface CellState {
  state: "saving" | "saved" | "error";
  message: string;
  /** Valeur montrée pendant l'envoi. */
  patch?: Partial<EpicItem>;
}

interface Store {
  cells: ReadonlyMap<string, CellState>;
  history: readonly Change[];
  /** Dernier résultat, pour la barre d'état. */
  last: { change: Change; undone: boolean; error: string; written: boolean } | null;
  /** Annulation qui enverrait un mail : elle attend un oui. */
  asking: Change | null;
}

export const isDate = (field: EpicField): field is "startDate" | "targetEnd" => field === "startDate" || field === "targetEnd";
const HISTORY_MAX = 20;
const SAVED_MS = 1600;

export const FIELD_LABEL: Record<EpicField, string> = {
  title: "Epic",
  status: "Statut",
  urgency: "Urgence",
  priority: "Priorité",
  startDate: "Début",
  targetEnd: "Fin cible",
  ownerIds: "Porteur(s)",
  visibility: "Visibilité",
};

const EMPTY: Store = { cells: new Map(), history: [], last: null, asking: null };
let store = EMPTY;
const listeners = new Set<() => void>();
function set(patch: Partial<Store>) {
  store = { ...store, ...patch };
  listeners.forEach((l) => l());
}
function setCell(id: string, cell: CellState | null) {
  const cells = new Map(store.cells);
  if (cell) cells.set(id, cell);
  else cells.delete(id);
  set({ cells });
}

export const useEpicEdits = () =>
  useSyncExternalStore((cb) => {
    listeners.add(cb);
    return () => void listeners.delete(cb);
  }, () => store);

export const cellId = (epicKey: string, field: EpicField) => `${epicKey}.${field}`;

export const same = (a: EditValue, b: EditValue) => {
  const flat = (v: EditValue) => (typeof v === "string" ? v : v.map((p) => p.id).sort().join());
  return flat(a) === flat(b);
};

export function valueLabel(field: EpicField, value: EditValue): string {
  if (typeof value !== "string") return value.map((p) => p.name).join(", ") || "personne";
  if (!value) return "vide";
  if (field === "status") return EPIC_STATUS.find((s) => s.key === value)?.label ?? value;
  if (field === "urgency") return URGENCIES.find((u) => u.key === value)?.label ?? value;
  if (field === "priority") return priorityLabel(value) || value;
  if (field === "visibility") return EPIC_VISIBILITY.find((v) => v.key === value)?.label ?? value;
  return isDate(field) ? formatDateFull(value, "DD/MM/YYYY") : value;
}

export const valueOf = (epic: EpicDetail, field: EpicField): EditValue => (field === "ownerIds" ? epic.team : (epic[field] ?? ""));

/** Seul changement qui prévienne quelqu'un. */
export const sendsMail = (c: Pick<Change, "field" | "from" | "to">) => c.field === "status" && c.to === "TERMINE" && c.from !== "TERMINE";
export const MAIL_TO = "aux porteurs, contributeurs et abonnés";

interface Draft {
  key: string;
  from: string;
  text: string;
  /** Refusé parce qu'un collègue a changé le titre entre-temps. */
  clash?: boolean;
}
const NO_DRAFT: Draft = { key: "", from: "", text: "" };
/** Titre tapé et pas encore enregistré : retrouvé en rouvrant la case. */
let draft = NO_DRAFT;
export const draftOf = (e: EpicItem) => (draft.key === e.key && draft.from === e.title ? draft : null);
export const keepTitle = (e: EpicItem, text: string) => void (draft = text === e.title ? NO_DRAFT : { key: e.key, from: e.title, text });

const patchFor = (field: EpicField, value: EditValue): Partial<EpicItem> =>
  typeof value === "string" ? { [field]: value } : { owners: value.map((p) => p.name), ownerIds: value.map((p) => p.id) };

/** `false` : la valeur y était déjà, rien n'a été écrit. */
async function send({ epicId, epicKey, field, from, to }: Change): Promise<boolean> {
  const current = valueOf(await fetchEpic(epicKey), field);
  if (same(current, to)) return false;
  if (!same(current, from)) {
    throw new ChangedError(`Un collègue l'a changé entre-temps (« ${valueLabel(field, current)} ») : rien n'a été écrit.${field === "title" ? " Ton texte est gardé dans la case." : ""}`, patchFor(field, current));
  }
  try {
    await patchEpic(epicId, field, typeof to === "string" ? to || null : to.map((p) => p.id));
  } catch (err) {
    if (!(err instanceof NumeriskError)) throw err;
    if (field === "ownerIds" && err.kind === "missing") {
      throw new NumeriskError("missing", "Porteurs enregistrés, mais cet epic n'est plus visible pour toi.");
    }
    if (!err.uncertain) throw err;
    // Réponse perdue : on relit au lieu de renvoyer.
    const after = await fetchEpic(epicKey).catch(() => null);
    if (!after) throw new NumeriskError(err.kind, "Numérisk n'a pas confirmé : relis le tableau avant de recommencer.");
    if (!same(valueOf(after, field), to)) throw err;
  }
  return true;
}

class ChangedError extends Error {
  constructor(
    message: string,
    readonly patch: Partial<EpicItem>,
  ) {
    super(message);
  }
}

type Outcome = "written" | "already" | "failed";

async function run(client: QueryClient, change: Change, undone: boolean): Promise<Outcome> {
  const id = cellId(change.epicKey, change.field);
  const stamp = sessionStamp();
  set({ last: null, asking: null });
  setCell(id, { state: "saving", message: "", patch: patchFor(change.field, change.to) });
  try {
    const written = await sendLock(`epic.${change.epicKey}`, () => send(change));
    await patchEpicCache(client, change.epicKey, patchFor(change.field, change.to));
    if (sessionStamp() !== stamp) return "failed";
    if (change.field === "title" && draft.key === change.epicKey) draft = NO_DRAFT;
    const saved: CellState = { state: "saved", message: "" };
    setCell(id, written ? saved : null);
    set({ last: { change, undone, error: "", written } });
    setTimeout(() => store.cells.get(id) === saved && setCell(id, null), SAVED_MS);
    return written ? "written" : "already";
  } catch (err) {
    // Déconnecté pendant l'envoi : l'écran vient d'être effacé, ne rien y remettre.
    if (sessionStamp() !== stamp) {
      setCell(id, null);
      return "failed";
    }
    if (err instanceof ChangedError) {
      if (err.patch.title && !undone) draft = { key: change.epicKey, from: err.patch.title, text: String(change.to), clash: true };
      await patchEpicCache(client, change.epicKey, err.patch);
      set({ history: store.history.filter((h) => h.epicKey !== change.epicKey || h.field !== change.field) });
    }
    const message = err instanceof Error ? err.message : String(err);
    setCell(id, { state: "error", message });
    set({ last: { change, undone, error: message, written: false } });
    return "failed";
  }
}

export async function editEpic(client: QueryClient, change: Change): Promise<void> {
  if (same(change.from, change.to)) return;
  // Numérisk refuse de revenir à une urgence ou une priorité vide : ce premier choix ne s'annule pas.
  const undoable = change.from !== "" || isDate(change.field);
  if ((await run(client, change, false)) === "written" && undoable) set({ history: [...store.history, change].slice(-HISTORY_MAX) });
}

/** Reprend la dernière modification encore annulable ; si un mail doit repartir, demande d'abord. */
export async function undoEdit(client: QueryClient, mailAccepted = false): Promise<void> {
  const change = store.history.at(-1);
  if (!change || store.cells.get(cellId(change.epicKey, change.field))?.state === "saving") return;
  const back = { ...change, from: change.to, to: change.from };
  if (sendsMail(back) && !(mailAccepted && store.asking === change)) return set({ asking: change });
  if ((await run(client, back, true)) !== "failed") set({ history: store.history.filter((h) => h !== change) });
}

export const declineUndo = () => set({ asking: null });

export const dismissError = (epicKey: string, field: EpicField) => {
  const id = cellId(epicKey, field);
  if (store.cells.get(id)?.state !== "error") return;
  setCell(id, null);
  if (store.last?.error && cellId(store.last.change.epicKey, store.last.change.field) === id) set({ last: null });
};

export function forgetEdits() {
  draft = NO_DRAFT;
  set(EMPTY);
}
