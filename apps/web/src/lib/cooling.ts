/**
 * cooling — ce qu'on ne touche plus refroidit : chaud, tiède à 7 j, froid à 14 j.
 * Le feu de camp présente ce qui est devenu froid depuis le précédent. Tout est PUR (`now` injecté).
 */

const DAY = 86_400_000;

export const WARM_MS = 7 * DAY;
export const COLD_MS = 14 * DAY;
/** Sans feu de camp passé, la première fenêtre couvre une semaine. */
const FIRST_WINDOW_MS = 7 * DAY;

export type CoolStage = "hot" | "warm" | "cold";
export type CoolKind = "mail" | "todo" | "note";

export interface CoolItem {
  kind: CoolKind;
  id: string;
  title: string;
  subtitle: string;
  touchedAt: number;
  ashed: boolean;
}

export function coolStage(touchedAt: number, now: number): CoolStage {
  const age = now - touchedAt;
  if (!(age >= WARM_MS)) return "hot";
  return age < COLD_MS ? "warm" : "cold";
}

export function coldSince(touchedAt: number): number {
  return touchedAt + COLD_MS;
}

export function inCampfireWindow(touchedAt: number, lastCampfireAt: number | null, now: number): boolean {
  const since = coldSince(touchedAt);
  const from = lastCampfireAt ?? now - FIRST_WINDOW_MS;
  return since > from && since <= now;
}

/** Prochain lundi 9 h (heure locale), strictement après `now`. */
export function nextCampfireAt(now: number): number {
  const d = new Date(now);
  d.setHours(9, 0, 0, 0);
  d.setDate(d.getDate() + ((8 - d.getDay()) % 7));
  if (d.getTime() <= now) d.setDate(d.getDate() + 7);
  return d.getTime();
}

export const markRef = {
  rekindle: (k: CoolKind, id: string) => `${k}:${id}`,
  ash: (k: CoolKind, id: string) => `ash:${k}:${id}`,
  campfire: "campfire",
} as const;

export function touchedAtOf(base: number, kind: CoolKind, id: string, marks: ReadonlyMap<string, number>): number {
  return Math.max(Number.isFinite(base) ? base : 0, marks.get(markRef.rekindle(kind, id)) ?? 0);
}

/** « 18 j » : depuis la dernière activité, le même âge que /mail affiche. */
export function idleDays(touchedAt: number, now: number): number {
  return Math.max(0, Math.floor((now - touchedAt) / DAY));
}

export function dueLabel(iso: string | null): string {
  return iso
    ? `Échéance ${new Date(`${iso.slice(0, 10)}T12:00`).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}`
    : "Sans échéance";
}

/** « 12 j » : depuis quand l'élément est froid. */
export function coldForDays(touchedAt: number, now: number): number {
  return Math.max(0, Math.floor((now - coldSince(touchedAt)) / DAY));
}

const D = DAY;
const N = Date.UTC(2026, 11, 2, 12);
console.assert(coolStage(N - 3 * D, N) === "hot" && coolStage(N - 8 * D, N) === "warm" && coolStage(N - 15 * D, N) === "cold");
console.assert(inCampfireWindow(N - 15 * D, N - 7 * D, N) && !inCampfireWindow(N - 30 * D, N - 7 * D, N) && !inCampfireWindow(N - 8 * D, null, N));
console.assert(touchedAtOf(1, "mail", "t", new Map([["mail:t", 5]])) === 5 && new Date(nextCampfireAt(N)).getDay() === 1);
console.assert(nextCampfireAt(N) > N && nextCampfireAt(N) - N <= 7 * D && coldForDays(N - 16 * D, N) === 2);
console.assert(idleDays(N - 18 * D, N) === 18 && dueLabel(null) === "Sans échéance");
