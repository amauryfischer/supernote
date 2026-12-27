import type { Priority } from "./api";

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
  /** Envoi parti sans réponse : à vérifier chez Numérisk avant tout nouvel envoi. */
  sent?: { at: number; title: string; epicKey: string };
  /** Ticket créé ; il reste à le lier ou à envoyer sa description. */
  createdKey?: string;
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

type Last = Pick<TicketDraft, "epicId" | "epicKey" | "parentId" | "assigneeId" | "priority">;

export function blankDraft(): TicketDraft {
  const last = read<Last>(LAST_KEY);
  return {
    title: "",
    epicId: last?.epicId ?? "",
    epicKey: last?.epicKey ?? "",
    parentId: last?.parentId ?? "",
    assigneeId: last?.assigneeId ?? "",
    priority: last?.priority ?? "NORMALE",
    dueDate: "",
    withDescription: false,
    description: "",
  };
}

export function rememberChoices(d: TicketDraft) {
  const last: Last = { epicId: d.epicId, epicKey: d.epicKey, parentId: d.parentId, assigneeId: d.assigneeId, priority: d.priority };
  localStorage.setItem(LAST_KEY, JSON.stringify(last));
}

export function loadDraft(id: string): TicketDraft | null {
  const raw = read<TicketDraft>(PREFIX + id);
  return raw ? { ...blankDraft(), ...raw } : null;
}

export function saveDraft(id: string, draft: TicketDraft | null) {
  if (draft) localStorage.setItem(PREFIX + id, JSON.stringify(draft));
  else localStorage.removeItem(PREFIX + id);
}

export const loadText = (id: string) => localStorage.getItem(`${PREFIX}text.${id}`) ?? "";
export function saveText(id: string, text: string) {
  if (text) localStorage.setItem(`${PREFIX}text.${id}`, text);
  else localStorage.removeItem(`${PREFIX}text.${id}`);
}
