import type { DriveSyncLocalFile, DriveSyncPointer, DriveSyncStateRow } from "@supernote/ipc";
import { getLastVaultReady } from "@/lib/trpc/browser-link";
import { trpcVanillaClient } from "@/lib/trpc/client";
import { linkConflict, readLinks, type DriveSyncLink } from "./links";
import {
  assertFolderAlive,
  downloadText,
  ensureFolderPath,
  isTrashed,
  listFolderTree,
  moveRename,
  trash,
  uploadContent,
  uploadNew,
  type NativeFile,
  type RemoteFile,
} from "./drive-api";

export interface DriveSyncReport {
  /** Dossier du coffre réellement synchronisé : diffère de la liaison si le dossier a été renommé ou déplacé. */
  vaultFolder: string;
  uploaded: number;
  downloaded: number;
  conflicts: number;
  deleted: number;
  errors: number;
  /** Laissées telles quelles des deux côtés : leur version locale est périmée. */
  held: number;
}

const rpc = trpcVanillaClient.driveSync;

/** Coffre ou dossier lié changé en cours de passe : rien d'anormal, le runner relance. */
export class PassInterrupted extends Error {}

const dirOf = (rel: string) => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "");
const baseOf = (rel: string) => rel.slice(rel.lastIndexOf("/") + 1);

const frontmatterId = (content: string): string | null => {
  if (!content.startsWith("---")) return null;
  const end = content.indexOf("\n---", 3);
  const match = /^id:\s*["']?([^"'\s]+)["']?\s*$/m.exec(content.slice(0, end < 0 ? undefined : end));
  return match?.[1] ?? null;
};

const withoutId = (content: string) => content.replace(/^(---[\s\S]*?)^id:.*\n/m, "$1");

const stemOf = (rel: string) => baseOf(rel).replace(/\.(md|markdown)$/i, "");

/**
 * Nouveau chemin du dossier lié, déduit de là où ses notes sont passées. `null` : notes supprimées pour de bon,
 * la passe applique ces suppressions. Lève si elles existent encore sans chemin commun.
 */
async function relocatedFolder(state: DriveSyncStateRow[], prefix: string): Promise<string | null> {
  const located = await rpc.locate.query({ ids: state.map((s) => s.entityId) });
  if (!located.length) return null;
  const relById = new Map(state.map((s) => [s.entityId, s.relPath]));
  const prefixes = new Set<string>();
  for (const { entityId, filePath } of located) {
    const rel = relById.get(entityId);
    if (rel && filePath.endsWith(`/${rel}`)) prefixes.add(filePath.slice(0, -(rel.length + 1)));
  }
  if (prefixes.size !== 1) throw new Error(`Les notes de « ${prefix} » ont été déplacées ailleurs dans le coffre. Rien n'a été supprimé ; reliez le nouveau dossier.`);
  return [...prefixes][0]!;
}

/**
 * Une passe de synchro dans les deux sens pour une liaison (tableau de décision de la spec 2026-11-06).
 * `stale` : entités dont une version reçue en ligne attend encore, et son chemin. Les envoyer, les reprendre de Drive
 * ou les mettre à la corbeille écraserait cette version.
 */
export async function syncLink(clientId: string, vaultId: string, link: DriveSyncLink, stale: ReadonlyMap<string, string>): Promise<DriveSyncReport> {
  // Dossier retiré, supprimé ou plus partagé : 404 ou corbeille → aucune passe.
  await assertFolderAlive(clientId, link.driveFolderId);
  const [tree, state] = await Promise.all([
    listFolderTree(clientId, link.driveFolderId, link.driveId),
    rpc.stateList.query({ linkId: link.id }),
  ]);
  const readLocal = (prefix: string) => Promise.all([rpc.localFiles.query({ prefix }), rpc.localPointers.query({ prefix })]);
  let prefix = link.vaultFolder;
  let [local, pointers] = await readLocal(prefix);

  // Plus aucune note sous le dossier lié alors qu'elles existent ailleurs : renommé sur un autre appareil (ici,
  // `followFolderRename` suit). Les pointeurs, propres à chaque appareil, ne suivent pas le renommage : ignorés.
  // On ne suit qu'un dossier qui ne contient que ces notes, sinon on enverrait sur Drive des notes étrangères.
  const mdRows = state.filter((s) => s.driveMd5 !== NATIVE);
  if (mdRows.length && !local.length) {
    const moved = await relocatedFolder(mdRows, prefix);
    if (moved) {
      const [movedLocal, movedPointers] = await readLocal(moved);
      const stateIds = new Set(state.map((s) => s.entityId));
      const refused =
        linkConflict(vaultId, moved, undefined, link.id) ??
        (movedLocal.some((l) => !stateIds.has(l.entityId)) ? `« ${moved} » contient d'autres notes.` : null);
      if (refused) throw new Error(`Les notes de « ${prefix} » sont passées dans « ${moved} ». ${refused} Rien n'a été supprimé ; reliez le bon dossier.`);
      prefix = moved;
      [local, pointers] = [movedLocal, movedPointers];
    }
  }
  // Note sortie du dossier mais toujours dans le coffre : sa copie Drive reste, figée. La mettre à la corbeille ferait
  // supprimer la note par un autre appareil lié qui n'a pas encore reçu le déplacement.
  const presentIds = new Set([...local, ...pointers].map((l) => l.entityId));
  const missing = state.filter((s) => !presentIds.has(s.entityId)).map((s) => s.entityId);
  const elsewhere = new Set(missing.length ? (await rpc.locate.query({ ids: missing })).map((p) => p.entityId) : []);
  const { files: remote, natives, folders } = tree;

  const report: DriveSyncReport = { vaultFolder: prefix, uploaded: 0, downloaded: 0, conflicts: 0, deleted: 0, errors: 0, held: 0 };
  const relOf = (filePath: string) => filePath.slice(prefix.length + 1);
  const pathOf = (rel: string) => `${prefix}/${rel}`;
  const [mdState, nativeState] = [mdRows, state.filter((s) => s.driveMd5 === NATIVE)];
  const localById = new Map(local.map((l) => [l.entityId, l]));
  const remoteById = new Map(remote.map((r) => [r.id, r]));
  const claimedLocal = new Set<string>();
  const held = new Set<string>();
  const hold = (entityId: string) => stale.has(entityId) && !!held.add(entityId);
  const claimedRemote = new Set<string>();

  const agree = (entityId: string, driveFileId: string, relPath: string, driveMd5: string, localHash: string) =>
    rpc.stateUpsert.mutate({ linkId: link.id, driveFileId, entityId, relPath, driveMd5, localHash, syncedAt: Date.now() });

  // Accord provisoire « Drive vu, envoi dû » : si l'envoi qui suit échoue, la passe suivante renvoie la note au lieu
  // de la réimporter ou de refaire une copie de conflit à chaque passe.
  const agreePending = (entityId: string, r: RemoteFile) => agree(entityId, r.id, r.relPath, r.md5, "");

  const pushNew = async (l: DriveSyncLocalFile) => {
    const rel = relOf(l.filePath);
    const parent = await ensureFolderPath(clientId, folders, dirOf(rel));
    const created = await uploadNew(clientId, parent, baseOf(rel), l.content);
    await agree(l.entityId, created.id, rel, created.md5, l.fileHash);
    report.uploaded++;
  };

  // Le chemin local fait foi : le nom de fichier suit le titre de la note.
  const alignDrivePath = async (r: RemoteFile, rel: string) => {
    if (r.relPath === rel) return;
    const parent = await ensureFolderPath(clientId, folders, dirOf(rel));
    await moveRename(clientId, r.id, baseOf(rel), parent, r.parentId);
  };

  /** `l` = note locale lue en début de passe ; `title` = titre imposé (fichier renommé sur Drive). */
  const pull = async (r: RemoteFile, content: string, l?: DriveSyncLocalFile, title?: string) => {
    const res = await rpc.applyRemote.mutate({ entityId: l?.entityId, filePath: pathOf(r.relPath), content, expectedHash: l?.fileHash, title });
    await agreePending(res.entityId, r);
    // Frontmatter ajouté ou normalisé par le coffre : Drive reçoit le fichier tel qu'écrit, sinon écho sans fin.
    const md5 = res.content === content ? r.md5 : await uploadContent(clientId, r.id, res.content);
    const rel = relOf(res.filePath);
    await alignDrivePath(r, rel);
    await agree(res.entityId, r.id, rel, md5, res.fileHash);
    report.downloaded++;
  };

  // La note du coffre reste ; la version Drive devient une note sœur, rien n'est écrasé.
  const conflict = async (l: DriveSyncLocalFile, r: RemoteFile, driveContent: string) => {
    const rel = relOf(l.filePath);
    const day = new Date().toISOString().slice(0, 10);
    const conflictStem = `${stemOf(rel)} (conflit Drive ${day})`;
    const conflictRel = `${dirOf(rel) ? `${dirOf(rel)}/` : ""}${conflictStem}.md`;
    await rpc.applyRemote.mutate({ filePath: pathOf(conflictRel), content: withoutId(driveContent), title: conflictStem });
    await agreePending(l.entityId, r);
    const md5 = await uploadContent(clientId, r.id, l.content);
    await alignDrivePath(r, rel);
    await agree(l.entityId, r.id, rel, md5, l.fileHash);
    report.conflicts++;
  };

  const reconcile = async (l: DriveSyncLocalFile, r: RemoteFile, s: DriveSyncStateRow | null) => {
    const localChanged = !s || l.fileHash !== s.localHash;
    const driveChanged = !s || r.md5 !== s.driveMd5;
    const rel = relOf(l.filePath);
    if (s && !localChanged && !driveChanged) {
      if (rel !== s.relPath) {
        await alignDrivePath(r, rel);
        await agree(l.entityId, r.id, rel, r.md5, l.fileHash);
      } else if (r.relPath !== s.relPath) {
        // Renommé sur Drive (contenu identique) : le nom devient le titre, sinon le titre local le renommerait en retour.
        const renamed = baseOf(r.relPath) !== baseOf(s.relPath);
        await pull(r, l.content, l, renamed ? stemOf(r.relPath) : undefined);
      }
      return;
    }
    if (localChanged && !driveChanged) {
      const md5 = await uploadContent(clientId, r.id, l.content);
      await alignDrivePath(r, rel);
      await agree(l.entityId, r.id, rel, md5, l.fileHash);
      report.uploaded++;
      return;
    }
    const content = await downloadText(clientId, r.id);
    if (!localChanged) return pull(r, content, l);
    if (content === l.content) {
      await alignDrivePath(r, rel);
      return agree(l.entityId, r.id, rel, r.md5, l.fileHash);
    }
    return conflict(l, r, content);
  };

  // Coffre changé, liaison suspendue ou dossier lié renommé pendant la passe : elle s'arrête, sinon elle écrirait dans
  // le mauvais coffre, enverrait des notes refusées ou en ramènerait sous l'ancien chemin.
  const assertCurrent = () => {
    const current = readLinks(vaultId).find((l) => l.id === link.id);
    if (getLastVaultReady()?.vaultId !== vaultId || !current?.enabled || current.vaultFolder !== link.vaultFolder) {
      throw new PassInterrupted("Passe interrompue : coffre ou liaison changé entre-temps");
    }
  };

  const guarded = async (what: string, fn: () => Promise<unknown>) => {
    assertCurrent();
    try {
      await fn();
    } catch (err) {
      report.errors++;
      console.warn(`[drive-sync] ${what}`, err);
    }
  };

  const stalePaths = new Map([...stale].map(([id, path]) => [path, id]));
  for (const l of local) {
    if (!hold(l.entityId)) continue;
    claimedLocal.add(l.entityId);
    stalePaths.set(l.filePath, l.entityId);
  }

  for (const s of mdState) {
    const l = localById.get(s.entityId);
    const r = remoteById.get(s.driveFileId);
    if (l) claimedLocal.add(l.entityId);
    if (r) claimedRemote.add(r.id);
    if (hold(s.entityId)) continue;
    await guarded(s.relPath, async () => {
      if (l && r) return reconcile(l, r, s);
      // L'état ne part qu'après l'action : un échec réseau ne doit pas ressusciter une note supprimée.
      const forget = () => rpc.stateRemove.mutate({ linkId: link.id, driveFileId: s.driveFileId });
      if (!l && !r) return forget();
      if (l) {
        // Disparu de Drive : supprimer seulement une note restée telle quelle ET dans la corbeille Drive, seul filet.
        // Déplacée hors de portée ou plus partagée, elle ne se récupère nulle part : on la garde, et la passe suivante
        // l'envoie, ou adopte par son id le fichier qu'un autre appareil aura renvoyé entre-temps.
        if (l.fileHash === s.localHash && (await isTrashed(clientId, s.driveFileId))) {
          await rpc.deleteLocal.mutate({ entityId: l.entityId, expectedHash: l.fileHash });
          await forget();
          report.deleted++;
        } else {
          await forget();
        }
      } else if (r) {
        if (elsewhere.has(s.entityId)) return;
        // Supprimée du coffre : corbeille Drive (30 jours), sauf fichier modifié sur Drive entre-temps.
        if (r.md5 === s.driveMd5) {
          await trash(clientId, r.id);
          await forget();
          report.deleted++;
        } else await pull(r, await downloadText(clientId, r.id));
      }
    });
  }

  for (const r of remote) {
    if (claimedRemote.has(r.id)) continue;
    await guarded(r.relPath, async () => {
      const content = await downloadText(clientId, r.id);
      const id = frontmatterId(content);
      // Sans id dans le fichier, seul le chemin dit que c'est la même note : l'importer la doublerait.
      const awaited = id ?? stalePaths.get(pathOf(r.relPath));
      if (awaited && hold(awaited)) return;
      const byId = id && !claimedLocal.has(id) ? localById.get(id) : undefined;
      const byPath = byId ?? local.find((l) => !claimedLocal.has(l.entityId) && relOf(l.filePath) === r.relPath && l.content === content);
      if (byPath) {
        claimedLocal.add(byPath.entityId);
        return reconcile(byPath, r, null);
      }
      return pull(r, content);
    });
  }

  for (const l of local) {
    if (!claimedLocal.has(l.entityId)) await guarded(l.filePath, () => pushNew(l));
  }

  assertCurrent();
  await syncNatives(clientId, link.id, prefix, pointers, natives, nativeState, elsewhere, hold, report);
  report.held = held.size;
  return report;
}

/** Marque d'état d'un pointeur : pas de contenu à comparer, seul l'existence compte. */
export const NATIVE = "native";

async function syncNatives(
  clientId: string,
  linkId: string,
  prefix: string,
  pointers: DriveSyncPointer[],
  natives: NativeFile[],
  state: DriveSyncStateRow[],
  elsewhere: Set<string>,
  hold: (entityId: string) => boolean,
  report: DriveSyncReport,
) {
  const pointerById = new Map(pointers.map((p) => [p.entityId, p]));
  const nativeById = new Map(natives.map((n) => [n.id, n]));
  const seen = new Set<string>();
  const forget = (driveFileId: string) => rpc.stateRemove.mutate({ linkId, driveFileId });
  const place = async (n: NativeFile) => {
    const p = await rpc.putPointer.mutate({ filePath: `${prefix}/${n.relPath}`, content: n.pointer });
    await rpc.stateUpsert.mutate({
      linkId, driveFileId: n.id, entityId: p.entityId, relPath: n.relPath, driveMd5: NATIVE, localHash: NATIVE, syncedAt: Date.now(),
    });
    report.downloaded++;
  };
  for (const s of state) {
    seen.add(s.driveFileId);
    if (hold(s.entityId)) continue;
    const p = pointerById.get(s.entityId);
    const n = nativeById.get(s.driveFileId);
    try {
      if (p && n && n.relPath !== s.relPath) {
        // Renommé ou déplacé sur Drive : le pointeur suit. Nouveau posé avant l'ancien retiré, sinon un échec entre les deux
        // laisserait un état sans pointeur, et la passe suivante mettrait le vrai Google Doc à la corbeille.
        await place(n);
        await rpc.deleteLocal.mutate({ entityId: p.entityId });
      } else if (p && !n) {
        await rpc.deleteLocal.mutate({ entityId: p.entityId });
        await forget(s.driveFileId);
        report.deleted++;
      } else if (!p && n) {
        if (elsewhere.has(s.entityId)) continue;
        // Pointeur supprimé dans le coffre : le document part à la corbeille Drive (30 jours), comme une note.
        await trash(clientId, n.id);
        await forget(s.driveFileId);
        report.deleted++;
      } else if (!p && !n) await forget(s.driveFileId);
    } catch (err) {
      report.errors++;
      console.warn("[drive-sync] fichier Google", s.relPath, err);
    }
  }
  for (const n of natives) {
    if (seen.has(n.id)) continue;
    try {
      await place(n);
    } catch (err) {
      report.errors++;
      console.warn("[drive-sync] fichier Google", n.relPath, err);
    }
  }
}
