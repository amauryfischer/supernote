import type { Priority } from "./api";
import { sessionStatus, store } from "./session";

/** Saisie d'un nouveau ticket, gardée sur l'appareil jusqu'à ce que Numérisk confirme. */
export interface TicketDraft {
  title: string;
  epicId: string;
  epicKey: string;
  parentId: string;
  assigneeId: string;
  priority: Priority;
  dueDate: string;
  withDescription: boolean;
  description: string;
}

const PREFIX = "supernote.numerisk.draft.";
const LAST_KEY = "supernote.numerisk.last";

function read<T>(key: string): Partial<T> | null {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    return typeof raw === "object" && raw !== null ? (raw as Partial<T>) : null;
  } catch {
    return null;
  }
}

/** Jamais le responsable : repris sur un mail sans rapport, il donnerait le ticket à la mauvaise personne. */
type Last = Pick<TicketDraft, "epicId" | "epicKey" | "parentId" | "priority">;

export function blankDraft(): TicketDraft {
  const last = read<Last>(LAST_KEY);
  return {
    title: "",
    epicId: last?.epicId ?? "",
    epicKey: last?.epicKey ?? "",
    parentId: last?.parentId ?? "",
    assigneeId: "",
    priority: last?.priority ?? "NORMALE",
    dueDate: "",
    withDescription: false,
    description: "",
  };
}

export function rememberChoices(d: TicketDraft) {
  if (sessionStatus() !== "connected") return;
  const last: Last = { epicId: d.epicId, epicKey: d.epicKey, parentId: d.parentId, priority: d.priority };
  try {
    store(LAST_KEY, last);
  } catch {
    /* stockage plein : le prochain formulaire s'ouvrira vide */
  }
}

export function loadDraft(id: string): TicketDraft | null {
  const raw = read<TicketDraft>(PREFIX + id);
  return raw ? { ...blankDraft(), ...raw } : null;
}

/** Lève si le stockage est plein : un envoi ne part pas sans son brouillon. */
export function saveDraft(id: string, draft: TicketDraft | null) {
  if (draft) store(PREFIX + id, draft);
  else localStorage.removeItem(PREFIX + id);
}

export const loadText = (id: string) => localStorage.getItem(`${PREFIX}text.${id}`) ?? "";
export function saveText(id: string, text: string) {
  if (!text) return localStorage.removeItem(`${PREFIX}text.${id}`);
  try {
    localStorage.setItem(`${PREFIX}text.${id}`, text);
  } catch {
    /* stockage plein : le texte reste à l'écran, et l'envoi le dira */
  }
}
