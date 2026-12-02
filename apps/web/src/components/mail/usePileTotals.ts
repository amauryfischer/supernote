import { useEffect, useState } from "react";
import { GMAIL_AUTH_EVENT, getLabelThreadTotal, hasGmailToken } from "@/lib/gmail";

const KEY = (accountId: string) => `supernote.mail.labelTotals.${accountId}`;
const TTL_MS = 86_400_000;

type Stored = Record<string, { total: number; at: number }>;

function read(accountId: string): Stored {
  if (!accountId || typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(KEY(accountId));
    return raw ? (JSON.parse(raw) as Stored) : {};
  } catch {
    return {};
  }
}

/** Totaux connus (même périmés) : un total vieux d'un jour classe encore bien un label. */
export function cachedLabelTotals(accountId: string): Map<string, number> {
  return new Map(Object.entries(read(accountId)).map(([id, v]) => [id, v.total]));
}

/**
 * Total de fils de chaque label présent dans la boîte, relu au plus une fois par jour et par label.
 * Jamais sans jeton en cache : un appel de fond ouvrirait la popup Google.
 */
export function usePileTotals(clientId: string, accountId: string, labelIds: readonly string[]): ReadonlyMap<string, number> {
  const [totals, setTotals] = useState(() => cachedLabelTotals(accountId));
  const wanted = [...labelIds].sort().join(",");
  // Le miroir remplit la liste avant que le jeton n'arrive : sans cette relance, un appareil neuf n'aurait jamais de piles.
  const [authTick, setAuthTick] = useState(0);
  useEffect(() => {
    const onAuth = () => setAuthTick((n) => n + 1);
    window.addEventListener(GMAIL_AUTH_EVENT, onAuth);
    return () => window.removeEventListener(GMAIL_AUTH_EVENT, onAuth);
  }, []);
  useEffect(() => {
    setTotals(cachedLabelTotals(accountId));
    if (!clientId || !accountId || !wanted || !hasGmailToken(clientId)) return undefined;
    const stored = read(accountId);
    const stale = wanted.split(",").filter((id) => !stored[id] || Date.now() - stored[id]!.at > TTL_MS);
    if (stale.length === 0) return undefined;
    let alive = true;
    void (async () => {
      // Un par un : quelques dizaines d'appels légers par jour, sans rafale sur le quota.
      for (const id of stale) {
        try {
          stored[id] = { total: await getLabelThreadTotal(clientId, id), at: Date.now() };
        } catch {
          break;
        }
        if (!alive) break;
      }
      try {
        localStorage.setItem(KEY(accountId), JSON.stringify(stored));
      } catch {
        /* quota localStorage : les totaux resteront en mémoire */
      }
      if (alive) setTotals(new Map(Object.entries(stored).map(([id, v]) => [id, v.total])));
    })();
    return () => {
      alive = false;
    };
  }, [clientId, accountId, wanted, authTick]);
  return totals;
}
