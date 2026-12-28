import { useCallback, useEffect, useRef } from "react";
import { ownsKeyboard } from "@/components/mail/useMailKeyboard";

/**
 * Panneau ouvert au clavier : tant que le focus n'y est pas, les lettres tapées resteraient des raccourcis
 * de la page (`e` archive). Elles sont retenues dès `hold()`, puis rendues au premier champ de `panel` qui
 * prend le focus, un collage compris. Jusqu'à `release()`, une frappe sans destinataire ne va plus à la page.
 */
export function useEarlyKeys(panel: string, onEscape: () => void): { hold: () => void; release: () => void } {
  /** null : rien d'ouvert ; `text` null : déjà rendu au champ ; `opener` : la touche d'ouverture peut être encore tenue. */
  const held = useRef<{ text: string | null; opener: boolean } | null>(null);
  const escape = useRef(onEscape);
  escape.current = onEscape;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const now = held.current;
      if (!now) return;
      now.opener &&= e.repeat;
      if (!now.opener && (ownsKeyboard(e.target) || e.key === "Tab")) return;
      if (e.metaKey || ((e.ctrlKey || e.altKey) && !e.getModifierState("AltGraph"))) return;
      e.preventDefault();
      // `Immediate` : le registre global (`useShortcut`) écoute au même endroit, « g m » quitterait la page.
      e.stopImmediatePropagation();
      if (e.key === "Escape") escape.current();
      else if (now.text !== null && !e.repeat) {
        if (e.key.length === 1) now.text += e.key;
        else if (e.key === "Backspace") now.text = now.text.slice(0, -1);
      }
    };
    const onPaste = (e: ClipboardEvent) => {
      const now = held.current;
      if (!now || now.text === null || ownsKeyboard(e.target)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      now.text += (e.clipboardData?.getData("text") ?? "").replace(/\s+/g, " ");
    };
    const onFocus = (e: FocusEvent) => {
      const el = e.target instanceof Element && e.target.closest(panel) ? e.target : null;
      if (!el || !held.current) return;
      // Après le commit React en cours, avant toute autre frappe.
      queueMicrotask(() => {
        const text = held.current?.text;
        if (!held.current || text === null) return;
        held.current.text = null;
        // Insère comme une vraie frappe : le champ contrôlé reçoit son `input`.
        if (text && document.activeElement === el && el.matches("input, textarea")) document.execCommand("insertText", false, text);
      });
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("paste", onPaste, true);
    window.addEventListener("focusin", onFocus, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("paste", onPaste, true);
      window.removeEventListener("focusin", onFocus, true);
    };
  }, [panel]);

  return {
    hold: useCallback(() => void (held.current = { text: "", opener: true }), []),
    release: useCallback(() => void (held.current = null), []),
  };
}
