import type { EmailAddress } from "@/lib/gmail";

/** Ce que la ligne d'un fil montre et que son seul dernier message ne dit pas. */
export interface ThreadDigest {
  /** Date du dernier message résumé : un onglet d'avant avance le fil sans toucher au condensé. */
  at: number;
  /** Date d'arrivée chez Gmail, qui range sa liste ; celle de l'en-tête suit l'horloge de l'expéditeur. */
  order?: number;
  count: number;
  /** Dans l'ordre de leur premier message ; `fresh` : un message non lu vient d'elle. */
  people: Array<EmailAddress & { fresh?: true }>;
  /** Premier message de la dernière série du même côté : l'attente part de là, pas de la dernière relance. */
  turnAt: number;
  /** Quand tous les messages sont de moi : à qui d'autre ils sont allés. Absent, c'est une note à moi. */
  to?: string[];
  file?: true;
}

export interface DigestMessage {
  from: EmailAddress;
  /** Texte qui contient les adresses des destinataires, en-têtes ou JSON. */
  to: string;
  at: number;
  order?: number;
  mine: boolean;
  unread: boolean;
  file: boolean;
}

// Un fil de liste de diffusion peut en compter des dizaines, et le condensé voyage dans le salon.
const MAX_PEOPLE = 12;
const ADDRESS = /[^\s<>,;:"\\]+@[^\s<>,;:"\\]+/g;

/** ⚠️ Même texte JSON que `digestOf` de `mail-mirror-backend.mjs`, sinon serveur et appareils se republient l'un l'autre. */
export function digestOf(messages: readonly DigestMessage[]): ThreadDigest | undefined {
  const last = messages.at(-1);
  if (!last) return undefined;
  const people = new Map<string, ThreadDigest["people"][number]>();
  for (const m of messages) {
    const key = m.from.email.toLowerCase();
    const known = people.get(key);
    if (!known && people.size >= MAX_PEOPLE) continue;
    const fresh = m.unread || known?.fresh;
    people.set(key, { name: known?.name || m.from.name, email: m.from.email, ...(fresh ? { fresh: true as const } : {}) });
  }
  const turn = messages[messages.findLastIndex((m) => m.mine !== last.mine) + 1]!;
  const to = new Set(messages.every((m) => m.mine) ? messages.flatMap((m) => m.to.toLowerCase().match(ADDRESS) ?? []) : []);
  for (const email of people.keys()) to.delete(email);
  return {
    at: last.at,
    ...(last.order ? { order: last.order } : {}),
    count: messages.length,
    people: [...people.values()],
    turnAt: turn.at,
    ...(to.size > 0 ? { to: [...to].slice(0, MAX_PEOPLE) } : {}),
    ...(messages.some((m) => m.file) ? { file: true as const } : {}),
  };
}

export function parseDigest(raw: unknown, at: number): ThreadDigest | undefined {
  if (typeof raw !== "string" || !raw) return undefined;
  try {
    const d = JSON.parse(raw) as ThreadDigest;
    return d.at === at && d.count > 0 && Array.isArray(d.people) ? d : undefined;
  } catch {
    return undefined;
  }
}
