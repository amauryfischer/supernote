"use client";

/**
 * useDeferredSend — envoi d'un message avec fenêtre d'annulation (ou programmé).
 *
 * Point d'entrée unique du composeur et de la réponse inline. Trois issues :
 *
 *  - fenêtre d'annulation > 0 → le message est mis en FILE et part à
 *    l'expiration ; un toast propose « Annuler » pendant tout le délai, et
 *    l'annulation rend le message à l'édition (`onCancel`) ;
 *  - date explicite (`sendAt`) → mise en file jusqu'à cette date, visible et
 *    annulable dans `MailOutgoingBadge` ;
 *  - délai nul → envoi immédiat, confirmé par le bouton de l'appelant.
 *
 * Stockage refusé : la fenêtre d'annulation laisse place à un envoi immédiat, mais
 * une date explicite lève — ce message-là ne part pas avant l'heure.
 *
 * L'envoi réel est fait par `MailOutgoingRunner`, monté dans le shell : quitter
 * la page Mail n'annule rien.
 */

import { useCallback } from "react";
import { useToast } from "@supernote/ui";
import { useSettings } from "@/components/settings/SettingsContext";
import type { OutgoingAttachment } from "@/lib/gmail";
import { enqueueOutgoing, cancelOutgoing, sendOutgoing, MAIL_SENT_EVENT } from "@/lib/mail-outgoing";

export interface DeferredSendInput {
  kind: "message" | "reply";
  /** Alias d'envoi ; absent = compte connecté. */
  from?: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  body: string;
  html?: string;
  threadId?: string;
  inReplyTo?: string;
  references?: string;
  attachments?: OutgoingAttachment[];
}

export interface DeferredSendOptions {
  /** Date d'envoi explicite (« envoyer plus tard »). */
  sendAt?: number;
  /** Libellé du toast d'annulation (défaut : « Message envoyé »). */
  label?: string;
  /** Envoi annulé à temps : l'appelant rend le message à l'édition, sans toast. */
  onCancel?: () => void;
}

export type DeferredSendResult = "queued" | "sent";

export function useDeferredSend() {
  const { settings } = useSettings();
  const { toast } = useToast();
  const clientId = settings.googleDrive.clientId.trim();
  const undoSeconds = Math.max(0, settings.gmail.undoSendSeconds ?? 0);

  const sendNow = useCallback(
    async (input: DeferredSendInput) => {
      await sendOutgoing(clientId, input);
      window.dispatchEvent(new CustomEvent(MAIL_SENT_EVENT, { detail: { threadId: input.threadId } }));
    },
    [clientId],
  );

  /**
   * Programme (ou envoie) un message. Lève si l'envoi immédiat échoue, ou si une
   * date explicite n'a pas pu être mise en file.
   */
  const scheduleSend = useCallback(
    async (input: DeferredSendInput, opts: DeferredSendOptions = {}): Promise<DeferredSendResult> => {
      if (!clientId) throw new Error("Google n'est pas configuré (Paramètres → Google Drive).");
      const explicit = typeof opts.sendAt === "number";
      const delayMs = explicit ? Math.max(0, opts.sendAt! - Date.now()) : undoSeconds * 1000;

      if (delayMs <= 0) {
        await sendNow(input);
        return "sent";
      }

      const id = await enqueueOutgoing({ ...input, sendAt: Date.now() + delayMs });
      if (!id) {
        // ⚠️ Un envoi programmé ne part jamais avant l'heure ; seule la fenêtre d'annulation peut s'en passer.
        if (explicit) {
          throw new Error("stockage du navigateur plein, rien n'est programmé. Allège les pièces jointes ou envoie maintenant.");
        }
        await sendNow(input);
        return "sent";
      }

      if (explicit) return "queued";

      toast({
        title: opts.label ?? "Message envoyé",
        description: `Départ dans ${undoSeconds} s.`,
        duration: undoSeconds * 1000,
        action: {
          label: "Annuler l'envoi",
          onClick: () =>
            void cancelOutgoing(id).then((cancelled) => {
              if (cancelled) opts.onCancel?.();
              else toast({ title: "Trop tard : le message est déjà en route", variant: "warning" });
            }),
        },
      });
      return "queued";
    },
    [clientId, undoSeconds, sendNow, toast],
  );

  return { scheduleSend, undoSeconds };
}
