/**
 * Client Gmail API — lecture (P1). Décalque `google-drive.ts` : OAuth GIS
 * client-side, token en mémoire (caché par scope, voir requestAccessToken),
 * fetch REST direct (CORS) sur gmail.googleapis.com. Réutilise le Client ID
 * Google configuré dans Settings → Google Drive.
 *
 * Scope `gmail.readonly` = scope RESTRICTED Google → en mode "testing" le
 * consentement affiche un bandeau "app non vérifiée" et le token expire après
 * 7 jours (re-login). On demande ce scope par consentement INCRÉMENTAL (token
 * client séparé de Drive) pour ne pas forcer les utilisateurs Drive-only.
 */

import { requestAccessToken, hasValidToken } from "./google-drive";
import {
  GOOGLE_AUTH_EVENT,
  GoogleApiError,
  GoogleAuthError,
  failedScopesOf,
  googleReconnectRequired,
  googleRequest,
  isTransientGoogleError,
  markScopeRecovered,
  noteGoogleApiFailure,
  noteGoogleCalls,
} from "./google-api";
import { digestOf, type ThreadDigest } from "./mail-digest";
import { gmailUnits, spendGmail, type GmailPriority } from "./gmail-budget";

export {
  GoogleApiError as GmailApiError,
  GoogleAuthError as GmailAuthError,
  isTransientGoogleError as isTransientGmailError,
};

export const GMAIL_READONLY_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
const GMAIL_API_BASE = "https://gmail.googleapis.com/gmail/v1/users/me";

export const GMAIL_AUTH_EVENT = GOOGLE_AUTH_EVENT;

export function gmailReconnectRequired(): boolean {
  return googleReconnectRequired("gmail");
}

async function gmailRequest(
  clientId: string,
  scope: string,
  path: string,
  init: { method?: string; body?: string; json?: boolean } = {},
  label = "Gmail API",
  priority: GmailPriority = "user",
): Promise<Response> {
  await spendGmail(gmailUnits(path, init.method), priority);
  return googleRequest(clientId, scope, `${GMAIL_API_BASE}${path}`, init, label);
}

/**
 * Reconnexion déclenchée par un geste (clic) : redemande d'un coup les scopes
 * refusés, ce qui débloque tous les appels en attente.
 */
export async function reconnectGmail(clientId: string): Promise<void> {
  const scopes = new Set([GMAIL_READONLY_SCOPE, ...failedScopesOf("gmail")]);
  await requestAccessToken(clientId, { scope: [...scopes].join(" "), prompt: "" });
  for (const s of scopes) if (hasValidToken(clientId, s)) markScopeRecovered(s);
}

/**
 * True si un token readonly frais est déjà en cache — sans jamais déclencher
 * d'acquisition (donc jamais de popup GIS). À utiliser pour gater tout appel
 * Gmail issu d'un contexte NON interactif (poll, visibilitychange) : GIS ouvre
 * une popup dès que le cache mémoire est froid, il n'y a pas de refresh token
 * côté client.
 */
export function hasGmailToken(clientId: string): boolean {
  return hasValidToken(clientId, GMAIL_READONLY_SCOPE);
}

async function gmailFetch<T>(clientId: string, path: string, priority: GmailPriority = "user"): Promise<T> {
  const res = await gmailRequest(clientId, GMAIL_READONLY_SCOPE, path, {}, undefined, priority);
  return (await res.json()) as T;
}

/** Lance explicitement le consentement Gmail (bouton "Connecter"). */
export async function connectGmail(clientId: string): Promise<void> {
  await requestAccessToken(clientId, { scope: GMAIL_READONLY_SCOPE, prompt: "consent" });
  for (const s of failedScopesOf("gmail")) markScopeRecovered(s);
}

/** Adresse du compte connecté (affichage settings). */
export async function getGmailProfile(clientId: string): Promise<string> {
  const json = await gmailFetch<{ emailAddress?: string }>(clientId, "/profile");
  return json.emailAddress ?? "";
}

/**
 * Nombre de fils NON LUS en boîte de réception, pour le compteur discret de la
 * nav latérale (« Mail »).
 *
 * Source choisie : `labels.get` sur le label système `INBOX` → champ
 * `threadsUnread` (un seul appel REST léger, valeur déjà agrégée par Gmail). On
 * privilégie `threadsUnread` plutôt que `messagesUnread` car toute l'UI Mail
 * raisonne en FILS (la liste, le triage, le marquage-lu agissent au thread). Le
 * scope `gmail.readonly` déjà demandé suffit (pas de nouveau consentement). On
 * borne à `>= 0` par prudence (un payload partiel renvoie 0 = pas de badge).
 */
export async function getInboxUnreadCount(clientId: string): Promise<number> {
  return (await getInboxCounts(clientId)).threadsUnread;
}

/** Fils en boîte de réception côté Gmail : total et non lus (même appel `labels.get`). */
export async function getInboxCounts(
  clientId: string,
): Promise<{ threadsTotal: number; threadsUnread: number }> {
  const json = await gmailFetch<{ threadsTotal?: number; threadsUnread?: number; messagesUnread?: number }>(
    clientId,
    "/labels/INBOX",
  );
  const count = (n: number | undefined) => (n !== undefined && Number.isFinite(n) && n > 0 ? n : 0);
  return {
    threadsTotal: count(json.threadsTotal),
    threadsUnread: count(json.threadsUnread ?? json.messagesUnread),
  };
}

// ─── Types & parseurs purs (P1) ───────────────────────────────────────────────

export interface EmailAddress {
  name: string;
  email: string;
}

/**
 * Pièce jointe d'un message (part avec `filename` non vide ET `body.attachmentId`).
 * `data` n'est PAS inclus : on télécharge le contenu à la demande via
 * `fetchAttachment(clientId, messageId, attachmentId)` (les parts `format=full`
 * ne renvoient que les métadonnées, pas les octets des grosses pièces jointes).
 */
export interface EmailAttachment {
  filename: string;
  mimeType: string;
  size: number;
  attachmentId: string;
  /** Id du message porteur (nécessaire pour l'appel `messages/{id}/attachments/...`). */
  messageId: string;
  /** Image embarquée dans le corps (`Content-ID`) : logo de signature, capture collée… */
  inline?: boolean;
  /** `Content-ID` sans chevrons : le corps HTML y fait référence par `cid:`. */
  contentId?: string;
}

export interface EmailMessage {
  id: string;
  threadId: string;
  subject: string;
  from: EmailAddress;
  to: EmailAddress[];
  /** Absent : message mirrorré avant que les copies soient gardées (cf. `ccKnown`). */
  cc?: EmailAddress[];
  date: string; // ISO, "" si non parsable
  snippet: string;
  bodyText: string; // text/plain (toujours présent : chemin texte/citation/signature)
  /**
   * Corps text/html du 1ᵉʳ part HTML, décodé (base64url + quoted-printable +
   * normalisation), NON sanitizé (sanitization déléguée à la VUE via DOMPurify,
   * jamais stocké/rendu tel quel). Absent si le message n'a pas de part HTML
   * (chemin texte conservé). Voir `findHtml`.
   */
  bodyHtml?: string;
  webLink: string;
  /** Pièces jointes (métadonnées seules ; contenu téléchargé à la demande). */
  attachments: EmailAttachment[];
  /** Message-ID RFC822 (sert d'In-Reply-To/References pour une réponse threadée). */
  messageId?: string;
  references?: string;
  /** Labels de ce message ; dans un miroir d'avant qu'il les garde, ceux de tout le fil (cf. `draftsKnown`). */
  labelIds?: string[];
}

export interface GmailRawMessage {
  id: string;
  threadId: string;
  snippet?: string;
  labelIds?: string[];
  internalDate?: string;
  payload?: GmailPart;
}

interface GmailPart {
  mimeType?: string;
  filename?: string;
  headers?: Array<{ name: string; value: string }>;
  body?: { data?: string; size?: number; attachmentId?: string };
  parts?: GmailPart[];
}

/** Décode le base64url Gmail (- _ , pas de padding) en chaîne UTF-8. */
export function decodeBody(data: string): string {
  if (!data) return "";
  const b64 = data.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder("utf-8").decode(bytes);
}

/**
 * Décode un corps quoted-printable (RFC 2045) en chaîne UTF-8.
 *
 * Certaines parts text/plain remontent encore encodées en quoted-printable
 * (selon le client émetteur) une fois le base64url Gmail décodé : `=20`=espace,
 * `=C3=A9`=« é », et le « soft line break » (`=` en toute fin de ligne) qui doit
 * être supprimé avec le saut de ligne. Sans ce décodage, les espaces et accents
 * apparaissent mal parsés (« =20 », « =C3=A9 », lignes recollées à `=`).
 *
 * On décode octet par octet pour reconstituer l'UTF-8 multi-octets, puis on
 * applique TextDecoder. Les `=XX` invalides sont laissés tels quels (robuste).
 * Pur.
 */
export function decodeQuotedPrintable(text: string): string {
  if (!text) return "";
  // Soft line breaks : "=" suivi d'un CRLF/LF en fin de ligne → suppression.
  const unfolded = text.replace(/=\r?\n/g, "");
  const out: number[] = [];
  const encoder = new TextEncoder();
  for (let i = 0; i < unfolded.length; i++) {
    const ch = unfolded[i]!;
    if (ch === "=" && i + 2 < unfolded.length) {
      const hex = unfolded.slice(i + 1, i + 3);
      if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
        out.push(parseInt(hex, 16));
        i += 2;
        continue;
      }
    }
    // Caractère littéral : ASCII → octet brut ; non-ASCII résiduel → UTF-8.
    // (Le QP n'émet que de l'ASCII ; on reste robuste si du non-ASCII traîne.)
    const code = ch.charCodeAt(0);
    if (code < 0x80) {
      out.push(code);
    } else {
      for (const b of encoder.encode(ch)) out.push(b);
    }
  }
  return new TextDecoder("utf-8").decode(Uint8Array.from(out));
}

/**
 * Détecte une chaîne (déjà base64-décodée) qui est en réalité encore encodée en
 * quoted-printable : présence de soft line breaks ou de séquences `=XX`
 * hexadécimales. Heuristique conservatrice — pas de `=` isolé déclencheur.
 */
function looksQuotedPrintable(text: string): boolean {
  return /=\r?\n/.test(text) || /=[0-9A-Fa-f]{2}/.test(text);
}

/**
 * Normalise les espaces d'un corps texte pour un affichage correct :
 *  - NBSP (U+00A0) et NBSP étroit (U+202F) → espace normal ;
 *  - espaces/tabs en fin de ligne supprimés ;
 *  - CRLF → LF.
 * Conserve les retours à la ligne (pas de réécriture du flux). Pur.
 */
export function normalizeWhitespace(text: string): string {
  if (!text) return "";
  return text
    .replace(/\r\n/g, "\n")
    .replace(/[  ]/g, " ")
    .replace(/[ \t]+$/gm, "");
}

/** Parse "Nom <email>" ou "email" en {name,email}. */
export function parseAddress(raw: string): EmailAddress {
  const s = raw.trim();
  if (!s) return { name: "", email: "" };
  const m = s.match(/^(.*?)\s*<([^>]+)>$/);
  if (m) return { name: m[1]!.trim().replace(/^"|"$/g, ""), email: m[2]!.trim() };
  return { name: s, email: s };
}

/**
 * Parse un en-tête To/Cc. Limite connue : split naïf sur "," → une virgule dans
 * un nom affiché entre guillemets ("Nom, Prénom" <a@b>) casse la liste. Rare,
 * et n'affecte que l'affichage / les suggestions de destinataires.
 */
export function parseAddressList(raw: string): EmailAddress[] {
  return raw.split(",").map(parseAddress).filter((a) => a.email.includes("@"));
}

/** Catégorie d'un message dans l'affichage chat (couleur + alignement). */
export type BubbleKind = "mine" | "internal" | "external";

/** Domaine (minuscule) d'une adresse, "" si pas de "@" exploitable. */
function emailDomain(email: string): string {
  const s = (email ?? "").trim().toLowerCase();
  const at = s.lastIndexOf("@");
  return at >= 0 && at < s.length - 1 ? s.slice(at + 1) : "";
}

/**
 * Classe un expéditeur vis-à-vis du compte connecté, pour l'affichage chat :
 *  - "mine"     : expéditeur === compte connecté (priorité absolue).
 *  - "internal" : même domaine que le compte connecté (collègue interne).
 *  - "external" : le reste (ou `selfEmail` absent / sans domaine).
 * Insensible à la casse. Pur, testable. Le domaine « interne » est dérivé du
 * compte connecté — aucun domaine codé en dur.
 */
export function classifyBubble(fromEmail: string, selfEmail: string | undefined): BubbleKind {
  const from = (fromEmail ?? "").trim().toLowerCase();
  const self = (selfEmail ?? "").trim().toLowerCase();
  if (self && from === self) return "mine";
  const selfDomain = emailDomain(self);
  if (selfDomain && emailDomain(from) === selfDomain) return "internal";
  return "external";
}

function header(part: GmailPart | undefined, name: string): string {
  const h = part?.headers?.find((x) => x.name.toLowerCase() === name.toLowerCase());
  return h?.value ?? "";
}

/**
 * Décode le corps d'une part : base64url Gmail, puis quoted-printable si le
 * Content-Transfer-Encoding l'impose (ou détection heuristique), puis
 * normalisation des espaces (NBSP, fins de ligne). Centralise la chaîne de
 * décodage pour que TOUTES les parts text/plain remontées soient propres.
 */
function decodePartText(part: GmailPart): string {
  let text = decodeBody(part.body!.data!);
  const cte = header(part, "Content-Transfer-Encoding").toLowerCase();
  if (cte === "quoted-printable" || (cte === "" && looksQuotedPrintable(text))) {
    text = decodeQuotedPrintable(text);
  }
  return normalizeWhitespace(text);
}

/** Trouve récursivement le premier corps text/plain dans l'arbre des parts. */
function findPlainText(part: GmailPart | undefined): string {
  if (!part) return "";
  if (part.mimeType === "text/plain" && part.body?.data) return decodePartText(part);
  for (const sub of part.parts ?? []) {
    const found = findPlainText(sub);
    if (found) return found;
  }
  // Fallback : payload mono-part text/plain (ou sans mimeType explicite). On
  // NE décode PAS un mono-part binaire (image/pdf/octet-stream) — sinon on
  // renverrait du charabia comme corps.
  if (!part.parts && part.body?.data && (!part.mimeType || part.mimeType === "text/plain")) {
    return decodePartText(part);
  }
  return "";
}

/**
 * Trouve récursivement le premier corps text/html dans l'arbre des parts, décodé
 * (base64url → quoted-printable si requis → normalisation des espaces), exactement
 * comme `findPlainText` mais ciblant `text/html`. Renvoie `undefined` si aucune
 * part HTML — le chemin texte reste le défaut.
 *
 * NB : le contenu N'EST PAS sanitizé ici (pur, pas de DOM côté worker/lib). La
 * sanitization (DOMPurify) se fait à l'affichage. On ne descend jamais dans un
 * mono-part binaire (image/pdf) — on ne renverrait que du HTML si la part est
 * explicitement `text/html`.
 */
function findHtml(part: GmailPart | undefined): string | undefined {
  if (!part) return undefined;
  if (part.mimeType === "text/html" && part.body?.data) return decodePartText(part);
  for (const sub of part.parts ?? []) {
    const found = findHtml(sub);
    if (found) return found;
  }
  return undefined;
}

/**
 * Collecte récursivement les pièces jointes d'un arbre de parts : toute part
 * dotée d'un `body.attachmentId`, hors corps texte ou HTML sans nom de fichier. On ne descend
 * jamais dans le contenu : `data` n'est pas exposé (téléchargé à la demande).
 * Pur, testable.
 */
function collectAttachments(part: GmailPart | undefined, messageId: string): EmailAttachment[] {
  if (!part) return [];
  const out: EmailAttachment[] = [];
  const mime = part.mimeType ?? "";
  // Une image collée ou un mail joint arrivent souvent sans nom : les taire les perdrait au transfert.
  const filename =
    (part.filename ?? "").trim() ||
    (/^text\/(plain|html)$/.test(mime) ? "" : mime === "message/rfc822" ? "message.eml" : `piece-jointe.${mime.split("/")[1] || "bin"}`);
  const attachmentId = part.body?.attachmentId;
  if (filename && attachmentId) {
    const contentId = header(part, "Content-ID").trim().replace(/^<|>$/g, "");
    out.push({
      filename,
      mimeType: part.mimeType ?? "application/octet-stream",
      size: part.body?.size ?? 0,
      attachmentId,
      messageId,
      ...(contentId ? { contentId } : {}),
      ...(mime.startsWith("image/") && contentId ? { inline: true } : {}),
    });
  }
  for (const sub of part.parts ?? []) {
    out.push(...collectAttachments(sub, messageId));
  }
  return out;
}

function toIsoDate(raw: string): string {
  if (!raw) return "";
  const t = Date.parse(raw);
  return Number.isNaN(t) ? "" : new Date(t).toISOString();
}

/** Gmail échappe `snippet` en HTML (`l&#39;EAD`) ; textarea (RCDATA) décode sans interpréter `<…>`, donc une double passe ne mange pas `<bob@x.com>`. */
export function decodeSnippet(s: string): string {
  if (!s.includes("&") || typeof document === "undefined") return s;
  const ta = document.createElement("textarea");
  ta.innerHTML = s;
  return ta.value;
}

export function parseGmailMessage(raw: GmailRawMessage): EmailMessage {
  const p = raw.payload;
  const bodyHtml = findHtml(p);
  const msg: EmailMessage = {
    id: raw.id,
    threadId: raw.threadId,
    subject: header(p, "Subject"),
    from: parseAddress(header(p, "From")),
    to: parseAddressList(header(p, "To")),
    cc: parseAddressList(header(p, "Cc")),
    date: toIsoDate(header(p, "Date")),
    snippet: decodeSnippet(raw.snippet ?? ""),
    bodyText: findPlainText(p),
    webLink: `https://mail.google.com/mail/u/0/#all/${raw.id}`,
    attachments: collectAttachments(p, raw.id),
    messageId: header(p, "Message-ID") || header(p, "Message-Id"),
    references: header(p, "References"),
    ...(raw.labelIds ? { labelIds: raw.labelIds } : {}),
  };
  // Propriété optionnelle : on ne l'attache que si une part HTML existe (les
  // consommateurs testent `bodyHtml` en présence → chemin HTML, sinon texte).
  if (bodyHtml) msg.bodyHtml = bodyHtml;
  return msg;
}

// ─── Thread search & read (P1) ────────────────────────────────────────────────

export interface ThreadSummary {
  id: string;
  snippet: string;
  historyId?: string;
}

export interface EmailThread {
  id: string;
  messages: EmailMessage[];
  /** Union dédupliquée des labelIds de tous les messages du thread. */
  labelIds: string[];
}

/**
 * Les copies de tous les messages sont-elles connues ? Sinon la liste « à tous »
 * est incomplète : le fil vient d'un miroir écrit avant que `cc` y soit gardé.
 */
export function ccKnown(thread: EmailThread): boolean {
  return thread.messages.every((m) => m.cc !== undefined);
}

export const isDraft = (m: EmailMessage): boolean => m.labelIds?.includes("DRAFT") ?? false;

/**
 * Faux quand le miroir, écrit avant de garder les labels de chaque message, les dit tous brouillons. Un vrai fil de
 * brouillons n'a qu'un auteur et rien d'envoyé.
 */
export const draftsKnown = ({ messages }: EmailThread): boolean =>
  !messages.every(isDraft) || (!messages.some((m) => m.labelIds?.includes("SENT")) && new Set(messages.map((m) => m.from.email.toLowerCase())).size < 2);

/** Union dédupliquée des labelIds d'un ensemble de messages (pur, testable). */
export function unionLabelIds(messages: Array<{ labelIds?: string[] }>): string[] {
  return [...new Set(messages.flatMap((m) => m.labelIds ?? []))];
}

/** Une page de résultats `threads.list` : les items + le curseur page suivante. */
export interface ThreadsPage {
  items: ThreadSummary[];
  /** Curseur opaque à repasser en `pageToken` ; absent = plus de page. */
  nextPageToken?: string;
}

/**
 * Recherche paginée de threads via la syntaxe Gmail (`q`). Renvoie la page +
 * `nextPageToken` (curseur opaque Gmail). `pageToken` charge une page suivante.
 * Base de `searchThreads` (qui n'expose que les items, rétro-compatible).
 */
export async function searchThreadsPage(
  clientId: string,
  query: string,
  opts: { maxResults?: number; pageToken?: string; labelIds?: string[]; priority?: GmailPriority } = {},
): Promise<ThreadsPage> {
  const maxResults = opts.maxResults ?? 20;
  const token = opts.pageToken ? `&pageToken=${encodeURIComponent(opts.pageToken)}` : "";
  // Par id : la syntaxe `label:<nom>` dépend d'une normalisation du nom que Gmail ne documente pas.
  const labels = (opts.labelIds ?? []).map((id) => `&labelIds=${encodeURIComponent(id)}`).join("");
  // `threads.list` écarte Spam et Corbeille par défaut, même quand la requête les vise.
  const hidden = /(?:^|\s)in:(?:spam|trash|anywhere)\b/i.test(query) ? "&includeSpamTrash=true" : "";
  const qs = `?q=${encodeURIComponent(query)}&maxResults=${maxResults}${token}${labels}${hidden}`;
  const json = await gmailFetch<{
    threads?: Array<{ id: string; snippet?: string; historyId?: string }>;
    nextPageToken?: string;
  }>(clientId, `/threads${qs}`, opts.priority);
  return {
    items: (json.threads ?? []).map((t) => ({ id: t.id, snippet: decodeSnippet(t.snippet ?? ""), historyId: t.historyId })),
    nextPageToken: json.nextPageToken,
  };
}

/**
 * Recherche de threads via la syntaxe Gmail (`q`) : `from:`, `is:unread`,
 * `subject:`, `after:`, etc. `maxResults` borne la page (défaut 20). Variante
 * historique (items uniquement) : pour paginer, voir `searchThreadsPage`.
 */
export async function searchThreads(
  clientId: string,
  query: string,
  maxResults = 20,
): Promise<ThreadSummary[]> {
  const page = await searchThreadsPage(clientId, query, { maxResults });
  return page.items;
}

/** Lit un thread complet (format=full) et parse chaque message. */
export async function getThread(
  clientId: string,
  threadId: string,
  priority: GmailPriority = "user",
): Promise<EmailThread> {
  const json = await gmailFetch<{ id: string; messages?: GmailRawMessage[] }>(
    clientId,
    `/threads/${encodeURIComponent(threadId)}?format=full`,
    priority,
  );
  const rawMsgs = json.messages ?? [];
  return {
    id: json.id,
    messages: rawMsgs.map((m) => parseGmailMessage(m)),
    labelIds: unionLabelIds(rawMsgs),
  };
}

/** Fil entier à la corbeille ou en spam : un seul message encore en place suffit à dire non. */
export async function isThreadDiscarded(clientId: string, threadId: string): Promise<boolean> {
  const { messages = [] } = await gmailFetch<{ messages?: GmailRawMessage[] }>(
    clientId,
    `/threads/${encodeURIComponent(threadId)}?format=minimal`,
    "sync",
  );
  return messages.length > 0 && messages.every((m) => m.labelIds?.some((l) => l === "TRASH" || l === "SPAM"));
}

/**
 * Version batch de `getThread` (format=full, par lots) : utilisée pour le
 * préchargement du corps de plusieurs fils (`prefetchThreadBodies`) sans un
 * fetch par fil. Comme `getThreadSummaries`, les fils disparus (404) sont
 * reportés dans `missing` plutôt que de faire échouer tout le lot.
 */
export async function getThreadsFull(
  clientId: string,
  threadIds: string[],
  priority: GmailPriority = "user",
): Promise<{ items: EmailThread[]; missing: string[] }> {
  const missing: string[] = [];
  const batch = await gmailBatch<{ id: string; messages?: GmailRawMessage[] }>(
    clientId,
    threadIds.map((id) => ({ id, path: `/threads/${encodeURIComponent(id)}?format=full` })),
    priority,
  );
  const items: EmailThread[] = [];
  for (const id of threadIds) {
    const res = batch.get(id);
    if (res === undefined) continue;
    if (res instanceof GoogleApiError) {
      if (res.status === 404) {
        missing.push(id);
        continue;
      }
      throw res;
    }
    const rawMsgs = res.messages ?? [];
    items.push({ id, messages: rawMsgs.map((m) => parseGmailMessage(m)), labelIds: unionLabelIds(rawMsgs) });
  }
  return { items, missing };
}

/** Profil complet : adresse + historyId courant (curseur de départ du sync). */
export interface GmailProfile {
  emailAddress: string;
  historyId: string;
}

/** Profil Gmail avec historyId (point de départ d'un sync incrémental). */
export async function getGmailProfileFull(clientId: string, priority: GmailPriority = "user"): Promise<GmailProfile> {
  const json = await gmailFetch<{ emailAddress?: string; historyId?: string }>(clientId, "/profile", priority);
  return { emailAddress: json.emailAddress ?? "", historyId: json.historyId ?? "" };
}

/** Résultat d'un appel `history.list` (delta de la boîte depuis un historyId). */
export interface GmailHistoryResult {
  /** false → l'historyId de départ est trop ancien (404 Gmail) : refaire un full sync. */
  ok: boolean;
  /** Nouveau historyId courant (curseur à persister) si `ok`. */
  historyId?: string;
  /** Thread ids touchés (ajout / suppression de message / changement de label). */
  changedThreadIds: string[];
  /** Fils dont un message touché est encore dans l'INBOX en fin d'historique. */
  inboxThreadIds?: string[];
  /** Fils dont tous les messages touchés ont quitté l'INBOX. ⚠️ Un message plus ancien du fil peut y être resté. */
  leftInboxThreadIds?: string[];
  /** Dernier enregistrement d'historique par fil, comparable au `historyId` d'un fil. */
  threadHistoryIds?: Record<string, string>;
}

interface HistoryMessage {
  id?: string;
  threadId?: string;
  labelIds?: string[];
}

interface HistoryRecord {
  id?: string;
  messages?: HistoryMessage[];
  messagesAdded?: Array<{ message?: HistoryMessage }>;
  messagesDeleted?: Array<{ message?: HistoryMessage }>;
  labelsAdded?: Array<{ message?: HistoryMessage; labelIds?: string[] }>;
  labelsRemoved?: Array<{ message?: HistoryMessage; labelIds?: string[] }>;
}

/**
 * Liste les changements de la boîte depuis `startHistoryId` (sync incrémental).
 * Pagine l'intégralité de l'historique et renvoie l'union des threads touchés.
 * Sur 404 (historyId expiré, > ~1 semaine), renvoie `ok: false` pour signaler
 * au moteur de reconciliation de retomber sur un full sync.
 */
export async function listHistory(
  clientId: string,
  startHistoryId: string,
  priority: GmailPriority = "user",
): Promise<GmailHistoryResult> {
  const changed = new Set<string>();
  // Fil → message → présence dans l'INBOX, rejouée dans l'ordre : lire un fil pour
  // apprendre qu'il est archivé coûte 40 unités, l'historique le dit déjà.
  const inInbox = new Map<string, Map<string, boolean>>();
  const setInbox = (m: HistoryMessage | undefined, present: boolean): void => {
    if (!m?.threadId) return;
    let messages = inInbox.get(m.threadId);
    if (!messages) inInbox.set(m.threadId, (messages = new Map()));
    messages.set(m.id ?? "", present);
  };
  const threadHistoryIds: Record<string, string> = {};
  let latest = startHistoryId;
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({ startHistoryId, maxResults: "500" });
    if (pageToken) params.set("pageToken", pageToken);
    let res: Response;
    try {
      res = await gmailRequest(clientId, GMAIL_READONLY_SCOPE, `/history?${params.toString()}`, {}, undefined, priority);
    } catch (err) {
      if (err instanceof GoogleApiError && err.status === 404) return { ok: false, changedThreadIds: [] };
      throw err;
    }
    const json = (await res.json()) as { history?: HistoryRecord[]; historyId?: string; nextPageToken?: string };
    for (const h of json.history ?? []) {
      const touched = [
        ...(h.messages ?? []),
        ...[h.messagesAdded, h.messagesDeleted, h.labelsAdded, h.labelsRemoved].flatMap((l) =>
          (l ?? []).map((x) => x.message ?? {}),
        ),
      ];
      for (const m of touched) {
        if (!m.threadId) continue;
        changed.add(m.threadId);
        if (h.id) threadHistoryIds[m.threadId] = h.id;
      }
      for (const { message } of h.messagesAdded ?? []) {
        if (message?.labelIds) setInbox(message, message.labelIds.includes("INBOX"));
      }
      for (const [changes, present] of [[h.labelsAdded, true], [h.labelsRemoved, false]] as const) {
        for (const { message, labelIds } of changes ?? []) {
          if (labelIds?.includes("INBOX")) setInbox(message, present);
          else if (message?.labelIds) setInbox(message, message.labelIds.includes("INBOX"));
        }
      }
      for (const { message } of h.messagesDeleted ?? []) setInbox(message, false);
    }
    if (json.historyId) latest = json.historyId;
    pageToken = json.nextPageToken;
  } while (pageToken);
  const inboxThreadIds: string[] = [];
  const leftInboxThreadIds: string[] = [];
  for (const [id, messages] of inInbox) {
    ([...messages.values()].includes(true) ? inboxThreadIds : leftInboxThreadIds).push(id);
  }
  return {
    ok: true,
    historyId: latest,
    changedThreadIds: [...changed],
    inboxThreadIds,
    leftInboxThreadIds,
    threadHistoryIds,
  };
}

/**
 * Plafond de requêtes Gmail concurrentes lors de l'enrichissement d'une page
 * (un `format=metadata` par thread). Gmail limite les requêtes EN VOL par
 * utilisateur : tout lancer d'un coup (`Promise.all` sur 50 items) renvoie un
 * 429 « Too many concurrent requests for user » (RESOURCE_EXHAUSTED). Sert de
 * repli (pool borné) quand un lot batch n'est pas exploitable — voir
 * `gmailBatch`.
 */
const GMAIL_METADATA_CONCURRENCY = 6;

/**
 * `map` borné en concurrence : exécute `fn` sur chaque item avec au plus `limit`
 * requêtes en vol, en PRÉSERVANT l'ordre des résultats. Repli de `gmailBatch`
 * quand la réponse batch n'est pas exploitable (ex. mock de test qui ne connaît
 * pas encore `/batch/gmail/v1`).
 */
async function mapPool<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const i = cursor++;
      if (i >= items.length) return;
      results[i] = await fn(items[i]!);
    }
  };
  const n = Math.max(1, Math.min(limit, items.length));
  await Promise.all(Array.from({ length: n }, () => worker()));
  return results;
}

const GMAIL_BATCH_URL = "https://gmail.googleapis.com/batch/gmail/v1";
// Google exécute les sous-requêtes d'un lot en parallèle : au-delà d'une dizaine,
// Gmail renvoie 429 « Too many concurrent requests for user » (vécu en prod).
const GMAIL_BATCH_CHUNK = 10;
// Un seul lot en vol par onglet, espacés : Gmail plafonne aussi les requêtes simultanées.
// Le coût par minute, lui, est tenu par `spendGmail`, avant l'entrée dans la file :
// un lot de confort qui attend son tour n'y bloque pas une recherche.
const GMAIL_BATCH_GAP_MS = 1_000;
let batchQueue: Promise<unknown> = Promise.resolve();

/** Sous-requête d'un lot : GET, ou POST dès qu'un corps JSON (ASCII) est fourni. */
interface GmailBatchItem {
  id: string;
  path: string;
  body?: string;
}

/** Construit le corps `multipart/mixed` d'un lot d'appels Gmail relatifs (`/threads/...`, `/messages/...`). */
function buildGmailBatchBody(boundary: string, items: GmailBatchItem[]): string {
  const root = new URL(GMAIL_API_BASE).pathname;
  return (
    items
      .map(({ id, path, body }) => {
        const head = `--${boundary}\r\nContent-Type: application/http\r\nContent-ID: <${id}>\r\n\r\n`;
        return body === undefined
          ? `${head}GET ${root}${path} HTTP/1.1\r\n\r\n`
          : `${head}POST ${root}${path} HTTP/1.1\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\n\r\n${body}\r\n`;
      })
      .join("") + `--${boundary}--`
  );
}

/**
 * Parse une réponse `multipart/mixed` Gmail batch en sous-réponses par id
 * (Content-ID répond en `response-<id>` côté Google). Renvoie une map vide si
 * le texte n'a pas la forme attendue (ex. un mock JSON plat qui ne connaît pas
 * encore l'endpoint batch) — le mieux que puisse faire l'appelant est le repli.
 */
function parseGmailBatchResponse(text: string, boundary: string): Map<string, { status: number; body: string }> {
  const out = new Map<string, { status: number; body: string }>();
  const marker = `--${boundary}`;
  for (const part of text.split(marker)) {
    const trimmed = part.trim();
    if (!trimmed || trimmed === "--") continue;
    const idMatch = /Content-ID:\s*<?(?:response-)?([^>\r\n]+)>?/i.exec(part);
    const httpMatch = /HTTP\/\d\.\d\s+(\d+)[^\r\n]*\r?\n([\s\S]*)/.exec(part);
    if (!idMatch || !httpMatch) continue;
    const rest = httpMatch[2]!;
    const blank = rest.search(/\r?\n\r?\n/);
    const body = (blank >= 0 ? rest.slice(blank) : "").replace(/^(\r?\n)+/, "").trim();
    out.set(idMatch[1]!.trim(), { status: Number(httpMatch[1]), body });
  }
  return out;
}

async function readGmailBatch(res: Response): Promise<Map<string, { status: number; body: string }>> {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(res.headers.get("content-type") ?? "");
  const boundary = (m?.[1] ?? m?.[2])?.trim();
  return boundary ? parseGmailBatchResponse(await res.text(), boundary) : new Map();
}

/** Un lot envoyé, ou `null` si la réponse n'est pas exploitable comme multipart. */
async function gmailBatchFetchChunk<T>(
  clientId: string,
  chunk: GmailBatchItem[],
  scope: string,
): Promise<Map<string, T | GoogleApiError> | null> {
  const run = batchQueue.then(() => gmailBatchFetchChunkNow<T>(clientId, chunk, scope));
  batchQueue = run.catch(() => undefined).then(() => new Promise((r) => setTimeout(r, GMAIL_BATCH_GAP_MS)));
  return run;
}

async function gmailBatchFetchChunkNow<T>(
  clientId: string,
  chunk: GmailBatchItem[],
  scope: string,
): Promise<Map<string, T | GoogleApiError> | null> {
  const boundary = `batch_${Math.random().toString(36).slice(2)}`;
  noteGoogleCalls("gmail", chunk.length - 1);
  const res = await googleRequest(
    clientId,
    scope,
    GMAIL_BATCH_URL,
    {
      method: "POST",
      body: buildGmailBatchBody(boundary, chunk),
      headers: { "Content-Type": `multipart/mixed; boundary=${boundary}` },
      isUnauthorized: async (r) => [...(await readGmailBatch(r)).values()].some((sub) => sub.status === 401),
    },
    "Gmail batch",
  );
  const parts = await readGmailBatch(res);
  if (parts.size === 0) return null;
  const results = new Map<string, T | GoogleApiError>();
  for (const { id } of chunk) {
    const sub = parts.get(id);
    if (!sub) {
      results.set(id, new GoogleApiError(502, "Gmail batch : sous-réponse manquante"));
      continue;
    }
    if (sub.status >= 200 && sub.status < 300) {
      try {
        results.set(id, sub.body ? (JSON.parse(sub.body) as T) : ({} as T));
      } catch {
        results.set(id, new GoogleApiError(502, "Gmail batch : JSON invalide"));
      }
    } else {
      results.set(id, noteGoogleApiFailure("gmail", sub.status, sub.body, "Gmail batch"));
    }
  }
  return results;
}

/**
 * Regroupe des appels Gmail (threads/messages) en lots `multipart/mixed` (POST
 * `/batch/gmail/v1`, lots de `GMAIL_BATCH_CHUNK`, un lot en vol à la fois) plutôt qu'un fetch par
 * item. Passe par `googleRequest` pour garder le rejeu 401 et la garde quota
 * partagée ; une sous-réponse 403/429 « quota » déclenche la même garde
 * (`noteGoogleApiFailure`). Une sous-réponse en échec n'invalide pas les
 * autres du lot (retour par id, comme `getThreadSummaries` avec `missing`).
 * Repli en pool borné (`mapPool`) si le lot n'est pas exploitable comme
 * multipart.
 */
async function gmailBatch<T>(
  clientId: string,
  items: GmailBatchItem[],
  priority: GmailPriority = "user",
  scope = GMAIL_READONLY_SCOPE,
): Promise<Map<string, T | GoogleApiError>> {
  const results = new Map<string, T | GoogleApiError>();
  for (let i = 0; i < items.length; i += GMAIL_BATCH_CHUNK) {
    const chunk = items.slice(i, i + GMAIL_BATCH_CHUNK);
    await spendGmail(chunk.reduce((sum, { path, body }) => sum + gmailUnits(path, body === undefined ? "GET" : "POST"), 0), priority);
    let parsed: Map<string, T | GoogleApiError> | null;
    try {
      parsed = await gmailBatchFetchChunk<T>(clientId, chunk, scope);
    } catch (err) {
      // Garde quota levée en cours de route : les lots déjà lus restent acquis, le reste échoue par id.
      if (!(err instanceof GoogleApiError)) throw err;
      for (const { id } of items.slice(i)) results.set(id, err);
      break;
    }
    if (parsed) {
      for (const [id, v] of parsed) results.set(id, v);
      continue;
    }
    const fallback = await mapPool(chunk, GMAIL_METADATA_CONCURRENCY, async ({ id, path, body }) => {
      try {
        const init = body === undefined ? {} : { method: "POST", json: true, body };
        const res = await gmailRequest(clientId, scope, path, init, undefined, priority);
        return [id, (await res.json()) as T] as const;
      } catch (err) {
        if (err instanceof GoogleAuthError) throw err;
        // 503 : une coupure réseau est passagère, pas un refus de Gmail.
        return [id, err instanceof GoogleApiError ? err : new GoogleApiError(503, String(err))] as const;
      }
    });
    for (const [id, v] of fallback) results.set(id, v);
  }
  return results;
}

/** Métadonnées d'un thread (Subject/From/Date du message le plus récent) à partir du JSON `format=metadata`. */
function buildThreadListItem(
  threadId: string,
  json: { snippet?: string; historyId?: string; messages?: GmailRawMessage[] },
): ThreadListItem {
  const msgs = json.messages ?? [];
  const last = msgs[msgs.length - 1];
  const parsed = last ? parseGmailMessage(last) : null;
  const labelIds = unionLabelIds(msgs);
  return {
    id: threadId,
    subject: parsed?.subject || "(sans objet)",
    from: parsed?.from ?? { name: "", email: "" },
    date: parsed?.date ?? "",
    snippet: json.snippet != null ? decodeSnippet(json.snippet) : (parsed?.snippet ?? ""),
    labelIds,
    historyId: json.historyId,
    digest: digestOf(
      msgs.map((m) => {
        const p = parseGmailMessage(m);
        return {
          from: p.from,
          to: ["To", "Cc", "Bcc"].map((name) => header(m.payload, name)).join(),
          at: Date.parse(p.date) || 0,
          order: Number(m.internalDate) || 0,
          mine: !!m.labelIds?.includes("SENT"),
          unread: !!m.labelIds?.includes("UNREAD"),
          // ponytail: en `metadata` Gmail tait les noms de fichiers ; le type du message suffit à la ligne, le corps lu tranche ensuite.
          file: m.payload?.mimeType === "multipart/mixed",
        };
      }),
    ),
  };
}

const THREAD_METADATA_QS = "format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Bcc";

/** Métadonnées légères (batch) d'un ensemble de threads — voir `buildThreadListItem`. */
async function getThreadListItemsBatch(
  clientId: string,
  threadIds: string[],
  priority: GmailPriority = "user",
): Promise<Map<string, ThreadListItem | GoogleApiError>> {
  const raw = await gmailBatch<{ snippet?: string; historyId?: string; messages?: GmailRawMessage[] }>(
    clientId,
    threadIds.map((id) => ({ id, path: `/threads/${encodeURIComponent(id)}?${THREAD_METADATA_QS}` })),
    priority,
  );
  const out = new Map<string, ThreadListItem | GoogleApiError>();
  for (const [id, res] of raw) out.set(id, res instanceof GoogleApiError ? res : buildThreadListItem(id, res));
  return out;
}

// Parties et en-têtes seulement : ni corps ni octets de fichier, une galerie de 30 messages reste légère.
const ATTACHMENT_FIELDS = encodeURIComponent("id,threadId,payload(mimeType,filename,headers,body(attachmentId,size),parts(mimeType,filename,headers,body(attachmentId,size),parts(mimeType,filename,headers,body(attachmentId,size),parts(mimeType,filename,headers,body(attachmentId,size)))))");

export interface AttachmentHit extends EmailAttachment {
  threadId: string;
  from: EmailAddress;
  subject: string;
  date: string;
}

/**
 * Pièces jointes (hors images de corps) des messages qui répondent à `query`, du plus récent au
 * plus ancien, sans télécharger les fichiers : 1 `messages.list` + un lot `messages.get` masqué.
 */
export async function listAttachments(
  clientId: string,
  query: string,
  opts: { maxMessages?: number; pageToken?: string; labelIds?: string[] } = {},
): Promise<{ items: AttachmentHit[]; nextPageToken?: string }> {
  const token = opts.pageToken ? `&pageToken=${encodeURIComponent(opts.pageToken)}` : "";
  const labels = (opts.labelIds ?? []).map((id) => `&labelIds=${encodeURIComponent(id)}`).join("");
  const list = await gmailFetch<{ messages?: Array<{ id: string; threadId: string }>; nextPageToken?: string }>(
    clientId,
    `/messages?q=${encodeURIComponent(query)}&maxResults=${opts.maxMessages ?? 30}${token}${labels}`,
  );
  const ids = (list.messages ?? []).map((m) => m.id);
  const raw = await gmailBatch<GmailRawMessage>(
    clientId,
    ids.map((id) => ({ id, path: `/messages/${encodeURIComponent(id)}?format=full&fields=${ATTACHMENT_FIELDS}` })),
  );
  const items: AttachmentHit[] = [];
  for (const id of ids) {
    const res = raw.get(id);
    if (!res || res instanceof GoogleApiError) continue;
    const msg = parseGmailMessage(res);
    for (const a of msg.attachments) {
      if (!a.inline) items.push({ ...a, threadId: msg.threadId, from: msg.from, subject: msg.subject, date: msg.date });
    }
  }
  return { items, nextPageToken: list.nextPageToken };
}

const UNANSWERED_MIN_AGE_MS = 3 * 86_400_000;

/**
 * Fils où le dernier message est de moi, sans réponse depuis 3 à 30 jours.
 * `from` porte le DESTINATAIRE (c'est lui qu'on attend), pas l'expéditeur.
 */
export async function listUnansweredSent(
  clientId: string,
  selfAddresses: string[],
  max = 40,
): Promise<ThreadListItem[]> {
  const self = new Set(selfAddresses.map((a) => a.toLowerCase()));
  const page = await searchThreadsPage(clientId, "in:sent -in:inbox -in:chats older_than:3d newer_than:30d", {
    maxResults: max,
    priority: "idle",
  });
  const raw = await gmailBatch<{ snippet?: string; historyId?: string; messages?: GmailRawMessage[] }>(
    clientId,
    page.items.map(({ id }) => ({
      id,
      path: `/threads/${encodeURIComponent(id)}?${THREAD_METADATA_QS}`,
    })),
    "idle",
  );
  const out: ThreadListItem[] = [];
  for (const { id } of page.items) {
    const res = raw.get(id);
    if (res === undefined || res instanceof GoogleApiError) continue;
    const item = buildThreadListItem(id, res);
    if (!self.has(item.from.email.toLowerCase())) continue;
    // `older_than` filtre au message : un fil relancé hier sortirait quand même.
    if (Date.now() - (Date.parse(item.date) || 0) < UNANSWERED_MIN_AGE_MS) continue;
    const to = res.messages?.at(-1)?.payload?.headers?.find((h) => h.name.toLowerCase() === "to")?.value ?? "";
    const recipient = parseAddressList(to).find((a) => !self.has(a.email.toLowerCase()));
    // Un mail à soi-même n'attend personne.
    if (recipient) out.push({ ...item, from: recipient });
  }
  return out;
}

/**
 * Re-récupère les résumés de threads donnés (par lots batch). Les threads qui
 * renvoient 404 (disparus côté serveur) sont reportés dans `missing` pour que
 * l'appelant les retire du mirror.
 */
export async function getThreadSummaries(
  clientId: string,
  threadIds: string[],
  priority: GmailPriority = "user",
): Promise<{ items: ThreadListItem[]; missing: string[]; failed: GoogleApiError[] }> {
  const missing: string[] = [];
  const failed: GoogleApiError[] = [];
  const batch = await getThreadListItemsBatch(clientId, threadIds, priority);
  const items: ThreadListItem[] = [];
  for (const id of threadIds) {
    const res = batch.get(id);
    if (res === undefined) continue;
    if (res instanceof GoogleApiError) {
      if (res.status === 404) missing.push(id);
      else failed.push(res);
      continue;
    }
    items.push(res);
  }
  return { items, missing, failed };
}

/** Ligne de liste enrichie d'un thread (pour l'affichage façon boîte mail). */
export interface ThreadListItem {
  id: string;
  historyId?: string | null;
  subject: string;
  from: EmailAddress;
  date: string;
  snippet: string;
  labelIds: string[];
  digest?: ThreadDigest;
  aiCategory?: string | null;
  aiCategoryConfidence?: number | null;
  aiCategoryRuns?: number | null;
  aiCategoryAt?: number | null;
  aiSummary?: string | null;
  aiSummaryFp?: string | null;
  aiSummaryAt?: number | null;
}

/** Page enrichie de threads (items affichables) + curseur page suivante. */
export interface ThreadListPage {
  items: ThreadListItem[];
  /** Sous-réponses en échec : la page est partielle. */
  failed: GoogleApiError[];
  /** Curseur opaque à repasser en `pageToken` ; absent = plus de page. */
  nextPageToken?: string;
}

/**
 * Variante paginée de `listThreadSummaries` : recherche + enrichit une page de
 * threads (sujet/expéditeur/date) et renvoie le `nextPageToken`. `pageToken`
 * charge la page suivante. 1 appel `threads.list` + un lot batch `format=metadata`.
 */
export async function listThreadSummariesPage(
  clientId: string,
  query: string,
  opts: {
    maxResults?: number;
    pageToken?: string;
    priority?: GmailPriority;
    /** Fils déjà copiés : repris sans relecture (40 unités) si leur `historyId` n'a pas bougé. */
    known?: ReadonlyMap<string, ThreadListItem>;
  } = {},
): Promise<ThreadListPage> {
  const page = await searchThreadsPage(clientId, query, opts);
  const copyOf = (t: { id: string; historyId?: string }) => {
    const copy = opts.known?.get(t.id);
    return copy && t.historyId && copy.historyId === t.historyId ? copy : undefined;
  };
  const batch = await getThreadListItemsBatch(clientId, page.items.filter((t) => !copyOf(t)).map((t) => t.id), opts.priority);
  const items: ThreadListItem[] = [];
  const failed: GoogleApiError[] = [];
  for (const t of page.items) {
    const res = copyOf(t) ?? batch.get(t.id);
    if (res === undefined) continue;
    if (res instanceof GoogleApiError) failed.push(res);
    else items.push(res);
  }
  if (items.length === 0 && failed[0]) throw failed[0];
  return { items, failed, nextPageToken: page.nextPageToken };
}

/**
 * Recherche + enrichit chaque thread (sujet/expéditeur/date) pour un affichage
 * façon boîte mail. 1 appel `threads.list` + N appels `format=metadata`
 * (parallèles). N borné par `maxResults`. Variante historique (items uniquement) :
 * pour paginer (« Charger plus »), voir `listThreadSummariesPage`.
 */
export async function listThreadSummaries(
  clientId: string,
  query: string,
  maxResults = 20,
): Promise<ThreadListItem[]> {
  const page = await listThreadSummariesPage(clientId, query, { maxResults });
  return page.items;
}

// ─── Labels (P2) ─────────────────────────────────────────────────────────────

export interface GmailLabelColor {
  textColor: string;
  backgroundColor: string;
}

export interface GmailLabel {
  id: string;
  name: string;
  /** Couleur Gmail (palette fixe) si l'utilisateur en a défini une ; sinon absente. */
  color?: GmailLabelColor;
}

/** Labels utilisateur (exclut les labels système Gmail). `color` inclus par labels.list. */
export async function listLabels(clientId: string, priority: GmailPriority = "user"): Promise<GmailLabel[]> {
  const json = await gmailFetch<{
    labels?: Array<{
      id: string;
      name: string;
      type?: string;
      color?: { textColor?: string; backgroundColor?: string };
    }>;
  }>(clientId, "/labels", priority);
  return (json.labels ?? [])
    .filter((l) => l.type === "user")
    .map((l) => {
      const bg = l.color?.backgroundColor;
      return bg
        ? {
            id: l.id,
            name: l.name,
            color: { backgroundColor: bg, textColor: l.color?.textColor ?? "#ffffff" },
          }
        : { id: l.id, name: l.name };
    });
}

/**
 * Résout des labelIds (bruts, incluant les systèmes) en labels utilisateur
 * affichables, en s'appuyant sur la liste des labels utilisateur. Les labels
 * système (INBOX, UNREAD, CATEGORY_*, SENT…) sont naturellement écartés car
 * absents de `userLabels`. Pur, testable. Préserve l'ordre de `userLabels`.
 */
export function resolveUserLabels(labelIds: string[], userLabels: GmailLabel[]): GmailLabel[] {
  const set = new Set(labelIds);
  return userLabels.filter((l) => set.has(l.id));
}

/**
 * Scope `gmail.modify` (RESTRICTED) — requis pour AJOUTER/RETIRER des labels.
 * Demandé en consentement INCRÉMENTAL à la 1ʳᵉ mutation (mode testing : bandeau
 * "app non vérifiée", token 7 j). Token caché séparément (cache per-scope).
 */
export const GMAIL_MODIFY_SCOPE = "https://www.googleapis.com/auth/gmail.modify";

/**
 * Ajoute/retire des labels sur TOUS les messages d'un thread via
 * `threads.modify`. Token scope `modify` (consentement paresseux au 1ᵉʳ appel).
 */
export async function modifyThreadLabels(
  clientId: string,
  threadId: string,
  changes: { addLabelIds?: string[]; removeLabelIds?: string[] },
): Promise<void> {
  await gmailRequest(
    clientId,
    GMAIL_MODIFY_SCOPE,
    `/threads/${encodeURIComponent(threadId)}/modify`,
    {
      method: "POST",
      json: true,
      body: JSON.stringify({
        addLabelIds: changes.addLabelIds ?? [],
        removeLabelIds: changes.removeLabelIds ?? [],
      }),
    },
    "Gmail modify",
  );
}

/**
 * `modifyThreadLabels` sur plusieurs fils en un lot. Rend l'erreur de chaque
 * `id` refusé ; un id absent de la map est passé. Pas deux fois le même fil :
 * Google exécute les sous-requêtes d'un lot en parallèle, leur ordre se perd.
 */
export async function modifyThreadsLabels(
  clientId: string,
  changes: ReadonlyArray<{ id: string; threadId: string; addLabelIds?: string[]; removeLabelIds?: string[] }>,
): Promise<Map<string, GoogleApiError>> {
  const results = await gmailBatch<unknown>(
    clientId,
    changes.map(({ id, threadId, addLabelIds = [], removeLabelIds = [] }) => ({
      id,
      path: `/threads/${encodeURIComponent(threadId)}/modify`,
      body: JSON.stringify({ addLabelIds, removeLabelIds }),
    })),
    "user",
    GMAIL_MODIFY_SCOPE,
  );
  return new Map([...results].flatMap(([id, res]) => (res instanceof GoogleApiError ? [[id, res] as const] : [])));
}

/** Raccourci : ajoute un label à un thread. */
export function addThreadLabel(clientId: string, threadId: string, labelId: string): Promise<void> {
  return modifyThreadLabels(clientId, threadId, { addLabelIds: [labelId] });
}

/** Raccourci : retire un label d'un thread. */
export function removeThreadLabel(clientId: string, threadId: string, labelId: string): Promise<void> {
  return modifyThreadLabels(clientId, threadId, { removeLabelIds: [labelId] });
}

/**
 * Crée un nouveau label utilisateur via `users.labels.create` (POST /labels).
 * Scope `gmail.modify` (couvre la gestion des labels — pas de scope nouveau).
 * `color` optionnelle, doit appartenir à la grille Gmail (`LABEL_HUES`) sinon 400. Gmail
 * renvoie 409 si un label du même `name` existe déjà. Retourne le label créé
 * (id généré par Gmail).
 */
export async function createLabel(
  clientId: string,
  name: string,
  color?: GmailLabelColor,
): Promise<GmailLabel> {
  const res = await gmailRequest(
    clientId,
    GMAIL_MODIFY_SCOPE,
    "/labels",
    {
      method: "POST",
      json: true,
      body: JSON.stringify({
        name,
        labelListVisibility: "labelShow",
        messageListVisibility: "show",
        ...(color ? { color } : {}),
      }),
    },
    "Gmail label create",
  );
  const json = (await res.json()) as {
    id: string;
    name: string;
    color?: { textColor?: string; backgroundColor?: string };
  };
  const bg = json.color?.backgroundColor;
  return bg
    ? {
        id: json.id,
        name: json.name,
        color: { backgroundColor: bg, textColor: json.color?.textColor ?? "#ffffff" },
      }
    : { id: json.id, name: json.name };
}

/**
 * Renomme et/ou recolore un label utilisateur via `users.labels.patch`
 * (PATCH /labels/{id}). Scope `gmail.modify`. `color` doit appartenir à la
 * grille Gmail (`LABEL_HUES`, sinon 400) ; un nom déjà pris renvoie 409.
 */
export async function updateLabel(
  clientId: string,
  labelId: string,
  patch: { name?: string; color?: GmailLabelColor },
): Promise<void> {
  await gmailRequest(
    clientId,
    GMAIL_MODIFY_SCOPE,
    `/labels/${encodeURIComponent(labelId)}`,
    { method: "PATCH", json: true, body: JSON.stringify(patch) },
    "Gmail label patch",
  );
}

/** Supprime un label utilisateur (il disparaît de tous les fils, les emails restent). */
export async function deleteLabel(clientId: string, labelId: string): Promise<void> {
  await gmailRequest(
    clientId,
    GMAIL_MODIFY_SCOPE,
    `/labels/${encodeURIComponent(labelId)}`,
    { method: "DELETE" },
    "Gmail label delete",
  );
}

/**
 * Marque un thread comme lu : retire le label système `UNREAD` de tous ses
 * messages via `threads.modify`. Scope `gmail.modify`. Idempotent côté Gmail
 * (retirer un label déjà absent est un no-op).
 */
export function markThreadRead(clientId: string, threadId: string): Promise<void> {
  return modifyThreadLabels(clientId, threadId, { removeLabelIds: ["UNREAD"] });
}

/**
 * Marque un thread comme NON lu : ajoute le label système `UNREAD` à tous ses
 * messages via `threads.modify`. Scope `gmail.modify`. Idempotent côté Gmail
 * (ajouter un label déjà présent est un no-op). Symétrique de `markThreadRead`.
 */
export function markThreadUnread(clientId: string, threadId: string): Promise<void> {
  return modifyThreadLabels(clientId, threadId, { addLabelIds: ["UNREAD"] });
}

/**
 * Étoile / dé-étoile un thread : ajoute ou retire le label système `STARRED` de
 * tous ses messages via `threads.modify`. Scope `gmail.modify`. `starred=true`
 * ajoute l'étoile, `false` la retire. Idempotent côté Gmail.
 */
export function toggleStar(clientId: string, threadId: string, starred: boolean): Promise<void> {
  return modifyThreadLabels(
    clientId,
    threadId,
    starred ? { addLabelIds: ["STARRED"] } : { removeLabelIds: ["STARRED"] },
  );
}

/**
 * Destinataires (To/Cc) des derniers messages envoyés, par id de message : les gens
 * à qui on écrit ne sont ni dans la boîte de réception ni dans le miroir (qui ne
 * garde que le détail des fils ouverts). Seuls les messages absents de `known`
 * sont lus : un message envoyé ne change plus.
 */
export async function listSentRecipients(
  clientId: string,
  max: number,
  known: Record<string, EmailAddress[]>,
): Promise<Record<string, EmailAddress[]>> {
  const list = await gmailFetch<{ messages?: Array<{ id: string }> }>(
    clientId,
    `/messages?labelIds=SENT&maxResults=${max}`,
    "idle",
  );
  const ids = (list.messages ?? []).map((m) => m.id);
  const batch = await gmailBatch<GmailRawMessage>(
    clientId,
    ids
      .filter((id) => !known[id])
      .map((id) => ({ id, path: `/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=To&metadataHeaders=Cc` })),
    "idle",
  );
  const out: Record<string, EmailAddress[]> = {};
  for (const id of ids) {
    const cached = known[id];
    const res = batch.get(id);
    if (cached) out[id] = cached;
    // Best-effort (autocomplétion) : un message disparu ou en échec entre le
    // list et le batch ne doit pas priver les autres de leur comptage.
    else if (res !== undefined && !(res instanceof GoogleApiError)) {
      out[id] = parseAddressList((res.payload?.headers ?? []).map((h) => h.value).join(","));
    }
  }
  return out;
}

/** Adresses dédoublonnées, de la plus fréquente à la plus rare. */
export function rankRecipients(byMessage: Record<string, EmailAddress[]>): EmailAddress[] {
  const counts = new Map<string, { address: EmailAddress; n: number }>();
  for (const address of Object.values(byMessage).flat()) {
    const key = address.email.toLowerCase();
    const hit = counts.get(key);
    if (hit) hit.n++;
    else counts.set(key, { address, n: 1 });
  }
  return [...counts.values()].sort((a, b) => b.n - a.n).map((c) => c.address);
}

/**
 * Récupère les en-têtes RFC822 demandés du DERNIER message d'un fil
 * (`format=metadata`), sans rapatrier les corps. Sert au désabonnement en un
 * clic (`List-Unsubscribe`, `List-Unsubscribe-Post`), que le mirror local ne
 * stocke pas. Renvoie une map nom-minuscule → valeur ; `{}` si indisponible.
 */
export async function getMessageHeaders(
  clientId: string,
  messageId: string,
  names: string[],
): Promise<Record<string, string>> {
  const params = new URLSearchParams({ format: "metadata" });
  for (const n of names) params.append("metadataHeaders", n);
  let res: Response;
  try {
    res = await gmailRequest(
      clientId,
      GMAIL_READONLY_SCOPE,
      `/messages/${encodeURIComponent(messageId)}?${params.toString()}`,
    );
  } catch (err) {
    if (err instanceof GoogleApiError) return {};
    throw err;
  }
  const json = (await res.json()) as GmailRawMessage;
  const out: Record<string, string> = {};
  for (const h of json.payload?.headers ?? []) {
    out[h.name.toLowerCase()] = h.value;
  }
  return out;
}

/**
 * Met un thread entier à la corbeille Gmail via `threads.trash` (RÉVERSIBLE :
 * Gmail conserve 30 j, restaurable). Scope `gmail.modify`. On évite le DELETE
 * permanent (qui exigerait le scope complet `https://mail.google.com/`).
 */
export async function trashThread(clientId: string, threadId: string): Promise<void> {
  await gmailRequest(
    clientId,
    GMAIL_MODIFY_SCOPE,
    `/threads/${encodeURIComponent(threadId)}/trash`,
    { method: "POST" },
    "Gmail trash",
  );
}

/**
 * Restaure un thread depuis la corbeille Gmail via `threads.untrash` (inverse de
 * `trashThread`). Scope `gmail.modify`. Le thread retiré de TRASH n'est PAS
 * automatiquement remis dans l'inbox — l'appelant qui veut le re-afficher en
 * boîte de réception doit aussi ré-ajouter le label `INBOX` (voir l'undo de
 * triage côté page Mail). Sert au mécanisme « Annuler » après une suppression.
 */
export async function untrashThread(clientId: string, threadId: string): Promise<void> {
  await gmailRequest(
    clientId,
    GMAIL_MODIFY_SCOPE,
    `/threads/${encodeURIComponent(threadId)}/untrash`,
    { method: "POST" },
    "Gmail untrash",
  );
}

// ─── Primitives compose (P3) ──────────────────────────────────────────────────

export const GMAIL_COMPOSE_SCOPE = "https://www.googleapis.com/auth/gmail.compose";

/** Bytes UTF-8 → base64 standard (binaire via btoa). */
function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin);
}

/** Chaîne UTF-8 → base64url sans padding (inverse de decodeBody). */
export function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Encode un en-tête non-ASCII en mot encodé RFC 2047 (=?UTF-8?B?…?=). */
function encodeHeaderWord(value: string): string {
  // eslint-disable-next-line no-control-regex
  if (!/[^\x00-\x7F]/.test(value)) return value;
  const b64 = bytesToBase64(new TextEncoder().encode(value));
  return `=?UTF-8?B?${b64}?=`;
}

/**
 * Normalise un ou plusieurs destinataires en valeur d'en-tête `To` (séparés
 * par ", "). Trim chaque adresse, ignore les vides. Rétro-compatible : une
 * simple chaîne reste inchangée.
 */
export function formatRecipients(to: string | string[] | undefined): string {
  if (!to) return "";
  const list = Array.isArray(to) ? to : [to];
  return list
    .map((a) => a.trim())
    .filter((a) => a.length > 0)
    .join(", ");
}

/**
 * Pièce jointe à JOINDRE à un message sortant (réponse / brouillon / compose).
 * `base64` = contenu encodé base64 STANDARD (pas base64url ; tel que produit par
 * `FileReader.readAsDataURL` après retrait du préfixe `data:`). Distinct de
 * `EmailAttachment` (entrant, métadonnées seules, téléchargé à la demande).
 */
export interface OutgoingAttachment {
  filename: string;
  mimeType: string;
  /** Contenu en base64 standard (avec ou sans padding ; ré-emballé en lignes de 76). */
  base64: string;
  /**
   * Identifiant `Content-ID` d'une image INLINE, référencée par le corps HTML
   * via `cid:<contentId>`. Quand il est présent, la part est envoyée en
   * `Content-Disposition: inline` à l'intérieur d'un `multipart/related` — donc
   * affichée DANS le message, pas listée comme fichier joint.
   */
  contentId?: string;
}

/** Génère un boundary MIME unique (préfixe lisible + aléa). Pur (hors `Math.random`). */
function makeBoundary(): string {
  return `=_supernote_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
}

/** Re-emballe une chaîne base64 en lignes de 76 caractères (RFC 2045). Pur. */
function wrapBase64(b64: string): string {
  const clean = b64.replace(/[\r\n]/g, "");
  const out: string[] = [];
  for (let i = 0; i < clean.length; i += 76) out.push(clean.slice(i, i + 76));
  return out.join("\r\n");
}

/** Encodage + contenu d'une part texte. SMTP limite les lignes à 998 octets : un gabarit transféré les dépasse et serait coupé en route. */
function textLines(content: string): string[] {
  return /[^\n]{300}/.test(content)
    ? ["Content-Transfer-Encoding: base64", "", wrapBase64(bytesToBase64(new TextEncoder().encode(content)))]
    : ["Content-Transfer-Encoding: 8bit", "", content];
}

/**
 * Neutralise une valeur d'en-tête : retire CR, LF et caractères de contrôle pour
 * empêcher l'injection d'en-têtes (CRLF injection). Critique car certaines
 * valeurs proviennent d'emails REÇUS donc non fiables (Message-ID/References
 * recopiés dans In-Reply-To/References d'une réponse). Un `\r\n` non filtré
 * permettrait d'injecter un `Bcc:`/`Content-Type:` arbitraire. Pur.
 */
function sanitizeHeaderValue(value: string): string {
  // CR (0x0D), LF (0x0A) et tous les autres caractères de contrôle (0x00-0x1F, 0x7F).
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\x00-\x1F\x7F]/g, "");
}

/** Échappe les guillemets/backslash d'un nom de fichier pour un header MIME. */
function quoteFilename(name: string): string {
  // Neutralise d'abord CR/LF/contrôle (anti-injection) puis échappe " et \.
  return sanitizeHeaderValue(name).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/**
 * Construit un message RFC 2822 pour `drafts.create` / `messages.send`.
 *
 * Quatre formes, de la plus simple à la plus riche — le chemin historique
 * (texte seul, sans pièce jointe) reste MONO-PART, donc sans régression :
 *
 *  1. texte seul                → `text/plain`
 *  2. texte + HTML              → `multipart/alternative`
 *  3. + images inline (`cid:`)  → `multipart/related` enveloppant l'alternative
 *  4. + pièces jointes          → `multipart/mixed` enveloppant le tout
 *
 * Le corps texte est TOUJOURS présent : un client qui ne rend pas le HTML (ou
 * un lecteur d'écran) reçoit la version lisible, jamais un message vide.
 * Pur, testable.
 */
export function buildRawMessage(input: {
  /** Adresse d'envoi (alias « Envoyer en tant que » de Gmail) ; absente = compte connecté. */
  from?: string;
  to?: string | string[];
  cc?: string | string[];
  bcc?: string | string[];
  subject: string;
  body: string;
  /** Corps HTML optionnel — envoyé en alternative du texte. */
  html?: string;
  inReplyTo?: string;
  references?: string;
  attachments?: OutgoingAttachment[];
}): string {
  const headers: string[] = [];
  const from = sanitizeHeaderValue(input.from ?? "").trim();
  if (from) headers.push(`From: ${from}`);
  // Anti-injection d'en-têtes : on retire CR/LF/contrôle de TOUTES les valeurs
  // d'en-tête avant assemblage (cf. sanitizeHeaderValue). In-Reply-To/References
  // viennent d'emails reçus (Message-ID non fiable) → strictement à filtrer.
  const to = sanitizeHeaderValue(formatRecipients(input.to));
  if (to) headers.push(`To: ${to}`);
  const cc = sanitizeHeaderValue(formatRecipients(input.cc));
  if (cc) headers.push(`Cc: ${cc}`);
  // Gmail distribue aux adresses Bcc puis retire l'en-tête du message envoyé.
  const bcc = sanitizeHeaderValue(formatRecipients(input.bcc));
  if (bcc) headers.push(`Bcc: ${bcc}`);
  headers.push(`Subject: ${encodeHeaderWord(sanitizeHeaderValue(input.subject))}`);
  if (input.inReplyTo) headers.push(`In-Reply-To: ${sanitizeHeaderValue(input.inReplyTo)}`);
  if (input.references) headers.push(`References: ${sanitizeHeaderValue(input.references)}`);
  headers.push("MIME-Version: 1.0");

  const all = (input.attachments ?? []).filter((a) => a && a.base64);
  const inlineParts = all.filter((a) => a.contentId);
  const fileParts = all.filter((a) => !a.contentId);
  const html = input.html?.trim() ? input.html : undefined;

  if (fileParts.length === 0 && inlineParts.length === 0 && !html) {
    // Chemin historique mono-part : aucune régression sur l'envoi simple.
    return [...headers, 'Content-Type: text/plain; charset="UTF-8"', ...textLines(input.body)].join("\r\n");
  }

  /** Lignes d'une part fichier (jointe ou inline selon `contentId`). */
  const attachmentLines = (att: OutgoingAttachment): string[] => {
    const mime = att.mimeType || "application/octet-stream";
    const name = quoteFilename(att.filename || "piece-jointe");
    const lines = [`Content-Type: ${mime}; name="${name}"`, "Content-Transfer-Encoding: base64"];
    if (att.contentId) {
      lines.push(`Content-ID: <${sanitizeHeaderValue(att.contentId)}>`);
      lines.push(`Content-Disposition: inline; filename="${name}"`);
    } else {
      lines.push(`Content-Disposition: attachment; filename="${name}"`);
    }
    lines.push("", wrapBase64(att.base64));
    return lines;
  };

  /** Corps « texte (+ HTML) », éventuellement en multipart/alternative. */
  const bodyBlock = (): { contentType: string; lines: string[] } => {
    if (!html) {
      return { contentType: 'text/plain; charset="UTF-8"', lines: textLines(input.body) };
    }
    const b = makeBoundary();
    const lines = [
      "",
      `--${b}`,
      'Content-Type: text/plain; charset="UTF-8"',
      ...textLines(input.body),
      `--${b}`,
      'Content-Type: text/html; charset="UTF-8"',
      ...textLines(html),
      `--${b}--`,
    ];
    return { contentType: `multipart/alternative; boundary="${b}"`, lines };
  };

  /** Corps + images inline, éventuellement en multipart/related. */
  const relatedBlock = (): { contentType: string; lines: string[] } => {
    const body = bodyBlock();
    if (inlineParts.length === 0) return body;
    const b = makeBoundary();
    const lines = ["", `--${b}`, `Content-Type: ${body.contentType}`, ...body.lines];
    for (const att of inlineParts) {
      lines.push(`--${b}`, ...attachmentLines(att));
    }
    lines.push(`--${b}--`);
    return { contentType: `multipart/related; boundary="${b}"`, lines };
  };

  const inner = relatedBlock();
  if (fileParts.length === 0) {
    return [...headers, `Content-Type: ${inner.contentType}`, ...inner.lines].join("\r\n");
  }

  const boundary = makeBoundary();
  const lines: string[] = [
    ...headers,
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    `Content-Type: ${inner.contentType}`,
    ...inner.lines,
  ];
  for (const att of fileParts) {
    lines.push(`--${boundary}`, ...attachmentLines(att));
  }
  lines.push(`--${boundary}--`);
  return lines.join("\r\n");
}

export interface DraftResult {
  draftId: string;
}

/**
 * Crée un brouillon Gmail (jamais d'envoi). Scope `gmail.compose` demandé en
 * incrémental (consentement au 1ᵉʳ appel). Le message raw est un RFC 2822
 * encodé base64url. L'utilisateur relit/envoie depuis Gmail.
 */
export async function createDraft(
  clientId: string,
  input: {
    from?: string;
    to?: string | string[];
    cc?: string | string[];
    bcc?: string | string[];
    subject: string;
    body: string;
    /** Corps HTML optionnel (alternative du texte). */
    html?: string;
    threadId?: string;
    inReplyTo?: string;
    references?: string;
    attachments?: OutgoingAttachment[];
  },
): Promise<DraftResult> {
  const raw = toBase64Url(buildRawMessage(input));
  const message: { raw: string; threadId?: string } = { raw };
  if (input.threadId) message.threadId = input.threadId;
  const res = await gmailRequest(
    clientId,
    GMAIL_COMPOSE_SCOPE,
    "/drafts",
    { method: "POST", json: true, body: JSON.stringify({ message }) },
    "Gmail draft",
  );
  const json = (await res.json()) as { id?: string };
  if (!json.id) {
    throw new Error("Réponse Gmail inattendue : brouillon sans id.");
  }
  return { draftId: json.id };
}

/** URL web d'un brouillon Gmail (à ouvrir après création). */
export function buildGmailDraftUrl(draftId: string): string {
  return `https://mail.google.com/mail/u/0/#drafts?compose=${encodeURIComponent(draftId)}`;
}

export function buildGmailThreadUrl(threadId: string): string {
  return `https://mail.google.com/mail/u/0/#all/${threadId}`;
}

/**
 * Envoie un message (réponse) DANS un thread via `messages.send`. Scope
 * `gmail.compose` (qui autorise l'envoi). ⚠️ IRRÉVERSIBLE : le mail part
 * immédiatement (contrairement aux brouillons). `threadId` rattache la réponse
 * au fil ; `inReplyTo`/`references` assurent le threading côté autres clients.
 */
export async function sendReply(
  clientId: string,
  input: {
    threadId: string;
    from?: string;
    to?: string | string[];
    cc?: string | string[];
    bcc?: string | string[];
    subject: string;
    body: string;
    /** Corps HTML optionnel (alternative du texte). */
    html?: string;
    inReplyTo?: string;
    references?: string;
    attachments?: OutgoingAttachment[];
  },
): Promise<void> {
  const raw = toBase64Url(buildRawMessage(input));
  await gmailRequest(
    clientId,
    GMAIL_COMPOSE_SCOPE,
    "/messages/send",
    { method: "POST", json: true, body: JSON.stringify({ raw, threadId: input.threadId }) },
    "Gmail send",
  );
}

/**
 * Envoie un NOUVEAU message (hors fil) via `messages.send`. Scope
 * `gmail.compose` (autorise l'envoi). ⚠️ IRRÉVERSIBLE : le mail part
 * immédiatement (contrairement aux brouillons). Au moins un destinataire (To)
 * requis côté appelant. Jumeau de `sendReply` sans `threadId`.
 */
export async function sendMessage(
  clientId: string,
  input: {
    from?: string;
    to?: string | string[];
    cc?: string | string[];
    bcc?: string | string[];
    subject: string;
    body: string;
    /** Corps HTML optionnel (alternative du texte). */
    html?: string;
    attachments?: OutgoingAttachment[];
  },
): Promise<void> {
  const raw = toBase64Url(buildRawMessage(input));
  await gmailRequest(
    clientId,
    GMAIL_COMPOSE_SCOPE,
    "/messages/send",
    { method: "POST", json: true, body: JSON.stringify({ raw }) },
    "Gmail send",
  );
}

// ─── Pièces jointes (téléchargement) ──────────────────────────────────────────

/**
 * Télécharge le contenu d'une pièce jointe : `GET
 * /messages/{messageId}/attachments/{attachmentId}`. Renvoie le `body.data`
 * (base64url) — à décoder via `base64UrlToBytes`. Scope `gmail.readonly` suffit
 * (lecture seule).
 */
export async function fetchAttachment(
  clientId: string,
  messageId: string,
  attachmentId: string,
): Promise<{ data: string }> {
  const json = await gmailFetch<{ data?: string; size?: number }>(
    clientId,
    `/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
  );
  return { data: json.data ?? "" };
}

/** Décode du base64url (Gmail) en octets bruts (binaire, sans hypothèse UTF-8). */
export function base64UrlToBytes(data: string): Uint8Array {
  if (!data) return new Uint8Array(0);
  const b64 = data.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/**
 * Formate une taille en octets de façon lisible (B / Ko / Mo / Go). Base 1024,
 * 1 décimale au-delà du kilo. Pur, testable.
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 o";
  const units = ["o", "Ko", "Mo", "Go", "To"];
  const exp = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, exp);
  const rounded = exp === 0 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${rounded} ${units[exp]}`;
}

/** Contenu d'une pièce jointe en Blob typé. Jamais interprété comme HTML par nos soins : pas de surface XSS. */
export async function fetchAttachmentBlob(clientId: string, attachment: EmailAttachment): Promise<Blob> {
  const { data } = await fetchAttachment(clientId, attachment.messageId, attachment.attachmentId);
  // Copie dans un ArrayBuffer propre pour satisfaire BlobPart (évite SharedArrayBuffer).
  return new Blob([base64UrlToBytes(data).slice().buffer], {
    type: attachment.mimeType || "application/octet-stream",
  });
}

/** Déclenche le téléchargement navigateur d'un Blob (`<a download>`). */
export function saveBlobAs(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Pièce reçue → pièce sortante (base64 standard), pour la transférer telle quelle. */
export async function fetchOutgoingAttachment(
  clientId: string,
  attachment: EmailAttachment,
): Promise<OutgoingAttachment & { size: number }> {
  const { data } = await fetchAttachment(clientId, attachment.messageId, attachment.attachmentId);
  if (!data) throw new Error(`${attachment.filename} : contenu vide`);
  return {
    filename: attachment.filename || "piece-jointe",
    mimeType: attachment.mimeType || "application/octet-stream",
    base64: data.replace(/-/g, "+").replace(/_/g, "/"),
    size: attachment.size,
    ...(attachment.contentId ? { contentId: attachment.contentId } : {}),
  };
}
