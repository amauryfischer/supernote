"use client";

/**
 * MailFollowupRunner — tâches mail de fond, montées dans le shell pour tourner
 * même hors de /mail : rappels de relance, réveil des fils reportés, vidange de
 * l'outbox au retour du réseau, alerte « reconnexion Gmail requise ».
 *
 * Le serveur ramène les fils app fermée quand il a l'accès Gmail (`returnMails`,
 * push-backend.mjs) ; ce composant fait le même travail quand il ne l'a pas.
 *
 * À l'échéance d'une relance, le fil est vérifié côté Gmail (source de vérité) :
 *  - quelqu'un a répondu → le rappel s'efface, en silence. C'est le cas le plus
 *    fréquent, et c'est exactement le bruit qu'on veut éviter ;
 *  - toujours sans réponse → le fil REVIENT en boîte de réception.
 */

import { useEffect, useRef } from "react";
import { useToast } from "@supernote/ui";
import { useSettings } from "@/components/settings/SettingsContext";
import { GMAIL_AUTH_EVENT, gmailReconnectRequired, isThreadDiscarded, modifyThreadLabels } from "@/lib/gmail";
import { INBOX_LABEL, listDue, localSnoozed, removeSnooze, saveSnoozed, MAIL_SNOOZE_EVENT } from "@/lib/mail-triage";
import { syncMailReturns, type MailReturn } from "@/lib/mail-returns";
import { onlineSyncCaughtUp } from "@/lib/online-sync/OnlineSyncProvider";
import { mirrorAvailable } from "@/lib/mail-mirror";
import { ensureThread, flushOutbox } from "@/lib/mail-sync";
import { useGmailReconnect } from "./GmailReconnectBanner";
import {
  dueFollowups,
  hasNewMessages,
  localFollowups,
  removeFollowup,
  saveFollowups,
  MAIL_FOLLOWUP_EVENT,
} from "@/lib/mail-followup";

/** Les rappels se comptent en jours : un tour par minute suffit largement. */
const TICK_MS = 60_000;
const CATCH_UP_MS = 10_000;
// Serveur de synchro injoignable plus longtemps : mieux vaut un fil revenu deux fois qu'un fil perdu.
const MAX_BEHIND_MS = 5 * 60_000;

const pendingReturns = (): Omit<MailReturn, "at">[] => [
  ...localSnoozed().map(({ threadId, until, subject = "", from = "" }) => ({
    kind: "snooze" as const, threadId, until, subject, from, messageCount: 0,
  })),
  ...localFollowups().map(({ threadId, dueAt, subject = "", messageCount }) => ({
    kind: "followup" as const, threadId, until: dueAt, subject, from: "", messageCount,
  })),
];

const syncReturns = (accountId: string): Promise<void> =>
  syncMailReturns(accountId, pendingReturns, (r) => {
    if (r.kind === "snooze") saveSnoozed(localSnoozed().filter((e) => e.threadId !== r.threadId || e.until !== r.until));
    else saveFollowups(localFollowups().filter((e) => e.threadId !== r.threadId || e.dueAt !== r.until));
  });

export function MailFollowupRunner() {
  const { settings } = useSettings();
  const { toast, dismiss } = useToast();
  const clientId = settings.googleDrive.clientId.trim();
  const accountId = settings.gmail.connectedEmail;
  const connected = Boolean(accountId);
  const inFlightRef = useRef<Set<string>>(new Set());
  const behindSinceRef = useRef(0);
  const reconnect = useGmailReconnect(clientId);
  const reconnectRef = useRef(reconnect.reconnect);
  reconnectRef.current = reconnect.reconnect;

  // Échéances partagées : versées au coffre dès qu'elles sont posées, relues quand un autre appareil ou le serveur y touche.
  useEffect(() => {
    if (!accountId) return undefined;
    let timer: number | undefined;
    const sync = () => void syncReturns(accountId).catch(() => undefined);
    const onRemote = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(sync, 1500);
    };
    sync();
    const now = [MAIL_SNOOZE_EVENT, MAIL_FOLLOWUP_EVENT, "supernote:vault-ready"];
    for (const name of now) window.addEventListener(name, sync);
    window.addEventListener("supernote:index-progress", onRemote);
    return () => {
      window.clearTimeout(timer);
      for (const name of now) window.removeEventListener(name, sync);
      window.removeEventListener("supernote:index-progress", onRemote);
    };
  }, [accountId]);

  useEffect(() => {
    if (!clientId || !connected) return undefined;

    // Un appareil qui sort de veille ne sait pas encore ce que le serveur a déjà ramené, et que l'utilisateur a pu ranger depuis.
    const vaultFresh = async (): Promise<boolean> => {
      if (await onlineSyncCaughtUp(CATCH_UP_MS)) {
        behindSinceRef.current ||= Date.now();
        return Date.now() - behindSinceRef.current > MAX_BEHIND_MS;
      }
      behindSinceRef.current = 0;
      await syncReturns(accountId).catch(() => undefined);
      return true;
    };

    const tick = async () => {
      if (typeof document !== "undefined" && document.hidden) return;
      if (dueFollowups(Date.now()).length === 0 && listDue(Date.now()).length === 0) return;
      if (!(await vaultFresh())) return;
      // Un retrait d'INBOX encore en file passerait après le retour et le déferait.
      if (mirrorAvailable() && !gmailReconnectRequired()) await flushOutbox(clientId, accountId).catch(() => undefined);
      for (const entry of dueFollowups(Date.now())) {
        if (inFlightRef.current.has(entry.threadId)) continue;
        inFlightRef.current.add(entry.threadId);
        // refresh:true — vérification "source de vérité" à l'échéance : un mirror
        // pas encore rafraîchi ferait manquer une réponse arrivée entre-temps.
        void ensureThread(clientId, accountId, entry.threadId, { refresh: true, priority: "sync" })
          .then(async (t) => {
            if (hasNewMessages(entry, t.messages.length)) {
              // Réponse arrivée : le rappel n'a plus d'objet.
              removeFollowup(entry.threadId);
              return;
            }
            await modifyThreadLabels(clientId, entry.threadId, {
              addLabelIds: [INBOX_LABEL],
            });
            removeFollowup(entry.threadId);
          })
          .catch(() => {
            /* fil illisible (réseau, droits) : on retentera au prochain tour */
          })
          .finally(() => {
            inFlightRef.current.delete(entry.threadId);
          });
      }
      for (const entry of listDue(Date.now())) {
        const key = `snooze:${entry.threadId}`;
        if (inFlightRef.current.has(key)) continue;
        inFlightRef.current.add(key);
        void isThreadDiscarded(clientId, entry.threadId)
          .then(async (discarded) => {
            // Supprimé ou mis en spam pendant son report : comme sur le serveur, il ne revient pas.
            if (!discarded) await modifyThreadLabels(clientId, entry.threadId, { addLabelIds: [INBOX_LABEL] });
            removeSnooze(entry.threadId);
          })
          .catch(() => {
            /* réveil best-effort : retenté au tour suivant */
          })
          .finally(() => {
            inFlightRef.current.delete(key);
          });
      }
    };

    const id = setInterval(() => void tick(), TICK_MS);
    void tick(); // rattrape les échéances passées pendant la fermeture de l'app
    const onChange = () => void tick();
    window.addEventListener(MAIL_FOLLOWUP_EVENT, onChange);
    // Les timers d'un onglet caché sont bridés : on rattrape au retour.
    document.addEventListener("visibilitychange", onChange);
    return () => {
      clearInterval(id);
      window.removeEventListener(MAIL_FOLLOWUP_EVENT, onChange);
      document.removeEventListener("visibilitychange", onChange);
    };
  }, [clientId, accountId, connected]);

  // L'outbox repart dès que Gmail redevient joignable, même hors de /mail.
  useEffect(() => {
    if (!clientId || !accountId) return undefined;
    const flush = () => {
      if (document.hidden || !mirrorAvailable() || gmailReconnectRequired()) return;
      void flushOutbox(clientId, accountId).catch(() => {
        /* l'op reste en file : prochain déclencheur */
      });
    };
    flush();
    window.addEventListener("online", flush);
    window.addEventListener(GMAIL_AUTH_EVENT, flush);
    window.addEventListener("supernote:vault-ready", flush);
    document.addEventListener("visibilitychange", flush);
    return () => {
      window.removeEventListener("online", flush);
      window.removeEventListener(GMAIL_AUTH_EVENT, flush);
      window.removeEventListener("supernote:vault-ready", flush);
      document.removeEventListener("visibilitychange", flush);
    };
  }, [clientId, accountId]);

  // Alerte globale, visible hors de /mail : le bouton du toast est le geste qui
  // autorise la popup Google.
  useEffect(() => {
    if (!connected || !reconnect.required) return undefined;
    const id = toast({
      title: "Reconnexion Gmail requise",
      description: "Les emails ne se synchronisent plus tant que le compte n'est pas reconnecté.",
      variant: "warning",
      duration: 0,
      // Reste ouvert après le clic : il disparaît quand la reconnexion aboutit.
      action: { label: "Reconnecter", onClick: () => reconnectRef.current(), keepOpen: true },
    });
    return () => dismiss(id);
  }, [connected, reconnect.required, toast, dismiss]);

  return null;
}
