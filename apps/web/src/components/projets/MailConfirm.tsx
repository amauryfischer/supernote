"use client";

import { useId } from "react";
import { Button } from "@supernote/ui";
import { MAIL_TO } from "@/lib/numerisk/epicEdits";

/** Second geste avant un mail aux collègues. Le focus part sur « ne pas » : Entrée deux fois d'affilée n'envoie rien. */
export function MailConfirm({ text, stay, go, row = false, onStay, onGo }: { text: string; stay: string; go: string; row?: boolean; onStay: () => void; onGo: () => void }) {
  const id = useId();
  const size = row ? "h-10 min-h-10 md:h-6 md:min-h-6 md:px-2 md:text-[12px]" : "h-11 min-h-11 w-full md:h-8 md:min-h-8";
  return (
    <div
      role="group"
      aria-labelledby={id}
      className={row ? "flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 py-1" : "flex flex-col gap-1.5 p-1"}
      onKeyDown={(e) => {
        // Ctrl+Z tapé deux fois : le navigateur annulerait la dernière saisie de la recherche et y porterait le focus.
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") return e.preventDefault();
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        onStay();
      }}
    >
      <p id={id} role="alert" className={row ? "min-w-0" : "px-1 pb-1 text-[13px] leading-snug max-md:text-[15px]"} style={{ color: "var(--text-primary)" }}>{text}</p>
      <Button autoFocus variant="secondary" className={`${size} text-[13px]`} aria-describedby={id} onPress={onStay}>{stay}</Button>
      <Button variant="primary" className={`${size} text-[13px]`} aria-label={`${go} ${MAIL_TO}`} onPress={onGo}>{go}</Button>
    </div>
  );
}
