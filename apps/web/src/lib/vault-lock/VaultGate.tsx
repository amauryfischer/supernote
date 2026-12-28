import { Button } from "@supernote/ui";
import { type ReactNode, useSyncExternalStore } from "react";
import { getState, subscribe, takeOver } from "./vault-lock";

const SCREENS = {
  busy: {
    title: "Supernote est déjà ouvert dans une autre fenêtre",
    text: "Il s'ouvrira ici tout seul dès que l'autre sera fermée.",
    action: "Ouvrir ici",
  },
  asking: {
    title: "Supernote est déjà ouvert dans une autre fenêtre",
    text: "L'autre fenêtre termine ses enregistrements, un instant.",
    action: "Ouvrir ici",
  },
  silent: {
    title: "L'autre fenêtre ne répond pas",
    text: "Ferme les autres fenêtres et onglets de Supernote : celui-ci s'ouvrira tout seul.",
    action: "Ouvrir ici",
  },
  stuck: {
    title: "L'autre fenêtre n'a pas fini",
    text: "Elle enregistre ou envoie encore. Laisse-la terminer, puis ferme-la : celle-ci s'ouvrira toute seule.",
    action: "Réessayer",
  },
  paused: {
    title: "Supernote est en pause ici",
    text: "Il a été ouvert dans une autre fenêtre.",
    action: "Reprendre ici",
  },
} as const;

export function VaultGate({ children }: { children: ReactNode }) {
  const state = useSyncExternalStore(subscribe, getState);
  if (state === "open") return children;
  if (state === "starting") return null;
  const screen = SCREENS[state];
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 px-4 text-center">
      <h1 className="max-w-md text-lg font-semibold">{screen.title}</h1>
      <p role="status" className="max-w-md text-sm opacity-70">
        {screen.text}
      </p>
      <Button variant="primary" isDisabled={state === "asking"} onPress={takeOver}>
        {screen.action}
      </Button>
    </main>
  );
}
