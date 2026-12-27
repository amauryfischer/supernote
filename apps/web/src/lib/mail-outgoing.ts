/**
 * mail-outgoing — file d'envoi différé : « Annuler l'envoi » et « Envoyer plus tard ».
 *
 * Pourquoi une file plutôt qu'un envoi direct : une fois `messages.send` parti
 * chez Gmail, plus rien n'est rattrapable. On retarde donc le départ réel de
 * quelques secondes (réglage `undoSendSeconds`) — le message est en file, pas
 * chez le destinataire — et le même mécanisme sert l'envoi programmé à une date
 * choisie.
 *
 * La file est PERSISTÉE (localStorage) : fermer l'onglet pendant la fenêtre
 * d'annulation ne perd pas le message, il partira à la prochaine ouverture.
 * C'est aussi la limite honnête du procédé : sans l'app ouverte, rien ne part à
 * l'heure dite — un envoi programmé part à la première ouverture qui suit
 * l'échéance, et l'UI le dit.
 *
 * Les pièces jointes voyagent en base64 dans la file. Au-delà de
 * `MAX_QUEUED_BYTES`, le contenu (corps et pièces) va dans IndexedDB et la file
 * n'en garde que l'enveloppe (`stored`).
 */

import { GmailAuthError, sendMessage, sendReply, type OutgoingAttachment } from "./gmail";
import { swKvDelete, swKvGet, swKvSet } from "./sw-kv";

const KEY = "supernote.mail.outgoing";
// À part : un onglet resté sur l'ancienne version enverrait ces enveloppes sans leur contenu.
const STORED_KEY = "supernote.mail.outgoing.stored";

/** Au-delà, le contenu ne va pas dans localStorage (quota ~5 Mo tous usages). */
const MAX_QUEUED_BYTES = 1_500_000;

/** Nombre de tentatives réseau avant de marquer l'envoi en échec. */
export const MAX_ATTEMPTS = 5;

/** Émis à chaque changement de la file (badge, liste des envois programmés). */
export const MAIL_OUTGOING_EVENT = "supernote:mail-outgoing";
/** Émis quand un message a réellement quitté la file (detail : `{ threadId? }`). */
export const MAIL_SENT_EVENT = "supernote:mail-sent";

export interface OutgoingMessage {
  id: string;
  /** `reply` porte threadId / inReplyTo ; `message` est un envoi hors fil. */
  kind: "message" | "reply";
  from?: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  body: string;
  html?: string;
  threadId?: string;
  inReplyTo?: string;
  references?: string;
  attachments?: OutgoingAttachment[];
  /** Corps et pièces jointes dans IndexedDB (`body` vide ici) : `sendOutgoing` les relit. */
  stored?: boolean;
  /** Date de départ réel (epoch ms). */
  sendAt: number;
  createdAt: number;
  attempts: number;
  lastError?: string;
  /** Vrai quand les tentatives sont épuisées : plus de départ automatique. */
  failed?: boolean;
}

function emit(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(MAIL_OUTGOING_EVENT));
  }
}

/** Identifiant d'envoi. */
export function newOutgoingId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `out_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
}

type OutgoingPayload = Pick<OutgoingMessage, "body" | "html" | "attachments">;
const payloadKey = (id: string) => `outgoing:${id}` as const;

/** Lit la file. Tolérant : contenu illisible → file vide. */
export function loadOutgoing(): OutgoingMessage[] {
  return [...readQueue(KEY), ...readQueue(STORED_KEY)];
}

function readQueue(key: string): OutgoingMessage[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (v): v is OutgoingMessage =>
        typeof v === "object" &&
        v !== null &&
        typeof (v as OutgoingMessage).id === "string" &&
        typeof (v as OutgoingMessage).sendAt === "number",
    );
  } catch {
    return [];
  }
}

function writeOutgoing(items: OutgoingMessage[]): boolean {
  if (typeof window === "undefined") return false;
  let before: string | null = null;
  try {
    before = window.localStorage.getItem(KEY);
    window.localStorage.setItem(KEY, JSON.stringify(items.filter((m) => !m.stored)));
    window.localStorage.setItem(STORED_KEY, JSON.stringify(items.filter((m) => m.stored)));
    emit();
    return true;
  } catch {
    // Les deux écritures vont ensemble : dire « refusé » en laissant la première enverrait le message deux fois.
    try {
      if (before === null) window.localStorage.removeItem(KEY);
      else window.localStorage.setItem(KEY, before);
    } catch {
      /* stockage interdit : rien n'a été écrit */
    }
    return false;
  }
}

/**
 * Met un message en file. Renvoie son id, ou `null` si aucun stockage n'en veut
 * (quota, navigation privée) : rien n'est alors en file, à l'appelant de décider.
 */
export async function enqueueOutgoing(
  msg: Omit<OutgoingMessage, "id" | "createdAt" | "attempts">,
): Promise<string | null> {
  const entry: OutgoingMessage = {
    ...msg,
    id: newOutgoingId(),
    createdAt: Date.now(),
    attempts: 0,
  };
  if (JSON.stringify(entry).length <= MAX_QUEUED_BYTES && writeOutgoing([...loadOutgoing(), entry])) return entry.id;
  if (typeof indexedDB === "undefined") return null;
  const { body, html, attachments, ...envelope } = entry;
  try {
    await swKvSet(payloadKey(entry.id), { body, html, attachments } satisfies OutgoingPayload);
  } catch {
    return null;
  }
  if (writeOutgoing([...loadOutgoing(), { ...envelope, body: "", stored: true }])) return entry.id;
  void swKvDelete(payloadKey(entry.id)).catch(() => undefined);
  return null;
}

/** Remet un message à Gmail, contenu relu d'IndexedDB s'il y est. Lève plutôt que d'envoyer sans lui. */
export async function sendOutgoing(
  clientId: string,
  msg: Omit<OutgoingMessage, "id" | "createdAt" | "attempts" | "sendAt"> & { id?: string },
): Promise<void> {
  let full = msg;
  if (msg.stored) {
    const payload = msg.id ? await swKvGet<OutgoingPayload>(payloadKey(msg.id)) : undefined;
    if (!payload) throw new Error("contenu du message effacé par le navigateur, rien n'est parti");
    full = { ...msg, ...payload };
  }
  if (full.kind === "reply" && full.threadId) await sendReply(clientId, { ...full, threadId: full.threadId });
  else await sendMessage(clientId, full);
}

/** Délai pendant lequel un message retiré reste verrouillé. */
const REMOVED_HOLD_MS = 1000;

/**
 * Exécute `remove` en étant seul à tenir ce message, toutes fenêtres confondues.
 * Faux si une autre fenêtre (ou un envoi en cours) le tient déjà.
 */
function holdingMessage(id: string, remove: () => boolean | Promise<boolean>): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const run = async (lock: unknown) => {
      if (!lock) return resolve(false);
      try {
        const removed = await remove();
        resolve(removed);
        // ⚠️ Le verrou peut passer à l'autre fenêtre avant l'écriture localStorage : rendu trop tôt, elle relirait le message.
        if (removed) await new Promise((r) => setTimeout(r, REMOVED_HOLD_MS));
      } catch (err) {
        reject(err);
      }
    };
    if (navigator.locks) navigator.locks.request(`supernote-mail-out:${id}`, { ifAvailable: true }, run).catch(reject);
    else void run(true);
  });
}

/** Envoie un message dû, une seule fois toutes fenêtres confondues. Vrai s'il est parti d'ici ; lève si l'envoi échoue. */
export function flushOutgoing(clientId: string, id: string): Promise<boolean> {
  return holdingMessage(id, async () => {
    const m = dueOutgoing(Date.now()).find((x) => x.id === id);
    if (!m) return false;
    try {
      await sendOutgoing(clientId, m);
    } catch (err) {
      // Reconnexion requise : jamais parti, il attend sans brûler ses tentatives.
      if (!(err instanceof GmailAuthError)) recordFailure(id, err instanceof Error ? err.message : String(err));
      throw err;
    }
    removeOutgoing(id);
    return true;
  });
}

/** Annule un envoi. Faux s'il est déjà parti ou en train de partir. */
export function cancelOutgoing(id: string): Promise<boolean> {
  return holdingMessage(id, () => removeOutgoing(id));
}

function removeOutgoing(id: string): boolean {
  const all = loadOutgoing();
  const next = all.filter((m) => m.id !== id);
  if (next.length === all.length) return false;
  writeOutgoing(next);
  if (all.some((m) => m.id === id && m.stored)) void swKvDelete(payloadKey(id)).catch(() => undefined);
  return true;
}

/** L'envoi est-il encore en file (donc annulable) ? */
export function isPending(id: string): boolean {
  return loadOutgoing().some((m) => m.id === id);
}

/** Envois dont l'heure est venue et qui ne sont pas en échec définitif. PUR. */
export function dueOutgoing(nowMs: number, items = loadOutgoing()): OutgoingMessage[] {
  return items.filter((m) => !m.failed && m.sendAt <= nowMs);
}

/** Envois encore à venir (programmés), les plus proches d'abord. PUR. */
export function scheduledOutgoing(nowMs: number, items = loadOutgoing()): OutgoingMessage[] {
  return items.filter((m) => !m.failed && m.sendAt > nowMs).sort((a, b) => a.sendAt - b.sendAt);
}

/** Envois en échec définitif (à reprendre à la main). PUR. */
export function failedOutgoing(items = loadOutgoing()): OutgoingMessage[] {
  return items.filter((m) => m.failed);
}

/** Marque une tentative ratée (échec définitif au-delà de `MAX_ATTEMPTS`). */
export function recordFailure(id: string, error: string): void {
  writeOutgoing(
    loadOutgoing().map((m) =>
      m.id === id
        ? {
            ...m,
            attempts: m.attempts + 1,
            lastError: error,
            failed: m.attempts + 1 >= MAX_ATTEMPTS,
            // Backoff simple : on re-tente un peu plus tard, pas en boucle.
            sendAt: Date.now() + Math.min(60_000, 2 ** m.attempts * 2_000),
          }
        : m,
    ),
  );
}

/** Remet un envoi échoué en file, tout de suite. */
export function retryOutgoing(id: string): void {
  writeOutgoing(
    loadOutgoing().map((m) =>
      m.id === id ? { ...m, failed: false, attempts: 0, sendAt: Date.now() } : m,
    ),
  );
}

/** Reprogramme un envoi en attente à une nouvelle date. */
export function rescheduleOutgoing(id: string, sendAt: number): void {
  writeOutgoing(loadOutgoing().map((m) => (m.id === id ? { ...m, sendAt } : m)));
}
