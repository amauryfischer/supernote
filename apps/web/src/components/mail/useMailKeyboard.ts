"use client";

/**
 * useMailKeyboard — installe le handler clavier du mail à partir de la table
 * déclarative `mail-shortcuts`.
 *
 * Le hook ne sait RIEN du métier : il résout une frappe en `MailActionId` pour
 * le contexte courant et appelle le handler fourni. Toute la logique de triage /
 * navigation reste dans la page. Conséquence : ajouter un raccourci = ajouter
 * une ligne dans la table + un handler, et la feuille d'aide `?` se met à jour
 * toute seule.
 *
 * Garde-fous :
 *  - jamais de vol de frappe quand le focus est dans un champ de saisie ou un
 *    contenteditable (composeur, recherche, éditeur de note) ;
 *  - jamais avec Ctrl / Cmd / Alt (raccourcis navigateur et OS préservés) ;
 *  - accords à la Gmail (`g` puis `i`) via un préfixe en attente, expiré après
 *    `CHORD_TIMEOUT_MS` pour qu'un `g` oublié ne bloque pas la frappe suivante.
 */

import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { router } from "@/router";
import {
  resolveKey,
  type MailActionId,
  type MailContext,
} from "@/lib/mail-shortcuts";

/** Fenêtre de saisie du 2ᵉ caractère d'un accord (`g` puis `i`). */
const CHORD_TIMEOUT_MS = 1500;

/** Au-delà, la page visée ne vient pas : le mail, encore à l'écran, retrouve ses raccourcis. */
const LEAVING_MS = 2000;

export interface UseMailKeyboardOptions {
  /** Écoute active (désactivée sur mobile, ou modale ouverte). */
  enabled: boolean;
  /** Contexte courant — décide quelles touches s'appliquent. */
  context: MailContext;
  /** Câblage action → effet. Une action sans handler est simplement ignorée. */
  handlers: Partial<Record<MailActionId, () => void>>;
}

/** Le Tunnel est un `dialog` plein écran, mais il laisse au clavier de /mail les actions du fil. */
const DIALOG = '[role="dialog"]:not(.sn-tunnel), [role="alertdialog"]';

/** Champ, éditeur, fenêtre ou menu : ses frappes sont à lui, et le focus y reste. */
export function ownsKeyboard(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  // Une modale ouverte par un composant enfant (barre de report…) ne passe pas par l'état de la page.
  // Une case à cocher focalisée (sélection multiple) n'est pas une saisie : les raccourcis restent actifs.
  const typing = tag === "INPUT" ? !["checkbox", "radio"].includes((el as HTMLInputElement).type) : tag === "TEXTAREA" || tag === "SELECT";
  return typing || !!el.closest?.(`${DIALOG}, [role="menu"]`);
}

/** Fenêtre ouverte dont le focus est retombé sur la page (champ désactivé pendant un envoi…). */
const dialogOpen = () => document.querySelector(DIALOG) !== null;

/**
 * Renvoie le préfixe d'accord en attente (`"g"` ou null) — utile pour afficher
 * un indicateur discret « g… » dans l'UI.
 */
export function useMailKeyboard({
  enabled,
  context,
  handlers,
}: UseMailKeyboardOptions): string | null {
  const [pending, setPending] = useState<string | null>(null);
  // Les handlers changent à chaque rendu (closures) : on les lit via une ref
  // pour ne pas réinstaller le listener 60 fois par seconde.
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const contextRef = useRef(context);
  contextRef.current = context;
  const { pathname } = useLocation();
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  const pendingRef = useRef<string | null>(null);
  const chordTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!enabled) {
      pendingRef.current = null;
      setPending(null);
      return undefined;
    }

    const clearChord = () => {
      if (chordTimerRef.current) clearTimeout(chordTimerRef.current);
      chordTimerRef.current = null;
      pendingRef.current = null;
      setPending(null);
    };

    let leavingAt = 0;
    const trackLeaving = () => {
      const away = (router.state.navigation.location ?? router.state.location).pathname !== pathnameRef.current;
      leavingAt = away ? leavingAt || performance.now() : 0;
    };
    trackLeaving();
    const untrack = router.subscribe(trackLeaving);

    const onKey = (e: KeyboardEvent) => {
      // Départ vers une autre page, dont le code se charge : la frappe ne vise plus le mail, encore à l'écran.
      if (leavingAt && performance.now() - leavingAt < LEAVING_MS) return;
      // AltGr (AZERTY : `#` = AltGr+3) remonte ctrl+alt sous Windows : ce n'est pas un modificateur.
      if (e.metaKey || ((e.ctrlKey || e.altKey) && !e.getModifierState("AltGraph"))) return;
      if (ownsKeyboard(e.target) || dialogOpen()) return;
      // Fil ouvert : Entrée sur un bouton du fil (Répondre…) reste au bouton.
      if (
        e.key === "Enter" &&
        contextRef.current === "thread" &&
        (e.target as HTMLElement | null)?.closest?.('button, a[href], [role="button"]')
      )
        return;

      const res = resolveKey(contextRef.current, pendingRef.current, e.key);
      if (res.kind === "none") {
        // Une frappe non reconnue purge un accord en attente (`g` puis touche
        // inconnue) sans consommer l'événement.
        if (pendingRef.current) clearChord();
        return;
      }
      if (res.kind === "pending") {
        e.preventDefault();
        pendingRef.current = res.prefix;
        setPending(res.prefix);
        if (chordTimerRef.current) clearTimeout(chordTimerRef.current);
        chordTimerRef.current = setTimeout(clearChord, CHORD_TIMEOUT_MS);
        return;
      }
      const run = handlersRef.current[res.id];
      clearChord();
      if (!run) return;
      e.preventDefault();
      // ⚠️ Touche tenue : le fil suivant s'ouvre seul, `e` viderait la boîte.
      if (e.repeat && res.id !== "next" && res.id !== "prev") return;
      run();
    };

    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      untrack();
      if (chordTimerRef.current) clearTimeout(chordTimerRef.current);
    };
  }, [enabled]);

  return pending;
}
