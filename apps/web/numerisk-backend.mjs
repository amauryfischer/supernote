/**
 * Relais vers le module Projets de Numérisk (serveur MCP + OAuth).
 *
 * Numérisk n'autorise pas les appels du navigateur (pas de CORS) : ce relais ne joint
 * que son hôte fixe, avec une liste blanche d'outils. Les jetons restent sur l'appareil,
 * ils ne font que traverser et n'entrent jamais dans un journal.
 */

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const BODY_MAX = 64 * 1024;
const REPLY_MAX = 8 * 1024 * 1024;
const CALL_TIMEOUT_MS = 20_000;
const TOKEN_TIMEOUT_MS = 10_000;
const WINDOW_MS = 60_000;
const MAX_KEYS = 2_000;
const CALLBACK_PATH = "/numerisk/callback";

// Numérisk compte en caractères : un emoji y vaut un, et deux en JavaScript.
const text = (max) => (v) => typeof v === "string" && (v.length <= max || [...v].length <= max);
const id = (v) => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);
const key = (v) => typeof v === "string" && /^[A-Z][A-Z0-9]{0,9}-\d{1,6}(-\d{1,6})?$/.test(v);
const day = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const secretLike = (v) => typeof v === "string" && /^[\w-]{20,512}$/.test(v);
const mails = (v) => Array.isArray(v) && v.length > 0 && v.length <= 5 && v.every(text(254));
const oneOf = (...values) => (v) => values.includes(v);
const priority = oneOf("CRITIQUE", "HAUTE", "NORMALE", "BASSE");
const kind = oneOf("TICKET", "STORY");
const orNull = (check) => (v) => v === null || check(v);
const ids = (v) => Array.isArray(v) && v.length <= 20 && v.every(id);

/** Champs d'un epic qu'on modifie d'ici, chacun avec ses valeurs permises. */
const EPIC_FIELDS = {
  title: text(300),
  status: oneOf("A_LANCER", "EN_COURS", "EN_PAUSE", "TERMINE", "ABANDONNE"),
  urgency: oneOf("URGENT", "NON_URGENT"),
  priority,
  startDate: orNull(day),
  targetEnd: orNull(day),
  ownerIds: ids,
  visibility: oneOf("PUBLIC", "POLE", "PRIVE"),
};
const epicField = (v) => typeof v === "string" && Object.hasOwn(EPIC_FIELDS, v);

/**
 * Outils permis et arguments permis. Ni suppression, ni temps, ni charge, ni crise.
 * ⚠️ `chercher_client` accepte aussi l'objet du mail : refusé ici, rien d'un mail ne part sans le geste de verser.
 */
const TOOLS = {
  mes_tickets: {},
  projets: {},
  tableau_projets: {},
  personnes: {},
  projet: { key },
  ticket: { key },
  chercher_ticket: { q: text(60) },
  creer_ticket: {
    title: text(300),
    priority,
    kind,
    epicId: id,
    poleId: id,
    parentId: id,
    assigneeId: id,
    dueDate: day,
  },
  modifier_ticket: {
    id,
    title: text(300),
    description: text(20_000),
    priority,
    kind,
    assigneeId: orNull(id),
    parentId: orNull(id),
    startDate: orNull(day),
    dueDate: orNull(day),
    poleIds: ids,
    visibility: oneOf("PUBLIC", "EQUIPE", "PRIVE"),
  },
  deplacer_ticket: { id, columnId: id, rank: Number.isSafeInteger },
  commenter_ticket: { id, text: text(10_000) },
  suivre_ticket: { id, userId: id },
  retirer_suivi_ticket: { id, userId: id },
  suivre_projet: { id, userId: id },
  retirer_suivi_projet: { id, userId: id },
  bloquer_ticket: { id, blockerKey: key },
  debloquer_ticket: { id, blockerId: id },
  modifier_projet: { id, field: epicField, value: (v, { field }) => epicField(field) && EPIC_FIELDS[field](v) },
  chercher_client: { q: text(80), emails: mails },
  client: { id },
  echanges_client: { id, kind: oneOf("note", "email"), per: (v) => Number.isInteger(v) && v >= 1 && v <= 50 },
  ajouter_note_client: { id, body: text(2000) },
  verser_mail: {
    id,
    message_id: text(998),
    sens: oneOf("envoye", "recu"),
    date: text(40),
    objet: text(500),
    expediteur_email: text(254),
    expediteur_nom: text(200),
    extrait: text(2000),
  },
};

class RelayError extends Error {
  constructor(status, kind, message = "", retryAfter = 0) {
    super(message || kind);
    this.retryAfter = retryAfter;
    this.status = status;
    this.kind = kind;
  }
}

/** Refuse au-delà de `perKey` appels par clé et de `total` en tout, par minute. */
function limiter(perKey, total) {
  const hits = new Map();
  let all = { count: 0, resetAt: 0 };
  return (key) => {
    const now = Date.now();
    if (all.resetAt <= now) all = { count: 0, resetAt: now + WINDOW_MS };
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      hits.delete(key);
      if (hits.size >= MAX_KEYS) hits.delete(hits.keys().next().value);
      entry = { count: 0, resetAt: now + WINDOW_MS };
      hits.set(key, entry);
    }
    const full = entry.count >= perKey ? entry : all.count >= total ? all : null;
    if (full) throw new RelayError(429, "rate", "Trop de demandes d'affilée.", Math.ceil((full.resetAt - now) / 1000));
    entry.count += 1;
    all.count += 1;
  };
}

function clientIp(req) {
  const forwarded = String(req.headers["x-forwarded-for"] ?? "").split(",").pop()?.trim();
  return forwarded || req.socket.remoteAddress || "unknown";
}

function sameOrigin(req) {
  const site = req.headers["sec-fetch-site"];
  if (site) return site === "same-origin";
  try {
    return new URL(req.headers.origin ?? "").host === req.headers.host;
  } catch {
    return false;
  }
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size <= BODY_MAX) chunks.push(chunk);
      else reject(new RelayError(413, "invalid", "Texte trop long."));
    });
    req.on("error", () => reject(new RelayError(400, "invalid")));
    req.on("end", () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("corps");
        resolve(body);
      } catch {
        reject(new RelayError(400, "invalid"));
      }
    });
  });
}

/** POST borné en temps et en taille ; aucune redirection suivie (elle emporterait le jeton). */
async function post(url, headers, body, timeoutMs) {
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const res = await fetch(url, { method: "POST", headers, body, redirect: "manual", signal });
    const chunks = [];
    let size = 0;
    for await (const chunk of res.body ?? []) {
      size += chunk.length;
      if (size > REPLY_MAX) throw new RelayError(502, "server", "Réponse de Numérisk trop lourde.");
      chunks.push(chunk);
    }
    return { status: res.status, type: res.headers.get("content-type") ?? "", text: Buffer.concat(chunks).toString("utf8") };
  } catch (err) {
    if (err instanceof RelayError) throw err;
    throw signal.aborted
      ? new RelayError(504, "timeout", "Numérisk met trop de temps à répondre.")
      : new RelayError(502, "network", "Numérisk est injoignable.");
  }
}

/** Réponse JSON-RPC d'un serveur MCP, en JSON simple ou en flux SSE. */
export function parseRpc(type, raw) {
  const docs = type.includes("text/event-stream")
    ? raw
        .split(/\r?\n\r?\n/)
        .map((event) => event.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).replace(/^ /, "")).join("\n"))
        .filter(Boolean)
    : [raw];
  for (const doc of docs) {
    try {
      const message = JSON.parse(doc);
      if (message && (message.result || message.error)) return message;
    } catch {
      /* événement non JSON (ping) */
    }
  }
  return null;
}

function checkedArgs(tool, args) {
  const spec = Object.hasOwn(TOOLS, tool) ? TOOLS[tool] : null;
  if (!spec) throw new RelayError(403, "invalid", "Action non permise.");
  const out = {};
  for (const [name, value] of Object.entries(args ?? {})) {
    if (!Object.hasOwn(spec, name) || !spec[name](value, args)) throw new RelayError(400, "invalid", `Valeur refusée : ${name}.`);
    out[name] = value;
  }
  return out;
}

function fixedOrigin(raw) {
  const url = new URL(raw || "https://app.numerisk.fr");
  if (url.protocol !== "https:" && url.hostname !== "localhost") throw new Error("NUMERISK_URL doit être en https");
  return url.origin;
}

export function createNumeriskBackend(env = process.env) {
  const clientId = (env.NUMERISK_OAUTH_CLIENT_ID ?? "").trim();
  const base = fixedOrigin(env.NUMERISK_URL);
  /**
   * Numérisk compte 20 jetons/min et 600 appels/min par IP, et la nôtre est partagée par tous. Un jeton rendu
   * par ce relais porte donc sa marque : un inconnu ne peut entamer que la part des nouvelles connexions.
   */
  const secret = env.SHARE_SECRET || randomBytes(32);
  const newLimit = limiter(4, 8);
  const refreshLimit = limiter(3, 10);
  const callLimit = limiter(110, 500);
  const mark = (value) => createHmac("sha256", secret).update(`numerisk:${value}`).digest("base64url");
  const seal = (value) => `${value}.${mark(value)}`;
  /** Le jeton de Numérisk si la marque est la nôtre, sinon null. */
  function unseal(sealed) {
    const at = String(sealed).lastIndexOf(".");
    const value = String(sealed).slice(0, at);
    const given = Buffer.from(String(sealed).slice(at + 1));
    const wanted = Buffer.from(mark(value));
    return at > 0 && given.length === wanted.length && timingSafeEqual(given, wanted) ? value : null;
  }
  /** Jeton de rafraîchissement, compté sur sa part ; sans marque valable (secret changé), sur celle des inconnus. */
  function counted(req, given) {
    const known = unseal(given);
    if (known) refreshLimit(known);
    else newLimit(clientIp(req));
    return known ?? String(given).split(".")[0];
  }

  function reply(res, status, body, headers = {}) {
    if (res.writableEnded) return;
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    });
    res.end(JSON.stringify(body));
  }

  async function oauth(path, params) {
    const body = new URLSearchParams({ client_id: clientId, ...params }).toString();
    return post(`${base}${path}`, { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, body, TOKEN_TIMEOUT_MS);
  }

  async function token(req) {
    const { code, verifier, refreshToken } = await readJson(req);
    let params;
    if (typeof refreshToken === "string" && secretLike(refreshToken.split(".")[0])) {
      params = { grant_type: "refresh_token", refresh_token: counted(req, refreshToken) };
    } else if (secretLike(code) && secretLike(verifier)) {
      newLimit(clientIp(req));
      params = { grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: `${new URL(req.headers.origin).origin}${CALLBACK_PATH}` };
    } else throw new RelayError(400, "invalid");
    const up = await oauth("/oauth/token", params);
    if (up.status === 429) throw new RelayError(429, "rate");
    if (up.status === 400 || up.status === 401) throw new RelayError(401, "auth");
    let data = null;
    try {
      data = JSON.parse(up.text);
    } catch {
      /* traité juste après */
    }
    if (up.status !== 200 || typeof data?.access_token !== "string" || typeof data.refresh_token !== "string") {
      throw new RelayError(502, "server", "Réponse inattendue de Numérisk.");
    }
    return { accessToken: seal(data.access_token), refreshToken: seal(data.refresh_token), expiresIn: Number(data.expires_in) || 3600 };
  }

  async function revoke(req) {
    const { token: value } = await readJson(req);
    if (typeof value !== "string" || !secretLike(value.split(".")[0])) throw new RelayError(400, "invalid");
    const up = await oauth("/oauth/revoke", { token: counted(req, value) });
    if (up.status !== 200) throw new RelayError(up.status === 429 ? 429 : 502, up.status === 429 ? "rate" : "server");
    return { ok: true };
  }

  async function call(req, log) {
    const bearer = unseal(/^Bearer ([\w.-]{10,600})$/.exec(req.headers.authorization ?? "")?.[1]);
    if (!bearer) throw new RelayError(401, "auth");
    const { tool, args } = await readJson(req);
    const checked = checkedArgs(tool, args);
    log.tool = tool;
    callLimit(bearer);
    const up = await post(
      `${base}/mcp`,
      { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${bearer}` },
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: checked } }),
      CALL_TIMEOUT_MS,
    );
    if (up.status === 401) throw new RelayError(401, "auth");
    if (up.status === 403) throw new RelayError(403, "forbidden", "Ton compte Numérisk n'a pas accès au module Projets.");
    if (up.status === 429) throw new RelayError(429, "rate");
    const message = up.status === 200 ? parseRpc(up.type, up.text) : null;
    // Numérisk pas encore à jour : le tableau se rabat sur les outils qu'il connaît.
    if (/^Tool not found/.test(String(message?.error?.data))) throw new RelayError(404, "unknown", "Numérisk ne connaît pas encore cette action.");
    const content = message?.result?.content?.find((c) => c.type === "text")?.text;
    if (typeof content !== "string") throw new RelayError(502, "server", "Réponse inattendue de Numérisk.");
    if (message.result.isError) {
      if (/^Erreur serveur/.test(content)) throw new RelayError(502, "server", "Numérisk a rencontré une erreur.");
      throw new RelayError(422, /introuvable/i.test(content) ? "missing" : "refused", content.slice(0, 300));
    }
    try {
      return { data: JSON.parse(content) };
    } catch {
      throw new RelayError(502, "server", "Réponse inattendue de Numérisk.");
    }
  }

  async function handle(req, res) {
    const { pathname } = new URL(req.url ?? "/", "http://localhost");
    if (!pathname.startsWith("/api/numerisk/")) return false;
    const action = pathname.slice("/api/numerisk/".length);
    const log = { tool: action };
    try {
      if (action === "config" && req.method === "GET") {
        reply(res, 200, clientId ? { enabled: true, clientId, authorizeUrl: `${base}/oauth/authorize`, appUrl: base } : { enabled: false });
        return true;
      }
      if (!["token", "revoke", "call"].includes(action)) throw new RelayError(404, "invalid");
      if (req.method !== "POST") throw new RelayError(405, "invalid");
      if (!sameOrigin(req) || !req.headers.origin) throw new RelayError(403, "invalid");
      if (!clientId) throw new RelayError(404, "disabled", "Le lien avec Numérisk n'est pas activé sur ce serveur.");
      reply(res, 200, await { token, revoke, call }[action](req, log));
    } catch (err) {
      const known = err instanceof RelayError ? err : new RelayError(500, "server");
      if (known.status >= 500) console.warn(`[numerisk] ${log.tool} ${known.status} ${known.kind}`);
      reply(res, known.status, { error: { kind: known.kind, message: known.message === known.kind ? "" : known.message } }, known.retryAfter ? { "Retry-After": String(known.retryAfter) } : {});
    }
    return true;
  }

  return { enabled: Boolean(clientId), handle };
}
