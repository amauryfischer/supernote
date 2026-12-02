import { useEffect, useMemo, useState } from "react";
import { useSettings } from "@/components/settings/SettingsContext";
import { useScheduledBlocks } from "@/components/agenda/useScheduledBlocks";
import { markRef } from "@/lib/cooling";
import { COOLING_MARKS_EVENT } from "@/lib/cooling-marks";
import { mirrorAvailable } from "@/lib/mail-mirror";
import { computeCoolItems, loadSources, type Sources } from "./useCoolingData";
import { useCoolingMarks } from "./useCoolingMarks";
import { useWorkerReady } from "@/components/notes/hooks";

// Relire tout le miroir occupe le worker (fil unique) : ouvrir un fil attendrait derrière.
const STALE_MS = 15 * 60_000;
const MARKS_QUIET_MS = 30_000;

// Le shell remonte à chaque page : sans ce cache, chaque navigation relirait tout le miroir.
let cache: { accountId: string; at: number; sources: Sources } | null = null;
let inflight: Promise<Sources> | null = null;

/** Nombre d'éléments froids de la semaine, pour la navigation. Sources relues au plus tous les quarts d'heure, au retour sur l'onglet, ou 30 s après une rafale de marques. */
export function useColdCount(): number {
  const { settings } = useSettings();
  const accountId = settings.gmail.connectedEmail;
  const marks = useCoolingMarks();
  const { blocks } = useScheduledBlocks();
  const ready = useWorkerReady();
  const [sources, setSources] = useState<Sources | null>(() => (cache?.accountId === accountId ? cache.sources : null));

  useEffect(() => {
    if (!ready || !mirrorAvailable()) return undefined;
    let alive = true;
    const refresh = (force: boolean) => {
      if (!force && cache?.accountId === accountId && Date.now() - cache.at < STALE_MS) {
        setSources(cache.sources);
        return;
      }
      inflight ??= loadSources(accountId).finally(() => {
        inflight = null;
      });
      inflight
        .then((s) => {
          cache = { accountId, at: Date.now(), sources: s };
          if (alive) setSources(s);
        })
        .catch(() => undefined);
    };
    refresh(false);
    // Une traversée du feu de camp écrit une marque par élément : une seule relecture une fois le calme revenu.
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const onMarks = () => {
      clearTimeout(quiet);
      quiet = setTimeout(() => refresh(true), MARKS_QUIET_MS);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh(false);
    };
    const timer = setInterval(() => refresh(false), STALE_MS);
    window.addEventListener(COOLING_MARKS_EVENT, onMarks);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      clearInterval(timer);
      clearTimeout(quiet);
      window.removeEventListener(COOLING_MARKS_EVENT, onMarks);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [accountId, ready]);

  return useMemo(
    () => (sources ? computeCoolItems(sources, marks, blocks, "week", marks.get(markRef.campfire) ?? null, Date.now()).length : 0),
    [sources, marks, blocks],
  );
}
