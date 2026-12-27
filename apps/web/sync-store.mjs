/**
 * sync-store — storage layer for the online-sync op-log, with two engines
 * behind one async interface:
 *
 *   - **SQLite** (better-sqlite3): `DATABASE_URL=file:…` / `SYNC_DB_PATH`.
 *     Fine for self-hosting on a persistent disk; on an ephemeral filesystem
 *     (Scalingo) the log dies with every redeploy and only the epoch
 *     mechanism keeps devices converging.
 *   - **PostgreSQL** (pg): `DATABASE_URL=postgres://…`. The durable option
 *     for PaaS deployments — a Scalingo PostgreSQL addon survives redeploys,
 *     so the op-log (and the epoch) actually persist.
 *
 * Interface (all async so the backend code is engine-agnostic):
 *   epoch()                        → string (minted once per database)
 *   insertMany(vault, ops)         → { stored: StoredOp[], acks }
 *   opsSince(vault, since, limit)  → StoredOp[]
 *   headSeq(vault)                 → number
 *   latestOp(vault, entityId)      → StoredOp | null (la plus récente, celle que gardent les appareils)
 *   compact(cutoffMs)              → number of purged rows
 *   listVaults()                   → VaultSummary[] (back-office)
 *   getVaultPassword(vault)        → "sel:hash" | null
 *   claimVaultPassword(vault, rec) → boolean (false si déjà protégé)
 *   setVaultPassword(vault, rec)   → void (rec null = salon rendu libre)
 *   listProtectedVaults()          → string[]
 *   putBlob(vault, path, bytes)    → void (pièce jointe d'une note)
 *   getBlob(vault, path)           → Buffer | null
 *   kind                           → "sqlite" | "postgres"
 */

import { fileURLToPath } from "node:url";

// Mot de passe d'un salon, rangé dans la table de méta : pas de migration de schéma.
const PW_PREFIX = "pw:";

function mintEpoch() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function rowToStoredOp(r) {
  return {
    seq: Number(r.seq),
    opId: r.opId ?? r.opid,
    clientId: r.clientId ?? r.clientid,
    kind: r.kind,
    entityId: r.entityId ?? r.entityid,
    ts: Number(r.ts),
    payload: r.payload ? JSON.parse(r.payload) : undefined,
  };
}

// Entités vivantes = celles dont la dernière op n'est pas une suppression.
// Tout en minuscules : Postgres replie les identifiants non quotés, SQLite ignore la casse.
function listVaultsSql(table) {
  return `SELECT vault,
       SUM(CASE WHEN kind = 'upsert'
                 AND seq IN (SELECT MAX(seq) FROM ${table} GROUP BY vault, entityid)
            THEN 1 ELSE 0 END) AS entities,
       COUNT(DISTINCT CASE WHEN clientid <> 'server-mail' THEN clientid END) AS devices,
       MAX(createdat) AS lastactivity,
       COALESCE(SUM(LENGTH(payload)), 0) AS bytes
     FROM ${table} GROUP BY vault ORDER BY lastactivity DESC`;
}

function rowToVaultSummary(r) {
  return {
    vault: r.vault,
    entities: Number(r.entities),
    devices: Number(r.devices),
    lastActivity: Number(r.lastactivity),
    bytes: Number(r.bytes),
  };
}

// Par `ts` et non par `seq` : un appareil qui se ré-amorce repousse de vieilles versions en fin de log.
const latestOpSql = (table, p1, p2) =>
  `SELECT seq, opid, clientid, kind, entityid, ts, payload FROM ${table}
    WHERE seq = (SELECT seq FROM ${table} WHERE vault = ${p1} AND entityid = ${p2} ORDER BY ts DESC, seq DESC LIMIT 1)`;

/**
 * Ops candidates à la compaction, sans leur contenu. `updatedAt` est l'expression SQL qui lit la date du payload.
 * `ishead` : garder la dernière op du salon, sinon `headSeq` recule sous les appareils qui l'attendent.
 */
const contestedOpsSql = (table, updatedAt, cutoff) =>
  `SELECT seq, vault AS vault, entityid AS entityid, ts, createdat AS createdat, ${updatedAt} AS updatedat,
          seq = (SELECT MAX(h.seq) FROM ${table} h WHERE h.vault = o.vault) AS ishead
     FROM ${table} o
    WHERE (kind = 'delete' OR payload IS NOT NULL)
      AND (vault, entityid) IN (SELECT vault, entityid FROM ${table} GROUP BY vault, entityid
                                 HAVING COUNT(*) > 1 AND MIN(createdat) < ${cutoff})
    ORDER BY seq`;

/** Même gagnant que `syncApplyOps` (lib/vault-worker/sync-routes.ts) : date la plus haute, puis dernière arrivée. */
function supersededSeqs(rows, cutoffMs) {
  const keyOf = (r) => JSON.stringify([r.vault, r.entityid]);
  const dateOf = (r) => Date.parse(r.updatedat) || Number(r.ts);
  const winners = new Map();
  for (const r of rows) {
    const best = winners.get(keyOf(r));
    if (!best || dateOf(r) >= dateOf(best)) winners.set(keyOf(r), r);
  }
  return rows
    .filter((r) => winners.get(keyOf(r)) !== r && !r.ishead && Number(r.createdat) < cutoffMs)
    .map((r) => r.seq);
}

// ── SQLite engine ─────────────────────────────────────────────────────────────

export function resolveSqlitePath() {
  if (process.env.SYNC_DB_PATH) return process.env.SYNC_DB_PATH;
  const url = process.env.DATABASE_URL ?? "";
  if (url.startsWith("file:")) {
    try {
      return url.includes("://") ? fileURLToPath(url) : url.slice("file:".length);
    } catch {
      return url.slice("file:".length);
    }
  }
  if (url && !url.includes("://")) return url;
  return "sync-data.db";
}

async function createSqliteStore() {
  const { default: Database } = await import("better-sqlite3");
  const dbPath = resolveSqlitePath();
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS op (
      seq       INTEGER PRIMARY KEY AUTOINCREMENT,
      vault     TEXT NOT NULL,
      opId      TEXT NOT NULL,
      clientId  TEXT NOT NULL,
      kind      TEXT NOT NULL,
      entityId  TEXT NOT NULL,
      ts        INTEGER NOT NULL,
      payload   TEXT,
      createdAt INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS op_vault_opid ON op (vault, opId);
    CREATE INDEX IF NOT EXISTS op_vault_seq ON op (vault, seq);
    CREATE INDEX IF NOT EXISTS op_vault_entity ON op (vault, entityId, seq);
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS blob (
      vault     TEXT NOT NULL,
      path      TEXT NOT NULL,
      bytes     BLOB NOT NULL,
      createdAt INTEGER NOT NULL,
      PRIMARY KEY (vault, path)
    );
  `);

  let epoch = db.prepare(`SELECT value FROM meta WHERE key = 'epoch'`).get()?.value;
  if (!epoch) {
    epoch = mintEpoch();
    db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES ('epoch', ?)`).run(epoch);
  }

  const insertStmt = db.prepare(
    `INSERT OR IGNORE INTO op (vault, opId, clientId, kind, entityId, ts, payload, createdAt)
     VALUES (@vault, @opId, @clientId, @kind, @entityId, @ts, @payload, @createdAt)`,
  );
  const findStmt = db.prepare(`SELECT seq FROM op WHERE vault = ? AND opId = ?`);
  const sinceStmt = db.prepare(
    `SELECT seq, opId, clientId, kind, entityId, ts, payload
       FROM op WHERE vault = ? AND seq > ? ORDER BY seq ASC LIMIT ?`,
  );
  const headStmt = db.prepare(`SELECT COALESCE(MAX(seq), 0) AS head FROM op WHERE vault = ?`);
  const latestStmt = db.prepare(latestOpSql("op", "?", "?"));
  const contestedStmt = db.prepare(contestedOpsSql("op", "json_extract(payload, '$.updatedAt')", "?"));
  const deleteOpStmt = db.prepare(`DELETE FROM op WHERE seq = ?`);
  const compact = db.transaction((cutoffMs) => {
    const seqs = supersededSeqs(contestedStmt.all(cutoffMs), cutoffMs);
    for (const seq of seqs) deleteOpStmt.run(seq);
    return seqs.length;
  });
  const listVaultsStmt = db.prepare(listVaultsSql("op"));
  const getPwStmt = db.prepare(`SELECT value FROM meta WHERE key = ?`);
  const claimPwStmt = db.prepare(`INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)`);
  const setPwStmt = db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)`);
  const clearPwStmt = db.prepare(`DELETE FROM meta WHERE key = ?`);
  const listPwStmt = db.prepare(`SELECT key FROM meta WHERE key LIKE '${PW_PREFIX}%' ORDER BY key`);
  const putBlobStmt = db.prepare(
    `INSERT OR REPLACE INTO blob (vault, path, bytes, createdAt) VALUES (?, ?, ?, ?)`,
  );
  const getBlobStmt = db.prepare(`SELECT bytes FROM blob WHERE vault = ? AND path = ?`);

  const insertMany = db.transaction((vault, ops) => {
    const stored = [];
    const acks = [];
    const createdAt = Date.now();
    for (const op of ops) {
      if (!op || typeof op.opId !== "string" || typeof op.entityId !== "string") continue;
      const info = insertStmt.run({
        vault,
        opId: op.opId,
        clientId: String(op.clientId ?? ""),
        kind: op.kind === "delete" ? "delete" : "upsert",
        entityId: op.entityId,
        ts: Number(op.ts) || createdAt,
        payload: op.payload ? JSON.stringify(op.payload) : null,
        createdAt,
      });
      let seq;
      if (info.changes > 0) {
        seq = Number(info.lastInsertRowid);
        stored.push({ ...op, seq });
      } else {
        const existing = findStmt.get(vault, op.opId);
        seq = existing ? Number(existing.seq) : 0;
      }
      acks.push({ opId: op.opId, seq });
    }
    return { stored, acks };
  });

  return {
    kind: "sqlite",
    label: dbPath,
    epoch: () => epoch,
    insertMany: async (vault, ops) => insertMany(vault, ops),
    opsSince: async (vault, since, limit) =>
      sinceStmt.all(vault, since, limit).map(rowToStoredOp),
    headSeq: async (vault) => Number(headStmt.get(vault).head),
    latestOp: async (vault, entityId) => {
      const r = latestStmt.get(vault, entityId);
      return r ? rowToStoredOp(r) : null;
    },
    compact: async (cutoffMs) => compact(cutoffMs),
    listVaults: async () => listVaultsStmt.all().map(rowToVaultSummary),
    getVaultPassword: async (vault) => getPwStmt.get(PW_PREFIX + vault)?.value ?? null,
    claimVaultPassword: async (vault, record) =>
      claimPwStmt.run(PW_PREFIX + vault, record).changes > 0,
    setVaultPassword: async (vault, record) => {
      if (record) setPwStmt.run(PW_PREFIX + vault, record);
      else clearPwStmt.run(PW_PREFIX + vault);
    },
    listProtectedVaults: async () =>
      listPwStmt.all().map((r) => r.key.slice(PW_PREFIX.length)),
    putBlob: async (vault, path, bytes) => {
      putBlobStmt.run(vault, path, bytes, Date.now());
    },
    getBlob: async (vault, path) => getBlobStmt.get(vault, path)?.bytes ?? null,
  };
}

// ── PostgreSQL engine ─────────────────────────────────────────────────────────

async function createPgStore(url) {
  const { default: pg } = await import("pg");
  const pool = new pg.Pool({ connectionString: url, max: 5 });
  // Un client inactif coupé par Postgres tuerait le process sans ce listener.
  pool.on("error", (err) => console.error("[sync-store] pg", err));

  await pool.query(`
    CREATE TABLE IF NOT EXISTS sync_op (
      seq       BIGSERIAL PRIMARY KEY,
      vault     TEXT NOT NULL,
      opid      TEXT NOT NULL,
      clientid  TEXT NOT NULL,
      kind      TEXT NOT NULL,
      entityid  TEXT NOT NULL,
      ts        BIGINT NOT NULL,
      payload   TEXT,
      createdat BIGINT NOT NULL,
      UNIQUE (vault, opid)
    );
    CREATE INDEX IF NOT EXISTS sync_op_vault_seq ON sync_op (vault, seq);
    CREATE INDEX IF NOT EXISTS sync_op_vault_entity ON sync_op (vault, entityid, seq);
    CREATE TABLE IF NOT EXISTS sync_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sync_blob (
      vault     TEXT NOT NULL,
      path      TEXT NOT NULL,
      bytes     BYTEA NOT NULL,
      createdat BIGINT NOT NULL,
      PRIMARY KEY (vault, path)
    );
  `);

  // Mint-once epoch, race-safe across concurrent boots (ON CONFLICT keeps the
  // first writer's value; everyone re-reads).
  await pool.query(
    `INSERT INTO sync_meta (key, value) VALUES ('epoch', $1)
     ON CONFLICT (key) DO NOTHING`,
    [mintEpoch()],
  );
  const epochRow = await pool.query(`SELECT value FROM sync_meta WHERE key = 'epoch'`);
  const epoch = epochRow.rows[0].value;

  async function insertMany(vault, ops) {
    const client = await pool.connect();
    const stored = [];
    const acks = [];
    const createdAt = Date.now();
    try {
      await client.query("BEGIN");
      for (const op of ops) {
        if (!op || typeof op.opId !== "string" || typeof op.entityId !== "string") continue;
        const inserted = await client.query(
          `INSERT INTO sync_op (vault, opid, clientid, kind, entityid, ts, payload, createdat)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (vault, opid) DO NOTHING
           RETURNING seq`,
          [
            vault,
            op.opId,
            String(op.clientId ?? ""),
            op.kind === "delete" ? "delete" : "upsert",
            op.entityId,
            Number(op.ts) || createdAt,
            op.payload ? JSON.stringify(op.payload) : null,
            createdAt,
          ],
        );
        let seq;
        if (inserted.rows.length > 0) {
          seq = Number(inserted.rows[0].seq);
          stored.push({ ...op, seq });
        } else {
          const existing = await client.query(
            `SELECT seq FROM sync_op WHERE vault = $1 AND opid = $2`,
            [vault, op.opId],
          );
          seq = existing.rows.length > 0 ? Number(existing.rows[0].seq) : 0;
        }
        acks.push({ opId: op.opId, seq });
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
    return { stored, acks };
  }

  return {
    kind: "postgres",
    label: url.replace(/:\/\/[^@/]*@/, "://***@"),
    epoch: () => epoch,
    insertMany,
    opsSince: async (vault, since, limit) => {
      const res = await pool.query(
        `SELECT seq, opid, clientid, kind, entityid, ts, payload
           FROM sync_op WHERE vault = $1 AND seq > $2 ORDER BY seq ASC LIMIT $3`,
        [vault, since, limit],
      );
      return res.rows.map(rowToStoredOp);
    },
    headSeq: async (vault) => {
      const res = await pool.query(
        `SELECT COALESCE(MAX(seq), 0) AS head FROM sync_op WHERE vault = $1`,
        [vault],
      );
      return Number(res.rows[0].head);
    },
    latestOp: async (vault, entityId) => {
      const res = await pool.query(latestOpSql("sync_op", "$1", "$2"), [vault, entityId]);
      return res.rows.length > 0 ? rowToStoredOp(res.rows[0]) : null;
    },
    compact: async (cutoffMs) => {
      // Postgres refuse de lire un JSON qui porte \u0000 ou un demi-emoji : `\u` neutralisé, `\\u` reste un échappement valide.
      const updatedAt = `replace(payload, '\\u', '/')::json ->> 'updatedAt'`;
      const { rows } = await pool.query(contestedOpsSql("sync_op", updatedAt, "$1"), [cutoffMs]);
      const seqs = supersededSeqs(rows, cutoffMs);
      if (seqs.length === 0) return 0;
      const res = await pool.query(`DELETE FROM sync_op WHERE seq = ANY($1::bigint[])`, [seqs]);
      return res.rowCount ?? 0;
    },
    listVaults: async () => {
      const res = await pool.query(listVaultsSql("sync_op"));
      return res.rows.map(rowToVaultSummary);
    },
    getVaultPassword: async (vault) => {
      const res = await pool.query(`SELECT value FROM sync_meta WHERE key = $1`, [PW_PREFIX + vault]);
      return res.rows[0]?.value ?? null;
    },
    claimVaultPassword: async (vault, record) => {
      const res = await pool.query(
        `INSERT INTO sync_meta (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING`,
        [PW_PREFIX + vault, record],
      );
      return (res.rowCount ?? 0) > 0;
    },
    setVaultPassword: async (vault, record) => {
      if (record) {
        await pool.query(
          `INSERT INTO sync_meta (key, value) VALUES ($1, $2)
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
          [PW_PREFIX + vault, record],
        );
      } else {
        await pool.query(`DELETE FROM sync_meta WHERE key = $1`, [PW_PREFIX + vault]);
      }
    },
    listProtectedVaults: async () => {
      const res = await pool.query(
        `SELECT key FROM sync_meta WHERE key LIKE '${PW_PREFIX}%' ORDER BY key`,
      );
      return res.rows.map((r) => r.key.slice(PW_PREFIX.length));
    },
    putBlob: async (vault, path, bytes) => {
      await pool.query(
        `INSERT INTO sync_blob (vault, path, bytes, createdat) VALUES ($1, $2, $3, $4)
         ON CONFLICT (vault, path) DO UPDATE SET bytes = EXCLUDED.bytes, createdat = EXCLUDED.createdat`,
        [vault, path, bytes, Date.now()],
      );
    },
    getBlob: async (vault, path) => {
      const res = await pool.query(
        `SELECT bytes FROM sync_blob WHERE vault = $1 AND path = $2`,
        [vault, path],
      );
      return res.rows[0]?.bytes ?? null;
    },
  };
}

// ── Engine selection ──────────────────────────────────────────────────────────

/** Pick the engine from DATABASE_URL: postgres URLs → pg, anything else → sqlite. */
export async function createSyncStore() {
  const url = process.env.DATABASE_URL ?? "";
  if (/^postgres(ql)?:\/\//.test(url)) return createPgStore(url);
  return createSqliteStore();
}
