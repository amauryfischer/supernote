"use client";

import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { PlugsConnected, WarningCircle } from "@phosphor-icons/react";
import { EmptyState } from "@supernote/ui";
import { AppShell } from "@/components/shell";
import { errorText } from "@/components/projets/bits";
import { connect, finishConnect } from "@/lib/numerisk/session";

// Le code ne sert qu'une fois : le double montage de React ne doit pas l'échanger deux fois.
let pending: Promise<string> | null = null;

/** Retour de Numérisk après l'autorisation. */
export default function NumeriskCallbackPage() {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!pending) {
      pending = finishConnect(window.location.search);
      window.history.replaceState(window.history.state, "", window.location.pathname);
    }
    let gone = false;
    pending.then(
      (back) => !gone && navigate(back, { replace: true }),
      (err: unknown) => !gone && setError(errorText(err)),
    );
    return () => {
      gone = true;
    };
  }, [navigate]);
  return (
    <AppShell>
      {error ? (
        <EmptyState
          icon={<WarningCircle size={24} aria-hidden />}
          title="Connexion à Numérisk interrompue"
          description={error}
          action={{ label: "Recommencer", onClick: () => void connect("/projets").catch((err: unknown) => setError(errorText(err))) }}
          secondaryAction={{ label: "Retour au mail", onClick: () => navigate("/mail") }}
        />
      ) : (
        <EmptyState icon={<PlugsConnected size={24} aria-hidden />} title="Connexion à Numérisk…" />
      )}
    </AppShell>
  );
}
