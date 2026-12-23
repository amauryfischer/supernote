/**
 * Octets des pièces jointes synchronisées (PDF, Office, image déposée…). Les ops
 * ne portent que la ligne et l'empreinte `fields.attachmentHash` ; les octets
 * passent par `/api/sync/blob`, rangés par empreinte (`attachmentBlobKey`).
 *
 * Réception : le worker n'insère la ligne qu'une fois le bon fichier sur disque.
 * Une op arrivée avant ses octets attend ici, en localStorage, et est rejouée
 * avec eux dès qu'ils sont sur le serveur. Le curseur de synchro, lui, avance
 * quand même : sans cette file, l'op serait perdue.
 */

import type { EntityOp } from "@supernote/sync";
import { attachmentBlobKey, isSyncedAttachment, sha256Hex } from "@/lib/attachments-path";
import { trpcVanillaClient } from "@/lib/trpc/client";
import { loadOnlineSyncConfig } from "./config-storage";
import { hasBlob, pullBlob, pushBlob } from "./client";

type Parked = { op: EntityOp; since: number; tries: number; next: number };
type Upload = { path: string; hash: string };

export type ApplyWithFiles = (ops: EntityOp[], files: Record<string, ArrayBuffer>) => Promise<string[]>;

const MAX_PARKED = 500;
const PARKED_TTL_MS = 30 * 24 * 3600_000;
const MAX_UPLOADS = 500;
// Limite de corps de `readBody` côté serveur (sync-backend.mjs).
const MAX_BLOB_BYTES = 32 * 1024 * 1024;
// Les visionneuses enregistrent 1 s après chaque modification : sans ce délai,
// chaque version laissait une copie complète sur le serveur.
const UPLOAD_QUIET_MS = 10_000;

const quietTimers = new Map<string, ReturnType<typeof setTimeout>>();
const onServer = new Set<string>();
let uploadChain: Promise<void> = Promise.resolve();

/** Salon courant ; jamais un montage (autre salon, autre client). */
function target() {
  const cfg = loadOnlineSyncConfig();
  return cfg.enabled && cfg.vaultKey ? cfg : null;
}

function readList<T>(key: string): T[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writeList<T>(key: string, list: T[], max: number): void {
  if (list.length > max) console.warn(`[attachments] file ${key} pleine, ${list.length - max} entrée(s) abandonnée(s)`);
  try {
    if (list.length === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(list.slice(-max)));
  } catch {
    /* quota : la prochaine op relancera */
  }
}

const uploadsKey = (vaultKey: string) => `supernote.onlineSync.pendingUploads.${vaultKey}`;
const parkedKey = (vaultKey: string) => `supernote.onlineSync.awaitingBytes.${vaultKey}`;

function hashOf(op: EntityOp): string {
  const h = op.payload?.fields["attachmentHash"];
  return typeof h === "string" ? h : "";
}

/** Op de pièce jointe dont les octets doivent voyager. */
export function attachmentUpload(op: EntityOp): Upload | null {
  if (op.kind !== "upsert" || !op.payload || !isSyncedAttachment(op.payload.filePath, op.payload.fields)) return null;
  const hash = hashOf(op);
  return hash ? { path: op.payload.filePath, hash } : null;
}

/**
 * Envoie les octets 10 s après la dernière version du même fichier, un envoi à
 * la fois (un dossier renommé en émet une op par pièce jointe). Noté d'abord
 * dans la file durable : un onglet fermé avant l'envoi le reprend au démarrage.
 */
export function scheduleUpload(upload: Upload): void {
  const t = target();
  if (!t || onServer.has(upload.hash)) return;
  const key = uploadsKey(t.vaultKey);
  writeList(key, [...readList<Upload>(key).filter((u) => u.hash !== upload.hash), upload], MAX_UPLOADS);
  clearTimeout(quietTimers.get(upload.path));
  quietTimers.set(
    upload.path,
    setTimeout(() => {
      quietTimers.delete(upload.path);
      queueUpload(upload);
    }, UPLOAD_QUIET_MS),
  );
}

function queueUpload(upload: Upload): Promise<void> {
  uploadChain = uploadChain.then(() => uploadOne(upload));
  return uploadChain;
}

async function uploadOne(upload: Upload): Promise<void> {
  const t = target();
  if (!t) return;
  const key = uploadsKey(t.vaultKey);
  const forget = () => writeList(key, readList<Upload>(key).filter((u) => u.hash !== upload.hash), MAX_UPLOADS);
  if (onServer.has(upload.hash)) return forget();
  try {
    if (!(await hasBlob(t, attachmentBlobKey(upload.hash)))) {
      let bytes: ArrayBuffer;
      try {
        ({ bytes } = (await trpcVanillaClient.vault.readFile.query({ path: upload.path })) as { bytes: ArrayBuffer });
      } catch {
        // Fichier renommé ou supprimé depuis : son op suivante portera le bon chemin.
        forget();
        return;
      }
      // Réécrit depuis l'op : cette version n'existe plus, la suivante a sa propre op.
      if ((await sha256Hex(bytes)) !== upload.hash) {
        forget();
        return;
      }
      if (bytes.byteLength > MAX_BLOB_BYTES) {
        console.warn("[attachments] trop gros pour le serveur de synchro, reste sur cet appareil", upload.path, bytes.byteLength);
        forget();
        return;
      }
      await pushBlob(t, attachmentBlobKey(upload.hash), bytes);
    }
    onServer.add(upload.hash);
    forget();
  } catch (err) {
    console.warn("[attachments] envoi au serveur de synchro échoué", upload.path, err);
  }
}

/** Envois restés en file (échec réseau, onglet fermé), hors ceux qui attendent encore leur délai. */
export async function retryUploads(): Promise<void> {
  const t = target();
  if (!t) return;
  for (const upload of readList<Upload>(uploadsKey(t.vaultKey))) {
    if (!quietTimers.has(upload.path)) await queueUpload(upload);
  }
}

/** Après un lot appliqué : met en attente les pièces jointes sans octets, retire celles qu'une op plus récente remplace. */
export function noteAppliedBatch(ops: EntityOp[], missing: string[]): void {
  const t = target();
  if (!t) return;
  const key = parkedKey(t.vaultKey);
  const latestTs = new Map<string, number>();
  for (const op of ops) latestTs.set(op.entityId, Math.max(op.ts, latestTs.get(op.entityId) ?? 0));
  const kept = readList<Parked>(key).filter((p) => (latestTs.get(p.op.entityId) ?? -1) < p.op.ts);
  const now = Date.now();
  const missingSet = new Set(missing);
  for (const op of ops) {
    if (missingSet.has(op.entityId) && op.ts === latestTs.get(op.entityId) && hashOf(op)) {
      kept.push({ op, since: now, tries: 0, next: now });
    }
  }
  writeList(key, kept, MAX_PARKED);
}

let retrying = false;

/** Rejoue, une à une, les ops en attente arrivées à échéance avec leurs octets tirés du serveur. */
export async function retryParked(apply: ApplyWithFiles): Promise<void> {
  const t = target();
  if (!t || retrying) return;
  retrying = true;
  try {
    const key = parkedKey(t.vaultKey);
    const now = Date.now();
    const due = readList<Parked>(key).filter((p) => p.next <= now && now - p.since < PARKED_TTL_MS);
    for (const p of due) {
      let done = false;
      try {
        const bytes = await pullBlob(t, attachmentBlobKey(hashOf(p.op)));
        if (bytes) done = !(await apply([p.op], { [p.op.entityId]: bytes })).includes(p.op.entityId);
      } catch (err) {
        console.warn("[attachments] reprise d'une pièce jointe en attente échouée", p.op.payload?.filePath, err);
      }
      // Relu à chaque tour : une op reçue entre-temps a pu remplacer celle-ci.
      // 15 s, 30 s, 1 min… : les octets d'un gros fichier arrivent souvent après son op.
      const backoff = Date.now() + Math.min(15 * 2 ** p.tries, 6 * 3600) * 1000;
      const list = readList<Parked>(key)
        .filter((q) => Date.now() - q.since < PARKED_TTL_MS && !(done && q.op.opId === p.op.opId))
        .map((q) => (!done && q.op.opId === p.op.opId ? { ...q, tries: q.tries + 1, next: backoff } : q));
      writeList(key, list, MAX_PARKED);
    }
  } finally {
    retrying = false;
  }
}
