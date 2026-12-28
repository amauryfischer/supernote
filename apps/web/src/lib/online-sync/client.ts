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
 *  - seed the server with a full snapshot of this device's vault, once and
 *    again whenever the durable journal had to drop ops.
 *
 * The class is transport-only: applying ops and producing a snapshot are
 * injected by {@link OnlineSyncClientOptions} so this file never imports the
 * tRPC client or React.
 */

import type { EntityOp, StoredOp, SyncInfo, PullResponse, PushResponse, SyncStreamEvent } from "@supernote/sync";
import { dedupeByOpId, rejectOwnOps, maxSeq } from "@supernote/sync";
import { standingDeletes, type TooLargeOp } from "./pendingStore";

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
  /** Resolves with the `opId`s that threw in the worker; rejects only when the batch as a whole failed. */
  applyOps: (ops: EntityOp[]) => Promise<string[]>;
  getSnapshot: () => Promise<EntityOp[]>;
  onSeq: (seq: number) => void;
  onSeeded: () => void;
  /** The journal dropped the upserts of these entities: persist that a re-seed is due. */
  onSeedNeeded: (entityIds: string[]) => void;
  /**
   * The server's op-log was reset (new epoch): the cursor and seeded flag
   * were just zeroed in-memory; persist the same reset + the new epoch.
   */
  onEpochChange: (epoch: string) => void;
  onStatus: (status: OnlineSyncStatus, detail?: { error?: string }) => void;
  /** Durable journal of unacknowledged local ops (survives tab death). */
  pending: {
    load: () => EntityOp[];
    /** "overflow" → only deletes were kept; client schedules a re-seed. */
    save: (ops: EntityOp[]) => "ok" | "overflow";
  };
  /** Ops reçues que le worker a refusées : gardées hors du curseur, rejouées plus tard. */
  refused: {
    load: () => Promise<StoredOp[]>;
    add: (ops: StoredOp[]) => Promise<void>;
    remove: (opIds: string[]) => Promise<void>;
  };
  /** Modifications locales que le serveur ne peut pas recevoir : nommées dans le statut, jamais envoyées. */
  tooLarge: {
    load: () => TooLargeOp[];
    save: (list: TooLargeOp[]) => void;
  };
}

const PUSH_DEBOUNCE_MS = 800;
// Une rafale (dossier renommé) émet une op par note : une seule écriture du journal pour toutes.
const PERSIST_DELAY_MS = 300;
// Au-delà, IndexedDB est tenu pour muet : le flux n'attend plus la file des refus.
const REFUSED_TIMEOUT_MS = 3_000;
const MAX_REFUSALS = 3;
// Lot refusé en entier : sans doute le disque, pas les ops. Le curseur attend ~3 min avant la mise en file.
const MAX_GENERAL_REFUSALS = 10;
const REPLAY_BASE_MS = 60_000;
const REPLAY_MAX_MS = 15 * 60_000;
const SEED_CATCHUP_MS = 60_000;
const RECONNECT_BASE_MS = 2_000;
const RECONNECT_MAX_MS = 30_000;
// Deux pings serveur (25 s chacun) sans rien recevoir.
const STALE_STREAM_MS = 50_000;

const withTimeout = <T>(work: Promise<T>, ms: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`sans réponse après ${ms} ms`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
};

const backoffMs = (attempt: number): number => Math.min(RECONNECT_BASE_MS * 2 ** attempt, RECONNECT_MAX_MS);

export class OnlineSyncClient {
  private readonly opts: OnlineSyncClientOptions;
  private es: EventSource | null = null;
  private seq: number;
  private seeded: boolean;
  private seeding = false;
  private epoch: string;
  private stopped = false;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pushBuffer: EntityOp[] = [];
  private pushTimer: ReturnType<typeof setTimeout> | null = null;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private persistDelay = 0;
  /** Le journal a débordé mais pushBuffer a encore tout : une fois envoyé, plus besoin de renvoi complet. */
  private journalPartial = false;
  private pushing: Promise<void> = Promise.resolve();
  private applying: Promise<void>;
  private refused: StoredOp[] = [];
  /** File des refus pas encore lue : on ignore quelles entités locales sont périmées. */
  private refusedUnread = true;
  /** `opId` des refus tenus en mémoire seulement. */
  private readonly unsaved = new Set<string>();
  private replayTimer: ReturnType<typeof setTimeout> | null = null;
  private replayAttempt = 0;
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
    this.applying = this.loadRefused();
  }

  /** Persist the current in-memory buffer; on overflow schedule a re-seed. */
  private persistBuffer(): void {
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = null;
    if (this.opts.pending.save(this.pushBuffer) === "ok") return;
    const upserts = this.pushBuffer.filter((op) => op.kind === "upsert");
    if (upserts.length === 0) return;
    this.opts.onSeedNeeded([...new Set(upserts.map((op) => op.entityId))]);
    // Flux ouvert : l'envoi suit dans la seconde. Hors ligne, la mémoire ne
    // doit pas grossir sans fin.
    if (this.es) {
      this.journalPartial = true;
      return;
    }
    this.pushBuffer = standingDeletes(this.pushBuffer);
    this.seeded = false;
    this.journalPartial = false;
    console.warn("[online-sync] pending journal overflow — full re-seed scheduled");
  }

  private readonly onHide = (): void => void this.flush({ keepalive: true });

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
    window.addEventListener("pagehide", this.onHide);
    document.addEventListener("visibilitychange", this.onHide);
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
   * `tolerateRefused` : l'appelant écarte lui-même les entités de `refusedEntities`.
   */
  async caughtUp(timeoutMs: number, tolerateRefused = false): Promise<string | null> {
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
    if (this.refusedUnread) this.applying = this.applying.then(() => this.loadRefused());
    else if (this.refused.length > 0) this.applying = this.applying.then(() => this.replayRefused());
    await this.applying;
    if (this.refusedUnread) return "Modifications refusées illisibles (stockage du navigateur), nouvel essai à la prochaine passe";
    return !tolerateRefused && this.refused.length > 0 ? `${this.refused.length} modification(s) reçue(s) refusée(s) par ce disque, nouvel essai à la prochaine passe` : null;
  }

  /** Entités dont la version locale est périmée, avec le chemin attendu : une op reçue attend encore d'être appliquée. */
  refusedEntities(): Map<string, string> {
    return new Map(this.refused.map((op) => [op.entityId, op.payload?.filePath ?? ""]));
  }

  stop(): void {
    if (this.persistTimer) this.persistBuffer();
    this.stopped = true;
    window.removeEventListener("pagehide", this.onHide);
    document.removeEventListener("visibilitychange", this.onHide);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.pushTimer) clearTimeout(this.pushTimer);
    if (this.replayTimer) clearTimeout(this.replayTimer);
    this.replayTimer = null;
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
    const sendable = this.sendable(ops);
    if (sendable.length === 0) return;
    for (const op of sendable) this.pushBuffer.push({ ...op, clientId: this.opts.clientId });
    // Journal BEFORE the push: a tab killed before the server's ack must not
    // lose the op (next session re-pushes it; server dedupes by opId).
    // Page masquée : un minuteur peut ne jamais y sonner. Suppression : rien d'autre ne la réémettrait.
    if (document.visibilityState === "hidden") this.persistBuffer();
    else this.persistWithin(sendable.some((op) => op.kind === "delete") ? 0 : PERSIST_DELAY_MS);
    if (this.pushTimer) clearTimeout(this.pushTimer);
    this.pushTimer = setTimeout(() => void this.flush(), PUSH_DEBOUNCE_MS);
  }

  private persistWithin(ms: number): void {
    if (this.persistTimer) {
      if (ms >= this.persistDelay) return;
      clearTimeout(this.persistTimer);
    }
    this.persistDelay = ms;
    this.persistTimer = setTimeout(() => this.persistBuffer(), ms);
  }

  /**
   * Écarte et note les ops trop lourdes pour le serveur : une seule bloquait tout l'envoi. Leur contenu reste dans le
   * coffre, et une version plus légère ou une suppression de la même note efface l'alerte.
   */
  private sendable(ops: EntityOp[]): EntityOp[] {
    const before = this.opts.tooLarge.load();
    const list = new Map(before.map((o) => [o.entityId, o]));
    let changed = false;
    const kept = ops.filter((op) => {
      if (!exceedsServerLimit(op)) {
        changed = list.delete(op.entityId) || changed;
        return true;
      }
      list.set(op.entityId, { entityId: op.entityId, path: op.payload?.filePath ?? op.entityId, ts: op.ts });
      changed = true;
      return false;
    });
    if (changed) this.opts.tooLarge.save([...list.values()]);
    return kept;
  }

  /**
   * Force any buffered ops out immediately; the journal is written before the
   * first await, so a closing tab has it. `keepalive` lets the request outlive
   * the page (pagehide flush) — bodies over ~64 KB are rejected by the browser
   * in that mode, in which case the journal simply carries the ops to the next
   * session.
   */
  async flush(opts?: { keepalive?: boolean }): Promise<void> {
    if (this.pushTimer) {
      clearTimeout(this.pushTimer);
      this.pushTimer = null;
    }
    if (this.persistTimer) this.persistBuffer();
    if (this.pushBuffer.length === 0) return;
    this.pushing = this.pushing.then(() => this.pushPending(opts?.keepalive));
    return this.pushing;
  }

  /** Ops leave the buffer (hence the journal) only once acked. */
  private async pushPending(keepalive?: boolean): Promise<void> {
    const acked = new Set<EntityOp>();
    try {
      for (const chunk of chunkBySize(this.pushBuffer, PUSH_CHUNK_BYTES)) {
        await this.postOps(chunk, keepalive);
        for (const op of chunk) acked.add(op);
      }
    } catch (err) {
      console.warn("[online-sync] push failed, will retry", err);
    }
    // Arrêté entre-temps : le journal appartient déjà au client suivant du même salon.
    if (this.stopped || acked.size === 0) return;
    this.pushBuffer = this.pushBuffer.filter((op) => !acked.has(op));
    this.persistBuffer();
    if (this.journalPartial && this.pushBuffer.length === 0) {
      this.journalPartial = false;
      if (this.seeded && !this.seeding) this.opts.onSeeded();
    }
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
      // Push any ops inherited from a previous session (durable journal) or
      // buffered during the outage — they'd otherwise wait for the next edit.
      if (this.pushBuffer.length > 0) void this.flush();
      // Push our whole vault so the server (and peers) get this device's
      // existing notes, or those the journal had to drop.
      if (!this.seeded) void this.seed();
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
      const fresh = rejectOwnOps(incoming, this.opts.clientId);
      // Les ops en attente des mêmes entités repassent d'abord, dans l'ordre du serveur.
      const entities = new Set(fresh.map((op) => op.entityId));
      const toApply = dedupeByOpId([...this.refused.filter((op) => entities.has(op.entityId)), ...fresh]);
      if (toApply.length > 0) await this.applyUntilSettled(toApply);
      if (this.stopped) return;
      const tooLarge = this.opts.tooLarge.load();
      const standing = tooLarge.filter((o) => !fresh.some((op) => op.entityId === o.entityId && op.ts >= o.ts));
      if (standing.length < tooLarge.length) this.opts.tooLarge.save(standing);
      // A continuation resumed AFTER stop() must not touch the persisted
      // cursor: the config may already belong to ANOTHER room (vault switch),
      // and seq is a server-global sequence — writing room A's seq into room
      // B's config makes B skip its entire backlog on the next connect.
      if (this.stopped) return;
      if (highest > this.seq) {
        this.seq = highest;
        this.saveCursor();
      }
    }
  }

  /** Le curseur persisté reste avant toute op refusée que la file durable n'a pas prise. */
  private saveCursor(): void {
    const safe = this.refused.reduce((min, op) => (this.unsaved.has(op.opId) ? Math.min(min, op.seq - 1) : min), this.seq);
    this.opts.onSeq(safe);
  }

  /**
   * Rend la main quand chaque op est appliquée, ou mise en file après plusieurs refus d'un worker qui répond.
   * Un worker muet fait attendre : avancer le curseur perdrait les ops.
   */
  private async applyUntilSettled(ops: StoredOp[]): Promise<void> {
    const total = ops.length;
    let refusals = 0;
    for (let attempt = 0; !this.stopped; attempt++) {
      let answered = false;
      try {
        const failed = new Set(await this.opts.applyOps(ops));
        answered = true;
        ops = await this.release(ops, failed);
        if (ops.length === 0) return;
      } catch (err) {
        console.warn(`[online-sync] applyOps failed (${ops.length} op(s))`, err);
      }
      if (this.stopped) return;
      const workerAlive = answered || (await this.workerAnswers());
      if (workerAlive && !answered && ops.length > 1) {
        const mid = ops.length >> 1;
        await this.applyUntilSettled(ops.slice(0, mid));
        await this.applyUntilSettled(ops.slice(mid));
        return;
      }
      const general = ops.length === total && new Set(ops.map((op) => op.entityId)).size > 1;
      const limit = general ? MAX_GENERAL_REFUSALS : MAX_REFUSALS;
      if (workerAlive && ++refusals >= limit) return this.park(ops);
      await new Promise((resolve) => setTimeout(resolve, backoffMs(attempt)));
    }
  }

  private workerAnswers(): Promise<boolean> {
    return this.opts.applyOps([]).then(
      () => true,
      () => false,
    );
  }

  /** Sort de la file ce qui est passé ou remplacé par une op suivante de la même entité ; rend ce qui reste refusé. */
  private async release(ops: StoredOp[], failed: Set<string>): Promise<StoredOp[]> {
    const appliedTs = new Map<string, number>();
    const left = [...ops]
      .reverse()
      .filter((op) => {
        const later = appliedTs.get(op.entityId) ?? -Infinity;
        if (failed.has(op.opId)) return later < op.ts;
        appliedTs.set(op.entityId, Math.max(later, op.ts));
        return false;
      })
      .reverse();
    if (this.refused.length === 0 || this.stopped) return left;
    const tried = new Set(ops.map((op) => op.opId));
    for (const op of left) tried.delete(op.opId);
    const settled = this.refused.filter((op) => tried.has(op.opId)).map((op) => op.opId);
    if (settled.length === 0) return left;
    this.refused = this.refused.filter((op) => !tried.has(op.opId));
    this.replayAttempt = 0;
    // Échec sans conséquence : rejouée au prochain démarrage, une op déjà appliquée ne change rien.
    await withTimeout(this.opts.refused.remove(settled), REFUSED_TIMEOUT_MS).catch((err: unknown) => console.warn("[online-sync] file des refus", err));
    return left;
  }

  /** File durable en panne : l'op attend en mémoire, la réception continue, le curseur persisté reste avant elle. */
  private async park(ops: StoredOp[]): Promise<void> {
    const known = new Set(this.refused.map((op) => op.opId));
    const added = ops.filter((op) => !known.has(op.opId));
    if (added.length > 0) {
      try {
        await withTimeout(this.opts.refused.add(added), REFUSED_TIMEOUT_MS);
      } catch (err) {
        console.warn("[online-sync] file des refus impossible à écrire, curseur retenu", err);
        for (const op of added) this.unsaved.add(op.opId);
      }
      if (this.stopped) return;
      this.refused = [...this.refused, ...added];
      console.error("[online-sync] op(s) refusée(s), à rejouer", added.map((op) => `${op.opId} ${op.entityId}`));
    }
    this.scheduleReplay();
  }

  private async loadRefused(): Promise<void> {
    // Réponse tardive comprise : la file est adoptée dès qu'elle arrive.
    const adopted = this.opts.refused.load().then((ops) => {
      const known = new Set(this.refused.map((op) => op.opId));
      this.refused = [...ops.filter((op) => !known.has(op.opId)), ...this.refused].sort((a, b) => a.seq - b.seq);
      this.refusedUnread = false;
      this.scheduleReplay();
    });
    try {
      await withTimeout(adopted, REFUSED_TIMEOUT_MS);
    } catch (err) {
      console.warn("[online-sync] file des refus illisible, réception maintenue", err);
    }
    await this.replayRefused();
  }

  private scheduleReplay(): void {
    if (this.stopped || this.replayTimer || this.refused.length === 0) return;
    const attempt = this.replayAttempt++;
    this.replayTimer = setTimeout(
      () => {
        this.replayTimer = null;
        this.applying = this.applying.then(() => this.replayRefused());
      },
      this.unsaved.size > 0 ? backoffMs(attempt) : Math.min(REPLAY_BASE_MS * 2 ** attempt, REPLAY_MAX_MS),
    );
  }

  /** Une op à la fois : celle qui fait échouer l'appel entier ne retient pas les autres. */
  private async replayRefused(): Promise<void> {
    const ops = this.refused;
    const failed = new Set<string>();
    for (const [i, op] of ops.entries()) {
      if (this.stopped) return;
      try {
        for (const id of await this.opts.applyOps([op])) failed.add(id);
      } catch {
        failed.add(op.opId);
        if (await this.workerAnswers()) continue;
        for (const rest of ops.slice(i)) failed.add(rest.opId);
        break;
      }
    }
    await this.release(ops, failed);
    await this.storeUnsaved();
    this.scheduleReplay();
  }

  private async storeUnsaved(): Promise<void> {
    if (this.stopped || this.unsaved.size === 0) return;
    const waiting = this.refused.filter((op) => this.unsaved.has(op.opId));
    try {
      if (waiting.length > 0) await withTimeout(this.opts.refused.add(waiting), REFUSED_TIMEOUT_MS);
    } catch {
      return;
    }
    if (this.stopped) return;
    this.unsaved.clear();
    this.saveCursor();
  }

  private async seed(): Promise<void> {
    // Vrai dès le départ : une reconnexion ne relance pas l'envoi, et un journal qui déborde pendant
    // celui-ci le remet à faux.
    this.seeded = true;
    this.seeding = true;
    // Un instantané pris avant les suppressions des autres appareils les annulerait sur le serveur. Pas au
    // premier contact : un appareil neuf y renverrait tout le salon qu'il vient de recevoir.
    if (this.seq > 0) await this.caughtUp(SEED_CATCHUP_MS);
    // Dans la file des envois : une suppression faite pendant l'instantané doit partir après lui.
    this.pushing = this.pushing.then(() => this.pushSnapshot());
    await this.pushing;
    this.seeding = false;
  }

  private async pushSnapshot(): Promise<void> {
    if (this.stopped) return;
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
      for (const chunk of chunkBySize(this.sendable(ops), PUSH_CHUNK_BYTES)) {
        await this.postOps(chunk.map((op) => ({ ...op, clientId: this.opts.clientId })));
        if (this.stopped) return;
      }
      if (this.stopped) return;
      // Journal partiel : ses ops ne sont qu'en mémoire, `pushPending` marquera l'envoi complet une fois qu'elles sont parties.
      if (this.seeded && !this.journalPartial) this.opts.onSeeded();
      console.info(`[online-sync] seeded ${ops.length} entit(y/ies) to the server`);
    } catch (err) {
      this.seeded = false;
      console.warn("[online-sync] seed failed (will retry on next connect)", err);
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    const delay = backoffMs(this.reconnectAttempt++);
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

const PUSH_CHUNK_BYTES = 4 * 1024 * 1024;
// Limite de corps de `readBody` côté serveur (sync-backend.mjs), moins l'enveloppe de la requête.
const MAX_OP_BYTES = 32 * 1024 * 1024 - 64 * 1024;

function exceedsServerLimit(op: EntityOp): boolean {
  const json = JSON.stringify(op);
  // Au plus 3 octets UTF-8 par caractère : n'encode que ce qui peut dépasser.
  return json.length * 3 > MAX_OP_BYTES && new TextEncoder().encode(json).byteLength > MAX_OP_BYTES;
}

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
