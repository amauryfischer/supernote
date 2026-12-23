"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useSettings } from "@/components/settings/SettingsContext";
import { hasGmailToken } from "@/lib/gmail";
import { GOOGLE_TOKEN_EVENT } from "@/lib/google-drive";
import { mirrorAvailable, mirrorListThreads } from "@/lib/mail-mirror";
import { prefetchThreadBodies, syncMailbox, PREFETCH_THREAD_COUNT } from "@/lib/mail-sync";

const TICK_MS = 5 * 60_000;
/** Retours d'onglet et jeton renouvelé arrivent en rafale : une passe suffit. */
const MIN_GAP_MS = 60_000;

/**
 * Récupère les mails hors de /mail : la boîte est déjà à jour quand on l'ouvre.
 * Tourne aussi onglet masqué (sur téléphone le système suspend la page, le
 * serveur prend le relais). Jamais sans jeton en cache : une acquisition
 * ouvrirait la popup Google hors geste.
 */
export function MailSyncRunner() {
  const { settings } = useSettings();
  const clientId = settings.googleDrive.clientId.trim();
  const accountId = settings.gmail.connectedEmail;
  const onMailPage = usePathname().startsWith("/mail");

  useEffect(() => {
    if (!clientId || !accountId) return undefined;
    let debounce: number | undefined;
    let lastRunAt = 0;
    const run = async () => {
      const visible = document.visibilityState === "visible";
      // La page Mail visible a sa propre cadence.
      if ((onMailPage && visible) || !navigator.onLine) return;
      if (!mirrorAvailable() || !hasGmailToken(clientId) || Date.now() - lastRunAt < MIN_GAP_MS) return;
      lastRunAt = Date.now();
      await syncMailbox(clientId, accountId);
      if (document.visibilityState !== "visible") return;
      const items = await mirrorListThreads(accountId, { labelId: "INBOX", limit: PREFETCH_THREAD_COUNT });
      await prefetchThreadBodies(clientId, accountId, items.map((it) => it.id));
    };
    const start = () => void run().catch((err: unknown) => console.warn("[mail] synchro de fond", err));
    const soon = () => {
      window.clearTimeout(debounce);
      debounce = window.setTimeout(start, 1_000);
    };
    soon();
    const id = window.setInterval(start, TICK_MS);
    document.addEventListener("visibilitychange", soon);
    window.addEventListener("online", soon);
    window.addEventListener("supernote:vault-ready", soon);
    window.addEventListener(GOOGLE_TOKEN_EVENT, soon);
    return () => {
      window.clearInterval(id);
      window.clearTimeout(debounce);
      document.removeEventListener("visibilitychange", soon);
      window.removeEventListener("online", soon);
      window.removeEventListener("supernote:vault-ready", soon);
      window.removeEventListener(GOOGLE_TOKEN_EVENT, soon);
    };
  }, [clientId, accountId, onMailPage]);

  return null;
}
