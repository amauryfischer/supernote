import { baseSubject } from "@/lib/mail-annotations";
import type { Person, TicketItem } from "./api";

const KEY = /(?<![\w-])([A-Z][A-Z0-9]{0,9}-\d{1,5}-\d{1,5})(?![\w-])/g;
const NOT_KEYS = /^(ISO|UTF|RFC|CVE|A\d)-/;

/** Clés de ticket citées dans un texte (« DG-68-12 », adresse Numérisk…), sans doublon. */
export function ticketKeys(text: string): string[] {
  return [...new Set([...text.matchAll(KEY)].map((m) => m[1]!))].filter((k) => !NOT_KEYS.test(k));
}

export const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

/** Tous les mots tapés sont dans le texte, sans tenir compte des accents. */
export function matches(text: string, query: string): boolean {
  const hay = fold(text);
  return fold(query).split(/\s+/).every((w) => hay.includes(w));
}

/**
 * « Logan > script fiche scénario » : la personne et le reste du titre, si le prénom
 * ne désigne qu'une seule personne. Sinon le titre reste entier.
 */
export function readTitle(subject: string, people: readonly Person[]): { title: string; assigneeId: string } {
  const title = baseSubject(subject).replace(/\s+/g, " ").trim();
  const m = /^([\p{L}][\p{L}' -]{0,40}?)\s*(?:>|→|:)\s*(\S.*)$/u.exec(title);
  if (m) {
    const name = fold(m[1]!);
    const found = people.filter((p) => fold(p.name) === name || fold(p.name).split(/\s+/)[0] === name);
    if (found.length === 1) return { title: m[2]!.charAt(0).toUpperCase() + m[2]!.slice(1), assigneeId: found[0]!.id };
  }
  return { title, assigneeId: "" };
}

const COMMON = new Set(
  "bonjour merci cordialement votre notre cette toute entre avant apre depui encore aussi comme faire avoir leur autre point suite concernant client commune mairie ticket projet version message madame monsieur bonne journee".split(" "),
);
const terms = (text: string) =>
  new Set(fold(text).split(/[^a-z0-9]+/).map((w) => w.replace(/[sx]$/, "")).filter((w) => w.length > 4 && !COMMON.has(w)));

/** Ticket ouvert du projet qui partage le plus de mots avec le mail ; un seul mot commun ne prouve rien. */
export function likelyTicket(tickets: readonly TicketItem[], text: string, ignore: string): TicketItem | null {
  const all = terms(text);
  const own = terms(ignore);
  const rank = (t: TicketItem) => {
    const shared = [...terms(t.title)].filter((w) => all.has(w) && !own.has(w)).length;
    return shared > 1 ? shared + (t.category === "EN_COURS" ? 0.5 : 0) : 0;
  };
  const best = tickets
    .filter((t) => !t.story && t.category && t.category !== "TERMINE")
    .map((t) => ({ t, score: rank(t) }))
    .sort((a, b) => b.score - a.score)[0];
  return best?.score ? best.t : null;
}

/** Un « @Prénom » dans une description envoie un mail à la personne : retiré du texte repris d'un mail. */
export const withoutMentions = (text: string) => text.replace(/(^|[^\p{L}\p{N}])@(?=\p{L})/gu, "$1");

if (import.meta.env.DEV) {
  const p = [{ id: "1", name: "Léa Un" }, { id: "2", name: "Tom Deux" }, { id: "3", name: "Tom Trois" }];
  console.assert(readTitle("Re: lea > script fiche", p).assigneeId === "1" && readTitle("lea > script", p).title === "Script");
  console.assert(readTitle("Tom > script", p).title === "Tom > script" && readTitle("Point : budget", p).title === "Point : budget");
  const t = (key: string, title: string, category = "A_FAIRE") => ({ key, title, category, story: false }) as TicketItem;
  const open = [t("A-1-1", "Export PDF du tableau"), t("A-1-2", "Annuaire de crise"), t("A-1-3", "Exercice sur table", "TERMINE")];
  console.assert(likelyTicket(open, "Annuaires de crise à jour", "")?.key === "A-1-2" && likelyTicket(open, "Exercice sur table, le tableau", "") === null);
  console.assert(ticketKeys("voir DG-68-12, https://x.fr/epics/RD-1?ticket=RD-1-2 et ISO-8859-1").join() === "DG-68-12,RD-1-2");
}
