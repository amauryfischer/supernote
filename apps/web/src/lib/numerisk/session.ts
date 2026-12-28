import { useEffect, useSyncExternalStore } from "react";

/**
 * Connexion à Numérisk (OAuth, client public, PKCE).
 * ⚠️ Les jetons vivent dans le localStorage de cet appareil et nulle part ailleurs :
 * ni réglages, ni coffre, ni synchro.
 */

const SESSION_KEY = "supernote.numerisk.session";
const LOGIN_KEY = "supernote.numerisk.login";
const CONFIG_KEY = "supernote.numerisk.config";
export const CACHE_PREFIX = "supernote.numerisk.cache.";
export const CALLBACK_PATH = "/numerisk/callback";
export const CHANGED = "supernote:numerisk-session";
const LOCK = "supernote-numerisk-session";
const LOGIN_TTL_MS = 10 * 60_000;
const DAY_MS = 86_400_000;
/** Numérisk coupe l'autorisation 30 jours après la connexion, quoi qu'il arrive. */
const GRANT_DAYS = 30;

export type ErrorKind =
  | "offline"
  | "auth"
  | "forbidden"
  | "rate"
  | "timeout"
  | "network"
  | "server"
  | "missing"
  | "refused"
  | "invalid"
  | "full"
  | "unknown"
  | "disabled";

const DEFAULT_MESSAGE: Record<ErrorKind, string> = {
  offline: "Tu es hors ligne : rien n'a été envoyé à Numérisk.",
  auth: "Ta connexion à Numérisk a expiré.",
  forbidden: "Ton compte Numérisk n'a pas accès au module Projets.",
  rate: "Trop de demandes d'affilée à Numérisk. Réessaie dans une minute.",
  timeout: "Numérisk met trop de temps à répondre.",
  network: "Numérisk est injoignable.",
  server: "Numérisk a rencontré une erreur.",
  missing: "Introuvable dans Numérisk.",
  refused: "Numérisk a refusé.",
  invalid: "Demande refusée.",
  full: "Le stockage de ce navigateur est plein : rien n'a été envoyé à Numérisk. Fais de la place, puis réessaie.",
  unknown: "Numérisk ne connaît pas encore cette action.",
  disabled: "Le lien avec Numérisk n'est pas activé sur ce serveur.",
};

export class NumeriskError extends Error {
  constructor(
    readonly kind: ErrorKind,
    message?: string,
  ) {
    super(message || DEFAULT_MESSAGE[kind]);
  }
  /** La demande a pu être exécutée sans que la réponse nous parvienne. */
  get uncertain(): boolean {
    return this.kind === "timeout" || this.kind === "network" || this.kind === "server";
  }
}

export interface NumeriskConfig {
  enabled: boolean;
  clientId: string;
  authorizeUrl: string;
  appUrl: string;
}

interface Session {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  since: number;
}

export type SessionStatus = "none" | "connected" | "expired";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function readJson(key: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

/** Écrit sur l'appareil, quitte à y perdre les listes gardées pour l'affichage : elles se relisent. */
export function store(key: string, value: unknown) {
  const text = JSON.stringify(value);
  try {
    localStorage.setItem(key, text);
  } catch {
    for (const k of Object.keys(localStorage)) if (k.startsWith(CACHE_PREFIX)) localStorage.removeItem(k);
    try {
      localStorage.setItem(key, text);
    } catch {
      throw new NumeriskError("full");
    }
  }
}

function toSession(raw: Record<string, unknown> | null): Session | null {
  if (!raw || typeof raw["accessToken"] !== "string" || typeof raw["refreshToken"] !== "string") return null;
  return {
    accessToken: raw["accessToken"],
    refreshToken: raw["refreshToken"],
    expiresAt: Number(raw["expiresAt"]) || 0,
    since: Number(raw["since"]) || 0,
  };
}

const readSession = () => toSession(readJson(SESSION_KEY));

function writeSession(value: Session | { expired: true } | null) {
  if (value) store(SESSION_KEY, value);
  else localStorage.removeItem(SESSION_KEY);
  window.dispatchEvent(new Event(CHANGED));
}

function toConfig(raw: Record<string, unknown> | null): NumeriskConfig | null {
  if (!raw || typeof raw["enabled"] !== "boolean") return null;
  const s = (k: string) => (typeof raw[k] === "string" ? raw[k] : "");
  return { enabled: raw["enabled"], clientId: s("clientId"), authorizeUrl: s("authorizeUrl"), appUrl: s("appUrl") };
}

let configPromise: Promise<void> | null = null;

function loadConfig(): Promise<void> {
  configPromise ??= fetch("/api/numerisk/config")
    .then((r) => r.json())
    .then((raw: unknown) => {
      const config = toConfig(isRecord(raw) ? raw : null);
      if (!config) return;
      const next = JSON.stringify(config);
      if (localStorage.getItem(CONFIG_KEY) === next) return;
      localStorage.setItem(CONFIG_KEY, next);
      window.dispatchEvent(new Event(CHANGED));
    })
    .catch(() => {
      // Hors ligne ou serveur sans relais : la dernière configuration connue reste valable.
      configPromise = null;
    });
  return configPromise;
}

export function subscribe(cb: () => void) {
  window.addEventListener(CHANGED, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(CHANGED, cb);
    window.removeEventListener("storage", cb);
  };
}

/** Change à chaque connexion ; 0 = pas de session. */
export const sessionStamp = (): number => readSession()?.since ?? 0;

export function sessionStatus(): SessionStatus {
  const raw = readJson(SESSION_KEY);
  if (raw?.["expired"]) return "expired";
  return toSession(raw) ? "connected" : "none";
}

export const numeriskConfig = (): NumeriskConfig | null => toConfig(readJson(CONFIG_KEY));

export interface NumeriskState {
  /** Fonction activée sur ce serveur : sans elle, rien ne s'affiche hors des Réglages. */
  enabled: boolean;
  status: SessionStatus;
  /** Jours restants avant la fin de l'autorisation, ou null si non connecté. */
  daysLeft: number | null;
}

export function useNumerisk(): NumeriskState {
  useEffect(() => void loadConfig(), []);
  const enabled = useSyncExternalStore(subscribe, () => numeriskConfig()?.enabled ?? false);
  const status = useSyncExternalStore(subscribe, sessionStatus);
  const since = useSyncExternalStore(subscribe, () => readSession()?.since ?? 0);
  return { enabled, status, daysLeft: since ? Math.max(0, GRANT_DAYS - Math.floor((Date.now() - since) / DAY_MS)) : null };
}

export async function relay(action: "token" | "revoke" | "call", body: unknown, accessToken?: string): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetch(`/api/numerisk/${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new NumeriskError("network");
  }
  const raw: unknown = await res.json().catch(() => null);
  if (res.ok && isRecord(raw)) return raw;
  const error = isRecord(raw) && isRecord(raw["error"]) ? raw["error"] : {};
  const kind = typeof error["kind"] === "string" && error["kind"] in DEFAULT_MESSAGE ? (error["kind"] as ErrorKind) : "server";
  throw new NumeriskError(kind, typeof error["message"] === "string" ? error["message"] : undefined);
}

function fresh(session: Session, stale?: string): boolean {
  return session.accessToken !== stale && session.expiresAt > Date.now() + 60_000;
}

async function fetchTokens(body: unknown, since: number): Promise<Session> {
  const raw = await relay("token", body);
  const session = toSession({ ...raw, expiresAt: Date.now() + (Number(raw["expiresIn"]) || 3600) * 1000, since });
  if (!session) throw new NumeriskError("server");
  writeSession(session);
  return session;
}

/** Jeton d'accès valable ; `stale` = celui que Numérisk vient de refuser. */
export async function accessToken(stale?: string): Promise<string> {
  const session = readSession();
  if (!session) throw new NumeriskError("auth");
  if (fresh(session, stale)) return session.accessToken;
  // Le jeton de rafraîchissement ne sert qu'une fois : un seul onglet à la fois, qui relit d'abord.
  return navigator.locks.request(LOCK, async () => {
    const current = readSession();
    if (!current) throw new NumeriskError("auth");
    if (fresh(current, stale)) return current.accessToken;
    try {
      return (await fetchTokens({ refreshToken: current.refreshToken }, current.since)).accessToken;
    } catch (err) {
      if (err instanceof NumeriskError && err.kind === "auth") writeSession({ expired: true });
      throw err;
    }
  });
}

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const randomToken = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

/** Part vers la page d'autorisation de Numérisk ; revient sur l'écran quitté. */
export async function connect(back = window.location.pathname + window.location.search): Promise<void> {
  await loadConfig();
  const config = numeriskConfig();
  if (!config?.enabled) throw new NumeriskError("disabled");
  const verifier = randomToken();
  const state = randomToken();
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  store(LOGIN_KEY, { state, verifier, back, at: Date.now() });
  const url = new URL(config.authorizeUrl);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: window.location.origin + CALLBACK_PATH,
    response_type: "code",
    scope: "mcp",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();
  window.location.assign(url);
}

/** Termine la connexion au retour de Numérisk ; rend l'écran à rouvrir. */
export async function finishConnect(search: string): Promise<string> {
  const params = new URLSearchParams(search);
  const login = readJson(LOGIN_KEY);
  localStorage.removeItem(LOGIN_KEY);
  const back = typeof login?.["back"] === "string" && /^\/(?!\/)/.test(login["back"]) ? login["back"] : "/projets";
  if (!login || !params.get("state") || login["state"] !== params.get("state") || Date.now() - Number(login["at"]) > LOGIN_TTL_MS) {
    throw new NumeriskError("invalid", "Cette demande de connexion n'est plus valable. Recommence.");
  }
  if (params.get("error")) throw new NumeriskError("refused", "Numérisk n'a pas donné l'autorisation.");
  const code = params.get("code");
  if (!code) throw new NumeriskError("invalid");
  await navigator.locks.request(LOCK, () => fetchTokens({ code, verifier: login["verifier"] }, Date.now()));
  return back;
}

/** Oublie la session, le dernier état gardé ici et les brouillons (ils citent des mails) ; `false` si Numérisk n'a pas pu être prévenu. */
export async function disconnect(): Promise<boolean> {
  return navigator.locks.request(LOCK, async () => {
    const session = readSession();
    for (const key of Object.keys(localStorage)) if (key.startsWith("supernote.numerisk.") && key !== CONFIG_KEY) localStorage.removeItem(key);
    writeSession(null);
    // Prévenir ensuite : Numérisk peut mettre des secondes à répondre, l'écran n'a pas à l'attendre.
    return session ? relay("revoke", { token: session.refreshToken }).then(() => true, () => false) : true;
  });
}
