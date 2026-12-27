"use client";

import { useLayoutEffect, useRef } from "react";

/**
 * Tient la place d'une surface chargée à la demande, le temps que son code arrive : ce qu'on tape
 * reste ici au lieu de partir aux raccourcis de la page, puis passe dans le champ de la surface.
 */
export function HeldKeys() {
  const ref = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const input = ref.current;
    if (!input) return undefined;
    const previous = document.activeElement;
    input.focus({ preventScroll: true });
    return () => {
      const typed = input.value;
      // La surface prend le focus plus loin dans le même rendu.
      queueMicrotask(() => {
        const field = document.activeElement;
        if (!field || field === document.body) {
          if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
        } else if (typed && (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) {
          document.execCommand("insertText", false, typed);
        }
      });
    };
  }, []);
  return (
    <div role="dialog" aria-modal="true" aria-label="Chargement" className="sr-only">
      {/* Champ natif : invisible, il ne fait que recevoir la frappe (accents et corrections compris). */}
      <input ref={ref} aria-label="Chargement" autoComplete="off" />
    </div>
  );
}
