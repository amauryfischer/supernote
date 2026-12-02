import type { CalEventRow } from "@supernote/ipc";
import type { EmailAddress, ThreadListItem } from "@/lib/gmail";

const tokens = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

// « voir avec paul », « todo melvin », « retour hadrien » : le sujet attend une personne, pas une réunion nommée.
const PERSON_LABEL = /^(?:a )?(?:voir avec|todo|retour)\s+(.+)$/;

/** Mots de la personne qu'attend un label « voir avec X », sinon null. */
export function labelPerson(labelName: string): string[] | null {
  // « Todo/1 Faire » : la matrice Eisenhower, pas une personne.
  if (/^todo\//i.test(labelName.trim())) return null;
  return PERSON_LABEL.exec(tokens(labelName).join(" "))?.[1]?.split(" ") ?? null;
}

/** Au-delà, la personne est seulement présente dans la foule : ce n'est pas un moment pour ses sujets. */
const MAX_GROUP = 8;

/**
 * Lien d'un label avec un événement : « one » = son créneau (tête-à-tête, ou titre qui la nomme, ou
 * réunion nommée comme le label), « group » = la personne est dans une réunion de 8 au plus.
 * Jamais deviné par l'IA. `selfEmails` écarte mes adresses et boîtes partagées des participants.
 */
export function eventFit(labelName: string, ev: CalEventRow, selfEmails: readonly string[] = []): "one" | "group" | null {
  const title = new Set(tokens(ev.summary));
  const person = labelPerson(labelName);
  if (person) {
    if (person.every((t) => title.has(t))) return "one";
    const self = new Set(selfEmails.map((e) => e.toLowerCase()));
    const others = ev.attendees.filter((a) => !a.self && !self.has(a.email.toLowerCase()));
    // L'agenda n'a souvent que l'adresse : « logan » doit reconnaître logangaillard1@….
    const present = others.some((a) => {
      const words = tokens(`${a.name} ${a.email.split("@")[0]}`);
      return person.every((t) => words.some((w) => w === t || (t.length >= 4 && w.startsWith(t))));
    });
    if (!present) return null;
    return others.length === 1 ? "one" : others.length <= MAX_GROUP ? "group" : null;
  }
  const label = tokens(labelName);
  // Un label d'un seul mot court (« dev ») accrocherait trop de titres.
  return label.join("").length >= 4 && label.every((t) => title.has(t)) ? "one" : null;
}

/** « aujourd'hui 14:00 », « demain 09:30 », « jeu. 14:00 », « ven. 11 10:30 ». */
export function meetingWhen(startAt: number, now: number, endAt?: number): string {
  const day = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
  const diff = Math.round((day(startAt) - day(now)) / 86_400_000);
  const time = new Date(startAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  if (endAt !== undefined && endAt <= now) return "terminée";
  if (startAt <= now) return "en cours";
  if (diff === 0) return `aujourd'hui ${time}`;
  if (diff === 1) return `demain ${time}`;
  // Au-delà d'une semaine, le jour seul serait ambigu (« ven. » de cette semaine ou de la suivante ?).
  const date = new Date(startAt).toLocaleDateString("fr-FR", diff < 7 ? { weekday: "short" } : { weekday: "short", day: "numeric" });
  return `${date} ${time}`;
}

const SEE_WITH = /^(?:a )?voir avec\s+(.+)$/;

export interface PersonTopics {
  labelId: string;
  labelName: string;
  items: ThreadListItem[];
}

/**
 * Sujets « voir avec X » en attente quand X participe au fil ouvert : X est reconnu par les mots
 * du label dans son nom ou le début de son adresse, comme pour les tête-à-tête de l'agenda.
 */
export function topicsWithPeople(
  people: readonly EmailAddress[],
  items: readonly ThreadListItem[],
  labelNames: ReadonlyMap<string, string>,
  openThreadId: string,
): PersonTopics[] {
  const who = people.map((p) => new Set(tokens(`${p.name} ${p.email.split("@")[0] ?? ""}`)));
  const out: PersonTopics[] = [];
  for (const [labelId, labelName] of labelNames) {
    const person = SEE_WITH.exec(tokens(labelName).join(" "))?.[1]?.split(" ");
    if (!person || !who.some((w) => person.every((t) => w.has(t)))) continue;
    const list = items.filter((it) => it.id !== openThreadId && it.labelIds.includes(labelId));
    if (list.length > 0) out.push({ labelId, labelName, items: list });
  }
  return out;
}
