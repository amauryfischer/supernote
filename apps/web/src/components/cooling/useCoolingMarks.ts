import { useSyncExternalStore } from "react";
import { COOLING_MARKS_EVENT, loadCoolingMarks } from "@/lib/cooling-marks";

// Un seul chargement partagé : l'arbre des notes appelle ce hook pour chaque ligne.
let marks: ReadonlyMap<string, number> = new Map();
const listeners = new Set<() => void>();
let loading = false;
let again = false;
let remoteTimer: ReturnType<typeof setTimeout> | undefined;
// Lot reçu d'un autre appareil (ou réindexation) : relecture regroupée, un rallumage fait ailleurs doit compter ici.
const onRemote = () => {
  clearTimeout(remoteTimer);
  remoteTimer = setTimeout(reload, 1500);
};

function reload(): void {
  if (loading) {
    again = true;
    return;
  }
  loading = true;
  void loadCoolingMarks()
    .then((m) => {
      marks = m;
      for (const l of listeners) l();
    })
    .finally(() => {
      loading = false;
      if (again) {
        again = false;
        reload();
      }
    });
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    window.addEventListener(COOLING_MARKS_EVENT, reload);
    // Monté avant le coffre (chargement direct d'une page) : la première lecture échoue, on relit à l'ouverture.
    window.addEventListener("supernote:vault-ready", reload);
    window.addEventListener("supernote:index-progress", onRemote);
    reload();
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    window.removeEventListener(COOLING_MARKS_EVENT, reload);
    window.removeEventListener("supernote:vault-ready", reload);
    window.removeEventListener("supernote:index-progress", onRemote);
    clearTimeout(remoteTimer);
  };
}

/** Marques de refroidissement, relues à chaque écriture locale et après chaque lot de synchro reçu. */
export function useCoolingMarks(): ReadonlyMap<string, number> {
  return useSyncExternalStore(subscribe, () => marks);
}
