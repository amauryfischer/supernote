import { trpcVanillaClient } from "@/lib/trpc/client";

/** Doit rester égal à `COOLING_MARK_TYPE_ID` du seed worker (non importable côté client). */
export const COOLING_MARK_TYPE_ID = "cooling_mark";
export const COOLING_MARKS_EVENT = "supernote:cooling-marks";

/** Référence → date (epoch ms). Vide si le coffre ne répond pas : rien ne paraît rallumé, rien ne casse. */
export async function loadCoolingMarks(): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  try {
    const res = await trpcVanillaClient.entities.list.query({ typeId: COOLING_MARK_TYPE_ID, limit: 10_000 });
    for (const e of res.items) {
      const f = (e.fields ?? {}) as Record<string, unknown>;
      const ref = f["cm_ref"];
      const at = f["cm_at"];
      if (typeof ref === "string" && typeof at === "number") out.set(ref, at);
    }
  } catch {
    return new Map();
  }
  return out;
}

export async function setCoolingMarks(entries: ReadonlyArray<{ ref: string; at: number }>): Promise<void> {
  if (entries.length === 0) return;
  await trpcVanillaClient.mail.setCoolingMarks.mutate({ marks: [...entries] });
  window.dispatchEvent(new CustomEvent(COOLING_MARKS_EVENT));
}

export function setCoolingMark(ref: string, at: number): Promise<void> {
  return setCoolingMarks([{ ref, at }]);
}
