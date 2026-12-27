"use client";

import { useLayoutEffect } from "react";

/**
 * Retient la frappe entre la touche qui ouvre un champ et l'arrivée de ce champ : elle reste dans une
 * saisie invisible au lieu de partir aux raccourcis de la page, puis passe au champ qui prend le focus.
 * Échap ou un clic ailleurs l'abandonne. Rend de quoi relâcher quand aucun champ ne viendra.
 */
export function holdKeys(): () => void {
  const previous = document.activeElement;
  const box = document.createElement("div");
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  box.setAttribute("aria-label", "Chargement");
  box.dataset.heldKeys = "";
  box.className = "sr-only";
  const input = document.createElement("input");
  input.setAttribute("aria-label", "Chargement");
  input.autocomplete = "off";
  box.append(input);
  document.body.append(box);
  input.focus({ preventScroll: true });

  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    // Un champ focalisé par le code l'est déjà à la microtâche ; un clic de l'utilisateur, pas encore : sa cible ne reçoit rien.
    queueMicrotask(() => {
      const field = document.activeElement;
      const typed = input.value;
      box.remove();
      if (field === input) {
        if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
      } else if (typed && (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) {
        document.execCommand("insertText", false, typed);
      }
    });
  };
  // Fenêtre quittée : la saisie reste l'élément actif, et la frappe reprendra au retour.
  input.addEventListener("blur", () => document.activeElement !== input && release());
  input.addEventListener("keydown", (e) => e.key === "Escape" && release());
  return release;
}

/** La frappe est-elle encore retenue (ni reçue par un champ, ni abandonnée) ? */
export const keysHeld = (): boolean => !!document.activeElement?.closest("[data-held-keys]");

/** Attente d'une surface chargée à la demande (`loading` de `dynamic`). */
export function HeldKeys() {
  useLayoutEffect(() => holdKeys(), []);
  return null;
}
