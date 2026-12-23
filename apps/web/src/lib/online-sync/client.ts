/**
 * OnlineSyncClient — drives the realtime online-sync transport on the main
 * thread.
 *
 * Transport: Server-Sent Events downstream (`GET /api/sync/stream`) + plain
 * `POST /api/sync/push` upstream. This pair needs zero extra dependencies,
 * traverses the same proxies the static server already sits behind, and works
 * identically in a desktop browser and an Android-installed PWA.
 *
 * Responsibilities:
 *  - detect whether the server has sync enabled (a database is configured),
 *  - replay the op-log since the last applied seq, then stream live ops,
 *  - apply peers' ops to the local vault (own echoes are filtered out),
 *  - batch + push local ops produced by the worker,
 *  - seed the server with a one-time full snapshot of this device's vault.
 *
 * The class is transport-only: applying ops and producing a snapshot are
 * injected by {@link OnlineSyncClientOptions} so this file never imports the
 * tRPC client or React.
 */

import type { EntityOp, StoredOp, SyncInfo, PullResponse, PushResponse, SyncStreamEvent } from "@supernote/sync";
import { dedupeByOpId, rejectOwnOps, maxSeq } from "@supernote/sync";

export type OnlineSyncStatus =
  | "disabled" // not configured / turned off
  | "connecting" // opening the stream
  | "connected" // live
  | "offline" // network down / server unreachable
  | "error"; // server reachable but sync unavailable (no DB, bad token)

export interface OnlineSyncClientOptions {
  serverUrl: string;
  vaultKey: string;
  token: string;
  clientId: string;
  initialSeq: number;
  seeded: boolean;
  /** Server epoch seen by this device (empty when never connected). */
  epoch: string;
  applyOps: (ops: EntityOp[]) => Promise<void>;
  getSnapshot: () => Promise<EntityOp[]>;
  onSeq: (seq: number) => void;
  onSeeded: () => void;
  /**
   * The server's op-log was reset (new epoch): the cursor and seeded flag
   * were just zeroed in-memory; persist the same reset + the new epoch.
   */
  onEpochChange: (epoch: string) => void;
  onStatus: (status: OnlineSyncStatus, detail?: { error?: string }) => void;
  /** Durable journal of unacknowledged local ops (survives tab death). */
  pending: {
    load: () => EntityOp[];
    /** "overflow" → journal dropped; client schedules a full re-seed. */
    save: (ops: EntityOp[]) => "ok" | "overflow";
  };
}

const PUSH_DEBOUNCE_MS = 800;
const RECONNECT_BASE_MS = 2_000;
const RECONNECT_MAX_MS = 30_000;
// Deux pings serveur (25 s chacun) sans rien recevoir.
const STALE_STREAM_MS = 50_000;

export class OnlineSyncClient {
  private readonly opts: OnlineSyncClientOptions;
  private es: EventSource | null = null;
  private seq: number;
  private seeded: boolean;
  private epoch: string;
  private stopped = false;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pushBuffer: EntityOp[] = [];
  private pushTimer: ReturnType<typeof setTimeout> | null = null;
  private pushing: Promise<void> = Promise.resolve();
  private applying: Promise<void> = Promise.resolve();
  /** Dernier événement du flux, pings compris : un flux muet au-delà de deux pings est mort. */
  private lastEventAt = 0;

  constructor(opts: OnlineSyncClientOptions) {
    this.opts = opts;
    this.seq = opts.initialSeq;
    this.seeded = opts.seeded;
    this.epoch = opts.epoch;
    // Adopt the previous session's unacknowledged ops — they were persisted
    // precisely so a closed tab doesn't lose its last edits.
    const leftovers = opts.pending.load();
    if (leftovers.length > 0) this.pushBuffer.push(...leftovers);
  }

  /** Persist the current in-memory buffer; on overflow schedule a re-seed. */
  private persistBuffer(): void {
    if (this.opts.pending.save(this.pushBuffer) === "overflow") {
      // Journal dropped — over-pushing is harmless (server dedupes by opId),
      // under-pushing loses data, so replay the whole vault next connect.
      this.pushBuffer = [];
      this.seeded = false;
      console.warn("[online-sync] pending journal overflow — full re-seed scheduled");
    }
  }

  private base(): string {
    return this.opts.serverUrl.replace(/\/+$/, "");
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { "content-type": "application/json" };
    if (this.opts.token) h["x-sync-token"] = this.opts.token;
    return h;
  }

  /** Probe the server, then open the stream. Resolves once the probe is done. */
  async start(): Promise<void> {
    this.stopped = false;
    this.opts.onStatus("connecting");
    let info: SyncInfo;
    try {
      const res = await fetch(
        `${this.base()}/api/sync/info?${new URLSearchParams({ vault: this.opts.vaultKey })}`,
        { headers: this.headers() },
      );
      if (!res.ok) throw new Error(`info ${res.status}`);
      info = (await res.json()) as SyncInfo;
    } catch (err) {
      this.opts.onStatus("offline", { error: (err as Error).message });
      this.scheduleReconnect();
      return;
    }
    if (!info.enabled) {
      this.opts.onStatus("error", {
        error:
          "Le serveur n'a pas de base de données configurée — la synchronisation en ligne est indisponible.",
      });
      return;
    }
    // Sans ce court-circuit, un salon protégé renverrait 401 au stream et au
    // push, et le client bouclerait en reconnexion sans rien dire.
    if (info.locked) {
      this.opts.onStatus("error", {
        error: "Mot de passe du salon requis ou incorrect — Réglages › Synchronisation.",
      });
      return;
    }
    // Epoch guard: the server op-log was reset (redeploy on an ephemeral
    // filesystem, manual wipe). Our cursor points into a log that no longer
    // exists and "seeded" refers to data the server lost — reset both so this
    // device re-seeds its full vault and replays from scratch. Without this a
    // server reset silently desyncs every device forever.
    if (info.epoch && info.epoch !== this.epoch) {
      const isFirstContact = this.epoch === "";
      this.epoch = info.epoch;
      if (!isFirstContact) {
        console.warn("[online-sync] server epoch changed — resetting cursor + re-seeding");
        this.seq = 0;
        this.seeded = false;
      }
      this.opts.onEpochChange(info.epoch);
    }
    this.openStream();
  }

  /**
   * `null` une fois appliqué tout ce que le serveur avait au moment de l'appel, sinon la raison. Un flux resté
   * « ouvert » pendant la veille du téléphone ne prouve rien : on demande la tête au serveur.
   */
  async caughtUp(timeoutMs: number): Promise<string | null> {
    const deadline = Date.now() + timeoutMs;
    let head: number;
    try {
      // `since` au-delà de toute séquence : seule la tête revient, sans ops.
      const params = new URLSearchParams({ vault: this.opts.vaultKey, since: String(Number.MAX_SAFE_INTEGER) });
      const res = await fetch(`${this.base()}/api/sync/pull?${params.toString()}`, {
        headers: this.headers(),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 401) return "Salon de synchro verrouillé : mot de passe à saisir (Réglages › Synchronisation)";
      if (!res.ok) return `Serveur de synchro en erreur (${res.status})`;
      head = ((await res.json()) as PullResponse).headSeq;
    } catch {
      return "Serveur de synchro injoignable";
    }
    while (this.seq < head) {
      if (this.stopped) return "Synchro en ligne arrêtée";
      if (Date.now() > deadline) {
        // Flux mort sans erreur (réseau changé pendant la veille) : on le rouvre depuis le curseur. Pas avant le
        // premier envoi du coffre, que la réouverture relancerait.
        if (this.seeded && Date.now() - this.lastEventAt > STALE_STREAM_MS) this.openStream();
        return "Synchro en ligne en retard, nouvel essai à la prochaine passe";
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return null;
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.pushTimer) clearTimeout(this.pushTimer);
    this.reconnectTimer = null;
    this.pushTimer = null;
    if (this.es) {
      this.es.close();
      this.es = null;
    }
    this.opts.onStatus("disabled");
  }

  /** Queue local ops for the next push batch. Stamps the device clientId. */
  enqueue(ops: EntityOp[]): void {
    if (this.stopped || ops.length === 0) return;
    for (const op of ops) this.pushBuffer.push({ ...op, clientId: this.opts.clientId });
    // Journal BEFORE the debounce: a tab killed inside the 800ms window must
    // not lose the op (next session re-pushes it; server dedupes by opId).
    this.persistBuffer();
    if (this.pushTimer) clearTimeout(this.pushTimer);
    this.pushTimer = setTimeout(() => void this.flush(), PUSH_DEBOUNCE_MS);
  }

  /**
   * Force any buffered ops out immediately. `keepalive` lets the request
   * outlive the page (pagehide flush) — bodies over ~64 KB are rejected by
   * the browser in that mode, in which case the journal simply carries the
   * ops to the next session.
   */
  async flush(opts?: { keepalive?: boolean }): Promise<void> {
    if (this.pushTimer) {
      clearTimeout(this.pushTimer);
      this.pushTimer = null;
    }
    const batch = this.pushBuffer;
    if (batch.length === 0) return;
    this.pushBuffer = [];
    this.pushing = this.pushing
      .then(() => this.postOps(batch, opts?.keepalive))
      .then(() => {
        // Acked: drop the pushed ops from the durable journal (whatever was
        // enqueued meanwhile is still in pushBuffer and gets re-persisted).
        this.persistBuffer();
      })
      .catch((err) => {
        // Re-buffer on failure so a transient outage doesn't drop writes.
        this.pushBuffer.unshift(...batch);
        this.persistBuffer();
        console.warn("[online-sync] push failed, will retry", err);
      });
    return this.pushing;
  }

  private async postOps(ops: EntityOp[], keepalive = false): Promise<void> {
    const res = await fetch(`${this.base()}/api/sync/push`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ vault: this.opts.vaultKey, clientId: this.opts.clientId, ops }),
      keepalive,
    });
    if (!res.ok) throw new Error(`push ${res.status}`);
    (await res.json()) as PushResponse;
  }

  private openStream(): void {
    if (this.stopped) return;
    if (this.es) {
      this.es.close();
      this.es = null;
    }
    const params = new URLSearchParams({
      vault: this.opts.vaultKey,
      since: String(this.seq),
      clientId: this.opts.clientId,
    });
    if (this.opts.token) params.set("token", this.opts.token);
    const url = `${this.base()}/api/sync/stream?${params.toString()}`;
    const es = new EventSource(url);
    this.es = es;

    es.onopen = () => {
      this.reconnectAttempt = 0;
      this.opts.onStatus("connected");
      // One-time seed: push our whole vault so the server (and peers) get this
      // device's existing notes. Runs after connect so any server-side ops
      // have already begun streaming in.
      if (!this.seeded) void this.seed();
      // Push any ops inherited from a previous session (durable journal) or
      // buffered during the outage — they'd otherwise wait for the next edit.
      if (this.pushBuffer.length > 0) void this.flush();
    };

    es.onmessage = (ev) => {
      this.lastEventAt = Date.now();
      // Serialise batch handling. The server replays the backlog in
      // back-to-back batches; handling them concurrently piles worker RPCs
      // and main-thread JSON work on top of each other right after first
      // paint (mobile freeze) and lets cursor updates land out of order.
      this.applying = this.applying
        .then(() => this.onStreamData(ev.data))
        .catch(() => {
          /* never break the chain — errors are logged downstream */
        });
    };

    es.onerror = () => {
      // EventSource auto-retries, but we manage reconnection ourselves so the
      // `since` cursor advances. Close and back off.
      if (this.stopped) return;
      es.close();
      this.es = null;
      this.opts.onStatus("offline");
      this.scheduleReconnect();
    };
  }

  private async onStreamData(raw: string): Promise<void> {
    if (this.stopped) return;
    let evt: SyncStreamEvent;
    try {
      evt = JSON.parse(raw) as SyncStreamEvent;
    } catch {
      return;
    }
    if (evt.type === "ping" || evt.type === "hello") return;
    if (evt.type === "ops") {
      const incoming = evt.ops as StoredOp[];
      if (incoming.length === 0) return;
      // Advance the cursor past EVERYTHING (incl. our own echoes) so we never
      // re-pull, but only apply peers' ops.
      const highest = maxSeq(incoming, this.seq);
      const toApply = dedupeByOpId(rejectOwnOps(incoming, this.opts.clientId));
      if (toApply.length > 0) {
        try {
          await this.opts.applyOps(toApply);
        } catch (err) {
          console.warn("[online-sync] applyOps failed", err);
        }
      }
      // A continuation resumed AFTER stop() must not touch the persisted
      // cursor: the config may already belong to ANOTHER room (vault switch),
      // and seq is a server-global sequence — writing room A's seq into room
      // B's config makes B skip its entire backlog on the next connect.
      if (this.stopped) return;
      if (highest > this.seq) {
        this.seq = highest;
        this.opts.onSeq(this.seq);
      }
    }
  }

  private async seed(): Promise<void> {
    try {
      const ops = await this.opts.getSnapshot();
      // The snapshot RPC can resolve (or time out) long after stop() — e.g.
      // a vault switch terminated the worker mid-call. Pushing it would send
      // the PREVIOUS room's notes into the new room; marking seeded would
      // skip the new room's real seed. Bail at every resumption point.
      if (this.stopped) return;
      // Par paquets : l'instantané porte les scènes de canvas, et un seul POST
      // dépassait la limite de 32 Mo du serveur. Il dédoublonne par opId, donc un
      // paquet renvoyé au prochain essai est sans effet.
      for (const chunk of chunkBySize(ops, SEED_CHUNK_BYTES)) {
        await this.postOps(chunk.map((op) => ({ ...op, clientId: this.opts.clientId })));
        if (this.stopped) return;
      }
      if (this.stopped) return;
      this.seeded = true;
      this.opts.onSeeded();
      console.info(`[online-sync] seeded ${ops.length} entit(y/ies) to the server`);
    } catch (err) {
      console.warn("[online-sync] seed failed (will retry on next connect)", err);
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    const delay = Math.min(
      RECONNECT_BASE_MS * 2 ** this.reconnectAttempt,
      RECONNECT_MAX_MS,
    );
    this.reconnectAttempt++;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.start();
    }, delay);
  }
}

/** Noms des salons protégés du serveur : les seuls qu'il accepte de lister. */
export async function listServerVaults(serverUrl: string, token = ""): Promise<string[]> {
  const res = await fetch(`${serverUrl.replace(/\/+$/, "")}/api/sync/vaults`, {
    headers: token ? { "x-sync-token": token } : {},
  });
  if (!res.ok) throw new Error(`vaults ${res.status}`);
  const body = (await res.json()) as { vaults?: unknown };
  return Array.isArray(body.vaults)
    ? body.vaults.filter((v): v is string => typeof v === "string")
    : [];
}

/**
 * Protège un salon encore libre avec ce mot de passe, ou vérifie celui d'un
 * salon déjà protégé. Renvoie un message prêt à afficher, ou null si c'est bon.
 */
export async function joinVault(
  serverUrl: string,
  vaultKey: string,
  password: string,
): Promise<string | null> {
  let res: Response;
  try {
    res = await fetch(`${serverUrl.replace(/\/+$/, "")}/api/sync/join`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ vault: vaultKey, password }),
    });
  } catch (err) {
    return `Serveur de synchronisation injoignable : ${(err as Error).message}.`;
  }
  return passwordError(res);
}

function passwordError(res: Response): string | null {
  if (res.ok) return null;
  if (res.status === 400) return "Mot de passe trop court : 8 caractères minimum.";
  if (res.status === 401) return "Mot de passe incorrect.";
  if (res.status === 429) return "Trop de tentatives : réessayez dans 15 minutes.";
  return `Le serveur a refusé la connexion (HTTP ${res.status}).`;
}

/** Change le mot de passe d'un salon protégé ; renvoie un message d'erreur ou null. */
export async function changeVaultPassword(
  serverUrl: string,
  vaultKey: string,
  current: string,
  next: string,
): Promise<string | null> {
  let res: Response;
  try {
    res = await fetch(`${serverUrl.replace(/\/+$/, "")}/api/sync/password`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ vault: vaultKey, current, next }),
    });
  } catch (err) {
    return `Serveur de synchronisation injoignable : ${(err as Error).message}.`;
  }
  if (res.status === 401) return "Mot de passe actuel refusé : reconnectez ce coffre avec le bon mot de passe.";
  if (res.status === 409) return "Ce salon n'a pas encore de mot de passe : saisissez-en un puis « Connecter ».";
  return passwordError(res);
}

const SEED_CHUNK_BYTES = 4 * 1024 * 1024;

function chunkBySize(ops: EntityOp[], maxBytes: number): EntityOp[][] {
  const chunks: EntityOp[][] = [];
  let current: EntityOp[] = [];
  let size = 0;
  for (const op of ops) {
    const n = JSON.stringify(op).length;
    if (current.length > 0 && size + n > maxBytes) {
      chunks.push(current);
      current = [];
      size = 0;
    }
    current.push(op);
    size += n;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

type BlobTarget = { serverUrl: string; vaultKey: string; token: string };

function blobRequest(target: BlobTarget, path: string, init: RequestInit): Promise<Response> {
  const params = new URLSearchParams({ vault: target.vaultKey, path });
  return fetch(`${target.serverUrl.replace(/\/+$/, "")}/api/sync/blob?${params}`, {
    ...init,
    headers: target.token ? { "x-sync-token": target.token } : {},
  });
}

/** Pièce jointe d'une note (image collée…) : les ops ne transportent que le markdown. */
export async function pushBlob(target: BlobTarget, path: string, bytes: ArrayBuffer): Promise<void> {
  const res = await blobRequest(target, path, { method: "POST", body: bytes });
  if (!res.ok) throw new Error(`blob push ${res.status}`);
}

export async function hasBlob(target: BlobTarget, path: string): Promise<boolean> {
  const res = await blobRequest(target, path, { method: "HEAD" });
  if (res.status === 404) return false;
  if (!res.ok) throw new Error(`blob head ${res.status}`);
  return true;
}

/** null quand le serveur ne l'a pas (jamais poussée, ou salon sans elle). */
export async function pullBlob(target: BlobTarget, path: string): Promise<ArrayBuffer | null> {
  const res = await blobRequest(target, path, { method: "GET" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`blob pull ${res.status}`);
  return res.arrayBuffer();
}
