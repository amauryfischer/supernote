"use client";

/**
 * MailOutgoingBadge — état de la file d'envoi : messages programmés et envois
 * en échec.
 *
 * Invisible quand la file est vide. Un envoi programmé qui ne serait signalé
 * nulle part serait pire que pas d'envoi programmé du tout : on l'affiche, on
 * le liste, et on peut l'annuler ou le faire partir tout de suite. Même chose
 * pour un message dû qui ne part pas (Gmail à reconnecter, app restée cachée).
 */

import { useEffect, useState } from "react";
import { Popover } from "@heroui/react";
import { Clock, WarningCircle, PaperPlaneTilt, X } from "@phosphor-icons/react";
import { Tooltip, Button, useToast } from "@supernote/ui";
import { useSettings } from "@/components/settings/SettingsContext";
import {
  dueOutgoing,
  loadOutgoing,
  scheduledOutgoing,
  failedOutgoing,
  cancelOutgoing,
  rescheduleOutgoing,
  retryOutgoing,
  MAIL_OUTGOING_EVENT,
  type OutgoingMessage,
} from "@/lib/mail-outgoing";
import { useGmailReconnect } from "./GmailReconnectBanner";
import { SEND_LATER_NOTE } from "./SendLaterButton";

// Un départ normal prend une à deux secondes.
const OVERDUE_MS = 30_000;

/** Date lisible, courte : « demain 08:00 », « 14/03 09:30 ». */
function formatWhen(ts: number): string {
  const d = new Date(ts);
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const tomorrow = new Date(today.getTime() + 86400000);
  if (sameDay) return `aujourd'hui ${time}`;
  if (d.toDateString() === tomorrow.toDateString()) return `demain ${time}`;
  return `${d.toLocaleDateString([], { day: "2-digit", month: "2-digit" })} ${time}`;
}

export function MailOutgoingBadge() {
  const [items, setItems] = useState<OutgoingMessage[]>(() => loadOutgoing());
  const [open, setOpen] = useState(false);
  const { toast } = useToast();
  const { settings } = useSettings();
  const gmail = useGmailReconnect(settings.googleDrive.clientId.trim());

  useEffect(() => {
    const refresh = () => setItems(loadOutgoing());
    window.addEventListener(MAIL_OUTGOING_EVENT, refresh);
    // La file avance toute seule (le runner envoie) : on rafraîchit la vue à
    // intervalle lent, sans écouter chaque tour.
    const id = setInterval(refresh, 5000);
    return () => {
      window.removeEventListener(MAIL_OUTGOING_EVENT, refresh);
      clearInterval(id);
    };
  }, []);

  const cancel = async (id: string) => {
    if (!(await cancelOutgoing(id))) toast({ title: "Trop tard : le message est déjà en route", variant: "warning" });
    setItems(loadOutgoing());
  };

  const scheduled = scheduledOutgoing(Date.now(), items);
  const failed = failedOutgoing(items);
  const overdue = dueOutgoing(Date.now() - OVERDUE_MS, items);
  const stuck = [...failed, ...overdue];
  if (scheduled.length === 0 && stuck.length === 0) return null;

  const danger = stuck.length > 0;
  const label = danger ? `${stuck.length} envoi(s) pas parti(s)` : `${scheduled.length} envoi(s) programmé(s)`;
  const reason = (m: OutgoingMessage): string => {
    if (m.failed) return `Échec : ${m.lastError ?? "erreur inconnue"}`;
    const why = gmail.error ?? (gmail.required ? "Gmail est à reconnecter" : m.lastError);
    return `Prévu ${formatWhen(m.sendAt)}, pas encore parti${why ? ` : ${why}` : ""}`;
  };

  return (
    <Popover isOpen={open} onOpenChange={setOpen}>
      <Tooltip content={label}>
        <Button
          variant="ghost"
          size="sm"
          aria-label={label}
          style={danger ? { color: "var(--color-warning, #b45309)" } : undefined}
        >
          {danger ? (
            <WarningCircle size={16} weight="fill" aria-hidden />
          ) : (
            <Clock size={16} aria-hidden />
          )}
          <span className="ml-1 text-xs">{danger ? stuck.length : scheduled.length}</span>
        </Button>
      </Tooltip>
      <Popover.Content className="w-80 max-w-[calc(100vw-2rem)] p-1">
        <Popover.Dialog className="outline-none">
          <div className="flex flex-col gap-0.5">
            {stuck.map((m) => (
              <div key={m.id} className="flex flex-col gap-1 rounded-md p-2">
                <span className="truncate text-sm font-medium" style={{ color: "var(--text-primary)" }}>
                  {m.subject || "(sans objet)"}
                </span>
                <span className="text-xs" style={{ color: "var(--danger)" }}>
                  {reason(m)}
                </span>
                <div className="flex gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-8 min-h-8 px-2 text-xs"
                    onPress={() => {
                      // Dans le geste : la fenêtre Google y est autorisée, jamais depuis la file.
                      if (gmail.required) gmail.reconnect();
                      if (m.failed || !gmail.required) retryOutgoing(m.id);
                      setItems(loadOutgoing());
                    }}
                  >
                    {gmail.required ? "Reconnecter et envoyer" : "Réessayer"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-8 min-h-8 px-2 text-xs"
                    onPress={() => {
                      void cancel(m.id);
                    }}
                  >
                    Abandonner
                  </Button>
                </div>
              </div>
            ))}
            {scheduled.map((m) => (
              <div key={m.id} className="flex items-center gap-1.5 rounded-md p-2">
                <div className="flex min-w-0 flex-1 flex-col">
                  <span
                    className="truncate text-sm font-medium"
                    style={{ color: "var(--text-primary)" }}
                  >
                    {m.subject || "(sans objet)"}
                  </span>
                  <span className="truncate text-xs" style={{ color: "var(--text-muted)" }}>
                    {m.to.join(", ")} · {formatWhen(m.sendAt)}
                  </span>
                </div>
                <Tooltip content="Envoyer maintenant">
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label="Envoyer maintenant"
                    className="h-8 min-h-8 w-8 min-w-8"
                    onPress={() => {
                      rescheduleOutgoing(m.id, Date.now());
                      setItems(loadOutgoing());
                    }}
                  >
                    <PaperPlaneTilt size={14} />
                  </Button>
                </Tooltip>
                <Tooltip content="Annuler cet envoi">
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label="Annuler cet envoi"
                    className="h-8 min-h-8 w-8 min-w-8"
                    onPress={() => {
                      void cancel(m.id);
                    }}
                  >
                    <X size={14} />
                  </Button>
                </Tooltip>
              </div>
            ))}
            <p className="px-2 pb-1 pt-0.5 text-[11px]" style={{ color: "var(--text-muted)" }}>
              {SEND_LATER_NOTE}
            </p>
          </div>
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}
