import { useEffect, useState } from "react";
import { CHANGED, NumeriskError, sessionStatus, store, subscribe } from "./session";

/**
 * Numérisk ne dédoublonne pas ses créations. Chaque envoi laisse donc une trace sur l'appareil, avec ce qui
 * portait déjà ce texte avant lui : au moindre doute on relit, et on ne renvoie que si rien n'est apparu.
 */
interface Send {
  at: number;
  text: string;
  scope: string;
  /** Ce qui portait déjà ce texte chez Numérisk : tout le reste vient de cet envoi. */
  known: string[];
  /** Confirmé par Numérisk ; il peut rester une étape (lier, décrire). */
  key?: string;
  doneAt?: number;
}

const PREFIX = "supernote.numerisk.draft.sent.";
/** Le relais abandonne à 20 s : passé ce délai, un envoi introuvable n'arrivera plus. */
const SETTLE_MS = 30_000;
const POLL_MS = 4_000;
/** Temps pendant lequel un envoi peut encore arriver chez Numérisk. */
export const settleLeft = (at: number, now = Date.now()) => Math.max(0, Math.min(SETTLE_MS, at + SETTLE_MS - now));
const TRACE_MS = 86_400_000;

function load(slot: string): Send | null {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(PREFIX + slot) ?? "null");
    const send = raw as Partial<Send> | null;
    return send && typeof send.at === "number" && typeof send.text === "string" && Array.isArray(send.known) ? (send as Send) : null;
  } catch {
    return null;
  }
}

/** Le ticket existe déjà : ni une trace effacée entre-temps (déconnexion, abandon) ni un stockage plein ne doivent l'arrêter. */
function update(slot: string, send: Send) {
  if (!load(slot)) return;
  try {
    store(PREFIX + slot, send);
  } catch {
    if (send.doneAt) localStorage.removeItem(PREFIX + slot);
  }
}

/** Envoi parti dont on ignore l'issue, ou créé mais pas fini. */
export function pendingSend(slot: string): Send | null {
  const send = load(slot);
  return send && !send.doneAt ? send : null;
}

export function finishSend(slot: string) {
  const send = load(slot);
  if (send) update(slot, { ...send, doneAt: Date.now() });
  for (const k of Object.keys(localStorage)) {
    if (!k.startsWith(PREFIX)) continue;
    const doneAt = load(k.slice(PREFIX.length))?.doneAt;
    if (doneAt && doneAt < Date.now() - TRACE_MS) localStorage.removeItem(k);
  }
}

const tell = () => window.dispatchEvent(new Event(CHANGED));

/** Envoi en suspens, à signaler hors du formulaire. */
export function usePendingSend(slot: string): Send | null {
  const [send, setSend] = useState<Send | null>(null);
  useEffect(() => {
    const read = () => setSend(pendingSend(slot));
    read();
    return subscribe(read);
  }, [slot]);
  return send;
}

/** Un seul envoi à la fois par mail ou par ticket, tous onglets confondus. */
export const sendLock = <T>(slot: string, fn: () => Promise<T>): Promise<T> =>
  (navigator.locks.request(`${PREFIX}${slot}`, fn) as Promise<T>).finally(tell);

/** Un autre ticket porte déjà ce titre : à la personne de dire si c'est le même. */
export class TwinError extends Error {
  constructor(readonly key: string) {
    super(`${key} porte déjà ce titre dans cet epic.`);
  }
}

const added = async (send: Send, list: () => Promise<string[]>) => (await list()).filter((k) => !send.known.includes(k)).at(-1) ?? null;

/** À appeler sous `sendLock`, une fois `settleLeft` écoulé. Rend ce que l'envoi a créé, à clore par `finishSend` ; sinon l'oublie. */
export async function dropSend(slot: string, list: () => Promise<string[]>): Promise<string | null> {
  const send = load(slot);
  if (!send) return null;
  const key =
    send.key ??
    (await added(send, list).catch((err: unknown) => {
      // Epic disparu ou devenu inaccessible : la réponse ne changera plus, l'envoi doit pouvoir s'oublier.
      if (err instanceof NumeriskError && !err.uncertain && !["offline", "auth", "rate"].includes(err.kind)) return null;
      throw err;
    }));
  if (key) update(slot, { ...send, key });
  else localStorage.removeItem(PREFIX + slot);
  return key;
}

async function settle(send: Send, list: () => Promise<string[]>): Promise<string | null> {
  const end = performance.now() + settleLeft(send.at);
  for (;;) {
    const key = await added(send, list);
    const left = end - performance.now();
    if (key || left <= 0) return key;
    await new Promise((r) => setTimeout(r, Math.min(left, POLL_MS)));
  }
}

/** À appeler sous `sendLock`, et à clore par `finishSend`. Rend la clé de ce qui a été créé, une seule fois. */
export async function sendOnce({
  slot,
  text,
  scope = "",
  since,
  list,
  send,
  refuseTwin = false,
}: {
  slot: string;
  text: string;
  scope?: string;
  /** Ouverture du formulaire : le même envoi fini depuis, ailleurs, est celui-ci. */
  since: number;
  /** Clés de tout ce qui porte ce texte chez Numérisk, relu à l'instant. */
  list: () => Promise<string[]>;
  send: () => Promise<string>;
  refuseTwin?: boolean;
}): Promise<string> {
  const last = load(slot);
  if (last && last.text === text && last.scope === scope) {
    if (last.key && (!last.doneAt || last.doneAt > since)) return last.key;
    const key = last.doneAt ? null : await settle(last, list);
    if (key) {
      update(slot, { ...last, key });
      return key;
    }
  }
  const known = await list();
  if (refuseTwin && known.length) throw new TwinError(known.at(-1)!);
  if (sessionStatus() !== "connected") throw new NumeriskError("auth");
  const sent: Send = { at: Date.now(), text, scope, known };
  store(PREFIX + slot, sent);
  let key: string | null;
  try {
    key = await send();
  } catch (err) {
    if (!(err instanceof NumeriskError) || !err.uncertain) {
      localStorage.removeItem(PREFIX + slot);
      throw err;
    }
    key = await added(sent, list).catch(() => null);
    if (!key) throw err;
  }
  update(slot, { ...sent, key });
  return key;
}
