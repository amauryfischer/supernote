import { useEffect, useRef } from "react";
import { hasGmailToken } from "@/lib/gmail";
import { MAIL_SYNCED_EVENT } from "@/lib/mail-mirror";
import { completeDigests, isMailSyncing } from "@/lib/mail-sync";

/** Hors écran : environ trois lots de 400 unités par minute, sur les 6 000 partagées par tous les appareils. */
const GAP_MS = 20_000;
/** Temps sans geste avant un lot. */
const QUIET_MS = 3_000;
const GESTURES = ["keydown", "pointerdown", "wheel", "touchmove"] as const;

/**
 * Complète, un lot à la fois et entre les gestes, les fils mirrorés avant que le condensé n'existe.
 * Une synchro réussie arme la passe ; un refus de Gmail la désarme jusqu'à la suivante.
 */
export function useDigestBackfill(clientId: string, accountId: string, onScreen: () => string[], onWritten: () => void): void {
  const latest = useRef({ onScreen, onWritten });
  latest.current = { onScreen, onWritten };
  useEffect(() => {
    if (!clientId || !accountId) return undefined;
    let timer: number | undefined;
    let armed = false;
    let running = false;
    let gone = false;
    let nextAt = 0;
    const schedule = () => {
      window.clearTimeout(timer);
      if (armed && !running && !gone) timer = window.setTimeout(() => void step(), Math.max(QUIET_MS, nextAt - Date.now()));
    };
    const step = async () => {
      if (isMailSyncing()) return schedule();
      if (document.hidden || !navigator.onLine || !hasGmailToken(clientId)) {
        armed = false;
        return;
      }
      running = true;
      try {
        const left = await completeDigests(clientId, accountId, latest.current.onScreen());
        armed = left !== null;
        // Écart variable : deux appareils ouverts ensemble se décalent, et chacun profite de ce que l'autre publie.
        nextAt = left === "rest" ? Date.now() + GAP_MS * (0.75 + Math.random() / 2) : 0;
        if (!gone) latest.current.onWritten();
      } catch (err) {
        armed = false;
        console.warn("[mail] condensés manquants non complétés", err);
      }
      running = false;
      schedule();
    };
    const arm = () => {
      armed = true;
      schedule();
    };
    window.addEventListener(MAIL_SYNCED_EVENT, arm);
    for (const type of GESTURES) window.addEventListener(type, schedule, { passive: true, capture: true });
    return () => {
      gone = true;
      window.clearTimeout(timer);
      window.removeEventListener(MAIL_SYNCED_EVENT, arm);
      for (const type of GESTURES) window.removeEventListener(type, schedule, { capture: true });
    };
  }, [clientId, accountId]);
}
