/**
 * Appels REST Google authentifiés, partagés par Gmail et l'agenda : jeton GIS
 * par scope, rejeu unique sur 401, puis état « reconnexion requise » par famille
 * de scopes. Sans geste de l'utilisateur, GIS ne peut qu'ouvrir une popup
 * bloquée : après un échec, on attend le clic plutôt que de retenter.
 */

import { requestAccessToken, hasValidToken, forgetAccessToken } from "./google-drive";

/** Réponse HTTP non-2xx d'une API Google. */
export class GoogleApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "GoogleApiError";
  }
}

/** Aucun token utilisable sans geste de l'utilisateur. */
export class GoogleAuthError extends Error {
  constructor(detail = "") {
    super(`Reconnexion Google requise${detail ? ` (${detail})` : ""}`);
    this.name = "GoogleAuthError";
  }
}

/** Échec qui ne dit rien de l'opération elle-même : réseau, jeton, quota, serveur. */
export function isTransientGoogleError(err: unknown): boolean {
  if (err instanceof GoogleAuthError || err instanceof TypeError) return true;
  if (err instanceof GoogleApiError) {
    // Google signale aussi ses quotas en 403 (`rateLimitExceeded`, `userRateLimitExceeded`).
    return err.status === 429 || err.status >= 500 || (err.status === 403 && /rateLimit|quota/i.test(err.message));
  }
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

// Valeur historique conservée : les écouteurs Gmail existants s'y abonnent déjà.
export const GOOGLE_AUTH_EVENT = "supernote:gmail-auth";

export type GoogleScopeFamily = "gmail" | "calendar" | "drive";

export function scopeFamily(scope: string): GoogleScopeFamily {
  if (scope.includes("/auth/calendar")) return "calendar";
  return scope.includes("/auth/drive") ? "drive" : "gmail";
}

const failedScopes = new Set<string>();

function setScopeFailed(scope: string, failed: boolean): void {
  if (failedScopes.has(scope) === failed) return;
  if (failed) failedScopes.add(scope);
  else failedScopes.delete(scope);
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(GOOGLE_AUTH_EVENT));
}

export function failedScopesOf(family: GoogleScopeFamily): string[] {
  return [...failedScopes].filter((s) => scopeFamily(s) === family);
}

export function googleReconnectRequired(family: GoogleScopeFamily): boolean {
  return failedScopesOf(family).length > 0;
}

export function markScopeRecovered(scope: string): void {
  setScopeFailed(scope, false);
}

const pendingTokens = new Map<string, Promise<string>>();

function acquireToken(clientId: string, scope: string): Promise<string> {
  if (hasValidToken(clientId, scope)) return requestAccessToken(clientId, { scope, prompt: "" });
  if (googleReconnectRequired(scopeFamily(scope))) {
    setScopeFailed(scope, true);
    return Promise.reject(new GoogleAuthError());
  }
  const key = `${clientId} ${scope}`;
  const pending = pendingTokens.get(key);
  if (pending) return pending;
  const p = requestAccessToken(clientId, { scope, prompt: "" })
    .catch((err: unknown) => {
      setScopeFailed(scope, true);
      throw new GoogleAuthError(err instanceof Error ? err.message : String(err));
    })
    .finally(() => pendingTokens.delete(key));
  pendingTokens.set(key, p);
  return p;
}

// Le quota Gmail se compte par minute et par utilisateur, tous appareils confondus :
// insister le maintient dépassé. La garde vit dans localStorage pour que les onglets
// et le rechargement la respectent, et double à chaque refus rapproché.
const QUOTA_COOLDOWN_MS = 60_000;
const QUOTA_COOLDOWN_MAX_MS = 15 * 60_000;
const quotaKey = (family: GoogleScopeFamily) => `supernote.googleQuotaBlock.${family}`;

interface QuotaBlock {
  until: number;
  cooldown: number;
  status: number;
  message: string;
}

function readQuotaBlock(family: GoogleScopeFamily): QuotaBlock | null {
  try {
    const raw = localStorage.getItem(quotaKey(family));
    return raw ? (JSON.parse(raw) as QuotaBlock) : null;
  } catch {
    return null;
  }
}

function writeQuotaBlock(family: GoogleScopeFamily, block: QuotaBlock): void {
  try {
    localStorage.setItem(quotaKey(family), JSON.stringify(block));
  } catch {
    /* stockage indisponible : la garde ne tient que pour cet appel */
  }
}

/**
 * Construit l'erreur d'un appel Google échoué et, si c'est un quota, pose la
 * garde pour la famille de scope — exposé pour les appelants qui parsent
 * eux-mêmes une réponse groupée (batch Gmail) et doivent déclencher la même
 * garde par sous-réponse.
 */
export function noteGoogleApiFailure(
  family: GoogleScopeFamily,
  status: number,
  text: string,
  label = "Google API",
): GoogleApiError {
  const overQuota = status === 429 || (status === 403 && /rateLimit|quota/i.test(text));
  const error = new GoogleApiError(
    status,
    overQuota ? `quota Google atteint (${label}), réessaie dans quelques minutes` : `${label} ${status}: ${text.slice(0, 300)}`,
  );
  if (overQuota) {
    const now = Date.now();
    const prev = readQuotaBlock(family);
    if (prev && prev.until > now) return error;
    const cooldown =
      prev && now - prev.until < prev.cooldown * 2 ? Math.min(prev.cooldown * 2, QUOTA_COOLDOWN_MAX_MS) : QUOTA_COOLDOWN_MS;
    writeQuotaBlock(family, { until: now + cooldown, cooldown, status, message: error.message });
  }
  return error;
}

const callsKey = (family: GoogleScopeFamily) => `supernote.googleCalls.${family}`;

export interface GoogleCallStats {
  /** Minute courante (epoch / 60 000) et appels émis pendant celle-ci. */
  minute: number;
  count: number;
  peak: number;
  peakAt: number;
}

/** Appels émis par cette app, tous onglets confondus — à comparer au quota vu dans la console GCP. */
export function googleCallStats(family: GoogleScopeFamily): GoogleCallStats | null {
  try {
    const raw = localStorage.getItem(callsKey(family));
    return raw ? (JSON.parse(raw) as GoogleCallStats) : null;
  } catch {
    return null;
  }
}

/** Compte `n` appels ; un lot batch compte ses sous-requêtes (c'est ce que Google facture). */
export function noteGoogleCalls(family: GoogleScopeFamily, n = 1): void {
  const now = Date.now();
  const minute = Math.floor(now / 60_000);
  const prev = googleCallStats(family);
  const count = (prev?.minute === minute ? prev.count : 0) + n;
  const peaked = !prev || count > prev.peak;
  try {
    localStorage.setItem(
      callsKey(family),
      JSON.stringify({
        minute,
        count,
        peak: peaked ? count : prev.peak,
        peakAt: peaked ? now : prev.peakAt,
      } satisfies GoogleCallStats),
    );
  } catch {
    /* stockage indisponible : pas de compteur */
  }
}

/** Fin de la garde de quota en cours pour cette famille, sinon `null`. */
export function googleQuotaBlockedUntil(family: GoogleScopeFamily): number | null {
  const blocked = readQuotaBlock(family);
  return blocked && blocked.until > Date.now() ? blocked.until : null;
}

/** Sur 401, le token est oublié et l'appel rejoué une fois ; un second refus lève la reconnexion. */
export async function googleRequest(
  clientId: string,
  scope: string,
  url: string,
  init: {
    method?: string;
    body?: string;
    json?: boolean;
    headers?: Record<string, string>;
    /** Réponse 200 qui porte un 401 à l'intérieur (lot Gmail) : traitée comme un 401. */
    isUnauthorized?: (res: Response) => Promise<boolean>;
  } = {},
  label = "Google API",
): Promise<Response> {
  const family = scopeFamily(scope);
  const blocked = readQuotaBlock(family);
  if (blocked && blocked.until > Date.now()) throw new GoogleApiError(blocked.status, blocked.message);
  for (let attempt = 0; ; attempt++) {
    const token = await acquireToken(clientId, scope);
    noteGoogleCalls(family);
    const res = await fetch(url, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.json ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
      ...(init.body !== undefined ? { body: init.body } : {}),
    });
    if (res.status === 401 || (res.ok && (await init.isUnauthorized?.(res.clone())))) {
      forgetAccessToken(token);
      if (attempt === 0) continue;
      setScopeFailed(scope, true);
      throw new GoogleAuthError("401");
    }
    setScopeFailed(scope, false);
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw noteGoogleApiFailure(family, res.status, text, label);
    }
    return res;
  }
}
