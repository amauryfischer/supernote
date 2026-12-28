import { flushVaultWorker, hasPendingVaultRequests, isWorkerReady } from "@/lib/trpc/browser-link";

export type GateState = "starting" | "busy" | "asking" | "silent" | "paused" | "open";

const NAME = "supernote-vault-db";
const PAUSED_KEY = "supernote.paused";
// Plus long que le plus long debounce d'enregistrement d'une saisie (2,5 s).
const SETTLE_MS = 3_000;
const ANSWER_MS = 2_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let state: GateState = sessionStorage.getItem(PAUSED_KEY) ? "paused" : "starting";
const listeners = new Set<() => void>();
function setState(next: GateState): void {
  state = next;
  for (const listener of listeners) listener();
}
export const getState = (): GateState => state;
export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

let channel: BroadcastChannel | null = null;
let answerTimer: ReturnType<typeof setTimeout> | undefined;

async function waitForDatabase(): Promise<void> {
  const probe = new Worker(new URL("./probe.worker.ts", import.meta.url), { type: "module" });
  const held = () =>
    new Promise<boolean>((resolve) => {
      probe.onmessage = (e: MessageEvent<boolean>) => resolve(e.data);
      probe.onerror = () => resolve(false);
      probe.postMessage(null);
    });
  // Un worker qui meurt rend ses accès avec un temps de retard ; au-delà, quelqu'un tient la base sans le verrou.
  for (let tries = 0; await held(); tries++) {
    if (tries === 6 && state !== "silent") setState("silent");
    await sleep(500);
  }
  probe.terminate();
}

async function handOver(): Promise<void> {
  (document.activeElement as HTMLElement | null)?.blur();
  document.body.inert = true;
  await sleep(SETTLE_MS);
  const writing = async () =>
    (isWorkerReady() && hasPendingVaultRequests()) ||
    ((await navigator.locks.query()).held ?? []).some((l) => l.name?.startsWith("supernote-mail-out:"));
  do {
    await flushVaultWorker();
    await sleep(500);
  } while (await writing());
  // Recharger coupe d'un coup le worker, les synchros et les envois, et rend le verrou.
  sessionStorage.setItem(PAUSED_KEY, "1");
  location.reload();
}

export function openVault(): void {
  if (!navigator.locks || typeof BroadcastChannel === "undefined") return setState("open");
  channel = new BroadcastChannel(NAME);
  let abort = new AbortController();
  const slow = setTimeout(() => state === "starting" && setState("busy"), 1_000);

  const queue = () => {
    abort = new AbortController();
    void navigator.locks
      .request(NAME, { signal: abort.signal }, async () => {
        clearTimeout(slow);
        clearTimeout(answerTimer);
        let leaving = false;
        channel!.onmessage = (e) => {
          if (e.data !== "release") return;
          channel!.postMessage("releasing");
          if (!leaving) void handOver();
          leaving = true;
        };
        await waitForDatabase();
        setState("open");
        await new Promise(() => {});
      })
      .catch((err: Error) => {
        if (err.name !== "AbortError") throw err;
      });
  };

  channel.onmessage = (e) => {
    if (e.data === "releasing") {
      clearTimeout(answerTimer);
      setState("asking");
    } else if (e.data === "release") {
      // Une autre fenêtre réclame la base : repasser derrière elle dans la file.
      abort.abort();
      queue();
    }
  };
  queue();
}

export function takeOver(): void {
  if (state === "paused") {
    sessionStorage.removeItem(PAUSED_KEY);
    setState("starting");
    openVault();
  }
  channel?.postMessage("release");
  clearTimeout(answerTimer);
  answerTimer = setTimeout(() => state !== "open" && setState("silent"), ANSWER_MS);
}

if (state !== "paused") openVault();
