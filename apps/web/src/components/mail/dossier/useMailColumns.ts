import { useEffect, useMemo, useState } from "react";
import { isDossierOpen, setDossierOpen } from "@/lib/mail-layout";

/** Largeurs réglées pour des fenêtres de 1280, 1440 et 1920 px, barre latérale dépliée. */
const TIERS = [
  { from: 1500, dossier: 360 },
  { from: 1260, dossier: 312 },
  { from: 1080, dossier: 300 },
  // Trop étroit pour trois colonnes : le dossier s'ouvre en volet par-dessus le mail.
  { from: 0, dossier: 340, floating: true },
] as const;

/** Volet « Dossier » : choix gardé sur l'appareil, sauf pour une note à soi, dont le dossier part replié. */
export function useMailColumns(threadId: string | null, selfNote: boolean) {
  const [open, setOpen] = useState(isDossierOpen);
  const [peeked, setPeeked] = useState<string | null>(null);
  const [box, setBox] = useState<HTMLElement | null>(null);
  const [tier, setTier] = useState(0);
  useEffect(() => {
    if (!box) return undefined;
    const ro = new ResizeObserver(([entry]) => {
      const width = entry!.contentRect.width;
      setTier(TIERS.findIndex((t) => width >= t.from));
    });
    ro.observe(box);
    return () => ro.disconnect();
  }, [box]);

  const widths = TIERS[Math.max(0, tier)]!;
  const floating = "floating" in widths;
  const asked = floating || (selfNote && threadId !== null);
  const dossierOpen = asked ? threadId !== null && peeked === threadId : open;

  return useMemo(() => {
    const fold = (next: boolean) => {
      setDossierOpen(next);
      setOpen(next);
    };
    return {
      boxRef: setBox,
      widths,
      floating,
      dossierOpen,
      toggleDossier: () => (asked ? setPeeked(dossierOpen ? null : threadId) : fold(!open)),
      closeDossier: () => setPeeked(null),
    };
  }, [open, widths, floating, threadId, dossierOpen, asked]);
}
