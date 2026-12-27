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
 *   mailReturns()                  → (StoredOp & { vault })[] (dernière op de chaque report ou relance, salons à compte prouvé)
 *   compact(cutoffMs)              → number of purged rows
 *   listVaults()                   → VaultSummary[] (back-office)
 *   getVaultPassword(vault)        → "sel:hash" | null
 *   claimVaultPassword(vault, rec) → boolean (false si déjà protégé) ; les droits du propriétaire d'avant tombent
 *   setVaultPassword(vault, rec)   → void (rec null = salon rendu libre, droits du propriétaire effacés)
 *   listProtectedVaults()          → string[]
 *   putBlob(vault, path, bytes)    → void (pièce jointe d'une note)
 *   getBlob(vault, path)           → Buffer | null
 *   kind                           → "sqlite" | "postgres"
 */

import { fileURLToPath } from "node:url";

// Mot de passe d'un salon, rangé dans la table de méta : pas de migration de schéma.
const PW_PREFIX = "pw:";

/**
 * Droits qu'un salon tient de son propriétaire : appareils notifiés, comptes Gmail prouvés. Créées ici et non dans
 * `push-store.mjs`, car ils tombent avec le mot de passe, dans la même écriture.
 */
export const OWNER_TABLES = `
  CREATE TABLE IF NOT EXISTS push_subscription (
    endpoint  TEXT PRIMARY KEY,
    vault     TEXT NOT NULL,
    deviceid  TEXT NOT NULL,
    p256dh    TEXT NOT NULL,
    auth      TEXT NOT NULL,
    createdat BIGINT NOT NULL,
    lastokat  BIGINT
  );
  CREATE INDEX IF NOT EXISTS push_subscription_vault ON push_subscription (vault);
  CREATE TABLE IF NOT EXISTS push_mail_watch (
    email     TEXT NOT NULL,
    vault     TEXT NOT NULL,
    updatedat BIGINT NOT NULL,
    PRIMARY KEY (email, vault)
  );
`;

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

const IS_MAIL_RETURN = `substr(entityid, 1, 4) = 'mrt_'`;

/** Purge générale : la dernière op arrivée de chaque entité reste. Les échéances ont leur propre règle, `compactReturnsSql`. */
const compactSql = (table, cutoff) =>
  `DELETE FROM ${table}
    WHERE createdat < ${cutoff}
      AND NOT ${IS_MAIL_RETURN}
      AND seq NOT IN (SELECT MAX(seq) FROM ${table} GROUP BY vault, entityid)`;

/**
 * Purge des versions dépassées d'une échéance. Même gagnant que `syncApplyOps` (lib/vault-worker/sync-routes.ts) : date la plus haute
 * (`updatedAt` du payload, sinon `ts`), puis dernière arrivée. Par `seq` seul, une vieille version repoussée par un
 * appareil qui se ré-amorce effacerait une suppression.
 * Dates comparées en texte ISO : une date illisible ne fait pas échouer la passe, elle laisse l'entité intacte.
 * La dernière op du salon reste, sinon `headSeq` recule sous les appareils qui l'attendent.
 * Tout se passe en SQL : le volume vient aussi de salons libres, il ne doit pas entrer en mémoire ici.
 */
const compactReturnsSql = (table, { updatedAt, isIso, tsIso, collate = "" }, cutoff) =>
  `DELETE FROM ${table} WHERE seq IN (
     SELECT seq FROM (
       SELECT seq, createdat,
              ROW_NUMBER() OVER (PARTITION BY vault, entityid ORDER BY date ${collate} DESC, seq DESC) AS place,
              COUNT(*) OVER (PARTITION BY vault, entityid) - COUNT(date) OVER (PARTITION BY vault, entityid) AS unreadable,
              head
         FROM (SELECT seq, vault, entityid, createdat, head,
                      CASE WHEN COALESCE(updatedat, '') = '' THEN CASE WHEN ts BETWEEN 0 AND 253402300799999 THEN ${tsIso} END
                           WHEN ${isIso} THEN updatedat END AS date
                 FROM (SELECT seq, vault, entityid, createdat, ts, ${updatedAt} AS updatedat,
                              (SELECT MAX(h.seq) FROM ${table} h WHERE h.vault = o.vault) AS head
                         FROM ${table} o
                        WHERE ${IS_MAIL_RETURN} AND (kind = 'delete' OR payload IS NOT NULL)
                          AND (vault, entityid) IN (SELECT vault, entityid FROM ${table} WHERE ${IS_MAIL_RETURN} GROUP BY vault, entityid
                                                     HAVING COUNT(*) > 1 AND MIN(createdat) < ${cutoff})) AS ops) AS dated) AS ranked
      WHERE place > 1 AND unreadable = 0 AND seq <> head AND createdat < ${cutoff})`;
const SQLITE_DATES = {
  updatedAt: `json_extract(payload, '$.updatedAt')`,
  isIso: `updatedat GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'`,
  tsIso: `strftime('%Y-%m-%dT%H:%M:%fZ', ts / 1000.0, 'unixepoch')`,
};
const PG_DATES = {
  // Postgres refuse de lire un JSON qui porte \u0000 ou un demi-emoji : `\u` neutralisé, `\\u` reste un échappement valide.
  updatedAt: `replace(payload, '\\u', '/')::json ->> 'updatedAt'`,
  isIso: `updatedat ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'`,
  tsIso: `to_char(to_timestamp(ts / 1000.0) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
  collate: `COLLATE "C"`,
};

// Lu toutes les 30 s par le planificateur : même prédicat que l'index partiel, sans quoi il ne sert pas.
// ⚠️ Sans ces bornes, un inconnu remplit la mémoire du serveur : seuls comptent les salons qui ont prouvé un compte Gmail.
const MAX_RETURNS = 1000; // par salon et par sens (à venir, retirées), les plus récentes ; au-delà, l'app ouverte s'en charge
const MAX_RETURN_CHARS = 20_000;
const MAX_RETURNS_READ = 2000; // tous salons confondus, à tour de rôle : aucun n'évince les autres
const mailReturnsSql = (table) =>
  `SELECT o.vault, o.seq, o.opid, o.clientid, o.kind, o.entityid, o.ts, o.payload
     FROM (SELECT seq, ROW_NUMBER() OVER (PARTITION BY vault, kind ORDER BY ts DESC, seq DESC) AS place
             FROM (SELECT seq, vault, kind, ts, ROW_NUMBER() OVER (PARTITION BY vault, entityid ORDER BY ts DESC, seq DESC) AS rn
                     FROM ${table} WHERE ${IS_MAIL_RETURN} AND vault IN (SELECT vault FROM push_mail_watch)) AS versions
            WHERE rn = 1) AS latest
     JOIN ${table} o ON o.seq = latest.seq
    WHERE place <= ${MAX_RETURNS}
      AND LENGTH(o.opid) + LENGTH(o.clientid) + LENGTH(o.entityid) + LENGTH(COALESCE(o.payload, '')) <= ${MAX_RETURN_CHARS}
    ORDER BY place LIMIT ${MAX_RETURNS_READ}`;
const rowToMailReturn = (r) => ({ ...rowToStoredOp(r), vault: r.vault });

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
    CREATE INDEX IF NOT EXISTS op_mail_return ON op (vault, entityId) WHERE ${IS_MAIL_RETURN};
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS blob (
      vault     TEXT NOT NULL,
      path      TEXT NOT NULL,
      bytes     BLOB NOT NULL,
      createdAt INTEGER NOT NULL,
      PRIMARY KEY (vault, path)
    );
    ${OWNER_TABLES}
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
  const mailReturnsStmt = db.prepare(mailReturnsSql("op"));
  const compactStmt = db.prepare(compactSql("op", "@cutoff"));
  const compactReturnsStmt = db.prepare(compactReturnsSql("op", SQLITE_DATES, "@cutoff"));
  const listVaultsStmt = db.prepare(listVaultsSql("op"));
  const getPwStmt = db.prepare(`SELECT value FROM meta WHERE key = ?`);
  const claimPwStmt = db.prepare(`INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)`);
  const setPwStmt = db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)`);
  const clearPwStmt = db.prepare(`DELETE FROM meta WHERE key = ?`);
  const forgetOwner = (vault) => {
    db.prepare(`DELETE FROM push_mail_watch WHERE vault = ?`).run(vault);
    db.prepare(`DELETE FROM push_subscription WHERE vault = ?`).run(vault);
  };
  const claimPassword = db.transaction((vault, record) => {
    const claimed = claimPwStmt.run(PW_PREFIX + vault, record).changes > 0;
    // Couvre aussi un mot de passe retiré en SQL direct.
    if (claimed) forgetOwner(vault);
    return claimed;
  });
  const clearPassword = db.transaction((vault) => {
    clearPwStmt.run(PW_PREFIX + vault);
    forgetOwner(vault);
  });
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
    mailReturns: async () => mailReturnsStmt.all().map(rowToMailReturn),
    compact: async (cutoffMs) => compactStmt.run({ cutoff: cutoffMs }).changes + compactReturnsStmt.run({ cutoff: cutoffMs }).changes,
    listVaults: async () => listVaultsStmt.all().map(rowToVaultSummary),
    getVaultPassword: async (vault) => getPwStmt.get(PW_PREFIX + vault)?.value ?? null,
    claimVaultPassword: async (vault, record) => claimPassword(vault, record),
    setVaultPassword: async (vault, record) => {
      if (record) setPwStmt.run(PW_PREFIX + vault, record);
      else clearPassword(vault);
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
    CREATE INDEX IF NOT EXISTS sync_op_mail_return ON sync_op (vault, entityid) WHERE ${IS_MAIL_RETURN};
    CREATE TABLE IF NOT EXISTS sync_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sync_blob (
      vault     TEXT NOT NULL,
      path      TEXT NOT NULL,
      bytes     BYTEA NOT NULL,
      createdat BIGINT NOT NULL,
      PRIMARY KEY (vault, path)
    );
    ${OWNER_TABLES}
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
    mailReturns: async () => (await pool.query(mailReturnsSql("sync_op"))).rows.map(rowToMailReturn),
    compact: async (cutoffMs) => {
      const purged = await Promise.all([
        pool.query(compactSql("sync_op", "$1"), [cutoffMs]),
        pool.query(compactReturnsSql("sync_op", PG_DATES, "$1"), [cutoffMs]),
      ]);
      return purged.reduce((n, res) => n + (res.rowCount ?? 0), 0);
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
        `WITH claimed AS (INSERT INTO sync_meta (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING RETURNING key),
              mails AS (DELETE FROM push_mail_watch WHERE vault = $3 AND EXISTS (SELECT 1 FROM claimed)),
              devices AS (DELETE FROM push_subscription WHERE vault = $3 AND EXISTS (SELECT 1 FROM claimed))
         SELECT key FROM claimed`,
        [PW_PREFIX + vault, record, vault],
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
        await pool.query(
          `WITH mails AS (DELETE FROM push_mail_watch WHERE vault = $2),
                devices AS (DELETE FROM push_subscription WHERE vault = $2)
           DELETE FROM sync_meta WHERE key = $1`,
          [PW_PREFIX + vault, vault],
        );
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
