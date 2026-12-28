"use client";

/**
 * OnlineSyncProvider — mounts the realtime online-sync client and bridges it
 * to the vault worker.
 *
 * Lives next to {@link GitSyncProvider} at the root of the React tree (inside
 * PwaVaultSetup so it only runs once a vault is open). When the user has
 * enabled online sync (see /parametres > Synchronisation), it:
 *
 *   - subscribes to the worker's `ENTITY_CHANGE` broadcasts and forwards each
 *     local op to the {@link OnlineSyncClient},
 *   - applies peers' ops by calling the worker's `sync.applyOps` procedure
 *     (which deliberately does NOT re-emit ENTITY_CHANGE — no echo loop),
 *   - seeds the server once via `sync.snapshot`,
 *   - exposes live status + config to the settings UI through context.
 *
 * Disabled vaults pay zero cost: no client, no stream, no listeners.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { EntityOp } from "@supernote/sync";
import { useVault } from "@/lib/pwa/PwaVaultSetup";
import { getLastVaultReady, onWorkerMessage } from "@/lib/trpc/browser-link";
import { trpcVanillaClient } from "@/lib/trpc/client";
import { MAIL_MIRROR_RECEIVED_EVENT } from "@/lib/mail-mirror";
import {
  loadOnlineSyncConfig,
  saveOnlineSyncConfig,
  getOrCreateClientId,
  normalizeVaultKey,
  upsertCloudVault,
  type OnlineSyncConfig,
} from "./config-storage";
import { isCloudVaultActive } from "@/lib/trpc/client";
import {
  loadPendingOps,
  loadTooLarge,
  localRoomKey,
  savePendingOps,
  saveTooLarge,
  subscribeTooLarge,
  tooLargeMessage,
} from "./pendingStore";
import { refusedStore } from "./refusedStore";
import { OnlineSyncClient, type OnlineSyncStatus } from "./client";
import { attachmentUpload, noteAppliedBatch, retryParked, retryUploads, scheduleUpload } from "./attachment-bytes";

export interface OnlineSyncState {
  status: OnlineSyncStatus;
  config: OnlineSyncConfig;
  lastError: string | null;
  /** Turn sync on with the given connection settings (persists + connects). */
  enable: (settings: { serverUrl: string; vaultKey: string; token: string }) => void;
  /** Turn sync off (persists + disconnects). */
  disable: () => void;
}

const OnlineSyncContext = createContext<OnlineSyncState | null>(null);

/** Client du coffre courant, pour ceux qui vivent hors du provider (synchro Drive). */
let mainClient: OnlineSyncClient | null = null;

/** Entités dont une version reçue attend encore, avec son chemin : ce que le coffre en montre est périmé. */
export const onlineSyncRefused = (): Map<string, string> => mainClient?.refusedEntities() ?? new Map();

/**
 * `null` si le coffre est à jour de la synchro en ligne (ou n'en a pas), sinon la raison.
 * `tolerateRefused` : l'appelant écarte lui-même les entités de `onlineSyncRefused`.
 */
export async function onlineSyncCaughtUp(timeoutMs: number, tolerateRefused = false): Promise<string | null> {
  const deadline = Date.now() + timeoutMs;
  // Au démarrage, le client naît juste après VAULT_READY.
  while (!mainClient && loadOnlineSyncConfig().enabled) {
    if (Date.now() > deadline) return "Synchro en ligne pas démarrée";
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return mainClient ? mainClient.caughtUp(Math.max(1, deadline - Date.now()), tolerateRefused) : null;
}

export function OnlineSyncProvider({ children }: { children: React.ReactNode }) {
  const vault = useVault();
  const [config, setConfig] = useState<OnlineSyncConfig>(() => loadOnlineSyncConfig());
  const [status, setStatus] = useState<OnlineSyncStatus>("disabled");
  const [lastError, setLastError] = useState<string | null>(null);
  const clientRef = useRef<OnlineSyncClient | null>(null);

  // Persist + apply config changes from outside (settings UI).
  const persist = useCallback((next: OnlineSyncConfig) => {
    saveOnlineSyncConfig(next);
    setConfig(next);
  }, []);

  const enable = useCallback(
    (settings: { serverUrl: string; vaultKey: string; token: string }) => {
      const vaultKey = normalizeVaultKey(settings.vaultKey);
      // Changing ROOM while a cloud vault is mounted must go through the
      // full switch flow (worker teardown → db-owner bookkeeping → reset
      // boot on the new room's namespaced dir). Just rewriting the config
      // here would keep the worker mounted on the OLD room's directory and
      // apply the new room's ops into it — cross-room contamination.
      if (isCloudVaultActive()) {
        const cur = loadOnlineSyncConfig();
        const changingRoom =
          `${settings.serverUrl}|${vaultKey}` !==
          `${cur.serverUrl}|${normalizeVaultKey(cur.vaultKey)}`;
        if (changingRoom && vault?.switchToVault) {
          const entry = upsertCloudVault({
            serverUrl: settings.serverUrl,
            vaultKey,
            token: settings.token,
          });
          void vault.switchToVault(entry.id);
          return;
        }
        // Même salon : le registre suit le nouveau mot de passe, sinon rouvrir ce
        // coffre depuis la liste reprendrait l'ancien et le verrouillerait.
        upsertCloudVault({ serverUrl: settings.serverUrl, vaultKey, token: settings.token });
      }
      // Changing connection target resets the cursor + seed so the new room
      // gets a fresh snapshot and replays from the start.
      persist({
        enabled: true,
        serverUrl: settings.serverUrl,
        vaultKey,
        token: settings.token,
        lastSeq: 0,
        seeded: false,
        epoch: "",
      });
    },
    [persist, vault],
  );

  const disable = useCallback(() => {
    persist({ ...loadOnlineSyncConfig(), enabled: false });
  }, [persist]);

  // Re-sync config from localStorage when a vault becomes ready. The cloud
  // setup flow (PwaVaultSetup, which sits ABOVE this provider in the tree and
  // so can't call enable()) writes an enabled config directly to localStorage
  // right before booting the worker. Without this re-read, a cloud vault set
  // up in the current session would never connect until a full reload.
  useEffect(() => {
    if (vault?.state === "ready") {
      setConfig(loadOnlineSyncConfig());
    }
  }, [vault?.state]);

  // (Re)build the client whenever the effective config or vault readiness
  // changes. The client owns the stream + push lifecycle; we just feed it ops.
  useEffect(() => {
    // Tear down any previous client first.
    clientRef.current?.stop();
    clientRef.current = null;

    const ready = vault?.state === "ready";
    if (!ready || !config.enabled || !config.vaultKey) {
      setStatus("disabled");
      return;
    }

    const clientId = getOrCreateClientId();
    // Cursor fields come from the SOURCE OF TRUTH at construction time, not
    // from React state: PwaVaultSetup may have just reset them (DB-owner
    // mismatch at boot) AFTER this component's initial state was captured,
    // and the effect deps below intentionally exclude lastSeq/seeded/epoch —
    // a stale closure here would replay `since=<old seq>` over a freshly
    // wiped DB and mount the vault permanently blank.
    const persisted = loadOnlineSyncConfig();
    // Stale-state short-circuit: right after a vault switch, this effect can
    // run one commit before the config re-read effect above lands — building
    // a client for the PREVIOUS room with the NEW room's cursors. The
    // identity guards below would neuter it, but skipping outright avoids a
    // wasted /info probe + full replay thrown away in warnings. The imminent
    // re-render rebuilds with the right config.
    if (
      persisted.serverUrl !== config.serverUrl ||
      persisted.vaultKey !== normalizeVaultKey(config.vaultKey)
    ) {
      setStatus("disabled");
      return;
    }
    // Room binding: every callback below re-checks that the persisted config
    // still designates THIS room before touching anything. A vault switch
    // rewrites the config before React unmounts/stops this client, so a
    // late stream batch or RPC continuation from the old room must neither
    // be applied (it would be queued against the NEW room's worker and
    // drained into its DB at VAULT_READY) nor persist its cursor/seeded
    // state into the new room's config.
    // The key is canonicalised: the persisted side is normalised on save AND
    // load, while React state may hold the raw user input (e.g. a mobile
    // keyboard's auto-capitalised key) — comparing raw-to-normalised would
    // make this guard reject every single callback for the whole session.
    const boundRoom = `${config.serverUrl}|${normalizeVaultKey(config.vaultKey)}`;
    const roomStillActive = () => {
      const cur = loadOnlineSyncConfig();
      return cur.enabled && `${cur.serverUrl}|${cur.vaultKey}` === boundRoom;
    };
    const refreshUi = (count: number) =>
      window.dispatchEvent(
        new CustomEvent("supernote:index-progress", { detail: { indexed: count, total: count } }),
      );
    // Le cache mail et les reports (objets, expéditeurs, extraits, résumés IA) ne partent que
    // dans un salon protégé : un salon libre se lit avec son seul nom.
    const mayLeave = (op: EntityOp) => !/^(eac|mrt)_/.test(op.entityId) || !!config.token.trim();
    const applyWithFiles = async (ops: EntityOp[], files: Record<string, ArrayBuffer>) => {
      if (!roomStillActive()) throw new Error("sync room changed");
      const res = await trpcVanillaClient.sync.applyOps.mutate({ ops, files });
      refreshUi(ops.length);
      // Une reprise qui lève reste en attente, comme sans ses octets.
      const failed = new Set(res.failed);
      return [...(res.missing ?? []), ...ops.filter((op) => failed.has(op.opId)).map((op) => op.entityId)];
    };
    const roomKey = localRoomKey(getLastVaultReady()?.vaultId ?? "", boundRoom);
    const client = new OnlineSyncClient({
      serverUrl: config.serverUrl,
      vaultKey: config.vaultKey,
      token: config.token,
      clientId,
      initialSeq: persisted.lastSeq,
      seeded: persisted.seeded,
      epoch: persisted.epoch,
      applyOps: async (ops: EntityOp[]) => {
        if (!roomStillActive()) throw new Error("sync room changed");
        const res = await trpcVanillaClient.sync.applyOps.mutate({ ops });
        noteAppliedBatch(ops, res.missing ?? []);
        void retryParked(applyWithFiles);
        // Nudge TanStack Query so the UI reflects peers' changes immediately.
        if (typeof window !== "undefined") {
          refreshUi(ops.length);
          if (ops.some((op) => op.entityId.startsWith("eac_"))) {
            window.dispatchEvent(new CustomEvent(MAIL_MIRROR_RECEIVED_EVENT));
          }
        }
        return res.failed ?? [];
      },
      getSnapshot: async () => {
        if (!roomStillActive()) throw new Error("sync room changed");
        const res = await trpcVanillaClient.sync.snapshot.query();
        return (res.ops as EntityOp[]).filter(mayLeave);
      },
      onSeq: (seq) => {
        if (!roomStillActive()) return;
        const latest = loadOnlineSyncConfig();
        saveOnlineSyncConfig({ ...latest, lastSeq: seq });
      },
      onSeeded: () => {
        if (!roomStillActive()) return;
        const latest = loadOnlineSyncConfig();
        saveOnlineSyncConfig({ ...latest, seeded: true });
      },
      onSeedNeeded: () => {
        if (!roomStillActive()) return;
        saveOnlineSyncConfig({ ...loadOnlineSyncConfig(), seeded: false });
      },
      onEpochChange: (epoch) => {
        if (!roomStillActive()) return;
        const latest = loadOnlineSyncConfig();
        const firstContact = latest.epoch === "";
        saveOnlineSyncConfig(
          firstContact
            ? { ...latest, epoch }
            : // Server log was wiped: cursor + seeded are meaningless now.
              { ...latest, epoch, lastSeq: 0, seeded: false },
        );
      },
      pending: {
        load: () => loadPendingOps(config.vaultKey),
        save: (ops) => savePendingOps(config.vaultKey, ops),
      },
      refused: refusedStore(roomKey),
      tooLarge: { load: () => loadTooLarge(roomKey), save: (list) => saveTooLarge(roomKey, list) },
      onStatus: (s, detail) => {
        setStatus(s);
        setLastError(detail?.error ?? null);
      },
    });
    clientRef.current = client;
    mainClient = client;
    void client.start();
    void retryUploads();
    void retryParked(applyWithFiles);
    const parkedTimer = setInterval(() => void retryParked(applyWithFiles), 60_000);
    const uploadTimer = setInterval(() => void retryUploads(), 5 * 60_000);

    // Forward local entity mutations from the worker to the client.
    const unsub = onWorkerMessage((msg) => {
      if (
        msg &&
        typeof msg === "object" &&
        (msg as { type?: string }).type === "ENTITY_CHANGE"
      ) {
        const m = msg as { op?: EntityOp; sourceVaultId?: string | null };
        // Les entités montées (provenance ≠ null) ne vont JAMAIS dans le salon
        // du père — le MountSyncManager les route vers leur salon d'origine.
        if (m.sourceVaultId) return;
        if (!m.op || !mayLeave(m.op)) return;
        client.enqueue([m.op]);
        const upload = attachmentUpload(m.op);
        if (upload) scheduleUpload(upload);
      }
    });

    // Vault switches terminate the worker SYNCHRONOUSLY (and then rewrite
    // the sync config) long before React commits the state change that runs
    // this effect's cleanup. Stop the client the moment the worker dies so
    // no further stream batch is dispatched during that window.
    const onUnready = () => client.stop();
    window.addEventListener("supernote:vault-unready", onUnready);

    return () => {
      unsub();
      clearInterval(parkedTimer);
      clearInterval(uploadTimer);
      window.removeEventListener("supernote:vault-unready", onUnready);
      client.stop();
      clientRef.current = null;
      if (mainClient === client) mainClient = null;
    };
    // We intentionally re-init on the identity of these fields.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    vault?.state,
    config.enabled,
    config.serverUrl,
    config.vaultKey,
    config.token,
  ]);

  const tooLarge = useSyncExternalStore(
    subscribeTooLarge,
    () => tooLargeMessage(getLastVaultReady()?.vaultId ?? "", `${config.serverUrl}|${normalizeVaultKey(config.vaultKey)}`),
    () => null,
  );
  const value = useMemo<OnlineSyncState>(
    () => ({ status, config, lastError: lastError ?? tooLarge, enable, disable }),
    [status, config, lastError, tooLarge, enable, disable],
  );

  return <OnlineSyncContext.Provider value={value}>{children}</OnlineSyncContext.Provider>;
}

/** Read the online-sync state. Null outside the provider. */
export function useOnlineSync(): OnlineSyncState | null {
  return useContext(OnlineSyncContext);
}
