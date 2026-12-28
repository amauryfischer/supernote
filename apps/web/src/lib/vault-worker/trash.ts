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
  deleteVaultFile,
  parseFrontmatter,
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
import { TRASH_COPY_FAILED } from "../trash-copy-failed";
import { CODA_ROW_ID_FIELD } from "../coda/mapping";
import {
  COOLING_MARK_TYPE_ID,
  EMAIL_AI_CACHE_TYPE_ID,
  MAIL_ANNOTATION_TYPE_ID,
  MAIL_COMMITMENT_TYPE_ID,
  MAIL_RETURN_TYPE_ID,
  MAIL_TICKET_TYPE_ID,
} from "./seed-default-types";
import {
  applyEntityTags,
  deriveTitle,
  ensureEntityType,
  ftsAdd,
  indexMentions,
  localEntityType,
  mentionsRebuild,
  nextTs,
  now,
  ORIGIN_TYPE_SQL,
  parseTypeFieldsBlob,
  rememberOriginType,
  safeParseFieldsBlob,
  tombstoneClear,
} from "./entity-helpers";

const HOUR_MS = 60 * 60 * 1000;
const RETENTION_MS = 30 * 24 * HOUR_MS;
/** Délai entre l'expiration constatée et l'effacement : une horloge qui avance par erreur a le temps d'être corrigée. */
const GRACE_MS = 24 * HOUR_MS;
/** Stockage plein : ce qui vient d'être supprimé ne cède pas sa place à la suite de la même sélection. */
const FRESH_MS = HOUR_MS;
const TRASH_DIR = [".supernote", "trash"];
/** À la racine de la corbeille : ids effacés pour de bon, et chemins d'une restauration en cours. */
const ERASED = "erased.json";
const RESTORING = "restoring-";
const SNAPSHOT = "snapshot.json";
const FILE = "file";
const SCENE = "scene";

/** Données de service ou lignes d'un miroir Coda : jamais supprimées par l'utilisateur. */
const NOT_TRASHED = new Set([
  EMAIL_AI_CACHE_TYPE_ID,
  MAIL_COMMITMENT_TYPE_ID,
  MAIL_ANNOTATION_TYPE_ID,
  MAIL_TICKET_TYPE_ID,
  MAIL_RETURN_TYPE_ID,
  COOLING_MARK_TYPE_ID,
  "vault_mount",
  "daily",
]);

interface Snapshot extends TrashItem {
  typeFields: unknown[];
  /** Base sous laquelle les autres appareils connaissent l'entité, si ce n'est pas `typeId`. */
  originTypeId: string | null;
  /** Blob `entity.fields` tel quel. */
  fields: string;
  body: string;
  tags: string[];
  createdAt: string;
}

const isQuota = (err: unknown): boolean => (err as DOMException)?.name === "QuotaExceededError";
const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);
const isMarkdown = (p: string): boolean => /\.(md|markdown)$/i.test(p);
const dirOf = (id: string): string[] => [...TRASH_DIR, encodeURIComponent(id)];

/** Base recréée sous le même nom : ses colonnes ont d'autres ids, les valeurs y sont recopiées pour rester lisibles. */
function copyToTwinColumns(fields: Record<string, unknown>, from: unknown[], to: unknown[]): void {
  const localIds = new Map((to as { id: string; name: string }[]).map((c) => [c.name, c.id]));
  for (const { id, name } of from as { id: string; name: string }[]) {
    const twin = localIds.get(name);
    if (twin && id in fields) fields[twin] ??= fields[id];
  }
}

function titleOf(fields: Record<string, unknown>, filePath: string): string {
  for (const key of ["name", "titre", "title", "nom", "text", "label"]) {
    const v = fields[key];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return (filePath.split("/").pop() ?? filePath).replace(/\.(md|markdown)$/i, "");
}

/** Écriture qui inscrit la copie dans la liste, ou `null` si l'entité n'a pas sa place à la corbeille. */
export type TrashRecord = (() => void) | null;

export interface Trash {
  /**
   * Copie l'entité à la corbeille, à appeler avant de toucher à son fichier. Rend l'écriture à jouer dans la
   * transaction qui supprime la ligne, ou `null` si l'entité n'y a pas sa place. Lève si la copie échoue.
   */
  capture(id: string, deletedAt?: string): Promise<TrashRecord>;
  /** Retire les copies d'entités finalement pas supprimées. */
  discard(ids: string[]): Promise<void>;
  /** L'entité est revenue par un autre chemin (annulation, autre appareil). */
  forget(id: string): Promise<void>;
  /** Retire ce qui a plus de 30 jours, un jour après l'avoir constaté. */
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
    /** Chemins que le reindex doit ignorer le temps de l'écriture. */
    movingPaths: Set<string>;
    onRestored: (id: string) => Promise<void>;
  },
): Trash {
  const { runSerialized, fileExistsAt, movingPaths, onRestored } = io;
  const erased = new Map<string, string>();

  const record = (s: TrashItem): void => {
    db.run(
      `INSERT OR REPLACE INTO trash (id, typeId, typeName, title, filePath, deletedAt, expiresAt) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [s.id, s.typeId, s.typeName, s.title, s.filePath, s.deletedAt, s.expiresAt],
    );
  };

  const readSnapshot = async (dir: string[]): Promise<Snapshot> =>
    JSON.parse(await readVaultFile(vaultHandle, [...dir, SNAPSHOT])) as Snapshot;

  const readBytes = async (path: string): Promise<Uint8Array> => new Uint8Array(await readVaultFileBinary(vaultHandle, path.split("/")));

  /** Le fichier présent à `path` est le nôtre (suppression ou restauration interrompue), ou vide. */
  const isOurs = async (path: string, id: string, copy: Uint8Array | null): Promise<boolean> => {
    const bytes = await readBytes(path);
    if (bytes.length === 0) return true;
    if (copy) return sameBytes(bytes, copy);
    return isMarkdown(path) && parseFrontmatter(new TextDecoder().decode(bytes)).frontmatter["id"] === id;
  };

  const kept = async (id: string, name: string): Promise<Uint8Array | null> => {
    const path = [...dirOf(id), name].join("/");
    return (await fileExistsAt(path)) ? readBytes(path) : null;
  };

  /** Restauration coupée par un arrêt : retire ce qu'elle avait écrit avant que le reindex ne l'adopte sous un autre id. */
  const recover = async (marker: string): Promise<void> => {
    const { id, files } = JSON.parse(await readVaultFile(vaultHandle, [...TRASH_DIR, marker])) as { id: string; files: string[] };
    if (!row(db.exec(`SELECT 1 FROM entity WHERE id = ?`, [id]))) {
      for (const f of files) {
        if (row(db.exec(`SELECT 1 FROM entity WHERE vaultId = ? AND filePath = ?`, [vaultId, f]))) continue;
        const copy = isMarkdown(f) ? null : await kept(id, f.endsWith(".excalidraw") ? SCENE : FILE);
        if ((await fileExistsAt(f)) && (await isOurs(f, id, copy))) await deleteVaultFile(vaultHandle, f.split("/"));
      }
    }
    await deleteVaultFile(vaultHandle, [...TRASH_DIR, marker]);
  };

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
    const markers: string[] = [];
    let hasErased = false;
    for await (const [name, entry] of dir as unknown as AsyncIterable<[string, FileSystemHandle]>) {
      if (entry.kind === "directory" && !known.has(name)) names.push(name);
      if (entry.kind === "file" && name.startsWith(RESTORING)) markers.push(name);
      if (name === ERASED) hasErased = true;
    }
    if (hasErased) {
      try {
        const saved = JSON.parse(await readVaultFile(vaultHandle, [...TRASH_DIR, ERASED])) as Record<string, string>;
        for (const [id, at] of Object.entries(saved)) erased.set(id, at);
      } catch (err) {
        console.warn("[trash] liste des effacés illisible", err);
      }
    }
    for (const marker of markers) {
      try {
        await recover(marker);
      } catch (err) {
        console.warn("[trash] reprise impossible", marker, err);
      }
    }
    for (const name of names) {
      try {
        record(await readSnapshot([...TRASH_DIR, name]));
      } catch (err) {
        // Copie interrompue avant l'instantané : l'entité, elle, n'a pas été supprimée.
        if ((err as DOMException)?.name === "NotFoundError") await deleteVaultDirectory(vaultHandle, [...TRASH_DIR, name]);
        else if (err instanceof SyntaxError) {
          const id = decodeURIComponent(name);
          const expiresAt = new Date(Date.now() + RETENTION_MS).toISOString();
          record({ id, typeId: "", typeName: "Copie abîmée", title: "Élément illisible", filePath: `${id}.md`, deletedAt: now(), expiresAt });
        } else console.warn("[trash] entrée illisible", name, err);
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

  /** Efface pour de bon, et s'en souvient : le rejeu du journal de synchro remettrait ces éléments ici. */
  const erase = async (ids: string[]): Promise<void> => {
    if (ids.length === 0) return;
    for (const id of ids) {
      const deletedAt = row(db.exec(`SELECT deletedAt FROM trash WHERE id = ?`, [id]))?.["deletedAt"] as string | undefined;
      await drop([id]);
      const ts = now();
      erased.set(id, deletedAt && deletedAt > ts ? deletedAt : ts);
    }
    const oldest = new Date(Date.now() - RETENTION_MS).toISOString();
    for (const [id, at] of erased) if (at < oldest) erased.delete(id);
    await runSerialized("trash:erased", () =>
      writeVaultFile(vaultHandle, [...TRASH_DIR, ERASED], JSON.stringify(Object.fromEntries(erased))),
    ).catch((err) => console.warn("[trash] liste des effacés non enregistrée", err));
  };

  /** Stockage plein : efface les plus anciennes entrées, mais seulement si cela libère assez. */
  const makeRoom = async (needed: number): Promise<boolean> => {
    const victims: string[] = [];
    let freed = 0;
    const settled = new Date(Date.now() + RETENTION_MS - FRESH_MS).toISOString();
    for (const r of rows(db.exec(`SELECT id FROM trash WHERE expiresAt < ? ORDER BY expiresAt`, [settled]))) {
      const id = r["id"] as string;
      victims.push(id);
      for (const name of [FILE, SCENE, SNAPSHOT]) freed += (await kept(id, name))?.length ?? 0;
      if (freed < needed) continue;
      await erase(victims);
      return true;
    }
    return false;
  };

  const capture: Trash["capture"] = async (id, receivedAt) => {
    await ready;
    if (receivedAt && receivedAt <= (erased.get(id) ?? "")) return null;
    const deletedAt = receivedAt ?? nextTs(db, id);
    const r = row(db.exec(
      `SELECT e.typeId, ${ORIGIN_TYPE_SQL} AS originTypeId, et.name AS typeName, et.fields AS typeFields, e.filePath, e.fields, e.body, e.createdAt, e.sourceVaultId,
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
      originTypeId: (r["originTypeId"] as string | null) ?? null,
      fields: rawFields,
      body: (r["body"] as string) ?? "",
      tags: decodeTagPaths(r["tagPaths"]),
      createdAt: r["createdAt"] as string,
    };
    const dir = dirOf(id);
    const scene = excalidrawSiblingPath(filePath);
    const copies: [string, Uint8Array][] = [];
    try {
      if (isFile) copies.push([FILE, await readBytes(filePath)]);
      if (scene && (await fileExistsAt(scene))) copies.push([SCENE, await readBytes(scene)]);
      // En dernier : sa présence dit que la copie est complète.
      copies.push([SNAPSHOT, new TextEncoder().encode(JSON.stringify(snapshot))]);
      for (;;) {
        try {
          await deleteVaultDirectory(vaultHandle, dir);
          for (const [name, bytes] of copies) await writeVaultFileBinary(vaultHandle, [...dir, name], bytes);
          break;
        } catch (err) {
          await deleteVaultDirectory(vaultHandle, dir).catch(() => undefined);
          if (!isQuota(err) || !(await makeRoom(copies.reduce((n, [, bytes]) => n + bytes.length, 0)))) throw err;
        }
      }
    } catch (err) {
      const reason = isQuota(err) ? "stockage plein" : err instanceof Error ? err.message : String(err);
      throw new Error(`« ${item.title} » n'a pas été supprimé : ${TRASH_COPY_FAILED} (${reason}).`);
    }
    return () => record(item);
  };

  const discard: Trash["discard"] = async (ids) => {
    for (const id of ids) {
      await runSerialized(id, async () => {
        if (row(db.exec(`SELECT 1 FROM entity WHERE id = ?`, [id]))) await deleteVaultDirectory(vaultHandle, dirOf(id));
      }).catch((err) => console.warn("[trash] nettoyage impossible", id, err));
    }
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
    const at = now();
    // Une date de constat dans le futur vient d'une horloge corrigée depuis : le délai repart d'ici.
    db.run(
      `UPDATE trash SET expiredSeenAt = CASE WHEN expiresAt >= ? THEN NULL WHEN expiredSeenAt <= ? THEN expiredSeenAt ELSE ? END
        WHERE expiresAt < ? OR expiredSeenAt IS NOT NULL`,
      [at, at, at, at],
    );
    const seenBefore = new Date(Date.now() - GRACE_MS).toISOString();
    await erase(rows(db.exec(`SELECT id FROM trash WHERE expiredSeenAt <= ?`, [seenBefore])).map((r) => r["id"] as string));
  };

  const takenFile = async (path: string, id: string, copy: Uint8Array | null): Promise<boolean> =>
    (await fileExistsAt(path)) && !(await isOurs(path, id, copy));

  /** Réécrit l'entité à `path`, libre et verrouillé par l'appelant. Tout ou rien. */
  const writeBack = async (s: Snapshot, path: string, keptFile: Uint8Array | null, keptScene: Uint8Array | null): Promise<string> => {
    const { id } = s;
    const fields = safeParseFieldsBlob(s.fields);
    renameFileFields(fields, s.filePath, path);
    const localType = localEntityType(db, vaultId, { id: s.typeId, name: s.typeName });
    const originTypeId = s.originTypeId ?? s.typeId;
    const typeId = (localType?.["id"] as string | undefined) ?? originTypeId;
    if (localType && typeId !== s.typeId) copyToTwinColumns(fields, s.typeFields, parseTypeFieldsBlob(localType["fields"]));

    const files: [string, Uint8Array][] = [
      [path, keptFile ?? new TextEncoder().encode(serializeFrontmatter({ id, type: localType?.["name"] ?? s.typeName, ...fields }, s.body))],
    ];
    const scene = excalidrawSiblingPath(path);
    if (keptScene && scene) files.push([scene, keptScene]);
    const marker = [...TRASH_DIR, `${RESTORING}${encodeURIComponent(id)}`];
    for (const [p] of files) movingPaths.add(p);
    try {
      await writeVaultFile(vaultHandle, marker, JSON.stringify({ id, files: files.map(([p]) => p) }));
      for (const [p, bytes] of files) await writeVaultFileBinary(vaultHandle, p.split("/"), bytes);

      // Après la suppression même si l'horloge de l'appareil qui l'a émise avance : sinon les autres l'ignoreraient.
      // La date de l'instantané compte aussi : une base refaite au changement de coffre n'a plus la pierre tombale.
      const ts = new Date(Math.max(Date.parse(nextTs(db, id)), Date.parse(s.deletedAt) + 1)).toISOString();
      const fieldsJson = JSON.stringify(fields);
      runInTransaction(db, () => {
        ensureEntityType(db, vaultId, localType, { id: typeId, name: s.typeName, fields: s.typeFields });
        db.run(
          `INSERT INTO entity (id, vaultId, typeId, filePath, fields, body, fileHash, createdAt, updatedAt)
           VALUES (?, ?, ?, ?, ?, ?, '', ?, ?)`,
          [id, vaultId, typeId, path, fieldsJson, s.body, s.createdAt, ts],
        );
        rememberOriginType(db, vaultId, id, originTypeId, typeId);
        tombstoneClear(db, id);
        applyEntityTags(db, vaultId, id, s.tags, ts);
        ftsAdd(db, {
          id,
          typeId,
          title: deriveTitle(fieldsJson, path),
          body: s.body,
          tags: s.tags.join(" "),
          path: derivePath(path),
        });
        indexMentions(db, vaultId, id, s.body);
      });
    } catch (err) {
      for (const [p] of files) await deleteVaultFile(vaultHandle, p.split("/")).catch(() => undefined);
      throw isQuota(err) ? new Error("Stockage plein : libérez de l'espace puis réessayez.") : err;
    } finally {
      for (const [p] of files) movingPaths.delete(p);
      await deleteVaultFile(vaultHandle, marker).catch(() => undefined);
    }
    await forget(id);
    await onRestored(id);
    return path;
  };

  const restoreOne = (id: string): Promise<string> =>
    runSerialized(id, async () => {
      const alive = row(db.exec(`SELECT filePath FROM entity WHERE id = ?`, [id]));
      if (alive) {
        await forget(id);
        return alive["filePath"] as string;
      }
      if (!inTrash(id)) throw new Error("Cet élément n'est plus dans la corbeille.");
      const s = await readSnapshot(dirOf(id)).catch(() => {
        throw new Error("La copie de cet élément est absente ou illisible sur cet appareil.");
      });
      const keptFile = await kept(id, FILE);
      const keptScene = await kept(id, SCENE);
      if (!isMarkdown(s.filePath) && !keptFile) throw new Error("Le fichier de cet élément manque dans la corbeille.");

      const taken = async (p: string): Promise<boolean> => {
        if (row(db.exec(`SELECT 1 FROM entity WHERE vaultId = ? AND filePath = ? LIMIT 1`, [vaultId, p]))) return true;
        const scene = excalidrawSiblingPath(p);
        return (await takenFile(p, id, keptFile)) || (!!scene && (await takenFile(scene, id, keptScene)));
      };
      // Verrou du nom voulu, puis du nom retenu : une création suffixe sous le premier, une op reçue écrit sous le second.
      return runSerialized(`path:${s.filePath}`, async () => {
        for (;;) {
          const path = (await taken(s.filePath)) ? await firstFreePath(s.filePath, taken) : s.filePath;
          if (path === s.filePath) return writeBack(s, path, keptFile, keptScene);
          const done = await runSerialized(`path:${path}`, async () =>
            (await taken(path)) ? null : writeBack(s, path, keptFile, keptScene),
          );
          if (done) return done;
        }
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
    discard,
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
        // La suppression a détaché ou effacé les liens des autres notes vers celles-ci.
        if (restored.length > 0) runInTransaction(db, () => mentionsRebuild(db, vaultId));
        return { restored, failed };
      },
      "trash.delete": async (input) => {
        const { ids } = input as { ids: string[] };
        await ready;
        await erase(ids);
        return { deleted: ids.length };
      },
    },
  };
}
