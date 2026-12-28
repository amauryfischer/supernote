"use client";

/**
 * MountSyncProvider — câble le {@link MountSyncManager} au runtime du coffre.
 *
 * Vit À L'INTÉRIEUR de {@link OnlineSyncProvider} (cf. RootLayout) pour partager
 * le contexte vault et démarrer APRÈS que la synchro du père soit en place. Une
 * fois le coffre « ready », il :
 *
 *   - liste les entités `vault_mount` du père (montages directs déclarés par
 *     l'utilisateur) via `entities.list`,
 *   - pour chaque salon résolu, ouvre un {@link OnlineSyncClient} dédié qui
 *     réplique l'op-log du salon monté dans le coffre père (préfixe `@mounts/`
 *     posé côté worker), en appliquant les ops via `sync.applyOps` avec la
 *     provenance `sourceVaultId`,
 *   - écoute les `ENTITY_CHANGE` du worker : une mutation locale d'une entité
 *     montée (sourceVaultId non nul) est routée vers le client de sa provenance ;
 *     une mutation d'une entité `vault_mount` native (sourceVaultId nul) force
 *     un `refresh()` (un montage ajouté/retiré reconcilie les clients).
 *
 * Les coffres sans montage ne paient rien : le manager se résout en zéro client.
 */

import { useEffect, useRef } from "react";
import { newOpId, type EntityOp, type EntityOpPayload } from "@supernote/sync";
import { useVault } from "@/lib/pwa/PwaVaultSetup";
import { getLastVaultReady, onWorkerMessage } from "@/lib/trpc/browser-link";
import { trpcVanillaClient, isCloudVaultActive } from "@/lib/trpc/client";
import { loadOnlineSyncConfig, getOrCreateClientId } from "../config-storage";
import { cloudVaultId, stripMountPath } from "../room-id";
import { OnlineSyncClient } from "../client";
import { loadMountCursor, saveMountCursor, clearMountCursor, type MountCursor } from "./mount-cursors";
import { loadPendingOps, loadTooLarge, localRoomKey, savePendingOps, saveTooLarge } from "../pendingStore";
import { refusedStore } from "../refusedStore";
import { MountSyncManager, type MountClient } from "./MountSyncManager";
import type { MountNode } from "./resolve-mounts";

/** État actuel de ces entités montées, en ops pour leur salon d'origine. */
async function readMountedOps(cloudId: string, ids: string[]): Promise<EntityOp[]> {
  const ops: EntityOp[] = [];
  for (const id of ids) {
    let e: EntityOpPayload;
    let originTypeId: string | null | undefined;
    try {
      // Rend aussi `typeFields` et `originTypeId`, que son contrat IPC ne déclare pas.
      ({ originTypeId, ...e } = (await trpcVanillaClient.entities.get.query({ id })) as EntityOpPayload & { originTypeId?: string | null });
    } catch (err) {
      // Supprimée depuis : sa suppression est restée dans le journal.
      if (err instanceof Error && err.message.startsWith("Entity not found")) continue;
      throw err;
    }
    const filePath = stripMountPath(cloudId, e.filePath);
    if (!filePath) continue;
    ops.push({ opId: newOpId(), clientId: "", kind: "upsert", entityId: id, ts: Date.parse(e.updatedAt) || Date.now(), payload: { ...e, typeId: originTypeId ?? e.typeId, filePath } });
  }
  return ops;
}

export function MountSyncProvider({ children }: { children: React.ReactNode }) {
  const vault = useVault();
  const managerRef = useRef<MountSyncManager | null>(null);

  useEffect(() => {
    // Tear down any previous manager (vault switch / unready) first.
    managerRef.current?.stop();
    managerRef.current = null;
    if (vault?.state !== "ready") return;

    const parentVaultId = vault.activeVaultId ?? "local";
    // Si le père est lui-même un salon cloud, ne jamais le re-monter (skip-self
    // dans resolveMounts). Sinon (coffre dossier/git), pas de salon « soi ».
    const selfId = isCloudVaultActive()
      ? (() => {
          const c = loadOnlineSyncConfig();
          return cloudVaultId(c.serverUrl, c.vaultKey);
        })()
      : null;
    const clientId = getOrCreateClientId();

    const localVaultId = getLastVaultReady()?.vaultId ?? "";

    const makeClient = (cloudId: string, node: MountNode): MountClient => {
      const cur = loadMountCursor(parentVaultId, cloudId);
      const roomKey = localRoomKey(localVaultId, cloudId, true);
      const patchCursor = (patch: Partial<MountCursor>) =>
        saveMountCursor(parentVaultId, cloudId, { ...loadMountCursor(parentVaultId, cloudId), ...patch });
      return new OnlineSyncClient({
        serverUrl: node.serverUrl,
        vaultKey: node.vaultKey,
        token: node.token,
        clientId,
        initialSeq: cur.lastSeq,
        // Un montage ne sème JAMAIS le coffre père : ses entités appartiennent au
        // salon monté. On ne pousse que les éditions locales d'entités déjà montées
        // (routées par onEntityChange), y compris celles que le journal a dû lâcher.
        seeded: cur.resend.length === 0,
        epoch: cur.epoch,
        applyOps: async (ops: EntityOp[]) => {
          const res = await trpcVanillaClient.sync.applyOps.mutate({ ops, sourceVaultId: cloudId });
          // Réveille TanStack Query pour refléter immédiatement les changements
          // des pairs montés (même hook que la synchro du père).
          if (typeof window !== "undefined") {
            window.dispatchEvent(
              new CustomEvent("supernote:index-progress", {
                detail: { indexed: ops.length, total: ops.length },
              }),
            );
          }
          return res.failed ?? [];
        },
        getSnapshot: () => readMountedOps(cloudId, loadMountCursor(parentVaultId, cloudId).resend),
        onSeq: (seq) => patchCursor({ lastSeq: seq }),
        onSeeded: () => patchCursor({ resend: [] }),
        onSeedNeeded: (ids) =>
          patchCursor({ resend: [...new Set([...loadMountCursor(parentVaultId, cloudId).resend, ...ids])] }),
        // Epoch serveur changé (op-log purgé) : le curseur du montage est
        // obsolète, on le remet à zéro avec la nouvelle epoch.
        onEpochChange: (epoch) => patchCursor({ lastSeq: 0, epoch }),
        pending: {
          load: () => loadPendingOps(`mount.${cloudId}`),
          save: (ops) => savePendingOps(`mount.${cloudId}`, ops),
        },
        refused: refusedStore(roomKey),
        tooLarge: { load: () => loadTooLarge(roomKey), save: (list) => saveTooLarge(roomKey, list) },
        onStatus: () => {},
      });
    };

    const manager = new MountSyncManager({
      parentVaultId,
      selfId,
      // Montages directs du père : entités `vault_mount` natives (provenance
      // nulle), via la requête worker filtrée par provenance.
      getDirectMounts: () =>
        trpcVanillaClient.sync.listMounts
          .query({ sourceVaultId: null })
          .then((r) => r.mounts)
          .catch((err) => {
            // Avant : échec 100 % silencieux (un salon monté injoignable était
            // indistinguable d'un coffre sans montage). Au moins tracer.
            console.warn("[mount-sync] listMounts(direct) a échoué", err);
            return [] as MountNode[];
          }),
      // Résolution transitive : les montages déclarés DANS un salon monté
      // (provenance = son cloudId) arrivent par sync ; on les liste pour
      // que resolveMounts recurse (« vault-ception »).
      getMountsIn: (cloudId) =>
        trpcVanillaClient.sync.listMounts
          .query({ sourceVaultId: cloudId })
          .then((r) => r.mounts)
          .catch((err) => {
            console.warn(`[mount-sync] listMounts(in ${cloudId}) a échoué`, err);
            return [] as MountNode[];
          }),
      applyOps: async (ops, src) =>
        void (await trpcVanillaClient.sync.applyOps.mutate({ ops, sourceVaultId: src })),
      purgeMounted: async (src) => {
        await trpcVanillaClient.sync.purgeMounted.mutate({ sourceVaultId: src });
        clearMountCursor(parentVaultId, src);
        const roomKey = localRoomKey(localVaultId, src, true);
        saveTooLarge(roomKey, []);
        await refusedStore(roomKey).clear().catch((err: unknown) => console.warn("[mount-sync] file des refus non vidée", err));
      },
      makeClient,
    });
    managerRef.current = manager;
    void manager.start();

    // Route les mutations locales du worker vers le bon client de montage, et
    // re-résout les montages quand une entité `vault_mount` native change.
    const unsub = onWorkerMessage((msg) => {
      if (!msg || typeof msg !== "object") return;
      const m = msg as { type?: string; sourceVaultId?: string | null; deletedTypeId?: string; op?: EntityOp };
      if (m.type !== "ENTITY_CHANGE" || !m.op) return;
      // Une entité `vault_mount` ajoutée/modifiée/supprimée — NATIVE (provenance
      // nulle, montage direct) OU NESTED (provenance non nulle, montage déclaré
      // dans un salon monté) → reconcilier les clients. Un montage imbriqué
      // arrivé par sync déclenche la résolution récursive (« vault-ception »).
      // Les ops DELETE ne portent pas de payload : le typeId supprimé voyage en
      // tête de message (`deletedTypeId`) pour que la déconnexion d'un montage
      // déclenche aussi un refresh en session.
      if (
        m.op.payload?.typeId === "vault_mount" ||
        (m.op.kind === "delete" && m.deletedTypeId === "vault_mount")
      ) {
        void manager.refresh();
        return;
      }
      manager.onEntityChange({ sourceVaultId: m.sourceVaultId ?? null, op: m.op });
    });

    // Synchrone, comme dans OnlineSyncProvider : une reprise d'ops lancée après la mort
    // du worker attendrait le suivant et les écrirait dans un autre coffre.
    const onUnready = () => manager.stop();
    window.addEventListener("supernote:vault-unready", onUnready);

    return () => {
      unsub();
      window.removeEventListener("supernote:vault-unready", onUnready);
      manager.stop();
      managerRef.current = null;
    };
    // Re-câblage sur l'identité du coffre actif uniquement.
  }, [vault?.state, vault?.activeVaultId]);

  return <>{children}</>;
}
