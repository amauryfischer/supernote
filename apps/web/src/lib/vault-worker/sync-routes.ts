/**
 * Routes `sync.*` : pont entre le client de synchro en ligne (thread principal)
 * et le coffre local. Extraites de `worker-router.ts`.
 */

import type { Database } from "./sqlite-adapter";
import type { RouteHandler } from "./worker-router";
import type { MailMirror } from "./mail-routes";
import { row, rows, runInTransaction, type SqlRow, type SqlValue } from "./sql";
import {
  parseFrontmatter,
  readVaultFile,
  serializeFrontmatter,
  writeVaultFile,
  deleteVaultFile,
  writeVaultFileBinary,
  readVaultFileBinary,
  hashContent,
  generateId,
} from "./fsa-file-io";
import {
  moveExcalidrawSibling,
  deleteExcalidrawSibling,
  readExcalidrawSibling,
  writeExcalidrawSibling,
  extractCanvasField,
  parseCanvasJson,
  renameFileFields,
} from "./canvas-excalidraw-io";
import { excalidrawSiblingPath } from "@supernote/canvas/excalidraw";
import { isSyncedAttachment, sha256Hex } from "../attachments-path";
import { resolveMountWrite, crossProvenanceCollision } from "./mount-provenance";
import { decodeTagPaths } from "./tag-paths";
import { derivePath, firstFreePath, sameButSuffix } from "./path-utils";
import { TEMPLATE_TYPE_ID, TEMPLATE_SEED_TS, EMAIL_AI_CACHE_TYPE_ID, MAIL_COMMITMENT_TYPE_ID, MAIL_ANNOTATION_TYPE_ID, MAIL_TICKET_TYPE_ID, MAIL_RETURN_TYPE_ID, COOLING_MARK_TYPE_ID } from "./seed-default-types";
import {
  now,
  deriveTitle,
  ftsAdd,
  ftsRemove,
  tombstoneAdd,
  tombstoneClear,
  tombstoneTs,
  mentionsRemove,
  mentionsRebuild,
  indexMentions,
  parseTypeFieldsBlob,
  safeParseFieldsBlob,
  applyEntityTags,
  ORIGIN_TYPE_SQL,
  TYPE_ALIAS,
  rememberOriginType,
} from "./entity-helpers";

export function buildSyncRoutes(
  db: Database,
  vaultHandle: FileSystemDirectoryHandle,
  vaultId: string,
  mail: MailMirror,
  io: {
    runSerialized: <T>(key: string, fn: () => Promise<T>) => Promise<T>;
    fileExistsAt: (path: string) => Promise<boolean>;
    sameFileByCase: (oldPath: string, newPath: string) => Promise<boolean>;
  },
): Record<string, RouteHandler> {
  const { runSerialized, fileExistsAt, sameFileByCase } = io;
  const { MAIL_STATE_THREAD_ID, dropMirroredThread, adoptSharedMailState, upsertSharedMailThread } = mail;

  // ── sync.* (online realtime sync) ────────────────────────────────────────────
  //
  // The online-sync client (main thread) bridges these handlers to a remote
  // op-log. `snapshot` seeds the server with the whole vault; `applyOps`
  // materialises peers' ops into the local SQLite + FSA. Crucially `applyOps`
  // does NOT invoke the lifecycle hooks: those drive the ENTITY_CHANGE
  // emission, and re-emitting a freshly-applied remote op would echo it
  // straight back to the server, creating an infinite loop.

  type SyncOp = {
    opId: string;
    clientId: string;
    kind: "upsert" | "delete";
    entityId: string;
    ts: number;
    payload?: {
      id: string;
      typeId: string;
      typeName: string;
      // Column defs of the entity's type (`entity_type.fields`). Travels so a
      // receiver can recreate an unknown custom base WITH its columns.
      typeFields?: unknown[];
      filePath: string;
      fields: Record<string, unknown>;
      body: string;
      tags: string[];
      createdAt: string;
      updatedAt: string;
    };
  };

  const isMarkdownPath = (p: string): boolean => {
    const lower = p.toLowerCase();
    return lower.endsWith(".md") || lower.endsWith(".markdown");
  };

  /** Full snapshot of the vault as one `upsert` op per entity. */
  const syncSnapshot = async (): Promise<unknown> => {
    // Un modèle de départ intact existe à l'identique sur chaque appareil : le
    // pousser ressusciterait ailleurs un modèle supprimé.
    const res = db.exec(
      `SELECT e.id, COALESCE(${ORIGIN_TYPE_SQL}, e.typeId) AS typeId, et.name AS typeName, et.fields AS typeFields,
              e.filePath, e.fields, e.body,
              e.createdAt, e.updatedAt,
              (SELECT GROUP_CONCAT(t.path, char(31))
                 FROM entity_tag etag JOIN tag t ON t.id = etag.tagId
                WHERE etag.entityId = e.id) AS tagPaths
         FROM entity e JOIN entity_type et ON et.id = e.typeId
        WHERE e.vaultId = ? AND e.sourceVaultId IS NULL
          AND NOT (e.typeId = ? AND e.updatedAt = ?)`,
      [vaultId, TEMPLATE_TYPE_ID, TEMPLATE_SEED_TS],
    );
    const ops: SyncOp[] = rows(res).map((r) => {
      const updatedAt = (r["updatedAt"] as string) ?? now();
      const tagPaths = r["tagPaths"] as string | null;
      return {
        opId: generateId(),
        clientId: "",
        kind: "upsert",
        entityId: r["id"] as string,
        ts: Date.parse(updatedAt) || Date.now(),
        payload: {
          id: r["id"] as string,
          typeId: r["typeId"] as string,
          typeName: (r["typeName"] as string) ?? "",
          typeFields: parseTypeFieldsBlob(r["typeFields"]),
          filePath: (r["filePath"] as string) ?? "",
          fields: safeParseFieldsBlob((r["fields"] as string) || "{}"),
          body: (r["body"] as string) ?? "",
          tags: decodeTagPaths(tagPaths),
          createdAt: (r["createdAt"] as string) ?? updatedAt,
          updatedAt,
        },
      };
    });
    // Scène hydratée comme dans une op d'édition : réduite au pointeur, elle
    // devenait la dernière op gardée par la compaction, et un appareil neuf
    // recevait un canvas vide.
    for (const op of ops) {
      const p = op.payload;
      if (!p || typeof p.fields["canvasFile"] !== "string") continue;
      const doc = await readExcalidrawSibling(vaultHandle, p.filePath);
      if (doc) p.fields[p.typeName === "canvas" ? "data" : "canvas"] = JSON.stringify(doc);
    }
    return { ops, generatedAt: Date.now() };
  };

  /** Local state summary for the sync UI. */
  const syncHead = async (): Promise<unknown> => {
    const r = row(db.exec(`SELECT COUNT(*) AS c FROM entity WHERE vaultId = ?`, [vaultId]));
    return { vaultId, entityCount: r ? Number(r["c"]) : 0 };
  };

  /** Vrai si le fichier présent à `path` est déjà celui de cette entité (base reconstruite, dossier resté en place). */
  const isOwnFile = async (path: string, entityId: string, fields: Record<string, unknown>): Promise<boolean> => {
    if (isMarkdownPath(path)) {
      return parseFrontmatter(await readVaultFile(vaultHandle, path.split("/"))).frontmatter["id"] === entityId;
    }
    const hash = fields["attachmentHash"];
    return !!hash && (await sha256Hex(await readVaultFileBinary(vaultHandle, path.split("/")))) === hash;
  };

  /** Même fichier adopté sous un autre id par chaque appareil (dossier répliqué, pointeur Google) : le suffixer doublerait tout le dossier. */
  const isSameFile = async (owner: SqlRow, payload: NonNullable<SyncOp["payload"]>, path: string): Promise<boolean> => {
    const ownerFields = safeParseFieldsBlob((owner["fields"] as string) || "{}");
    if (typeof payload.fields["attachmentFile"] === "string" && !isMarkdownPath(path)) {
      const hash = payload.fields["attachmentHash"];
      if (!hash || !isSyncedAttachment(path, payload.fields)) return true;
      return ownerFields["attachmentHash"] === hash || ((await fileExistsAt(path)) && (await isOwnFile(path, "", payload.fields)));
    }
    if (payload.typeId !== "note" || owner["typeId"] !== "note" || payload.tags?.length) return false;
    if (((owner["body"] as string) ?? "") !== (payload.body ?? "")) return false;
    const scene = typeof ownerFields["canvasFile"] === "string" ? await readExcalidrawSibling(vaultHandle, path) : null;
    if (scene) ownerFields["canvas"] = JSON.stringify(scene);
    return JSON.stringify(ownerFields) === JSON.stringify(payload.fields);
  };

  /** Materialise a batch of remote ops into the local vault. LWW, no echo. */
  const syncApplyOps = async (input: unknown): Promise<unknown> => {
    const { ops, sourceVaultId, files } = (input as {
      ops?: SyncOp[];
      sourceVaultId?: string;
      /** Octets de pièces jointes, par id d'entité, tirés du serveur par le thread principal. */
      files?: Record<string, ArrayBuffer>;
    }) ?? {};
    const provenance = sourceVaultId ?? null;
    let applied = 0;
    let skipped = 0;
    const missing: string[] = [];
    const failed: string[] = [];
    for (const op of ops ?? []) {
      // Même verrou que entitiesUpdate : une édition locale du même id ne
      // s'intercale plus entre l'écriture du fichier et celle de la ligne.
      const outcome = await runSerialized(op.entityId, async (): Promise<"applied" | "skipped" | "missing" | "failed"> => {
      try {
        const existing = row(db.exec(
          `SELECT id, typeId, fields, filePath, updatedAt, sourceVaultId FROM entity WHERE id = ?`,
          [op.entityId],
        ));
        const existingTs = existing ? Date.parse(existing["updatedAt"] as string) || 0 : 0;
        const opTs = op.payload ? Date.parse(op.payload.updatedAt) || op.ts : op.ts;
        // Last-write-wins: ignore ops not strictly newer than local state.
        if (existing && opTs < existingTs) {
          return "skipped";
        }

        // Provenance invariant: never let an op of one provenance overwrite an
        // entity owned by a different provenance (native = null included).
        if (
          existing &&
          crossProvenanceCollision(
            { existingSource: (existing["sourceVaultId"] as string | null) ?? null },
            provenance,
          )
        ) {
          console.warn(
            `[sync.applyOps] skip ${op.entityId}: cross-provenance (local=${existing["sourceVaultId"]}, op=${provenance})`,
          );
          return "skipped";
        }

        // Une version plus vieille que la suppression, repoussée par un appareil resté hors ligne, ramènerait l'entité.
        if (op.kind === "upsert" && opTs < tombstoneTs(db, op.entityId, provenance)) return "skipped";

        if (op.kind === "delete") {
          // Date absente ou hors calendrier : la suppression compte quand même.
          const deletedAt = op.ts > 0 && op.ts < 8.64e15 ? new Date(op.ts).toISOString() : now();
          if (existing) {
            const filePath = (existing["filePath"] as string) ?? "";
            if (filePath) {
              try {
                await deleteVaultFile(vaultHandle, filePath.split("/"));
              } catch {
                /* already gone */
              }
              await deleteExcalidrawSibling(vaultHandle, filePath);
            }
            // Une transaction par op (pas par appel) : le tombstone part avec le DELETE.
            runInTransaction(db, () => {
              db.run(`DELETE FROM entity WHERE id = ?`, [op.entityId]);
              ftsRemove(db, op.entityId);
              mentionsRemove(db, op.entityId);
              tombstoneAdd(db, op.entityId, provenance, deletedAt); // block reindex resurrection
              if (existing["typeId"] === EMAIL_AI_CACHE_TYPE_ID) dropMirroredThread(existing["fields"]);
            });
            return "applied";
          }
          // Une modification plus ancienne peut encore arriver d'un appareil resté hors ligne.
          tombstoneAdd(db, op.entityId, provenance, deletedAt);
          return "skipped";
        }

        // upsert
        const payload = op.payload;
        if (!payload) {
          return "skipped";
        }
        // Column defs carried by the op (`entity_type.fields`). Empty for
        // delete ops, older producers, or system types with no custom columns.
        const opTypeFields = Array.isArray(payload.typeFields) ? payload.typeFields : [];
        // Même base créée à la main sur deux appareils : un nom, deux ids. La fiche se range sous l'id d'ici.
        const typeRow =
          row(db.exec(`SELECT id, name, fields FROM entity_type WHERE id = ?`, [payload.typeId])) ??
          row(db.exec(`SELECT t.id, t.name, t.fields FROM setting s JOIN entity_type t ON t.id = s.value WHERE s.id = ?`, [`${TYPE_ALIAS}${payload.typeId}`])) ??
          row(db.exec(`SELECT id, name, fields FROM entity_type WHERE vaultId = ? AND name = ?`, [vaultId, payload.typeName || payload.typeId]));
        const typeId = (typeRow?.["id"] as string | undefined) ?? payload.typeId;
        const typeName = (typeRow?.["name"] as string | undefined) ?? (payload.typeName || payload.typeId);
        // Mounted ops store under `@mounts/<slug>/…`; native ops keep their path.
        // Un chemin vide (ops eac/mail_commitment d'avant le correctif, encore dans
        // l'op-log) garde le chemin local : "" revendiqué bloquait toutes les autres ops.
        const wantedPath = payload.filePath
          ? resolveMountWrite(payload.filePath, provenance).filePath
          : ((existing?.["filePath"] as string | undefined) ?? "");
        if (!wantedPath) {
          return "skipped";
        }
        const oldPath = (existing?.["filePath"] as string | undefined) ?? "";
        const ownerOf = (p: string): SqlRow | null =>
          row(db.exec(`SELECT id, typeId, fields, body FROM entity WHERE vaultId = ? AND filePath = ? LIMIT 1`, [vaultId, p]));
        const takenByOther = async (p: string): Promise<boolean> => {
          const owner = ownerOf(p);
          if (owner) return owner["id"] !== op.entityId;
          if (provenance !== null) return false;
          if (await fileExistsAt(p)) return !(await isOwnFile(p, op.entityId, payload.fields));
          const scene = excalidrawSiblingPath(p);
          return !!scene && (await fileExistsAt(scene));
        };
        // ⚠️ Chemin pris : suffixe local, sans op émise. L'autre appareil fait le choix inverse et ses ops portent son
        // nom à lui : tant qu'il est pris ici on garde le nôtre, sinon chaque édition ajouterait un suffixe.
        let storedPath = wantedPath;
        const pathOwner = ownerOf(wantedPath);
        if (pathOwner && pathOwner["id"] !== op.entityId) {
          if (provenance === null && wantedPath.startsWith("@system/")) {
            // Sans fichier derrière, le chemin n'est qu'une étiquette : un ancien appareil y nomme pareil les repères de deux comptes.
            storedPath = oldPath || `${wantedPath}~${op.entityId}`;
          } else {
            if (!existing && (await isSameFile(pathOwner, payload, wantedPath))) return "skipped";
            storedPath =
              existing && sameButSuffix(oldPath, wantedPath) ? oldPath : await firstFreePath(wantedPath, takenByOther);
          }
        } else if (existing && provenance === null && (await sameFileByCase(oldPath, wantedPath))) {
          // ⚠️ « Retirer l'ancien » effacerait le fichier qu'on vient d'écrire : on garde le nom que porte le disque.
          storedPath = oldPath;
        }

        // Exclut le retrait des sources d'un dossier déplacé : une op d'une autre entité peut reprendre un de ces chemins.
        return await runSerialized(`path:${storedPath}`, async () => {
        const occupant = ownerOf(storedPath);
        if (occupant && occupant["id"] !== op.entityId) throw new Error(`Chemin pris entre-temps : ${storedPath}`);

        const fields = { ...payload.fields };
        // Strip a stray filePath key so it isn't double-stored in the blob.
        delete (fields as Record<string, unknown>)["filePath"];
        renameFileFields(fields, wantedPath, storedPath);
        const renamed = !!existing && oldPath !== storedPath;
        // Pièce jointe : les octets d'abord, la ligne ensuite. Une ligne sans
        // fichier serait balayée par le reindex, puis le fichier réadopté sous un
        // autre id. Une autre version (empreinte différente) compte comme absente.
        const attachment = provenance === null && isSyncedAttachment(storedPath, fields);
        if (attachment) {
          const wanted = typeof fields["attachmentHash"] === "string" ? fields["attachmentHash"] : "";
          const localHash = existing ? safeParseFieldsBlob((existing["fields"] as string) || "{}")["attachmentHash"] : undefined;
          const sameVersion = !wanted || localHash === wanted;
          const bytes = files?.[op.entityId];
          if (bytes) {
            if (wanted && (await sha256Hex(bytes)) !== wanted) return "missing";
            await writeVaultFileBinary(vaultHandle, storedPath.split("/"), bytes);
          } else if (!sameVersion || !(await fileExistsAt(storedPath))) {
            if (!sameVersion || !renamed || !(await fileExistsAt(oldPath))) return "missing";
            await writeVaultFileBinary(vaultHandle, storedPath.split("/"), await readVaultFileBinary(vaultHandle, oldPath.split("/")));
          }
        }
        // La scène d'un canvas voyage inline (champs hydratés) : elle rejoint le
        // `.excalidraw` voisin, comme une édition locale. Op sans scène (instantané
        // d'ensemencement) : une scène locale encore inline y part au lieu d'être écrasée.
        let siblingWritten = false;
        if (provenance === null && isMarkdownPath(storedPath) && typeof fields["canvasFile"] === "string") {
          const scene =
            extractCanvasField(fields) ??
            (existing ? extractCanvasField(safeParseFieldsBlob((existing["fields"] as string) || "{}")) : null);
          if (scene) {
            const canvasFile = await writeExcalidrawSibling(vaultHandle, storedPath, parseCanvasJson(scene.json));
            if (canvasFile) {
              delete fields[scene.fieldName];
              fields["canvasFile"] = canvasFile;
              siblingWritten = true;
            }
          }
        }
        let hash = "";
        if (provenance === null && isMarkdownPath(storedPath)) {
          const frontmatter: Record<string, unknown> = {
            id: op.entityId,
            type: typeName,
            ...fields,
          };
          const content = serializeFrontmatter(frontmatter, payload.body ?? "");
          await writeVaultFile(vaultHandle, storedPath.split("/"), content);
          hash = await hashContent(content);
        }

        // Une transaction par op (pas par appel) : une op fautive n'annule pas
        // l'hydratation du batch, et les gardes LWW/pathOwner ci-dessus dépendent
        // des ops précédentes. Le .md est déjà écrit : l'I/O reste hors transaction.
        runInTransaction(db, () => {
          if (!typeRow) {
            // Unknown entity type on this device — recreate it WITH the columns
            // the producer transported, so a synced custom base keeps its schema
            // instead of arriving with an empty `[]` (the old data-loss bug). Any
            // mounted/freshly-synced entity then satisfies the FK with full defs.
            const nowIso = now();
            db.run(
              `INSERT OR IGNORE INTO entity_type (id, vaultId, name, plural, fields, isSystem, createdAt, updatedAt)
               VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
              [payload.typeId, vaultId, typeName, typeName, JSON.stringify(opTypeFields), nowIso, nowIso],
            );
          } else if (opTypeFields.length > 0) {
            // The type already exists locally but may have been created earlier
            // with an empty `[]` (a minimal stub from before columns travelled, or
            // an op that arrived in a different order). Backfill the columns when
            // the op carries them and the local copy is still empty — never clobber
            // a non-empty local schema (LWW on entities, not on type defs here).
            const localFields = parseTypeFieldsBlob(typeRow["fields"]);
            if (localFields.length === 0) {
              db.run(
                `UPDATE entity_type SET fields = ?, updatedAt = ? WHERE id = ?`,
                [JSON.stringify(opTypeFields), now(), typeId],
              );
            }
          }

          if (existing) {
            db.run(
              `UPDATE entity SET typeId = ?, filePath = ?, fields = ?, body = ?, fileHash = ?, sourceVaultId = ?, createdAt = ?, updatedAt = ? WHERE id = ?`,
              [
                typeId,
                storedPath,
                JSON.stringify(fields),
                payload.body ?? "",
                hash,
                provenance,
                payload.createdAt,
                payload.updatedAt,
                op.entityId,
              ],
            );
          } else {
            db.run(
              `INSERT INTO entity (id, vaultId, typeId, filePath, fields, body, fileHash, sourceVaultId, createdAt, updatedAt)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                op.entityId,
                vaultId,
                typeId,
                storedPath,
                JSON.stringify(fields),
                payload.body ?? "",
                hash,
                provenance,
                payload.createdAt,
                payload.updatedAt,
              ],
            );
          }

          rememberOriginType(db, vaultId, op.entityId, payload.typeId, typeId);
          // A synced (re)upsert of this id supersedes any earlier deletion.
          tombstoneClear(db, op.entityId, provenance);
          db.run(`DELETE FROM entity_tag WHERE entityId = ?`, [op.entityId]);
          applyEntityTags(db, vaultId, op.entityId, payload.tags ?? [], payload.updatedAt);
          // Le cache mail n'est pas une note : l'indexer ferait remonter objets et
          // extraits de mails dans la recherche globale.
          if (
            payload.typeId === EMAIL_AI_CACHE_TYPE_ID ||
            payload.typeId === MAIL_COMMITMENT_TYPE_ID ||
            payload.typeId === MAIL_ANNOTATION_TYPE_ID ||
            payload.typeId === MAIL_TICKET_TYPE_ID ||
            payload.typeId === MAIL_RETURN_TYPE_ID ||
            payload.typeId === COOLING_MARK_TYPE_ID
          ) {
            ftsRemove(db, op.entityId);
          } else {
            ftsAdd(db, {
              id: op.entityId,
              typeId,
              title: deriveTitle(JSON.stringify(fields), storedPath),
              body: payload.body ?? "",
              tags: (payload.tags ?? []).join(" "),
              path: derivePath(storedPath),
            });
            indexMentions(db, vaultId, op.entityId, payload.body ?? "");
          }

          // Dénormalisation sync → mail_thread : un autre appareil a lu Gmail pour
          // nous (miroir partagé) ou a calculé l'IA d'un fil.
          if (payload.typeId === EMAIL_AI_CACHE_TYPE_ID) {
            const tid = fields["eac_thread_id"] as string | undefined;
            const acct = fields["eac_account_email"] as string | undefined;
            if (tid === MAIL_STATE_THREAD_ID && acct) adoptSharedMailState(acct, fields);
            else if (tid && acct) {
              upsertSharedMailThread(acct, tid, fields);
              db.run(
                `UPDATE mail_thread
                   SET aiCategory          = COALESCE(?, aiCategory),
                       aiCategoryConfidence = COALESCE(?, aiCategoryConfidence),
                       aiCategoryRuns       = COALESCE(?, aiCategoryRuns),
                       aiCategoryAt         = COALESCE(?, aiCategoryAt),
                       aiSummary            = COALESCE(?, aiSummary),
                       aiSummaryFp          = COALESCE(?, aiSummaryFp),
                       aiSummaryAt          = COALESCE(?, aiSummaryAt)
                 WHERE accountId = ? AND id = ?`,
                [
                  (fields["eac_category"] as SqlValue) ?? null,
                  (fields["eac_category_confidence"] as SqlValue) ?? null,
                  (fields["eac_category_runs"] as SqlValue) ?? null,
                  (fields["eac_category_at"] as SqlValue) ?? null,
                  (fields["eac_summary"] as SqlValue) ?? null,
                  (fields["eac_summary_fp"] as SqlValue) ?? null,
                  (fields["eac_summary_at"] as SqlValue) ?? null,
                  acct,
                  tid,
                ],
              );
            }
          }
        });

        // ⚠️ Renommage ou déplacement distant : l'ancien .md survivait, et le
        // reindex (toutes les 30 s) y re-pointait l'entité — ancien titre,
        // ancien dossier. Supprimé seulement une fois la transaction passée.
        // Pièce jointe : ses octets ont été copiés au nouveau chemin. L'ancien
        // chemin n'est vidé que si aucune autre entité ne l'a repris entre-temps.
        if (
          renamed &&
          provenance === null &&
          (attachment || (isMarkdownPath(oldPath) && isMarkdownPath(storedPath))) &&
          !row(db.exec(`SELECT 1 FROM entity WHERE vaultId = ? AND filePath = ? LIMIT 1`, [vaultId, oldPath]))
        ) {
          try {
            await deleteVaultFile(vaultHandle, oldPath.split("/"));
          } catch {
            /* already gone */
          }
          if (siblingWritten) await deleteExcalidrawSibling(vaultHandle, oldPath);
          else if (!attachment) await moveExcalidrawSibling(vaultHandle, oldPath, storedPath);
        }

        return "applied";
        });
      } catch (err) {
        console.warn(`[sync.applyOps] op ${op.opId} failed (non-fatal)`, err);
        return "failed";
      }
      });
      if (outcome === "applied") applied++;
      else if (outcome === "failed") failed.push(op.opId);
      else skipped++;
      if (outcome === "missing") missing.push(op.entityId);
    }
    // Gros batch (hydratation initiale d'un salon, remontage) : une op citant
    // une entité arrivée PLUS TARD dans le même batch a raté sa résolution au
    // fil de l'eau (la cible n'existait pas encore). Une passe complète
    // synchrone, en une transaction, répare ces trous d'ordre d'arrivée. Les
    // petits batchs (édition incrémentale) gardent le chemin par-op ci-dessus.
    if (applied >= 50) {
      try {
        runInTransaction(db, () => mentionsRebuild(db, vaultId));
      } catch (err) {
        console.warn("[sync.applyOps] mention rebuild failed (non-fatal)", err);
      }
    }
    return { applied, skipped, missing, failed };
  };

  /** Liste les montages (vault_mount) par provenance. null = montages directs
   *  du père ; un cloudId = montages déclarés DANS ce salon (récursion). */
  const syncListMounts = async (input: unknown): Promise<unknown> => {
    const { sourceVaultId } = (input as { sourceVaultId?: string | null }) ?? {};
    const provenance = sourceVaultId ?? null;
    const res = provenance === null
      ? db.exec(
          `SELECT fields FROM entity WHERE vaultId = ? AND typeId = 'vault_mount' AND sourceVaultId IS NULL`,
          [vaultId],
        )
      : db.exec(
          `SELECT fields FROM entity WHERE vaultId = ? AND typeId = 'vault_mount' AND sourceVaultId = ?`,
          [vaultId, provenance],
        );
    const mounts = rows(res).map((r) => {
      const f = safeParseFieldsBlob((r["fields"] as string) || "{}");
      return {
        serverUrl: typeof f["serverUrl"] === "string" ? (f["serverUrl"] as string) : "",
        vaultKey: typeof f["vaultKey"] === "string" ? (f["vaultKey"] as string) : "",
        token: typeof f["token"] === "string" ? (f["token"] as string) : "",
        label: typeof f["label"] === "string" ? (f["label"] as string) : "",
      };
    }).filter((m) => m.vaultKey);
    return { mounts };
  };

  /** Supprime toutes les entités d'une provenance donnée (démontage). */
  const syncPurgeMounted = async (input: unknown): Promise<unknown> => {
    const { sourceVaultId } = (input as { sourceVaultId?: string }) ?? {};
    if (!sourceVaultId) return { removed: 0 };
    const victims = rows(db.exec(
      `SELECT id FROM entity WHERE vaultId = ? AND sourceVaultId = ?`,
      [vaultId, sourceVaultId],
    ));
    for (const v of victims) {
      const id = v["id"] as string;
      db.run(`DELETE FROM entity WHERE id = ?`, [id]);
      ftsRemove(db, id);
      mentionsRemove(db, id);
    }
    return { removed: victims.length };
  };

  return {
    "sync.snapshot": syncSnapshot,
    "sync.head": syncHead,
    "sync.applyOps": syncApplyOps,
    "sync.purgeMounted": syncPurgeMounted,
    "sync.listMounts": syncListMounts,
  };
}
