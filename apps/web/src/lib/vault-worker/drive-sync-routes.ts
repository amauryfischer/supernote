/**
 * Routes `driveSync.*` : état local de la synchro dossier ↔ Google Drive et
 * écritures de notes venues de Drive. Le réseau Drive se fait sur le thread
 * principal (`lib/drive-sync/`) ; les écritures passent par les routes
 * `entities.*` pour déclencher les hooks (salon en ligne, autres appareils).
 */

import type { DriveSyncLocalFile, DriveSyncStateRow } from "@supernote/ipc";
import type { Database } from "./sqlite-adapter";
import type { RouteHandler } from "./worker-router";
import { row, rows } from "./sql";
import { hashContent, parseFrontmatter } from "./fsa-file-io";

interface DriveSyncDeps {
  readText(path: string): Promise<string>;
  create(input: unknown): Promise<unknown>;
  update(input: unknown): Promise<unknown>;
  remove(input: unknown): Promise<unknown>;
  /** Écrit un fichier pièce jointe et l'adopte comme note (comme le fait le reindex) ; renvoie id et chemin final. */
  adoptFile(filePath: string, content: string): Promise<{ entityId: string; filePath: string }>;
  /** Se résout quand aucun déplacement de dossier n'est en cours, même si l'appel qui l'a lancé a expiré. */
  afterFolderMove(): Promise<void>;
}

const isMarkdown = (p: string) => /\.(md|markdown)$/i.test(p);
const isGooglePointer = (p: string) => /\.(gdoc|gsheet|gslides)$/i.test(p);

export function buildDriveSyncRoutes(db: Database, vaultId: string, deps: DriveSyncDeps): Record<string, RouteHandler> {
  const entityPath = (id: string): string | null =>
    (row(db.exec(`SELECT filePath FROM entity WHERE id = ? AND vaultId = ?`, [id, vaultId]))?.["filePath"] as string | undefined) ?? null;

  // Le contenu exact du disque, jamais resérialisé : le hash doit rester stable d'une passe à l'autre.
  const snapshot = async (entityId: string, filePath: string): Promise<DriveSyncLocalFile> => {
    const content = await deps.readText(filePath);
    return { entityId, filePath, content, fileHash: await hashContent(content) };
  };

  // La passe décide sur une lecture vieille de quelques secondes : une frappe arrivée depuis ne doit pas être écrasée.
  // shortcut: vérification puis écriture hors du verrou d'entité (l'update le reprend), fenêtre de quelques ms ; passer l'attente dans entitiesUpdate si une perte est constatée.
  const assertUnchanged = async (entityId: string, expectedHash?: string) => {
    const path = expectedHash ? entityPath(entityId) : null;
    if (path && (await snapshot(entityId, path)).fileHash !== expectedHash) {
      throw new Error(`driveSync : note ${entityId} modifiée pendant la passe, reprise à la suivante`);
    }
  };

  // Longueur comptée par SQLite : celle de JS compte double un emoji.
  const inFolder = (prefix: string) =>
    rows(
      db.exec(
        `SELECT id, filePath FROM entity WHERE vaultId = ? AND sourceVaultId IS NULL AND substr(filePath, 1, length(?)) = ?`,
        [vaultId, `${prefix}/`, `${prefix}/`],
      ),
    );

  return {
    "driveSync.localFiles": async (input) => {
      const { prefix } = input as { prefix: string };
      await deps.afterFolderMove();
      const found = inFolder(prefix).filter((r) => isMarkdown(r["filePath"] as string));
      // Une lecture ratée lève et annule la passe : une note absente de la liste serait prise pour supprimée.
      const out: DriveSyncLocalFile[] = [];
      for (const r of found) out.push(await snapshot(r["id"] as string, r["filePath"] as string));
      return out;
    },

    "driveSync.localPointers": async (input) => {
      const { prefix } = input as { prefix: string };
      await deps.afterFolderMove();
      return inFolder(prefix)
        .filter((r) => isGooglePointer(r["filePath"] as string))
        .map((r) => ({ entityId: r["id"] as string, filePath: r["filePath"] as string }));
    },

    "driveSync.locate": async (input) => {
      const { ids } = input as { ids: string[] };
      if (!ids.length) return [];
      return rows(
        db.exec(`SELECT id, filePath FROM entity WHERE vaultId = ? AND id IN (${ids.map(() => "?").join(",")})`, [vaultId, ...ids]),
      ).map((r) => ({ entityId: r["id"] as string, filePath: r["filePath"] as string }));
    },

    "driveSync.putPointer": async (input) => {
      const { filePath, content } = input as { filePath: string; content: string };
      return deps.adoptFile(filePath, content);
    },

    "driveSync.applyRemote": async (input) => {
      const { entityId, filePath, content, expectedHash, title } = input as {
        entityId?: string;
        filePath: string;
        content: string;
        expectedHash?: string;
        title?: string;
      };
      const { frontmatter, body } = parseFrontmatter(content);
      const { id: fmId, type: _type, ...fields } = frontmatter;
      if (title) fields["title"] = title;
      else if (typeof fields["title"] !== "string" || !fields["title"]) {
        fields["title"] = (filePath.split("/").pop() ?? "").replace(/\.(md|markdown)$/i, "");
      }
      let id = entityId && entityPath(entityId) ? entityId : null;
      if (id) {
        await assertUnchanged(id, expectedHash);
        await deps.update({ id, fields, body, filePath: entityPath(id) === filePath ? undefined : filePath });
      } else {
        // Un id de frontmatter déjà porté par une autre note du coffre : nouvel id, pas de vol.
        const reuse = typeof fmId === "string" && fmId && !entityPath(fmId) ? fmId : undefined;
        const created = (await deps.create({ typeId: "note", fields: { ...fields, filePath }, body, id: reuse })) as { id: string };
        id = created.id;
      }
      const path = entityPath(id);
      if (!path) throw new Error(`driveSync.applyRemote: note ${id} introuvable après écriture`);
      return snapshot(id, path);
    },

    "driveSync.deleteLocal": async (input) => {
      const { entityId, expectedHash } = input as { entityId: string; expectedHash?: string };
      await assertUnchanged(entityId, expectedHash);
      const path = entityPath(entityId);
      // Un pointeur Google suit son document Drive : le retirer n'est pas une suppression de l'utilisateur.
      if (path) await deps.remove({ id: entityId, moveToTrash: !isGooglePointer(path) });
      return { ok: true };
    },

    "driveSync.stateList": async (input) => {
      const { linkId } = input as { linkId: string };
      return rows(db.exec(`SELECT * FROM drive_sync_file WHERE linkId = ?`, [linkId])).map(
        (r): DriveSyncStateRow => ({
          linkId: r["linkId"] as string,
          driveFileId: r["driveFileId"] as string,
          entityId: r["entityId"] as string,
          relPath: r["relPath"] as string,
          driveMd5: r["driveMd5"] as string,
          localHash: r["localHash"] as string,
          syncedAt: Number(r["syncedAt"]),
        }),
      );
    },

    "driveSync.stateUpsert": async (input) => {
      const s = input as DriveSyncStateRow;
      db.run(
        `INSERT INTO drive_sync_file (linkId, driveFileId, entityId, relPath, driveMd5, localHash, syncedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(linkId, driveFileId) DO UPDATE SET entityId = excluded.entityId, relPath = excluded.relPath,
           driveMd5 = excluded.driveMd5, localHash = excluded.localHash, syncedAt = excluded.syncedAt`,
        [s.linkId, s.driveFileId, s.entityId, s.relPath, s.driveMd5, s.localHash, s.syncedAt],
      );
      return { ok: true };
    },

    "driveSync.stateRemove": async (input) => {
      const { linkId, driveFileId } = input as { linkId: string; driveFileId: string };
      db.run(`DELETE FROM drive_sync_file WHERE linkId = ? AND driveFileId = ?`, [linkId, driveFileId]);
      return { ok: true };
    },

    "driveSync.stateClearLink": async (input) => {
      const { linkId } = input as { linkId: string };
      db.run(`DELETE FROM drive_sync_file WHERE linkId = ?`, [linkId]);
      return { ok: true };
    },
  };
}
