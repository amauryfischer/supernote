import { useQuery, type QueryClient, type UseQueryResult } from "@tanstack/react-query";
import {
  epicKeyOf,
  fetchBoard,
  fetchEpic,
  fetchEpics,
  fetchMine,
  fetchPeople,
  fetchTicket,
  searchTickets,
  type Board,
  type EpicDetail,
  type EpicItem,
  type Person,
  type TicketDetail,
  type TicketItem,
} from "./api";
import { refreshLinks } from "./links";
import { CACHE_PREFIX, NumeriskError, sessionStamp, useNumerisk } from "./session";

const ROOT = "numerisk";
/** À monter quand une forme gardée change : l'ancienne se relit au lieu de s'afficher à moitié. */
const SHAPE = 2;
/** Fiches gardées sur l'appareil, les plus anciennes sortent ; les listes restent. */
const DETAIL_MAX = 40;

function readCache<T>(name: string): { at: number; data: T } | null {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(CACHE_PREFIX + name) ?? "null");
    const entry = raw as { v?: unknown; at?: unknown; data?: unknown } | null;
    return entry?.v === SHAPE && typeof entry.at === "number" && entry.data ? { at: entry.at, data: entry.data as T } : null;
  } catch {
    return null;
  }
}

function dropOldDetails(keep: number) {
  const details = Object.keys(localStorage)
    .filter((k) => k.startsWith(`${CACHE_PREFIX}ticket.`) || k.startsWith(`${CACHE_PREFIX}projet.`))
    .map((k) => ({ k, at: readCache(k.slice(CACHE_PREFIX.length))?.at ?? 0 }))
    .sort((a, b) => b.at - a.at);
  for (const { k } of details.slice(keep)) localStorage.removeItem(k);
}

function writeCache(name: string, data: unknown, at = Date.now()) {
  const value = JSON.stringify({ v: SHAPE, at, data });
  try {
    localStorage.setItem(CACHE_PREFIX + name, value);
    if (name.includes(".")) dropOldDetails(DETAIL_MAX);
  } catch {
    dropOldDetails(5);
    try {
      localStorage.setItem(CACHE_PREFIX + name, value);
    } catch {
      /* stockage plein : cet écran attendra le réseau au prochain démarrage */
    }
  }
}

/** Quota ou panne passagère : ce qui est encore à l'écran se relit seul. */
export const willRetry = (err: unknown) => err instanceof NumeriskError && (err.kind === "rate" || err.uncertain);
const RETRY_MS = 60_000;

/** Dernier état gardé sur l'appareil affiché tout de suite, rafraîchi derrière. */
function useCached<T>(name: string, fetcher: () => Promise<T>, opts: { enabled?: boolean; load?: boolean; staleTime?: number } = {}): UseQueryResult<T> {
  const { enabled, status } = useNumerisk();
  const wanted = opts.enabled ?? true;
  return useQuery({
    queryKey: [ROOT, ...name.split(".")],
    queryFn: async () => {
      const stamp = sessionStamp();
      const data = await fetcher();
      // Déconnecté pendant la lecture : la garder remettrait sur l'appareil ce qui vient d'en être effacé.
      if (sessionStamp() !== stamp) throw new NumeriskError("auth");
      writeCache(name, data);
      return data;
    },
    enabled: enabled && status === "connected" && wanted && (opts.load ?? true),
    initialData: () => (wanted ? readCache<T>(name)?.data : undefined),
    initialDataUpdatedAt: () => readCache<T>(name)?.at,
    staleTime: opts.staleTime ?? 60_000,
    refetchOnWindowFocus: true,
    refetchInterval: (q) => willRetry(q.state.error) && RETRY_MS,
    networkMode: "always",
  });
}

export const useMyTickets = (enabled = true) =>
  useCached<TicketItem[]>("mine", async () => {
    const tickets = await fetchMine();
    void refreshLinks(tickets);
    return tickets;
  }, { enabled });

export const useEpics = (enabled = true) => useCached<EpicItem[]>("epics", fetchEpics, { enabled, staleTime: 5 * 60_000 });

/** Tout l'écran Tableau ; seule la page Projets le lit, le panneau du mail se contente de `useEpics`. */
export const useBoard = () => useCached<Board>("board", fetchBoard, { staleTime: 5 * 60_000 });

export const usePeople = (enabled = true) => useCached<Person[]>("people", fetchPeople, { enabled, staleTime: 60 * 60_000 });

/** La liste d'un epic ne dit pas quelles colonnes valent « terminé » ; la fiche d'un de ses tickets, si. */
async function fetchEpicStates(key: string): Promise<EpicDetail> {
  const epic = await fetchEpic(key);
  const first = epic.tickets[0];
  if (!first) return epic;
  const known = new Map(readCache<Board>("board")?.data.epics.find((e) => e.key === key)?.columns?.map((c) => [c.name, c.category]));
  if (epic.tickets.every((t) => known.has(t.column))) return { ...epic, tickets: epic.tickets.map((t) => ({ ...t, category: known.get(t.column)! })) };
  // Sans les états, des tickets terminés passeraient pour ouverts : la lecture entière échoue, le dernier état complet reste.
  const { siblings, columns } = await fetchTicket(first.key).catch((err: unknown) => {
    throw err instanceof NumeriskError ? new NumeriskError(err.kind, `Lecture incomplète, l'état des tickets manque. ${err.message}`) : err;
  });
  const states = new Map(siblings.map((s) => [s.id, s.category]));
  const byColumn = new Map(columns.map((c) => [c.name, c.category]));
  return { ...epic, tickets: epic.tickets.map((t) => ({ ...t, category: states.get(t.id) ?? byColumn.get(t.column) ?? "" })) };
}

/** `load: false` : montre le dernier état gardé, sans rien demander. */
export const useEpic = (key: string | null | undefined, opts: { staleTime?: number; load?: boolean } = {}) =>
  useCached<EpicDetail>(`projet.${key ?? ""}`, () => fetchEpicStates(key!), { enabled: Boolean(key), ...opts });

export const useTicket = (key: string | null | undefined) =>
  useCached<TicketDetail>(`ticket.${key ?? ""}`, async () => {
    const ticket = await fetchTicket(key!);
    void refreshLinks([ticket]);
    return ticket;
  }, { enabled: Boolean(key) });

export function useTicketSearch(q: string) {
  const { enabled, status } = useNumerisk();
  const query = q.trim();
  return useQuery({
    queryKey: [ROOT, "search", query.toLowerCase()],
    queryFn: () => searchTickets(query),
    enabled: enabled && status === "connected" && query.length >= 2,
    staleTime: 60_000,
    refetchInterval: (q) => willRetry(q.state.error) && RETRY_MS,
    networkMode: "always",
  });
}

/** Après une écriture : la fiche, son epic et mes tickets sont relus. */
export function refreshAfterWrite(client: QueryClient, ticketKey: string) {
  for (const queryKey of [
    [ROOT, "ticket", ticketKey],
    [ROOT, "projet", epicKeyOf(ticketKey)],
    [ROOT, "mine"],
    [ROOT, "board"],
  ])
    void client.invalidateQueries({ queryKey });
}

/** Après la modification d'un epic : les listes et sa fiche la montrent sans relecture, et gardent leur âge. */
export async function patchEpicCache(client: QueryClient, key: string, patch: Partial<EpicItem>): Promise<void> {
  const patched = (list: EpicItem[]) => list.map((e) => (e.key === key ? { ...e, ...patch } : e));
  await patchList<Board>(client, "board", (old) => ({ ...old, epics: patched(old.epics) }));
  await patchList<EpicItem[]>(client, "epics", patched);
  void client.invalidateQueries({ queryKey: [ROOT, "projet", key] });
}

async function patchList<T>(client: QueryClient, name: string, change: (old: T) => T): Promise<void> {
  const queryKey = [ROOT, name];
  // Une lecture partie avant l'écriture rapporterait l'ancienne valeur.
  const reading = client.isFetching({ queryKey }) > 0;
  if (reading) await client.cancelQueries({ queryKey });
  const at = client.getQueryState(queryKey)?.dataUpdatedAt;
  const next = client.setQueryData<T>(queryKey, (old) => old && change(old), { updatedAt: at });
  if (next) writeCache(name, next, at);
  if (reading) void client.invalidateQueries({ queryKey });
}

export function forgetQueries(client: QueryClient) {
  // Sans `revert: false`, une lecture en cours remettrait à l'écran l'état d'avant elle.
  void client.cancelQueries({ queryKey: [ROOT] }, { revert: false });
  // Le `null` prévient les écrans ouverts, qui se redessinent sur une mémoire vide.
  client.setQueriesData({ queryKey: [ROOT] }, null);
  client.removeQueries({ queryKey: [ROOT] });
}
