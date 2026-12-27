"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Kanban, PlugsConnected, SignOut } from "@phosphor-icons/react";
import { Badge, Button } from "@supernote/ui";
import { FeedbackIcon, useActionFeedback } from "@/lib/action-feedback";
import { forgetQueries } from "@/lib/numerisk/queries";
import { connect, disconnect, useNumerisk } from "@/lib/numerisk/session";
import { SettingRow } from "../SettingRow";
import { SettingSection } from "../SettingSection";

/** Réglages → Numérisk : connexion de cet appareil au module Projets. */
export function NumeriskTab() {
  const client = useQueryClient();
  const { enabled, status, daysLeft } = useNumerisk();
  const action = useActionFeedback();
  const [untold, setUntold] = useState(false);
  const connected = status === "connected";
  return (
    <SettingSection
      title="Projets Numérisk"
      description="Relie tes mails aux tickets, en crée, les termine, et ouvre tes epics dans Supernote. Rien ne s'écrit chez Numérisk sans un geste de ta part."
      icon={<Kanban size={16} />}
      action={
        <Badge size="sm" variant={connected ? "success" : status === "expired" ? "warning" : "default"}>
          {!enabled ? "Non activé" : connected ? "Connecté" : status === "expired" ? "Expiré" : "Non connecté"}
        </Badge>
      }
    >
      {!enabled ? (
        <p className="text-sm" style={{ color: "var(--text-secondary)" }}>
          Ce serveur n'a pas encore d'identifiant d'application Numérisk (<code>NUMERISK_OAUTH_CLIENT_ID</code>).
        </p>
      ) : (
        <SettingRow
          label={connected ? "Cet appareil est connecté" : status === "expired" ? "La connexion a expiré" : "Connecter cet appareil"}
          description={
            connected
              ? `La connexion s'arrête dans ${daysLeft} j : Numérisk en demande une nouvelle tous les 30 jours. Les jetons restent sur cet appareil.`
              : "Tu passes par la page d'autorisation de Numérisk, avec ton compte habituel, puis tu reviens ici."
          }
        >
          <div className="flex flex-wrap items-center gap-2">
            {!connected && (
              <Button variant="primary" size="sm" isDisabled={action.isPending} onPress={() => void action.run(() => connect())}>
                <FeedbackIcon state={action.state} error={action.error} size={14} idle={<PlugsConnected size={14} aria-hidden />} />
                {status === "expired" ? "Se reconnecter" : "Se connecter"}
              </Button>
            )}
            {status !== "none" && (
              <Button
                variant="outline"
                size="sm"
                isDisabled={action.isPending}
                onPress={() =>
                  void action.run(async () => {
                    setUntold(!(await disconnect()));
                    forgetQueries(client);
                  })
                }
              >
                <SignOut size={14} aria-hidden />
                Se déconnecter
              </Button>
            )}
          </div>
        </SettingRow>
      )}
      {action.error && <p role="alert" className="text-xs" style={{ color: "var(--color-danger)" }}>{action.error}</p>}
      {untold && status === "none" && (
        <p role="status" className="text-xs" style={{ color: "var(--text-secondary)" }}>
          Déconnecté ici, mais Numérisk n'a pas pu être prévenu : l'autorisation s'y éteindra d'elle-même sous 30 jours.
        </p>
      )}
    </SettingSection>
  );
}
