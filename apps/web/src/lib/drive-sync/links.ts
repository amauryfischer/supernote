import { useSyncExternalStore } from "react";
import { DRIVE_FULL_SCOPE, requestAccessToken } from "@/lib/google-drive";
import { getLastVaultReady, isWorkerReady } from "@/lib/trpc/browser-link";
import { trpcVanillaClient } from "@/lib/trpc/client";
import { sanitizeFolderPath } from "@/lib/vault-worker/path-utils";

/** Liaisons « dossier du coffre ↔ dossier Drive », propres à l'appareil, rangées par coffre. */

export interface DriveSyncLink {
  id: string;
  vaultFolder: string;
  driveFolderId: string;
  driveFolderPath: string;
  /** Drive partagé qui contient le dossier ; absent pour Mon Drive et « Partagés avec moi ». */
  driveId?: string;
  enabled: boolean;
  lastSyncAt?: number;
  /** "pause" = pas de jeton Drive en cache, attend un clic pour la popup Google. */
  lastError?: string;
  /** Déplacement de dossier pas encore vérifié, et l'état à rendre ensuite. Persisté : un rechargement reprend la vérification. */
  moving?: { from: string; to: string; merged: boolean; done?: boolean; enabled: boolean; lastError?: string };
}

const KEY = "supernote.driveSync.links";
export const DRIVE_SYNC_LINKS_EVENT = "supernote:drive-sync-links";
export const DRIVE_SYNC_REQUEST_EVENT = "supernote:drive-sync-request";
export const DRIVE_SYNC_OPEN_EVENT = "supernote:drive-sync-open";
/** Fin de passe d'une liaison ; `error` absent = réussite. */
export const DRIVE_SYNC_DONE_EVENT = "supernote:drive-sync-done";
export interface DriveSyncDone {
  linkId: string;
  error?: string;
}
// Filet si le runner ne répond jamais ; une première passe sur un gros dossier peut durer plusieurs minutes.
const SYNC_NOW_TIMEOUT_MS = 10 * 60_000;

function readAll(): Record<string, DriveSyncLink[]> {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? (parsed as Record<string, DriveSyncLink[]>) : {};
  } catch {
    return {};
  }
}

export function readLinks(vaultId: string): DriveSyncLink[] {
  const links = readAll()[vaultId];
  return Array.isArray(links) ? links : [];
}

export function writeLinks(vaultId: string, links: DriveSyncLink[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...readAll(), [vaultId]: links }));
  } catch {
    /* stockage indisponible : la liaison ne survivra pas au rechargement */
  }
  window.dispatchEvent(new CustomEvent(DRIVE_SYNC_LINKS_EVENT));
}

export function patchLink(vaultId: string, id: string, patch: Partial<DriveSyncLink>): void {
  writeLinks(vaultId, readLinks(vaultId).map((l) => (l.id === id ? { ...l, ...patch } : l)));
}

const RETRY_CHECK_MS = 15_000;
let moves: Promise<unknown> = Promise.resolve();
let retryCheck: number | undefined;

/** Un déplacement ou une vérification à la fois : chacun lit l'état laissé par le précédent. */
function inOrder<T>(job: () => Promise<T>): Promise<T> {
  const next = moves.then(job);
  moves = next.catch(() => undefined);
  return next;
}

const folderExists = async (path: string) => (await trpcVanillaClient.vault.folders.list.query()).some((f) => f.path === path);

/**
 * Déplace un dossier par `move` et emporte ses liaisons. Elles sont suspendues avant : `move` peut expirer alors que le
 * worker termine, et déplacé sur un homonyme le dossier fusionne, avec des notes que personne n'a demandé d'envoyer.
 */
export function followFolderRename<T>(oldPath: string, newPath: string, move: () => Promise<T>): Promise<T> {
  const [from, to] = [sanitizeFolderPath(oldPath), sanitizeFolderPath(newPath)];
  return inOrder(async () => {
    const vaultId = getLastVaultReady()?.vaultId;
    if (!vaultId) return move();
    await settleMoves(vaultId);
    if (readLinks(vaultId).some((l) => l.moving)) throw new Error("Le déplacement de dossier précédent n'est pas terminé, réessayez.");
    const ids = new Set(readLinks(vaultId).filter((l) => covers(from, l.vaultFolder) || covers(to, l.vaultFolder)).map((l) => l.id));
    if (!ids.size) return move();
    const touched = () => readLinks(vaultId).filter((l) => ids.has(l.id));
    const mark = (patch: Partial<NonNullable<DriveSyncLink["moving"]>>) => {
      for (const l of touched()) if (l.moving) patchLink(vaultId, l.id, { moving: { ...l.moving, ...patch } });
    };
    for (const l of touched()) {
      patchLink(vaultId, l.id, {
        enabled: false,
        lastError: "Dossier déplacé, vérification du contenu en cours",
        moving: { from, to, merged: true, enabled: l.enabled, lastError: l.lastError },
      });
    }
    if (touched().some((l) => l.enabled)) throw new Error("Stockage du navigateur plein : liaison Drive impossible à suspendre, dossier non déplacé.");
    try {
      mark({ merged: await folderExists(to).catch(() => true) });
      const result = await move();
      mark({ done: true });
      return result;
    } finally {
      void inOrder(() => settleMoves(vaultId));
    }
  });
}

/** Reprend les vérifications laissées par un rechargement ou un worker muet. */
export function resumeMoves(vaultId: string): void {
  if (readLinks(vaultId).some((l) => l.moving)) void inOrder(() => settleMoves(vaultId));
}

async function settleMoves(vaultId: string): Promise<void> {
  const current = () => getLastVaultReady()?.vaultId === vaultId;
  const pending = readLinks(vaultId).filter((l) => l.moving);
  if (!pending.length || !current()) return;
  try {
    for (const { id, vaultFolder, moving } of pending) {
      if (!moving) continue;
      const { from, to, merged } = moving;
      let done = moving.done;
      if (!done) {
        // Répond une fois le déplacement fini dans le worker : avant, la base montre encore l'ancien état.
        await trpcVanillaClient.driveSync.localPointers.query({ prefix: from });
        done = (await folderExists(to)) && (!merged || !(await folderExists(from)));
        if (!current()) return;
      }
      if (done && covers(from, vaultFolder)) patchLink(vaultId, id, { vaultFolder: to + vaultFolder.slice(from.length) });
    }
  } catch (err) {
    console.warn("[drive-sync] déplacement de dossier pas encore vérifiable", err);
    window.clearTimeout(retryCheck);
    retryCheck = window.setTimeout(() => resumeMoves(vaultId), RETRY_CHECK_MS);
    return;
  }
  for (const { id } of pending) {
    const link = readLinks(vaultId).find((l) => l.id === id);
    if (!link?.moving) continue;
    const { merged, enabled, lastError } = link.moving;
    const refused = linkConflict(vaultId, link.vaultFolder, undefined, id) ?? (merged ? await unsyncedNotes(link) : null);
    if (!current()) return;
    patchLink(vaultId, id, { enabled: enabled && !refused, lastError: refused ?? lastError, moving: undefined });
    if (refused) window.dispatchEvent(new CustomEvent<DriveSyncDone>(DRIVE_SYNC_DONE_EVENT, { detail: { linkId: id, error: refused } }));
  }
  requestDriveSync();
}

/** Raison de laisser la liaison coupée si son dossier contient des notes jamais envoyées, `null` sinon. */
async function unsyncedNotes(link: DriveSyncLink): Promise<string | null> {
  try {
    const [local, state] = await Promise.all([
      trpcVanillaClient.driveSync.localFiles.query({ prefix: link.vaultFolder }),
      trpcVanillaClient.driveSync.stateList.query({ linkId: link.id }),
    ]);
    const synced = new Set(state.map((s) => s.entityId));
    if (local.every((l) => synced.has(l.entityId))) return null;
    return `« ${link.vaultFolder} » contient des notes jamais synchronisées. Réactivez la liaison pour les envoyer aussi sur Drive.`;
  } catch (err) {
    console.warn("[drive-sync] vérification du dossier déplacé", err);
    return `Contenu de « ${link.vaultFolder} » non vérifié après son déplacement. Réactivez la liaison pour tout envoyer sur Drive.`;
  }
}

export function requestDriveSync(linkId?: string): void {
  window.dispatchEvent(new CustomEvent(DRIVE_SYNC_REQUEST_EVENT, { detail: { linkId } }));
}

/** À appeler depuis un geste : la popup Google n'est permise que là si l'accès a expiré. Se résout à la fin de la passe. */
export async function syncLinkNow(clientId: string, vaultId: string, linkId: string): Promise<void> {
  // Le runner ignore une liaison désactivée et un coffre pas prêt : sans ce refus, le bouton attendrait pour rien.
  if (!readLinks(vaultId).find((l) => l.id === linkId)?.enabled) throw new Error("Liaison désactivée");
  if (!isWorkerReady()) throw new Error("Coffre pas encore prêt");
  await requestAccessToken(clientId, { scope: DRIVE_FULL_SCOPE });
  patchLink(vaultId, linkId, { lastError: undefined });
  const done = new Promise<void>((resolve, reject) => {
    const finish = (error?: string) => {
      window.clearTimeout(timer);
      window.removeEventListener(DRIVE_SYNC_DONE_EVENT, onDone);
      if (error) reject(new Error(error === "pause" ? "Accès Drive à renouveler" : error));
      else resolve();
    };
    const onDone = (e: Event) => {
      const d = (e as CustomEvent<DriveSyncDone>).detail;
      if (d.linkId === linkId) finish(d.error);
    };
    const timer = window.setTimeout(() => finish("Synchro sans réponse"), SYNC_NOW_TIMEOUT_MS);
    window.addEventListener(DRIVE_SYNC_DONE_EVENT, onDone);
  });
  requestDriveSync(linkId);
  return done;
}

const covers = (parent: string, path: string) => path === parent || path.startsWith(`${parent}/`);

/** Raison de refuser une liaison : deux liaisons sur les mêmes notes les enverraient à deux endroits du Drive. */
export function linkConflict(vaultId: string, vaultFolder: string, driveFolderId?: string, ignoreId?: string): string | null {
  for (const l of readLinks(vaultId)) {
    if (l.id === ignoreId) continue;
    if (l.vaultFolder === vaultFolder) return `« ${vaultFolder} » est déjà synchronisé avec ${l.driveFolderPath}.`;
    if (covers(l.vaultFolder, vaultFolder) || covers(vaultFolder, l.vaultFolder)) {
      return `« ${vaultFolder} » chevauche la liaison « ${l.vaultFolder} » → ${l.driveFolderPath}.`;
    }
    if (driveFolderId && l.driveFolderId === driveFolderId) return `Ce dossier Drive est déjà lié à « ${l.vaultFolder} ».`;
  }
  return null;
}

/**
 * `null` si la liaison est créée, sinon la raison du refus. Relier un dossier déjà lié change son dossier Drive :
 * nouvelle liaison, état oublié, pour qu'une passe en cours sur l'ancienne n'écrive jamais dans la nouvelle.
 */
export function addLink(vaultId: string, vaultFolder: string, folder: { id: string; path: string; driveId?: string }): string | null {
  const links = readLinks(vaultId);
  const replaced = links.find((l) => l.vaultFolder === vaultFolder);
  if (replaced?.driveFolderId === folder.id) return null;
  const conflict = linkConflict(vaultId, vaultFolder, folder.id, replaced?.id);
  if (conflict) return conflict;
  const link: DriveSyncLink = {
    id: crypto.randomUUID(),
    vaultFolder,
    driveFolderId: folder.id,
    driveFolderPath: folder.path,
    ...(folder.driveId ? { driveId: folder.driveId } : {}),
    enabled: true,
  };
  writeLinks(vaultId, [...links.filter((l) => l !== replaced), link]);
  if (replaced) {
    void trpcVanillaClient.driveSync.stateClearLink
      .mutate({ linkId: replaced.id })
      .catch((err: unknown) => console.warn("[drive-sync] état de l'ancienne liaison", err));
  }
  requestDriveSync(link.id);
  return null;
}

/** Ouvre le choix du dossier Drive pour `vaultFolder` ; à appeler depuis un geste (la popup Google en dépend). */
export function openDriveSyncFor(vaultFolder: string): void {
  window.dispatchEvent(new CustomEvent(DRIVE_SYNC_OPEN_EVENT, { detail: { vaultFolder } }));
}

const subscribeLinks = (cb: () => void) => {
  window.addEventListener(DRIVE_SYNC_LINKS_EVENT, cb);
  window.addEventListener("supernote:vault-ready", cb);
  return () => {
    window.removeEventListener(DRIVE_SYNC_LINKS_EVENT, cb);
    window.removeEventListener("supernote:vault-ready", cb);
  };
};

/** Liaison active du dossier `path` (lui-même, pas un parent), pour le repère de l'arbre. */
export function useDriveLink(path: string): DriveSyncLink | null {
  const json = useSyncExternalStore(
    subscribeLinks,
    () => {
      const vaultId = getLastVaultReady()?.vaultId;
      const link = vaultId ? readLinks(vaultId).find((l) => l.vaultFolder === path) : undefined;
      return link ? JSON.stringify(link) : "";
    },
    () => "",
  );
  return json ? (JSON.parse(json) as DriveSyncLink) : null;
}
