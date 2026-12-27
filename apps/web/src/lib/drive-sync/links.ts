import { useSyncExternalStore } from "react";
import { DRIVE_FULL_SCOPE, requestAccessToken } from "@/lib/google-drive";
import { getLastVaultReady, isWorkerReady } from "@/lib/trpc/browser-link";
import { trpcVanillaClient } from "@/lib/trpc/client";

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

/** Liaisons suspendues le temps d'une vérification, telles qu'elles doivent redevenir : un second déplacement les relit ici. */
const checking = new Map<string, DriveSyncLink>();

/**
 * Un dossier renommé ou déplacé emporte ses liaisons : sans ça, la passe suivante le trouverait vide. Déplacé sur un
 * homonyme il fusionne : la liaison de l'un ou de l'autre couvrirait des notes que personne n'a demandé d'envoyer.
 */
export function followFolderRename(oldPath: string, newPath: string): void {
  const vaultId = getLastVaultReady()?.vaultId;
  if (!vaultId) return;
  const touched = readLinks(vaultId)
    .filter((l) => covers(oldPath, l.vaultFolder) || covers(newPath, l.vaultFolder))
    .map((l) => ({
      ...(checking.get(l.id) ?? l),
      vaultFolder: covers(oldPath, l.vaultFolder) ? newPath + l.vaultFolder.slice(oldPath.length) : l.vaultFolder,
    }));
  // Suspendues tout de suite : une passe pendant la vérification enverrait déjà les notes.
  for (const l of touched) {
    checking.set(l.id, l);
    patchLink(vaultId, l.id, { vaultFolder: l.vaultFolder, enabled: false, lastError: "Dossier déplacé, contenu à vérifier avant de réactiver la liaison" });
  }
  for (const l of touched) void resumeIfOnlySynced(vaultId, l);
}

async function resumeIfOnlySynced(vaultId: string, link: DriveSyncLink): Promise<void> {
  let refused = linkConflict(vaultId, link.vaultFolder, undefined, link.id);
  try {
    const [local, state] = await Promise.all([
      trpcVanillaClient.driveSync.localFiles.query({ prefix: link.vaultFolder }),
      trpcVanillaClient.driveSync.stateList.query({ linkId: link.id }),
    ]);
    if (getLastVaultReady()?.vaultId !== vaultId) throw new Error("coffre changé pendant la vérification");
    const synced = new Set(state.map((s) => s.entityId));
    if (local.some((l) => !synced.has(l.entityId))) {
      refused ??= `« ${link.vaultFolder} » contient des notes jamais synchronisées. Réactivez la liaison pour les envoyer aussi sur Drive.`;
    }
  } catch (err) {
    console.warn("[drive-sync] vérification du dossier déplacé", err);
    refused ??= `Contenu de « ${link.vaultFolder} » non vérifié après son déplacement. Réactivez la liaison pour tout envoyer sur Drive.`;
  }
  // Déplacé de nouveau entre-temps : la vérification suivante tranche.
  if (checking.get(link.id) !== link) return;
  checking.delete(link.id);
  if (refused) {
    patchLink(vaultId, link.id, { enabled: false, lastError: refused });
    window.dispatchEvent(new CustomEvent<DriveSyncDone>(DRIVE_SYNC_DONE_EVENT, { detail: { linkId: link.id, error: refused } }));
    return;
  }
  patchLink(vaultId, link.id, { enabled: link.enabled, lastError: link.lastError });
  requestDriveSync();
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
