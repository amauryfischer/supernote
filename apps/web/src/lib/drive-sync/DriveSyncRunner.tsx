"use client";

import { useEffect } from "react";
import type { EntityOp } from "@supernote/sync";
import { useSettings } from "@/components/settings/SettingsContext";
import { DRIVE_FULL_SCOPE, GOOGLE_TOKEN_EVENT, hasValidToken } from "@/lib/google-drive";
import { hasWorkerBackend } from "@/lib/trpc/client";
import { getLastVaultReady, isWorkerReady, onWorkerMessage } from "@/lib/trpc/browser-link";
import { DRIVE_SYNC_DONE_EVENT, DRIVE_SYNC_REQUEST_EVENT, patchLink, readLinks, type DriveSyncDone } from "./links";
import { onlineSyncCaughtUp } from "@/lib/online-sync/OnlineSyncProvider";
import { PassInterrupted, syncLink } from "./engine";

const TICK_MS = 5 * 60_000;
const CHANGE_DEBOUNCE_MS = 10_000;
// Rejeu d'un gros retard au réveil compris.
const CATCH_UP_TIMEOUT_MS = 60_000;

/**
 * Passes de synchro des dossiers liés à Drive. Seulement avec un jeton Drive en
 * cache : une acquisition ouvrirait la popup Google hors geste, la liaison passe
 * alors « en pause » jusqu'au clic « Reprendre ».
 */
export function DriveSyncRunner() {
  const { settings } = useSettings();
  const clientId = settings.googleDrive.clientId.trim();

  useEffect(() => {
    if (!clientId || !hasWorkerBackend()) return undefined;
    let running = false;
    let again = false;
    let debounce: number | undefined;

    const run = async (onlyLinkId?: string): Promise<void> => {
      const vaultId = getLastVaultReady()?.vaultId;
      if (!vaultId || !isWorkerReady()) return;
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        const links = readLinks(vaultId).filter((l) => l.enabled && (!onlyLinkId || l.id === onlyLinkId));
        const done = (linkId: string, error?: string) =>
          window.dispatchEvent(new CustomEvent<DriveSyncDone>(DRIVE_SYNC_DONE_EVENT, { detail: { linkId, error } }));
        // Un appareil en retard (téléphone qui se réveille) prendrait Drive pour plus récent que des modifications pas
        // encore reçues : il les écraserait, ou supprimerait une note déplacée ailleurs.
        const behind = links.length ? await onlineSyncCaughtUp(CATCH_UP_TIMEOUT_MS) : null;
        if (behind) {
          for (const link of links) {
            patchLink(vaultId, link.id, { lastError: behind });
            done(link.id, behind);
          }
          return;
        }
        for (const link of links) {
          if (!hasValidToken(clientId, DRIVE_FULL_SCOPE)) {
            patchLink(vaultId, link.id, { lastError: "pause" });
            done(link.id, "pause");
            continue;
          }
          try {
            const report = await syncLink(clientId, vaultId, link);
            if (report.uploaded + report.downloaded + report.deleted + report.conflicts > 0) {
              // Les écritures de la passe passent par le client vanilla : on réveille TanStack Query comme la synchro en ligne.
              window.dispatchEvent(new CustomEvent("supernote:index-progress", { detail: { indexed: 1, total: 1 } }));
            }
            const lastError = report.errors ? `${report.errors} fichier(s) en erreur` : undefined;
            // Seulement si la passe a suivi le dossier : un renommage fait pendant la passe a déjà recâblé la liaison.
            const followed = report.vaultFolder !== link.vaultFolder ? { vaultFolder: report.vaultFolder } : {};
            patchLink(vaultId, link.id, { lastSyncAt: Date.now(), lastError, ...followed });
            done(link.id, lastError);
          } catch (err) {
            // La relance rendra son verdict, et `done` avec.
            if (err instanceof PassInterrupted) {
              again = true;
              continue;
            }
            console.warn("[drive-sync]", link.vaultFolder, err);
            const message = err instanceof Error ? err.message : String(err);
            patchLink(vaultId, link.id, { lastError: message });
            done(link.id, message);
          }
        }
      } finally {
        running = false;
        if (again) {
          again = false;
          void run();
        }
      }
    };

    const soon = (delay = 1_000) => {
      window.clearTimeout(debounce);
      debounce = window.setTimeout(() => void run(), delay);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") soon();
    };
    const onRequest = (e: Event) => void run((e as CustomEvent<{ linkId?: string }>).detail?.linkId);
    const onToken = () => soon();
    const stopWorker = onWorkerMessage((msg) => {
      const m = msg as { type?: string; op?: EntityOp };
      if (m.type === "VAULT_READY") return soon();
      if (m.type !== "ENTITY_CHANGE" || !m.op) return;
      const vaultId = getLastVaultReady()?.vaultId;
      const path = m.op.payload?.filePath;
      const linked = vaultId ? readLinks(vaultId).filter((l) => l.enabled) : [];
      if (m.op.kind === "delete" ? linked.length : linked.some((l) => path?.startsWith(`${l.vaultFolder}/`))) {
        soon(CHANGE_DEBOUNCE_MS);
      }
    });

    soon();
    const tick = window.setInterval(() => {
      if (document.visibilityState === "visible") void run();
    }, TICK_MS);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(DRIVE_SYNC_REQUEST_EVENT, onRequest);
    window.addEventListener(GOOGLE_TOKEN_EVENT, onToken);
    return () => {
      stopWorker();
      window.clearTimeout(debounce);
      window.clearInterval(tick);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(DRIVE_SYNC_REQUEST_EVENT, onRequest);
      window.removeEventListener(GOOGLE_TOKEN_EVENT, onToken);
    };
  }, [clientId]);

  return null;
}
