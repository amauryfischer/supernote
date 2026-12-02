import type { CalEventRow } from "@supernote/ipc";
import type { ThreadListItem } from "@/lib/gmail";
import { AUTO_LABEL_PREFIX } from "@/lib/mail-autolabel";
import { eventFit, labelPerson, meetingWhen } from "@/lib/mail-agenda";
import { EMAIL_LIKE } from "@/lib/mail-overlay";
import { SUBJECT_PREFIX } from "@/lib/mail-tour";

const DAY = 86_400_000;

/** Part minimale des fils d'un label encore en boîte pour qu'il soit une pile (filtre Gmail ≈ 2 %, pile ≥ 19 %). */
export const PILE_INBOX_RATIO = 0.1;
export const PILE_HORIZON_MS = 14 * DAY;
/** Une réunion finie garde sa pile éveillée le temps de la dépiler. */
const AFTERMATH_MS = 12 * 3_600_000;

export type PileKind = "person" | "meeting" | "weekend" | "free";

export interface PileWake {
  at: number;
  endAt: number;
  title: string;
}

export interface Pile {
  labelId: string;
  name: string;
  kind: PileKind;
  /** Du plus ancien au plus récent : c'est l'ordre du dépilage. */
  items: ThreadListItem[];
  oldestDays: number;
  wake: PileWake | null;
}

/**
 * Labels de la boîte qui sont des piles : posés à la main pour ranger. Un label de filtre Gmail
 * (contact@…, Factures) n'a qu'une poignée de ses fils en boîte ; total inconnu = pas une pile,
 * le fil reste à trier plutôt que de disparaître.
 */
export function detectPiles(
  items: readonly ThreadListItem[],
  labelNames: ReadonlyMap<string, string>,
  totals: ReadonlyMap<string, number>,
  excludedIds: readonly (string | null)[] = [],
): Set<string> {
  const inBox = new Map<string, number>();
  for (const it of items) for (const id of it.labelIds) if (labelNames.has(id)) inBox.set(id, (inBox.get(id) ?? 0) + 1);
  const out = new Set<string>();
  for (const [id, n] of inBox) {
    const name = labelNames.get(id)!.trim();
    // Un sujet à plusieurs fils vit dans « On attend » : en faire une pile le cacherait.
    if (excludedIds.includes(id) || EMAIL_LIKE.test(name) || name.startsWith(AUTO_LABEL_PREFIX) || name.startsWith(SUBJECT_PREFIX)) continue;
    const total = totals.get(id);
    if (total !== undefined && n / Math.max(total, n) >= PILE_INBOX_RATIO) out.add(id);
  }
  return out;
}

/** Rangé dans une pile et rien de neuf : une réponse non lue revient dans « À trier » jusqu'à sa lecture. */
export const inPileAndRead = (it: ThreadListItem, pileIds: ReadonlySet<string>): boolean =>
  !it.labelIds.includes("UNREAD") && it.labelIds.some((id) => pileIds.has(id));

const isWeekendLabel = (name: string) => /week-?end/i.test(name);

/** Vendredi 18 h → dimanche minuit, la fenêtre en cours ou la prochaine. */
function weekendWake(now: number): PileWake {
  const d = new Date(now);
  d.setHours(18, 0, 0, 0);
  const day = d.getDay();
  // Samedi ou dimanche : la fenêtre a commencé vendredi.
  d.setDate(d.getDate() + (day === 6 ? -1 : day === 0 ? -2 : (5 - day + 7) % 7));
  const end = new Date(d);
  end.setDate(end.getDate() + 2);
  end.setHours(23, 59, 59, 999);
  return { at: d.getTime(), endAt: end.getTime(), title: "Week-end" };
}

function eventWake(name: string, events: readonly CalEventRow[], now: number, selfEmails: readonly string[]): PileWake | null {
  const upcoming = events.filter(
    (e) => !e.allDay && e.status !== "cancelled" && e.endAt > now - AFTERMATH_MS && e.startAt - now <= PILE_HORIZON_MS,
  );
  let group: CalEventRow | null = null;
  let one: CalEventRow | null = null;
  for (const e of upcoming) {
    const fit = eventFit(name, e, selfEmails);
    if (fit === "one" && (!one || e.startAt < one.startAt)) one = e;
    if (fit === "group" && (!group || e.startAt < group.startAt)) group = e;
  }
  // Le tête-à-tête d'abord : une réunion à plusieurs n'est qu'un repli.
  const ev = one ?? group;
  return ev ? { at: ev.startAt, endAt: ev.endAt, title: ev.summary } : null;
}

export function buildPiles(
  items: readonly ThreadListItem[],
  labelNames: ReadonlyMap<string, string>,
  pileIds: ReadonlySet<string>,
  events: readonly CalEventRow[],
  now: number,
  selfEmails: readonly string[],
): Pile[] {
  const piles: Pile[] = [];
  for (const labelId of pileIds) {
    const name = labelNames.get(labelId);
    if (!name) continue;
    const mine = items.filter((it) => it.labelIds.includes(labelId)).sort((a, b) => a.date.localeCompare(b.date));
    if (mine.length === 0) continue;
    const weekend = isWeekendLabel(name);
    const wake = weekend ? weekendWake(now) : eventWake(name, events, now, selfEmails);
    const kind: PileKind = weekend ? "weekend" : labelPerson(name) ? "person" : wake ? "meeting" : "free";
    const oldest = new Date(mine[0]!.date).getTime();
    piles.push({
      labelId,
      name,
      kind,
      items: mine,
      oldestDays: Number.isFinite(oldest) ? Math.max(0, Math.floor((now - oldest) / DAY)) : 0,
      wake,
    });
  }
  // Réveil le plus proche d'abord ; puis les personnes sans rendez-vous (le seul signal de pile qui dort) ; puis le libre, par taille.
  const rank = (p: Pile) => (p.wake ? 0 : p.kind === "person" ? 1 : 2);
  return piles.sort(
    (a, b) => rank(a) - rank(b) || (a.wake && b.wake ? a.wake.at - b.wake.at : 0) || b.items.length - a.items.length,
  );
}

/** Réveil aujourd'hui (même déjà fini depuis peu), ou fenêtre de week-end ouverte. */
export function isAwakeNow(p: Pile, now: number): boolean {
  if (!p.wake) return false;
  const endOfDay = new Date(now).setHours(23, 59, 59, 999);
  return p.wake.at <= endOfDay && p.wake.endAt > now - AFTERMATH_MS;
}

export function wakeText(p: Pile, now: number): string {
  if (!p.wake) return p.kind === "person" ? "aucun rendez-vous" : "quand tu veux";
  if (p.kind === "weekend") return p.wake.at <= now ? "ce week-end" : "vendredi 18 h";
  return `${p.wake.title} · ${meetingWhen(p.wake.at, now, p.wake.endAt)}`;
}
