/**
 * IndexedDB partagée avec le service worker (push mail, badge). Base **dédiée**
 * (`supernote-sw`), jamais celle des handles de coffre : un changement de
 * version ici ne doit jamais toucher au coffre.
 */

const DB_NAME = "supernote-sw";
const STORE = "kv";

export type SwKvKey = "gmailToken" | "mailHistoryId" | "badgeCount" | "pushServer" | `outgoing:${string}`;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest): Promise<T | undefined> {
  if (typeof indexedDB === "undefined") return undefined;
  const db = await open();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = op(tx.objectStore(STORE));
      // Pas `req.onsuccess` : un quota dépassé n'échoue parfois qu'à la validation de la transaction.
      tx.oncomplete = () => resolve(req.result as T | undefined);
      tx.onabort = () => reject(tx.error ?? req.error);
    });
  } finally {
    db.close();
  }
}

export const swKvGet = <T>(key: SwKvKey) => run<T>("readonly", (s) => s.get(key));
export const swKvSet = async (key: SwKvKey, value: unknown) => void (await run("readwrite", (s) => s.put(value, key)));
export const swKvDelete = async (key: SwKvKey) => void (await run("readwrite", (s) => s.delete(key)));

export function setBadge(n: number): void {
  void swKvSet("badgeCount", n).catch(() => undefined);
  if (!("setAppBadge" in navigator)) return;
  void (n > 0 ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => undefined);
}
