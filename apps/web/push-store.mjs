import { randomBytes } from "node:crypto";
import { resolveSqlitePath } from "./sync-store.mjs";

// Minuscules (Postgres les replie) et BIGINT (affinité INTEGER en SQLite) : un seul SQL pour les deux moteurs.
const SCHEMA = `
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
  CREATE TABLE IF NOT EXISTS push_schedule (
    id       TEXT PRIMARY KEY,
    vault    TEXT NOT NULL,
    deviceid TEXT NOT NULL,
    category TEXT NOT NULL,
    key      TEXT NOT NULL,
    fireat   BIGINT NOT NULL,
    title    TEXT NOT NULL,
    body     TEXT NOT NULL,
    url      TEXT NOT NULL,
    joinurl  TEXT NOT NULL,
    sentat   BIGINT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS push_schedule_once ON push_schedule (vault, key, fireat);
  CREATE INDEX IF NOT EXISTS push_schedule_due ON push_schedule (sentat, fireat);
  CREATE TABLE IF NOT EXISTS push_mail_watch (
    email     TEXT NOT NULL,
    vault     TEXT NOT NULL,
    updatedat BIGINT NOT NULL,
    PRIMARY KEY (email, vault)
  );
  CREATE TABLE IF NOT EXISTS push_mail_grant (
    email         TEXT PRIMARY KEY,
    clientid      TEXT NOT NULL,
    refreshtoken  TEXT NOT NULL,
    lasthistoryid TEXT NOT NULL,
    watchedat     BIGINT NOT NULL,
    updatedat     BIGINT NOT NULL
  );
`;

async function openDb() {
  const url = process.env.DATABASE_URL ?? "";
  if (/^postgres(ql)?:\/\//.test(url)) {
    const { default: pg } = await import("pg");
    // Un tour toutes les 30 s : pas besoin d'occuper plus de connexions de l'addon.
    const pool = new pg.Pool({ connectionString: url, max: 2 });
    // Un client inactif coupé par Postgres tuerait le process sans ce listener.
    pool.on("error", (err) => console.error("[push-store] pg", err));
    const query = (sql, params) => {
      let i = 0;
      return pool.query(sql.replace(/\?/g, () => `$${++i}`), params);
    };
    return {
      kind: "postgres",
      label: url.replace(/:\/\/[^@/]*@/, "://***@"),
      exec: (sql) => pool.query(sql),
      all: async (sql, params) => (await query(sql, params)).rows,
      run: async (sql, params) => (await query(sql, params)).rowCount ?? 0,
    };
  }
  const { default: Database } = await import("better-sqlite3");
  const path = resolveSqlitePath();
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  return {
    kind: "sqlite",
    label: path,
    exec: async (sql) => db.exec(sql),
    all: async (sql, params) => db.prepare(sql).all(params),
    run: async (sql, params) => db.prepare(sql).run(params).changes,
  };
}

export async function createPushStore() {
  const db = await openDb();
  await db.exec(SCHEMA);
  // SQLite n'a pas de « ADD COLUMN IF NOT EXISTS » : on tente, et une colonne déjà là n'est pas une erreur.
  for (const [table, column] of [
    ["push_subscription", "label TEXT"],
    ["push_subscription", "prefs TEXT"],
    ["push_mail_watch", "mirrorhistoryid TEXT"],
  ]) {
    try {
      await db.exec(`ALTER TABLE ${table} ADD COLUMN ${column}`);
    } catch (err) {
      // 42701 = duplicate_column chez Postgres, indépendant de la langue du serveur.
      if (err?.code !== "42701" && !/duplicate|already exists/i.test(String(err?.message ?? err))) throw err;
    }
  }
  return {
    kind: db.kind,
    label: db.label,
    upsertSubscription: ({ endpoint, vault, deviceId, p256dh, auth, label }) =>
      db.run(
        `INSERT INTO push_subscription (endpoint, vault, deviceid, p256dh, auth, createdat, label)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (endpoint) DO UPDATE SET vault = excluded.vault, deviceid = excluded.deviceid,
           p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label`,
        [endpoint, vault, deviceId, p256dh, auth, Date.now(), label],
      ),
    removeSubscription: (endpoint) =>
      db.run(`DELETE FROM push_subscription WHERE endpoint = ?`, [endpoint]),
    getSubscription: async (endpoint) =>
      (await db.all(
        `SELECT endpoint, vault, deviceid, p256dh, auth, label, prefs FROM push_subscription WHERE endpoint = ?`,
        [endpoint],
      ))[0] ?? null,
    listSubscriptions: (vault) =>
      db.all(
        `SELECT endpoint, p256dh, auth, deviceid, label, prefs, createdat, lastokat FROM push_subscription WHERE vault = ?`,
        [vault],
      ),
    setPrefs: (endpoint, prefs) =>
      db.run(`UPDATE push_subscription SET prefs = ? WHERE endpoint = ?`, [prefs, endpoint]),
    markSubscriptionOk: (endpoint) =>
      db.run(`UPDATE push_subscription SET lastokat = ? WHERE endpoint = ?`, [Date.now(), endpoint]),
    async replaceSchedule({ vault, deviceId, category, shared }, rows) {
      await db.run(
        shared
          ? `DELETE FROM push_schedule WHERE vault = ? AND category = ? AND sentat IS NULL`
          : `DELETE FROM push_schedule WHERE vault = ? AND category = ? AND deviceid = ? AND sentat IS NULL`,
        shared ? [vault, category] : [vault, category, deviceId],
      );
      await this.insertSchedule({ vault, deviceId, category }, rows);
    },
    async insertSchedule({ vault, deviceId, category }, rows) {
      if (rows.length === 0) return;
      await db.run(
        `INSERT INTO push_schedule (id, vault, deviceid, category, key, fireat, title, body, url, joinurl)
         VALUES ${rows.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").join(", ")}
         ON CONFLICT (vault, key, fireat) DO NOTHING`,
        rows.flatMap((r) => [
          randomBytes(9).toString("base64url"),
          vault, deviceId, category, r.key, r.fireAt, r.title, r.body, r.url, r.joinUrl,
        ]),
      );
    },
    claimDue: (now) =>
      db.all(
        `UPDATE push_schedule SET sentat = ? WHERE sentat IS NULL AND fireat <= ?
         RETURNING vault, deviceid, category, key, fireat, title, body, url, joinurl`,
        [now, now],
      ),
    purgeSent: (before) =>
      db.run(`DELETE FROM push_schedule WHERE sentat IS NOT NULL AND sentat < ?`, [before]),
    upsertMailWatch: ({ email, vault }) =>
      db.run(
        `INSERT INTO push_mail_watch (email, vault, updatedat) VALUES (?, ?, ?)
         ON CONFLICT (email, vault) DO UPDATE SET updatedat = excluded.updatedat`,
        [email, vault, Date.now()],
      ),
    listMailWatchVaults: async (email) =>
      (await db.all(`SELECT vault FROM push_mail_watch WHERE email = ?`, [email])).map((r) => r.vault),
    getMirrorCursor: async (email, vault) =>
      (await db.all(`SELECT mirrorhistoryid FROM push_mail_watch WHERE email = ? AND vault = ?`, [email, vault]))[0]?.mirrorhistoryid ?? null,
    setMirrorCursor: (email, vault, historyId) =>
      db.run(`UPDATE push_mail_watch SET mirrorhistoryid = ? WHERE email = ? AND vault = ?`, [historyId, email, vault]),
    // Tant que le serveur garde l'accès au compte, la preuve reste : sans elle, plus aucun fil reporté ne reviendrait.
    purgeMailWatch: (before) =>
      db.run(`DELETE FROM push_mail_watch WHERE updatedat < ? AND email NOT IN (SELECT email FROM push_mail_grant)`, [before]),
    touchMailWatch: (email) =>
      db.run(`UPDATE push_mail_watch SET updatedat = ? WHERE email = ?`, [Date.now(), email]),
    upsertMailGrant: ({ email, clientId, refreshToken, historyId }) =>
      db.run(
        `INSERT INTO push_mail_grant (email, clientid, refreshtoken, lasthistoryid, watchedat, updatedat)
         VALUES (?, ?, ?, ?, 0, ?)
         ON CONFLICT (email) DO UPDATE SET clientid = excluded.clientid, refreshtoken = excluded.refreshtoken,
           lasthistoryid = excluded.lasthistoryid, updatedat = excluded.updatedat`,
        [email, clientId, refreshToken, historyId, Date.now()],
      ),
    getMailGrant: async (email) =>
      (await db.all(`SELECT email, clientid, refreshtoken, lasthistoryid FROM push_mail_grant WHERE email = ?`, [email]))[0] ?? null,
    listMailGrantEmails: async () => (await db.all(`SELECT email FROM push_mail_grant`, [])).map((r) => r.email),
    setMailGrantHistory: (email, historyId) =>
      db.run(`UPDATE push_mail_grant SET lasthistoryid = ? WHERE email = ?`, [historyId, email]),
    listStaleMailGrants: (before) =>
      db.all(`SELECT email, clientid, refreshtoken FROM push_mail_grant WHERE watchedat < ?`, [before]),
    markMailGrantWatched: (email) =>
      db.run(`UPDATE push_mail_grant SET watchedat = ? WHERE email = ?`, [Date.now(), email]),
    removeMailGrant: (email) => db.run(`DELETE FROM push_mail_grant WHERE email = ?`, [email]),
  };
}
