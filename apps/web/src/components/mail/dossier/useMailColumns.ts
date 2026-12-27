import { useEffect, useMemo, useState } from "react";
import { loadMailColumns, saveMailColumns } from "@/lib/mail-layout";

/** Largeurs réglées pour des fenêtres de 1280, 1440 et 1920 px, barre latérale dépliée. */
const TIERS = [
  { from: 1500, list: 440, dossier: 360 },
  { from: 1260, list: 372, dossier: 312 },
  { from: 1080, list: 352, dossier: 300 },
  // Trop étroit pour trois colonnes : le dossier s'ouvre en volet par-dessus le mail.
  { from: 0, list: 352, dossier: 340, floating: true },
] as const;

/** Colonnes de l'écran mail : choix gardé sur l'appareil, sauf pour une note à soi, dont le dossier part replié. */
export function useMailColumns(threadId: string | null, selfNote: boolean) {
  const [columns, setColumns] = useState(loadMailColumns);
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
  const dossierOpen = asked ? threadId !== null && peeked === threadId : columns.dossier;

  return useMemo(() => {
    const fold = (next: typeof columns) => {
      saveMailColumns(next);
      setColumns(next);
    };
    return {
      boxRef: setBox,
      widths,
      floating,
      listOpen: columns.list || threadId === null,
      dossierOpen,
      toggleList: () => fold({ ...columns, list: !columns.list }),
      toggleDossier: () => (asked ? setPeeked(dossierOpen ? null : threadId) : fold({ ...columns, dossier: !columns.dossier })),
      closeDossier: () => setPeeked(null),
    };
  }, [columns, widths, floating, threadId, dossierOpen, asked]);
}

export type MailColumnsState = ReturnType<typeof useMailColumns>;
