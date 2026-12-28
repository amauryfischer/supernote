import { useQuery, type QueryClient } from "@tanstack/react-query";
import { isAutomatedAddress, isWebmailDomain } from "@/lib/contact-from-email";
import { draftsKnown, isDraft, type EmailAddress, type EmailMessage, type EmailThread } from "@/lib/gmail";
import { isSelfAddress } from "@/lib/mail-awaiting";
import { arr, call, num, obj, read, str, type Raw } from "./api";
import { finishSend, sendLock, sendOnce } from "./once";
import { ROOT, useCached } from "./queries";
import { CACHE_PREFIX, NumeriskError, useNumerisk } from "./session";

/** Clients de Numérisk (communes et intercommunalités) et leur fil « Échanges ». */

export interface ClientRef {
  id: string;
  nom: string;
}

export interface FoundClient extends ClientRef {
  type: string;
  /** Ce qui l'a fait trouver : `nom`, `email` ou `domaine`. */
  raison: string;
}

export interface Quote {
  numero: string;
  objet: string;
  statut: string;
  montantHt: number;
  date: string;
}

export interface ClientSheet extends ClientRef {
  phase: string;
  licence: string;
  referents: string[];
  secondaires: string[];
  /** Clés des projets de ses prestations en cours. */
  projets: string[];
  devis: Quote[];
  contacts: { nom: string; fonction: string; email: string; telephone: string }[];
}

export interface Exchange {
  id: string;
  at: string;
  kind: string;
  author: string;
  body: string;
  snippet: string;
  messageId: string;
}

export const EXTRACT_MAX = 2000;
export const NOTE_MAX = 2000;
/** Autant que l'outil en rend d'un coup. */
const EXCHANGES = 50;

const DENIED = "Ton compte Numérisk n'a pas accès aux clients ni à leurs Échanges.";

/** L'outil dit un refus de droits en toutes lettres, pas par un code. */
async function clear<T>(answer: Promise<T>): Promise<T> {
  try {
    return await answer;
  } catch (err) {
    if (err instanceof NumeriskError && (err.kind === "forbidden" || /non autorisé/i.test(err.message))) throw new NumeriskError("forbidden", DENIED);
    throw err;
  }
}

const ask = (tool: string, args: Raw) => clear(read(tool, args)).then(obj);

const parseFound = (raw: Raw): { total: number; clients: FoundClient[] } => ({
  total: num(raw["total"]),
  clients: arr(raw["clients"]).map((c) => ({ id: str(c["id"]), nom: str(c["nom"]), type: str(c["type"]), raison: str(c["raison"]) })),
});

function parseExchange(raw: Raw): Exchange {
  const meta = obj(raw["meta"]);
  return {
    id: str(raw["id"]),
    at: str(raw["occurred_at"]),
    kind: str(raw["kind"]),
    author: str(raw["author_name"]),
    body: str(raw["body"]),
    snippet: str(meta["snippet"]),
    messageId: bareId(str(meta["message_id"])),
  };
}

const names = (v: unknown) => arr(v).map((r) => str(r["nom"])).filter(Boolean);

async function fetchClient(id: string): Promise<ClientSheet> {
  const raw = await ask("client", { id });
  if (!raw["id"]) throw new NumeriskError("server");
  return {
    id: str(raw["id"]),
    nom: str(raw["nom"]),
    phase: str(raw["phase"]),
    licence: str(raw["licence"]),
    referents: names(raw["referents"]),
    secondaires: names(raw["referents_secondaires"]),
    projets: [...new Set(arr(raw["prestations"]).map((p) => str(p["projet"])).filter(Boolean))],
    devis: arr(raw["devis"]).map((d) => ({
      numero: str(d["numero"]),
      objet: str(d["objet"]),
      statut: str(d["statut"]),
      montantHt: num(d["montant_ht"]),
      date: str(d["date"]),
    })),
    contacts: arr(raw["contacts"]).map((c) => ({ nom: str(c["nom"]), fonction: str(c["fonction"]), email: str(c["email"]).toLowerCase(), telephone: str(c["telephone"]) })),
  };
}

async function fetchExchanges(id: string, kind?: "note" | "email"): Promise<{ total: number; items: Exchange[] }> {
  const raw = await ask("echanges_client", { id, per: EXCHANGES, ...(kind ? { kind } : {}) });
  return { total: num(raw["total"]), items: arr(raw["items"]).map(parseExchange) };
}

const domainOf = (email: string) => email.slice(email.lastIndexOf("@") + 1).toLowerCase();

/** Ici seulement : `alerte@` d'une mairie peut écrire en personne, et reste « À toi » dans la boîte. */
const BROADCAST = /^(news|alertes?|infolettre)[._+@-]/i;

/** Une adresse personnelle ou de diffusion ne part jamais d'elle-même chez Numérisk : à la personne de choisir le client. */
export const mayAsk = (email: string): boolean => !isWebmailDomain(domainOf(email)) && !isAutomatedAddress(email) && !BROADCAST.test(email);

/** À moi, ou à un collègue du même domaine. */
export function isInternal(email: string, self: readonly string[]): boolean {
  const domain = domainOf(email);
  return isSelfAddress(email, self) || (!isWebmailDomain(domain) && self.some((s) => domainOf(s) === domain));
}

/** La personne d'en face : dernier expéditeur extérieur, sinon dernier destinataire extérieur. */
export function correspondentOf(thread: EmailThread, self: readonly string[]): EmailAddress | null {
  const known = draftsKnown(thread);
  const recent = thread.messages.filter((m) => !known || !isDraft(m)).reverse();
  return (
    [...recent.map((m) => m.from), ...recent.flatMap((m) => [...m.to, ...(m.cc ?? [])])].find((p) => p.email.includes("@") && !isInternal(p.email, self)) ?? null
  );
}

// ── Lectures ───────────────────────────────────────────────────────────────

/** Clients possibles d'une adresse. Seule l'adresse part chez Numérisk. */
export const useClientsOfAddress = (email: string | null, load: boolean) =>
  useCached<FoundClient[]>(`adresse.${email ?? ""}`, async () => parseFound(await ask("chercher_client", { emails: [email!] })).clients, {
    enabled: email !== null && mayAsk(email),
    load,
    staleTime: 6 * 3_600_000,
  });

export const useClientSheet = (id: string | null, load: boolean) =>
  useCached<ClientSheet>(`client.${id ?? ""}`, () => fetchClient(id!), { enabled: Boolean(id), load, staleTime: 10 * 60_000 });

/** En mémoire seulement : cinquante échanges par client rempliraient le stockage du navigateur. */
export function useExchanges(id: string | null, load: boolean) {
  const { enabled, status } = useNumerisk();
  return useQuery({
    queryKey: [ROOT, "echanges", id],
    queryFn: () => fetchExchanges(id!),
    enabled: enabled && status === "connected" && Boolean(id) && load,
    staleTime: 2 * 60_000,
    gcTime: 3_600_000,
    networkMode: "always",
  });
}

export function useClientSearch(q: string) {
  const { enabled, status } = useNumerisk();
  return useQuery({
    queryKey: [ROOT, "clients", q.toLowerCase()],
    queryFn: async () => parseFound(await ask("chercher_client", { q: q.slice(0, 80) })),
    enabled: enabled && status === "connected" && q.length >= 2,
    placeholderData: (previous) => previous,
    staleTime: 10 * 60_000,
    networkMode: "always",
  });
}

export const isDenied = (err: unknown): boolean => err instanceof NumeriskError && err.kind === "forbidden";

/** Accès retiré : ce qui a été lu avant ne reste pas sur l'appareil. */
export function forgetClients(client: QueryClient) {
  client.removeQueries({ type: "inactive", predicate: ({ queryKey: [root, kind] }) => root === ROOT && ["client", "clients", "adresse", "echanges"].includes(String(kind)) });
  for (const k of Object.keys(localStorage)) if (/^(client|adresse)\./.test(k.slice(CACHE_PREFIX.length)) && k.startsWith(CACHE_PREFIX)) localStorage.removeItem(k);
}

export const refreshExchanges = (client: QueryClient, id: string) => client.invalidateQueries({ queryKey: [ROOT, "echanges", id] });

// ── Écritures ──────────────────────────────────────────────────────────────

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

export const noteSlot = (clientId: string) => `note.${clientId}`;

export const notesSaying = async (clientId: string, text: string): Promise<string[]> =>
  (await fetchExchanges(clientId, "note")).items.filter((n) => squash(n.body) === squash(text)).map((n) => n.id);

/** Une note, une seule fois ; `since` = dernier envoi réussi, ou ouverture du champ. Rend les copies qui n'ont pas suivi. */
export function sendNote(clientId: string, text: string, since: number): Promise<string[]> {
  const slot = noteSlot(clientId);
  return sendLock(slot, async () => {
    let missed: string[] = [];
    await sendOnce({
      slot,
      text,
      since,
      list: () => notesSaying(clientId, text),
      send: async () => {
        const raw = obj(await clear(call("ajouter_note_client", { id: clientId, body: text })));
        missed = [["sellsy", "Sellsy"], ["coda", "Coda"]].filter(([k]) => raw[k!] === "failed").map(([, label]) => label!);
        return str(obj(raw["entry"])["id"]) || "ajoutée";
      },
    });
    finishSend(slot);
    return missed;
  });
}

/** Forme de comparaison de Numérisk : sans chevrons, sans casse. */
export const bareId = (messageId: string) => messageId.trim().replace(/^<|>$/g, "").toLowerCase();

export const pourSlot = (clientId: string, message: EmailMessage) => `verser.${clientId}.${message.id}`;

/** Longueur et coupe comptées comme Numérisk : un emoji vaut un, et ne se coupe pas en deux. */
export const sizeOf = (s: string): number => [...s].length;
export const cut = (s: string, max: number): string => (s.length <= max ? s : [...s].slice(0, max).join(""));

/** Ce que Numérisk exige d'un mail, dit avant l'envoi plutôt que par un refus. */
export function whyNotPour(message: EmailMessage): string {
  if (!/^(<[^\s<>]+>|[^\s<>]+)$/.test(message.messageId?.trim() ?? "")) return "Ce message n'a pas d'identifiant : Numérisk ne pourrait pas éviter les doublons.";
  const at = Date.parse(message.date);
  if (!at) return "Ce message n'a pas de date lisible, et Numérisk en demande une.";
  if (at < new Date().setFullYear(new Date().getFullYear() - 10)) return "Numérisk ne prend pas les mails de plus de dix ans.";
  return "";
}

/** Ce qui part chez Numérisk avec le texte : l'aperçu affiche ces valeurs, et rien d'autre ne part. */
export const pourHead = (message: EmailMessage, self: readonly string[]) => ({
  message_id: message.messageId?.trim() ?? "",
  sens: isInternal(message.from.email, self) ? "envoye" : "recu",
  date: message.date,
  objet: cut(message.subject, 500),
  expediteur_email: message.from.email,
  expediteur_nom: cut(message.from.name, 200),
});

/** Verse un message dans les Échanges, une seule fois. Rend vrai s'il y était déjà. */
export function pourMail(clientId: string, slot: string, head: ReturnType<typeof pourHead>, extract: string, since: number): Promise<boolean> {
  return sendLock(slot, async () => {
    let already = false;
    await sendOnce({
      slot,
      text: head.message_id,
      scope: clientId,
      since,
      list: async () => (await fetchExchanges(clientId, "email")).items.filter((e) => e.messageId === bareId(head.message_id)).map((e) => e.id),
      send: async () => {
        const raw = obj(await clear(call("verser_mail", { id: clientId, ...head, extrait: extract })));
        if (raw["statut"] === "supprime") throw new NumeriskError("refused", "Ce mail a été retiré des Échanges : Numérisk ne le remet pas.");
        already = raw["statut"] === "deja_present";
        return str(obj(raw["entry"])["id"]) || "versé";
      },
    });
    finishSend(slot);
    return already;
  });
}

if (import.meta.env.DEV) {
  const m = (from: string, to: string) => ({ from: { name: "", email: from }, to: [{ name: "", email: to }] }) as EmailMessage;
  const fil = (...messages: EmailMessage[]) => ({ messages }) as EmailThread;
  const self = ["moi@societe.fr"];
  console.assert(correspondentOf(fil(m("a@x.fr", self[0]!), m(self[0]!, "b@y.fr")), self)?.email === "a@x.fr");
  console.assert(correspondentOf(fil(m(self[0]!, "b@y.fr")), self)?.email === "b@y.fr" && correspondentOf(fil(m("col@societe.fr", self[0]!)), self) === null);
  const draft = (from: string, to: string, ...others: string[]) => ({ ...m(from, to), labelIds: ["DRAFT", ...others] });
  const old = fil(draft("a@x.fr", self[0]!, "INBOX"), draft(self[0]!, "a@x.fr", "INBOX"));
  console.assert(!draftsKnown(old) && correspondentOf(old, self)?.email === "a@x.fr" && !draftsKnown(fil(draft(self[0]!, "b@y.fr", "SENT"), draft(self[0]!, "b@y.fr", "SENT"))));
  console.assert(draftsKnown(fil(draft(self[0]!, "b@y.fr"), draft(self[0]!, "b@y.fr"))));
  console.assert(["a@orange.fr", "no.reply@x.fr", "ne_pas_repondre@x.fr", "noreponse@x.fr", "news@x.fr", "alerte@x.fr"].every((e) => !mayAsk(e)) && mayAsk("mairie@x.fr") && mayAsk("newton@x.fr"));
  console.assert(cut("a😀b", 2) === "a😀" && sizeOf("a😀b") === 3);
  console.assert(!isInternal("a@gmail.com", ["moi@gmail.com"]) && bareId(" <Ab@C> ") === "ab@c");
}
