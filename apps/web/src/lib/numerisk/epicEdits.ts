import { useSyncExternalStore } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { formatDateFull } from "@/lib/dateFormat";
import { EPIC_STATUS, fetchEpic, patchEpic, priorityLabel, type EpicDetail, type EpicField, type EpicItem, type Person } from "./api";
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
  last: { change: Change; undone: boolean; error: string } | null;
}

const HISTORY_MAX = 20;
const SAVED_MS = 1600;

export const FIELD_LABEL: Record<EpicField, string> = {
  title: "Epic",
  status: "Statut",
  urgency: "Urgence",
  priority: "Priorité",
  targetEnd: "Fin cible",
  ownerIds: "Porteur(s)",
};

let store: Store = { cells: new Map(), history: [], last: null };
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
  return field === "targetEnd" ? formatDateFull(value, "DD/MM/YYYY") : value;
}

export const valueOf = (epic: EpicDetail, field: EpicField): EditValue => (field === "ownerIds" ? epic.team : (epic[field] ?? ""));

const patchFor = (field: EpicField, value: EditValue): Partial<EpicItem> =>
  typeof value === "string" ? { [field]: value } : { owners: value.map((p) => p.name) };

async function send({ epicId, epicKey, field, from, to }: Change): Promise<void> {
  const current = valueOf(await fetchEpic(epicKey), field);
  if (same(current, to)) return;
  if (!same(current, from)) {
    throw new ChangedError(`Un collègue l'a changé entre-temps (« ${valueLabel(field, current)} ») : rien n'a été écrit.`, patchFor(field, current));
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
}

class ChangedError extends Error {
  constructor(
    message: string,
    readonly patch: Partial<EpicItem>,
  ) {
    super(message);
  }
}

async function run(client: QueryClient, change: Change, undone: boolean): Promise<boolean> {
  const id = cellId(change.epicKey, change.field);
  const stamp = sessionStamp();
  set({ last: null });
  setCell(id, { state: "saving", message: "", patch: patchFor(change.field, change.to) });
  try {
    await sendLock(`epic.${change.epicKey}`, () => send(change));
    await patchEpicCache(client, change.epicKey, patchFor(change.field, change.to));
    if (sessionStamp() !== stamp) return false;
    const saved: CellState = { state: "saved", message: "" };
    setCell(id, saved);
    set({ last: { change, undone, error: "" } });
    setTimeout(() => store.cells.get(id) === saved && setCell(id, null), SAVED_MS);
    return true;
  } catch (err) {
    // Déconnecté pendant l'envoi : l'écran vient d'être effacé, ne rien y remettre.
    if (sessionStamp() !== stamp) {
      setCell(id, null);
      return false;
    }
    if (err instanceof ChangedError) {
      await patchEpicCache(client, change.epicKey, err.patch);
      set({ history: store.history.filter((h) => h.epicKey !== change.epicKey || h.field !== change.field) });
    }
    const message = err instanceof Error ? err.message : String(err);
    setCell(id, { state: "error", message });
    set({ last: { change, undone, error: message } });
    return false;
  }
}

export async function editEpic(client: QueryClient, change: Change): Promise<void> {
  if (same(change.from, change.to)) return;
  // Numérisk refuse de revenir à une urgence ou une priorité vide : ce premier choix ne s'annule pas.
  const undoable = change.from !== "" || change.field === "targetEnd";
  if ((await run(client, change, false)) && undoable) set({ history: [...store.history, change].slice(-HISTORY_MAX) });
}

/** Reprend la dernière modification encore annulable. */
export async function undoEdit(client: QueryClient): Promise<void> {
  const change = store.history.at(-1);
  if (!change || store.cells.get(cellId(change.epicKey, change.field))?.state === "saving") return;
  if (await run(client, { ...change, from: change.to, to: change.from }, true)) set({ history: store.history.filter((h) => h !== change) });
}

export const dismissError = (epicKey: string, field: EpicField) => {
  const id = cellId(epicKey, field);
  if (store.cells.get(id)?.state !== "error") return;
  setCell(id, null);
  if (store.last?.error && cellId(store.last.change.epicKey, store.last.change.field) === id) set({ last: null });
};

export const forgetEdits = () => set({ cells: new Map(), history: [], last: null });
