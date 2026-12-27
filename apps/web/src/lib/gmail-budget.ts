/**
 * Régulateur de débit Gmail, compté en unités de quota et non en appels : un fil
 * lu en entier coûte 120 fois un `labels.get`.
 *
 * Barème en vigueur depuis le 2026-05-01 (projets Google récents) : 6 000 unités
 * par minute et par utilisateur, tous appareils et serveur de push cumulés.
 * Attendre quelques secondes coûte moins cher qu'un refus, qui coupe Gmail une
 * minute au moins (cf. `noteGoogleApiFailure`).
 */

import { googleQuotaBlockedUntil } from "./google-api";

/** `user` : un geste attend la réponse. `sync` : réconciliation. `idle` : confort, peut attendre. */
export type GmailPriority = "user" | "sync" | "idle";

const WINDOW_MS = 60_000;
// Chaque classe s'arrête avant la suivante : la synchro laisse toujours de quoi ouvrir
// des fils, et le confort n'entame jamais la part de la synchro.
const CAP: Record<GmailPriority, number> = { user: 5_500, sync: 4_000, idle: 2_000 };
// Le confort attend en plus ce temps sans aucun appel : lancé en même temps qu'une
// synchro, il prendrait sa place dans la file des lots et retarderait la liste.
const IDLE_CALM_MS = 3_000;
const LEDGER_KEY = "supernote.gmailBudget";

/** Dépenses de la dernière minute, `[instant, unités]`, de la plus ancienne à la plus récente. */
type Ledger = Array<[number, number]>;

let memoryLedger: Ledger = [];

function readLedger(now: number): Ledger {
  let ledger = memoryLedger;
  try {
    ledger = JSON.parse(localStorage.getItem(LEDGER_KEY) ?? "[]") as Ledger;
  } catch {
    /* stockage indisponible : le compte ne vaut que pour cet onglet */
  }
  return ledger.filter(([at]) => at > now - WINDOW_MS && at <= now);
}

function writeLedger(ledger: Ledger): void {
  memoryLedger = ledger;
  try {
    localStorage.setItem(LEDGER_KEY, JSON.stringify(ledger));
  } catch {
    /* idem */
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const total = (ledger: Ledger): number => ledger.reduce((sum, [, units]) => sum + units, 0);

/** Unités Gmail dépensées par cette app sur la dernière minute, tous onglets confondus. */
export function gmailUnitsSpent(): number {
  return total(readLedger(Date.now()));
}

/** Faux quand le quota est tendu : une lecture d'avance prendrait la part des gestes et de la synchro. */
export function gmailHasRoom(units: number): boolean {
  return !googleQuotaBlockedUntil("gmail") && gmailUnitsSpent() + units <= CAP.sync;
}

/** Coût d'un appel d'après son chemin relatif (`/threads/abc?format=metadata`). */
export function gmailUnits(path: string, method = "GET"): number {
  const [route = "", query = ""] = path.split("?");
  const light = /(?:^|&)format=(?:metadata|minimal)/.test(query);
  if (route === "/messages/send") return 100;
  if (route.includes("/attachments/") || route.endsWith("/trash")) return 20;
  if (method === "GET" && /^\/threads\/[^/]+$/.test(route)) return light ? 40 : 120;
  if (method === "GET" && /^\/messages\/[^/]+$/.test(route)) return light ? 20 : 60;
  if (route === "/messages" || (route.startsWith("/labels") && method !== "GET")) return 5;
  if (route === "/history") return 2;
  if (route === "/profile" || route.startsWith("/labels")) return 1;
  return 10;
}

/**
 * Réserve `units` avant un appel, en attendant si la dernière minute est déjà
 * trop chargée pour cette priorité. Rend la main tout de suite sous garde de
 * quota : `googleRequest` refuse alors sur place, attendre n'y changerait rien.
 */
export async function spendGmail(units: number, priority: GmailPriority): Promise<void> {
  for (;;) {
    if (googleQuotaBlockedUntil("gmail")) return;
    const now = Date.now();
    const ledger = readLedger(now);
    const busyFor = priority === "idle" ? (ledger.at(-1)?.[0] ?? 0) + IDLE_CALM_MS - now : 0;
    if (busyFor > 0) {
      await sleep(busyFor);
      continue;
    }
    let excess = total(ledger) + units - CAP[priority];
    if (excess <= 0 || ledger.length === 0) {
      writeLedger([...ledger, [now, units]]);
      return;
    }
    let wait = WINDOW_MS;
    for (const [at, spent] of ledger) {
      excess -= spent;
      if (excess > 0) continue;
      wait = at + WINDOW_MS - now;
      break;
    }
    await sleep(Math.max(250, wait));
  }
}
