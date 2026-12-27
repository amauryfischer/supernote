/**
 * pendingStore — durable journal of locally-produced sync ops that have not
 * been acknowledged by the server yet.
 *
 * Why: the OnlineSyncClient buffers ops in memory behind a debounce. A tab
 * closed (or crashed) right after an edit would lose those ops FOREVER —
 * the worker never re-emits them and the device has already been seeded, so
 * the server would simply never learn about that edit. Persisting the buffer
 * lets the next session push what the previous one couldn't.
 *
 * Bounded: payloads embed full entity bodies, and localStorage is ~5 MB. If
 * the journal outgrows the budget (long offline streak with heavy edits), its
 * upserts are dropped and re-read from the vault on next connect. Deletes stay:
 * the vault no longer holds the row, so nothing could ever re-emit them.
 * `save` reports the drop via "overflow".
 */

import { reduceLatestPerEntity, type EntityOp } from "@supernote/sync";

const MAX_UPSERTS = 500;
const MAX_BYTES = 2 * 1024 * 1024;

function storageKey(vaultKey: string): string {
  return `supernote.onlineSync.pending.${vaultKey}`;
}

export type PendingSaveResult = "ok" | "overflow";

/** Load the journal for a vault. Corrupt/absent → empty. */
export function loadPendingOps(vaultKey: string): EntityOp[] {
  try {
    const raw = localStorage.getItem(storageKey(vaultKey));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (op): op is EntityOp =>
        !!op &&
        typeof op === "object" &&
        typeof (op as EntityOp).opId === "string" &&
        typeof (op as EntityOp).entityId === "string",
    );
  } catch {
    return [];
  }
}

/** Entités encore supprimées à la fin du journal : rejouer la suppression d'une entité recréée depuis l'effacerait. */
export function standingDeletes(ops: EntityOp[]): EntityOp[] {
  return [...reduceLatestPerEntity(ops).values()].filter((op) => op.kind === "delete");
}

/**
 * Persist the journal. On overflow only the deletes are kept (caller should
 * schedule a re-seed for the rest — see module doc).
 */
export function savePendingOps(vaultKey: string, ops: EntityOp[]): PendingSaveResult {
  const key = storageKey(vaultKey);
  try {
    if (ops.length === 0) {
      localStorage.removeItem(key);
      return "ok";
    }
    if (ops.filter((op) => op.kind === "upsert").length <= MAX_UPSERTS) {
      const json = JSON.stringify(ops);
      if (json.length <= MAX_BYTES) {
        localStorage.setItem(key, json);
        return "ok";
      }
    }
  } catch {
    /* quota dépassé : même repli qu'un débordement */
  }
  try {
    // Retiré d'abord : c'est la place qu'il libère qui laisse écrire les suppressions sous quota.
    localStorage.removeItem(key);
    const deletes = standingDeletes(ops);
    if (deletes.length > 0) localStorage.setItem(key, JSON.stringify(deletes));
  } catch (err) {
    console.warn("[online-sync] suppressions en attente non enregistrées, gardées en mémoire seulement", err);
  }
  return "overflow";
}

/** Note modifiée ici, trop lourde pour le serveur : elle reste dans le coffre, les autres appareils gardent l'ancienne version. */
export interface TooLargeOp {
  entityId: string;
  path: string;
  ts: number;
}

const TOO_LARGE_KEY = "supernote.onlineSync.tooLarge";
const TOO_LARGE_EVENT = "supernote:sync-too-large";

/** Salon vu d'un coffre local ; `mount` : salon monté dans ce coffre. */
export const localRoomKey = (vaultId: string, room: string, mount = false) => `${vaultId}|${mount ? "mount" : "main"}|${room}`;

function readTooLarge(): Record<string, TooLargeOp[]> {
  try {
    return (JSON.parse(localStorage.getItem(TOO_LARGE_KEY) ?? "{}") as Record<string, TooLargeOp[]> | null) ?? {};
  } catch {
    return {};
  }
}

export const loadTooLarge = (roomKey: string): TooLargeOp[] => readTooLarge()[roomKey] ?? [];

export function saveTooLarge(roomKey: string, list: TooLargeOp[]): void {
  const all = readTooLarge();
  if (list.length > 0) all[roomKey] = list;
  else delete all[roomKey];
  try {
    localStorage.setItem(TOO_LARGE_KEY, JSON.stringify(all));
  } catch (err) {
    console.warn("[online-sync] note trop lourde non signalée", err);
  }
  window.dispatchEvent(new CustomEvent(TOO_LARGE_EVENT));
}

export function subscribeTooLarge(cb: () => void): () => void {
  window.addEventListener(TOO_LARGE_EVENT, cb);
  return () => window.removeEventListener(TOO_LARGE_EVENT, cb);
}

/** Message de statut pour ce coffre : son salon et ceux qu'il monte. */
export function tooLargeMessage(vaultId: string, mainRoom: string): string | null {
  const paths = Object.entries(readTooLarge())
    .filter(([key]) => key === localRoomKey(vaultId, mainRoom) || key.startsWith(localRoomKey(vaultId, "", true)))
    .flatMap(([, list]) => list.map((o) => o.path));
  if (paths.length === 0) return null;
  return paths.length === 1
    ? `« ${paths[0]} » dépasse 32 Mo : ses modifications restent sur cet appareil.`
    : `${paths.length} notes dépassent 32 Mo, leurs modifications restent sur cet appareil : ${paths.slice(0, 3).join(", ")}${paths.length > 3 ? "…" : ""}`;
}

/** Drop the journal (after a successful push of everything). */
export function clearPendingOps(vaultKey: string): void {
  try {
    localStorage.removeItem(storageKey(vaultKey));
  } catch {
    /* ignore */
  }
}
