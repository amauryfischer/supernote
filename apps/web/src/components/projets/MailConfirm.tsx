"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@supernote/ui";

/** Plus long qu'un double clic : d'ici là, l'envoi est grisé. */
const ARM_MS = 600;

let pressed = { x: -1, y: -1 };
window.addEventListener("pointerdown", (e) => (pressed = { x: e.clientX, y: e.clientY }), { capture: true, passive: true });

export interface MailAsk {
  text: string;
  /** Destinataires, à la suite de l'action : « aux porteurs… ». */
  to: string;
  stay: string;
  go: string;
  onStay: () => void;
  onGo: () => void;
}

/** Second geste avant un mail aux collègues, partout où un ticket ou un epic se termine. */
export function MailConfirm({ text, to, stay, go, row = false, onStay, onGo }: MailAsk & { row?: boolean }) {
  const id = useId();
  const send = useRef<HTMLDivElement>(null);
  const [opener] = useState(() => document.activeElement);
  const [armed, setArmed] = useState(false);
  const [swapped, setSwapped] = useState(false);
  /** L'envoi ne reste jamais sous le premier appui : les deux boutons, de même taille, échangent leur place. */
  const dodge = () => {
    const box = send.current?.getBoundingClientRect();
    if (box && pressed.x >= box.left && pressed.x <= box.right && pressed.y >= box.top && pressed.y <= box.bottom) setSwapped((s) => !s);
  };
  useLayoutEffect(dodge, []);
  useEffect(() => {
    const timer = setTimeout(() => {
      dodge();
      setArmed(true);
    }, ARM_MS);
    return () => clearTimeout(timer);
  }, []);
  const leave = (next: () => void) => {
    next();
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
  };
  const size = "h-11 min-h-11 w-full text-[13px] md:h-8 md:min-h-8";
  return (
    <div
      role="group"
      data-mail-confirm
      aria-labelledby={id}
      className={row ? "flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 py-1" : "flex flex-col gap-1.5 p-1"}
      onKeyDown={(e) => {
        // Ctrl+Z tapé deux fois : le navigateur annulerait la dernière saisie de la recherche et y porterait le focus.
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") return e.preventDefault();
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        leave(onStay);
      }}
    >
      <p id={id} role="alert" className={`text-[13px] leading-snug max-md:text-[15px] ${row ? "min-w-0" : "px-1 pb-1"}`} style={{ color: "var(--text-primary)" }}>{text}</p>
      <div className={`grid gap-1.5 ${row ? "max-md:w-full md:grid-cols-2" : ""}`}>
        {/* Le second appui d'un double clic tombe ici : il ne doit pas refermer la question avant qu'on l'ait lue. */}
        <Button autoFocus variant="secondary" className={size} aria-describedby={id} onPress={(e) => (armed || (e.pointerType !== "mouse" && e.pointerType !== "touch")) && leave(onStay)}>{stay}</Button>
        <div ref={send} style={{ order: swapped ? -1 : undefined }}>
          <Button variant="primary" isDisabled={!armed} className={size} aria-label={`${go} ${to}`} onPress={() => leave(onGo)}>{go}</Button>
        </div>
      </div>
    </div>
  );
}
