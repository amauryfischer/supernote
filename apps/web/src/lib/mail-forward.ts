/**
 * mail-forward — helpers pour transférer (forward) un message Gmail : sujet
 * « Fwd: », en-tête « Message transféré » et message d'origine entier. Aucune I/O : le pré-remplissage du compose vit dans la VUE
 * (`EmailThreadView` → `app/mail/page.tsx`), l'envoi réel dans `gmail.ts`.
 */

import { classifyBubble, type EmailAddress, type EmailAttachment, type EmailMessage } from "./gmail";
import { extractStyles, messageText, sanitizeEmailHtml } from "./mail-html";
import { escapeHtml } from "./mail-markdown";
import type { ReplyParams } from "./mail-reply";

/** Fil d'origine d'un transfert : il y part, comme depuis Gmail web. */
export type ForwardThread = Pick<ReplyParams, "threadId" | "inReplyTo" | "references">;

// Gmail « Fwd: », Outlook « TR: » (fr) / « FW: » (en).
const FORWARD_SUBJECT_RE = /^\s*(fwd?|tr)\s*:/i;

/** Préfixe « Fwd: » si absent (insensible à la casse, tolère les espaces). */
export function buildForwardSubject(subject: string): string {
  const s = (subject ?? "").trim();
  if (!s) return "Fwd:";
  return /^fwd\s*:/i.test(s) ? s : `Fwd: ${s}`;
}

/** Liste lisible de destinataires « Nom <email> » ou « email », jointe par « , ». */
function formatRecipients(message: EmailMessage): string {
  return message.to
    .map((a) => {
      const email = a.email?.trim() ?? "";
      const name = a.name?.trim() ?? "";
      if (name && email) return `${name} <${email}>`;
      return name || email;
    })
    .filter((s) => s.length > 0)
    .join(", ");
}

/** Expéditeur lisible : « Nom <email> », ou seulement l'un des deux. */
function formatSender(message: EmailMessage): string {
  const email = message.from.email?.trim() ?? "";
  const name = message.from.name?.trim() ?? "";
  if (name && email) return `${name} <${email}>`;
  return name || email;
}

/** Message d'origine d'un transfert, joint tel quel sous ce qu'on écrit. */
export interface ForwardedOriginal {
  /** En-tête « Message transféré » + corps, assaini. */
  html: string;
  styles: string;
  /** Le même en texte : lecteurs sans HTML, et retouche à la main. */
  text: string;
  from: string;
}

export interface ForwardPrefill {
  to?: string;
  subject: string;
  body: string;
  /** Fait partir le message dans ce fil, pour marquer le transfert sur l'original. */
  thread?: ForwardThread;
  /** Fichiers du message transféré ; `contentId` seulement s'ils sont affichés dans le corps. */
  attachments?: EmailAttachment[];
  forwarded?: ForwardedOriginal;
}

/** Remplace chaque `cid:…` d'un HTML ; l'identifiant arrive décodé (certains clients l'encodent en URL). */
export function replaceCids(html: string, by: (contentId: string, ref: string) => string): string {
  return html.replace(/cid:([^"'\s<>)]+)/gi, (ref, raw: string) => {
    let id = raw.replace(/&amp;/g, "&");
    try {
      id = decodeURIComponent(id);
    } catch {
      /* « % » littéral : identifiant tel quel */
    }
    return by(id, ref);
  });
}

/**
 * Contenu d'un transfert. Un mail HTML part avec son HTML assaini et ses images à
 * leur place ; une pièce qui porte un identifiant sans être affichée (photo de
 * téléphone) part en pièce jointe. Un mail texte reste modifiable dans le corps.
 */
export function forwardContent(message: EmailMessage): Pick<ForwardPrefill, "body" | "attachments" | "forwarded"> {
  const { html, styles } = extractStyles(sanitizeEmailHtml(message.bodyHtml ?? "", { allowRemoteImages: true }).html);
  const shown = new Set<string>();
  replaceCids(html, (id, ref) => {
    shown.add(id);
    return ref;
  });
  const attachments = message.attachments.map(({ contentId, ...a }) =>
    contentId && shown.has(contentId) ? { ...a, contentId } : a,
  );
  const text = buildForwardedBody(message);
  if (!html.trim()) return { body: text, attachments };
  const head = `<div style="font-family:sans-serif;font-size:14px">${forwardHeader(message).map(escapeHtml).join("<br>")}</div><br>`;
  return { body: "", attachments, forwarded: { html: head + html, styles, text, from: message.from.email } };
}

/** Document HTML complet d'un transfert : ce qu'on a écrit, puis l'original. */
export function forwardDocument(typedHtml: string, original: ForwardedOriginal): string {
  return `<!doctype html><html><head><meta charset="utf-8">${original.styles}</head><body>${typedHtml}<br>${original.html}</body></html>`;
}

/**
 * Corps d'un transfert en texte : bloc « ---------- Message transféré ---------- »
 * suivi des en-têtes (De / Date / Objet / À), une ligne vide, puis le texte entier
 * du message d'origine. Les en-têtes vides sont quand même listés. Pur.
 */
export function buildForwardedBody(message: EmailMessage): string {
  return [...forwardHeader(message), "", messageText(message)].join("\n");
}

function forwardHeader(message: EmailMessage): string[] {
  return [
    "---------- Message transféré ----------",
    `De: ${formatSender(message)}`,
    `Date: ${formatSentAt(message.date)}`,
    `Objet: ${message.subject ?? ""}`,
    `À: ${formatRecipients(message)}`,
    ...(message.cc?.length ? [`Cc: ${formatRecipients({ ...message, to: message.cc })}`] : []),
  ];
}

function formatSentAt(date: string): string {
  const d = new Date(date);
  return Number.isNaN(d.getTime()) ? date : d.toLocaleString("fr-FR", { dateStyle: "full", timeStyle: "short" });
}

export interface ForwardMark {
  by: EmailAddress;
  to: EmailAddress[];
  date: string;
}

/**
 * Transferts visibles dans le fil, indexés par id du message transféré. Un
 * transfert (Gmail web, ou l'app qui l'envoie dans le fil d'origine) désigne
 * son original par `References` ; sans correspondance, c'est le message qui le
 * précède. Le 1ᵉʳ message n'est jamais un transfert : un fil peut s'ouvrir sur
 * un « TR: » reçu. Pur.
 */
export function forwardMarks(messages: EmailMessage[]): Map<string, ForwardMark[]> {
  const marks = new Map<string, ForwardMark[]>();
  messages.forEach((fwd, i) => {
    if (i === 0 || !FORWARD_SUBJECT_RE.test(fwd.subject)) return;
    const earlier = messages.slice(0, i);
    const original =
      earlier.findLast((m) => m.messageId && fwd.references?.includes(m.messageId)) ?? earlier.at(-1);
    if (!original) return;
    marks.set(original.id, [...(marks.get(original.id) ?? []), { by: fwd.from, to: fwd.to, date: fwd.date }]);
  });
  return marks;
}

/**
 * Pastille « Transféré à X » (noms ou partie locale, avec l'auteur quand ce
 * n'est pas soi) ; adresses complètes et date dans `title`.
 */
export function forwardLabel(mark: ForwardMark, selfEmail?: string): { label: string; title: string } {
  // Adresse nue : `parseAddress` recopie l'email dans `name`.
  const who = (a: EmailAddress) => (a.name && a.name !== a.email ? a.name : a.email.split("@")[0]);
  const by = classifyBubble(mark.by.email, selfEmail) === "mine" ? "" : ` par ${who(mark.by)}`;
  const short = mark.to.map(who).join(", ");
  const full = mark.to.map((a) => a.email).join(", ");
  const when = mark.date ? ` · ${new Date(mark.date).toLocaleString("fr-FR")}` : "";
  return { label: `Transféré${by} à ${short}`, title: `Transféré${by} à ${full}${when}` };
}
