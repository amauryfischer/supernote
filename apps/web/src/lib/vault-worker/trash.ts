/**
 * Corbeille du coffre : ce qui est supprimé reste restaurable 30 jours.
 *
 * Contenu dans `.supernote/trash/<id>/` (instantané, octets de la pièce jointe, scène), table `trash` pour la liste.
 * ⚠️ Le disque fait foi : un changement de coffre efface la base et son miroir, pas le dossier du coffre.
 */

import type { Database } from "./sqlite-adapter";
import type { RouteHandler } from "./worker-router";
import type { TrashItem } from "@supernote/ipc";
import { excalidrawSiblingPath } from "@supernote/canvas/excalidraw";
import { row, rows, runInTransaction, type SqlRow } from "./sql";
import {
  deleteVaultDirectory,
  readVaultFile,
  readVaultFileBinary,
  serializeFrontmatter,
  writeVaultFile,
  writeVaultFileBinary,
} from "./fsa-file-io";
import { renameFileFields } from "./canvas-excalidraw-io";
import { decodeTagPaths } from "./tag-paths";
import { derivePath, firstFreePath } from "./path-utils";
import { ATTACHMENTS_DIR, isAttachmentPath } from "../attachments-path";
import { CODA_ROW_ID_FIELD } from "../coda/mapping";
import {
  COOLING_MARK_TYPE_ID,
  EMAIL_AI_CACHE_TYPE_ID,
  MAIL_ANNOTATION_TYPE_ID,
  MAIL_COMMITMENT_TYPE_ID,
} from "./seed-default-types";
import {
  applyEntityTags,
  deriveTitle,
  ensureEntityType,
  ftsAdd,
  indexMentions,
  now,
  parseTypeFieldsBlob,
  safeParseFieldsBlob,
  tombstoneClear,
} from "./entity-helpers";

const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const TRASH_DIR = [".supernote", "trash"];
const SNAPSHOT = "snapshot.json";
const FILE = "file";
const SCENE = "scene";

/** Données de service ou lignes d'un miroir Coda : jamais supprimées par l'utilisateur. */
const NOT_TRASHED = new Set([
  EMAIL_AI_CACHE_TYPE_ID,
  MAIL_COMMITMENT_TYPE_ID,
  MAIL_ANNOTATION_TYPE_ID,
  COOLING_MARK_TYPE_ID,
  "vault_mount",
  "daily",
]);

interface Snapshot extends TrashItem {
  typeFields: unknown[];
  /** Blob `entity.fields` tel quel. */
  fields: string;
  body: string;
  tags: string[];
  createdAt: string;
}

const isMarkdown = (p: string): boolean => /\.(md|markdown)$/i.test(p);
const dirOf = (id: string): string[] => [...TRASH_DIR, encodeURIComponent(id)];

function titleOf(fields: Record<string, unknown>, filePath: string): string {
  for (const key of ["name", "titre", "title", "nom", "text", "label"]) {
    const v = fields[key];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return (filePath.split("/").pop() ?? filePath).replace(/\.(md|markdown)$/i, "");
}

export interface Trash {
  /**
   * Copie l'entité à la corbeille, à appeler avant de toucher à son fichier. Rend l'écriture à jouer dans la
   * transaction qui supprime la ligne, ou `null` si l'entité n'y a pas sa place. Lève si la copie échoue.
   */
  capture(id: string, deletedAt?: string): Promise<(() => void) | null>;
  /** L'entité est revenue par un autre chemin (annulation, autre appareil). */
  forget(id: string): Promise<void>;
  /** Retire ce qui a plus de 30 jours. */
  sweep(): Promise<void>;
  routes: Record<string, RouteHandler>;
}

export function buildTrash(
  db: Database,
  vaultHandle: FileSystemDirectoryHandle,
  vaultId: string,
  io: {
    runSerialized: <T>(key: string, fn: () => Promise<T>) => Promise<T>;
    fileExistsAt: (path: string) => Promise<boolean>;
    onRestored: (id: string) => Promise<void>;
  },
): Trash {
  const { runSerialized, fileExistsAt, onRestored } = io;

  const record = (s: TrashItem): void => {
    db.run(
      `INSERT OR REPLACE INTO trash (id, typeId, typeName, title, filePath, deletedAt, expiresAt) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [s.id, s.typeId, s.typeName, s.title, s.filePath, s.deletedAt, s.expiresAt],
    );
  };

  const readSnapshot = async (dir: string[]): Promise<Snapshot> =>
    JSON.parse(await readVaultFile(vaultHandle, [...dir, SNAPSHOT])) as Snapshot;

  /** Base neuve (changement de coffre) : la liste se refait depuis le disque. */
  const load = async (): Promise<void> => {
    let dir: FileSystemDirectoryHandle = vaultHandle;
    try {
      for (const seg of TRASH_DIR) dir = await dir.getDirectoryHandle(seg);
    } catch (err) {
      if ((err as DOMException)?.name === "NotFoundError") return;
      throw err;
    }
    const known = new Set(rows(db.exec(`SELECT id FROM trash`)).map((r) => encodeURIComponent(r["id"] as string)));
    const names: string[] = [];
    for await (const [name, entry] of dir as unknown as AsyncIterable<[string, FileSystemHandle]>) {
      if (entry.kind === "directory" && !known.has(name)) names.push(name);
    }
    for (const name of names) {
      try {
        record(await readSnapshot([...TRASH_DIR, name]));
      } catch (err) {
        // Copie interrompue avant l'instantané : l'entité, elle, n'a pas été supprimée.
        if ((err as DOMException)?.name === "NotFoundError") await deleteVaultDirectory(vaultHandle, [...TRASH_DIR, name]);
        else console.warn("[trash] entrée illisible", name, err);
      }
    }
  };
  const ready = load().catch((err) => console.warn("[trash] lecture de la corbeille impossible", err));

  const drop = async (ids: string[]): Promise<void> => {
    for (const id of ids) {
      await deleteVaultDirectory(vaultHandle, dirOf(id));
      db.run(`DELETE FROM trash WHERE id = ?`, [id]);
    }
  };

  const capture: Trash["capture"] = async (id, deletedAt = now()) => {
    await ready;
    const r = row(db.exec(
      `SELECT e.typeId, et.name AS typeName, et.fields AS typeFields, e.filePath, e.fields, e.body, e.createdAt, e.sourceVaultId,
              (SELECT GROUP_CONCAT(t.path, char(31))
                 FROM entity_tag etag JOIN tag t ON t.id = etag.tagId
                WHERE etag.entityId = e.id) AS tagPaths
         FROM entity e JOIN entity_type et ON et.id = e.typeId WHERE e.id = ?`,
      [id],
    ));
    if (!r || r["sourceVaultId"] || NOT_TRASHED.has(r["typeId"] as string)) return null;
    const filePath = r["filePath"] as string;
    const rawFields = (r["fields"] as string) || "{}";
    const fields = safeParseFieldsBlob(rawFields);
    if (filePath.startsWith("@system/") || fields[CODA_ROW_ID_FIELD]) return null;
    const isFile = !isMarkdown(filePath);
    // Pièce jointe déjà partie du disque : il ne reste rien à rendre.
    if (isFile && !(await fileExistsAt(filePath))) return null;

    const item: TrashItem = {
      id,
      typeId: r["typeId"] as string,
      typeName: (r["typeName"] as string) ?? "",
      title: titleOf(fields, filePath),
      filePath,
      deletedAt,
      // Compté depuis l'arrivée ici : une suppression reçue avec un mois de retard doit rester rattrapable.
      expiresAt: new Date(Date.now() + RETENTION_MS).toISOString(),
    };
    const snapshot: Snapshot = {
      ...item,
      typeFields: parseTypeFieldsBlob(r["typeFields"]),
      fields: rawFields,
      body: (r["body"] as string) ?? "",
      tags: decodeTagPaths(r["tagPaths"]),
      createdAt: r["createdAt"] as string,
    };
    const dir = dirOf(id);
    try {
      await deleteVaultDirectory(vaultHandle, dir);
      const keep = async (path: string, name: string): Promise<void> =>
        writeVaultFileBinary(vaultHandle, [...dir, name], await readVaultFileBinary(vaultHandle, path.split("/")));
      if (isFile) await keep(filePath, FILE);
      const scene = excalidrawSiblingPath(filePath);
      if (scene && (await fileExistsAt(scene))) await keep(scene, SCENE);
      await writeVaultFile(vaultHandle, [...dir, SNAPSHOT], JSON.stringify(snapshot));
    } catch (err) {
      await deleteVaultDirectory(vaultHandle, dir).catch(() => undefined);
      throw new Error(
        `« ${item.title} » n'a pas été supprimé : la copie dans la corbeille a échoué (${err instanceof Error ? err.message : String(err)}).`,
      );
    }
    return () => record(item);
  };

  const inTrash = (id: string): boolean => !!row(db.exec(`SELECT 1 FROM trash WHERE id = ?`, [id]));

  const forget: Trash["forget"] = async (id) => {
    if (!inTrash(id)) return;
    try {
      await drop([id]);
    } catch (err) {
      console.warn("[trash] nettoyage impossible", id, err);
    }
  };

  const sweep: Trash["sweep"] = async () => {
    await ready;
    await drop(rows(db.exec(`SELECT id FROM trash WHERE expiresAt < ?`, [now()])).map((r) => r["id"] as string));
  };

  /** La suppression a détaché ou effacé les liens des autres notes vers celle-ci. */
  const relinkMentions = (id: string, title: string): void => {
    const sources = rows(db.exec(
      `SELECT id, body FROM entity
        WHERE vaultId = ? AND id <> ?
          AND (instr(body, ?) > 0 OR instr(body, ?) > 0 OR instr(body, ?) > 0 OR instr(body, ?) > 0)`,
      [vaultId, id, id, `[[${title}`, `@${title}`, `@[${title}`],
    ));
    for (const s of sources) indexMentions(db, vaultId, s["id"] as string, s["body"] as string);
  };

  const restoreOne = (id: string): Promise<string> =>
    runSerialized(id, async () => {
      if (!inTrash(id)) throw new Error("Cet élément n'est plus dans la corbeille.");
      const alive = row(db.exec(`SELECT filePath FROM entity WHERE id = ?`, [id]));
      if (alive) {
        await forget(id);
        return alive["filePath"] as string;
      }
      const dir = dirOf(id);
      const s = await readSnapshot(dir).catch(() => {
        throw new Error("La copie de cet élément est introuvable sur cet appareil.");
      });
      const keptFile = isMarkdown(s.filePath) ? null : await readVaultFileBinary(vaultHandle, [...dir, FILE]);
      const keptScene = (await fileExistsAt([...dir, SCENE].join("/")))
        ? await readVaultFileBinary(vaultHandle, [...dir, SCENE])
        : null;

      return runSerialized(`path:${s.filePath}`, async () => {
        const taken = async (p: string): Promise<boolean> => {
          if (row(db.exec(`SELECT 1 FROM entity WHERE vaultId = ? AND filePath = ? LIMIT 1`, [vaultId, p]))) return true;
          const scene = excalidrawSiblingPath(p);
          return (await fileExistsAt(p)) || (!!scene && (await fileExistsAt(scene)));
        };
        const path = (await taken(s.filePath)) ? await firstFreePath(s.filePath, taken) : s.filePath;
        const fields = safeParseFieldsBlob(s.fields);
        renameFileFields(fields, s.filePath, path);

        const scene = excalidrawSiblingPath(path);
        if (keptScene && scene) await writeVaultFileBinary(vaultHandle, scene.split("/"), keptScene);
        if (keptFile) await writeVaultFileBinary(vaultHandle, path.split("/"), keptFile);
        else {
          await writeVaultFile(vaultHandle, path.split("/"), serializeFrontmatter({ id, type: s.typeName, ...fields }, s.body));
        }

        // Après la suppression même si l'horloge de l'appareil qui l'a émise avance : sinon les autres l'ignoreraient.
        const ts = new Date(Math.max(Date.now(), Date.parse(s.deletedAt) + 1)).toISOString();
        const fieldsJson = JSON.stringify(fields);
        runInTransaction(db, () => {
          ensureEntityType(db, vaultId, { id: s.typeId, name: s.typeName, fields: s.typeFields });
          db.run(
            `INSERT INTO entity (id, vaultId, typeId, filePath, fields, body, fileHash, createdAt, updatedAt)
             VALUES (?, ?, ?, ?, ?, ?, '', ?, ?)`,
            [id, vaultId, s.typeId, path, fieldsJson, s.body, s.createdAt, ts],
          );
          tombstoneClear(db, id);
          applyEntityTags(db, vaultId, id, s.tags, ts);
          ftsAdd(db, {
            id,
            typeId: s.typeId,
            title: deriveTitle(fieldsJson, path),
            body: s.body,
            tags: s.tags.join(" "),
            path: derivePath(path),
          });
          indexMentions(db, vaultId, id, s.body);
          relinkMentions(id, s.title);
        });
        await forget(id);
        await onRestored(id);
        return path;
      });
    });

  /** Images collées dans ces notes (`_attachments/`), parties avec leur dossier. */
  const citedAttachments = async (ids: string[]): Promise<string[]> => {
    const files = rows(db.exec(`SELECT id, filePath FROM trash WHERE instr(filePath, ?) > 0`, [`${ATTACHMENTS_DIR}/`]))
      .filter((r) => isAttachmentPath(r["filePath"] as string) && !ids.includes(r["id"] as string));
    if (files.length === 0) return [];
    const cited = new Set<string>();
    for (const id of ids) {
      const body = await readSnapshot(dirOf(id)).then((s) => s.body, () => "");
      for (const f of files) {
        if (body.includes((f["filePath"] as string).split("/").pop()!)) cited.add(f["id"] as string);
      }
    }
    return [...cited];
  };

  const toItem = (r: SqlRow): TrashItem => ({
    id: r["id"] as string,
    typeId: r["typeId"] as string,
    typeName: r["typeName"] as string,
    title: r["title"] as string,
    filePath: r["filePath"] as string,
    deletedAt: r["deletedAt"] as string,
    expiresAt: r["expiresAt"] as string,
  });

  return {
    capture,
    forget,
    sweep,
    routes: {
      "trash.list": async () => {
        await sweep();
        return {
          items: rows(db.exec(
            `SELECT * FROM trash WHERE NOT EXISTS (SELECT 1 FROM entity e WHERE e.id = trash.id) ORDER BY deletedAt DESC, title`,
          )).map(toItem),
        };
      },
      "trash.restore": async (input) => {
        const { ids } = input as { ids: string[] };
        await ready;
        const restored: { id: string; filePath: string }[] = [];
        const failed: { id: string; error: string }[] = [];
        for (const id of [...(await citedAttachments(ids)), ...ids]) {
          try {
            restored.push({ id, filePath: await restoreOne(id) });
          } catch (err) {
            console.warn("[trash] restauration impossible", id, err);
            failed.push({ id, error: err instanceof Error ? err.message : String(err) });
          }
        }
        return { restored, failed };
      },
      "trash.delete": async (input) => {
        const { ids } = input as { ids: string[] };
        await ready;
        for (const id of ids) await runSerialized(id, () => drop([id]));
        return { deleted: ids.length };
      },
    },
  };
}
