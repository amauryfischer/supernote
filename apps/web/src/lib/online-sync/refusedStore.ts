/**
 * Ops reçues que ce coffre a refusées (disque en erreur), gardées pour être rejouées : le curseur de synchro les a
 * dépassées, le serveur ne les renverra plus. En IndexedDB, une op de canvas dépassant à elle seule le localStorage.
 */

import type { StoredOp } from "@supernote/sync";

const STORE = "refused";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("supernote-online-sync", 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

const roomRange = (room: string) => IDBKeyRange.bound([room], [room, []]);

/** Une clé par op : deux onglets du même coffre n'écrasent pas la file l'un de l'autre. */
export const refusedStore = (room: string) => ({
  load: async (): Promise<StoredOp[]> =>
    ((await run<StoredOp[]>("readonly", (s) => s.getAll(roomRange(room)))) ?? []).sort((a, b) => a.seq - b.seq),
  add: async (ops: StoredOp[]): Promise<void> =>
    void (await run("readwrite", (s) => ops.forEach((op) => s.put(op, [room, op.opId])))),
  remove: async (opIds: string[]): Promise<void> =>
    void (await run("readwrite", (s) => opIds.forEach((id) => s.delete([room, id])))),
  clear: async (): Promise<void> => void (await run("readwrite", (s) => s.delete(roomRange(room)))),
});
