import { coldForDays, coolStage, touchedAtOf } from "@/lib/cooling";
import { INBOX_FOLDER } from "@/lib/ai/inboxSort";
import { useCoolingMarks } from "./useCoolingMarks";

export interface NoteCool {
  stage: "warm" | "cold";
  days: number;
}

/** Seules les captures de `Inbox` refroidissent : un wiki relu sans être modifié ne doit pas finir en cendres. */
export function useInboxNoteCool(note: { id: string; folderPath: string; updatedAt?: string }): NoteCool | null {
  const marks = useCoolingMarks();
  if (note.folderPath !== INBOX_FOLDER || !note.updatedAt) return null;
  const now = Date.now();
  const touched = touchedAtOf(Date.parse(note.updatedAt), "note", note.id, marks);
  const stage = coolStage(touched, now);
  return stage === "hot" ? null : { stage, days: coldForDays(touched, now) };
}

export function coolTitle(cool: NoteCool): string {
  return cool.days > 0 ? `Froide depuis ${cool.days} j` : "Froide";
}
