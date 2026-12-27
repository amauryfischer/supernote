"use client";

import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@supernote/ui";
import { useSettings } from "@/components/settings/SettingsContext";
import { mailReturnMode, type MailReturnMode } from "@/lib/mail-push-watch";

/** Dit qui ramènera le fil à l'heure : le serveur, ou seulement l'app ouverte. */
export function MailReturnNote() {
  const { settings } = useSettings();
  const navigate = useNavigate();
  const email = settings.gmail.connectedEmail;
  const [mode, setMode] = useState<MailReturnMode | null>(null);

  useEffect(() => {
    let alive = true;
    void mailReturnMode(email).then((m) => alive && setMode(m));
    return () => {
      alive = false;
    };
  }, [email]);

  return (
    <div className="min-h-4 text-xs" style={{ color: "var(--text-muted)" }}>
      <p>
        {mode === "server" && "Le fil revient à l'heure dite, même Supernote fermé."}
        {(mode === "grantable" || mode === "app") &&
          "Le fil revient à l'heure dite si Supernote est ouvert à l'écran, sinon à la prochaine ouverture."}
      </p>
      {mode === "grantable" && (
        <Button
          size="sm"
          variant="ghost"
          className="-ml-2 mt-1 h-8 min-h-8 px-2 text-xs"
          onPress={() => navigate("/parametres?tab=notifications")}
        >
          Autoriser le retour app fermée
        </Button>
      )}
    </div>
  );
}
