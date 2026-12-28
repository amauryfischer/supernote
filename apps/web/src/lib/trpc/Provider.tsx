"use client";

/**
 * TrpcProvider — wraps the app with:
 * - QueryClient (TanStack Query v5)
 * - trpc.Provider (tRPC React Query adapter)
 *
 * Must be used inside a client component boundary (already "use client").
 */

import { useEffect, useState, type ReactNode } from "react";
import { type Query, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { trpc, createTrpcReactClient } from "./client";
import { isWorkerReady } from "./browser-link";
import { breadcrumb } from "@/lib/diagnostics/freeze-watchdog";

interface TrpcProviderProps {
  readonly children: ReactNode;
}

export function TrpcProvider({ children }: TrpcProviderProps) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            gcTime: 5 * 60_000,
            retry: false,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  const [trpcClient] = useState(() => createTrpcReactClient());

  // When the vault Web Worker becomes ready, retry every cached query +
  // invalidate so any UI that subscribed pre-init (and got "Vault not
  // initialized") refetches and surfaces fresh data. Mirrors the manual
  // refetch a user previously had to trigger via Ctrl+Shift+R.
  //
  // On a VAULT SWITCH (event.detail.wasReady === true) the cache must be
  // wiped, not just invalidated — the queries we'd refetch were keyed on
  // PREVIOUS vault state and their cached results (note lists, folder
  // trees, schemas, …) still belong to the old vault. `invalidateQueries`
  // alone would surface that stale payload while the refetch is in flight,
  // exactly the "I switched vaults and still see the old one" symptom.
  useEffect(() => {
    if (typeof window === "undefined") return;
    let progressTimer: ReturnType<typeof setTimeout> | null = null;
    // Racines tRPC dont les données dépendent de l'index d'entités du vault.
    // Le reindex de fond (adoption de fichiers, balayage de fantômes) ne touche
    // que celles-ci — mail (miroir + sync propre), settings, notifications et
    // system n'ont aucune raison de refetch à chaque batch d'op-log.
    const DATA_QUERY_ROOTS = new Set([
      "entities",
      "views",
      "tags",
      "vault",
      "search",
      "relations",
      "schemas",
    ]);
    const invalidateDataQueries = () =>
      queryClient.invalidateQueries({
        predicate: (q) => {
          const path = q.queryKey?.[0];
          const root = Array.isArray(path) ? (path as unknown[])[0] : undefined;
          return typeof root === "string" && DATA_QUERY_ROOTS.has(root);
        },
      });
    const refresh = (ev?: Event) => {
      const isSwitch = (ev as CustomEvent | undefined)?.detail?.isSwitch === true;
      if (isSwitch) {
        // A pending debounced invalidation belongs to the PREVIOUS vault —
        // the resetQueries below already refetches everything against the
        // new one; letting the timer fire would just double the refetch.
        if (progressTimer) {
          clearTimeout(progressTimer);
          progressTimer = null;
        }
        // Vault switch: drop EVERY query's data AND force an immediate
        // refetch on active observers. `resetQueries({})` (empty filter =
        // all queries) clears data and re-triggers fetches; `removeQueries`
        // alone would clear cache but observers keep their stale snapshot
        // until their next mount, which is why the sidebar still showed
        // the previous vault's folders post-switch.
        void queryClient.resetQueries({});
        return;
      }
      // First boot / re-grant: reset error queries so `enabled` queries
      // that errored will refetch even if not "stale" yet (errors don't
      // expire on time), then invalidate the rest.
      // Numérisk ne dépend pas du coffre, et ses lectures sont comptées : remise
      // à zéro sans relecture, son erreur deviendrait « jamais lu ».
      const isLocal = (q: Query) => q.queryKey[0] !== "numerisk";
      queryClient.resetQueries({
        predicate: (q) => q.state.status === "error" && isLocal(q),
      });
      void queryClient.invalidateQueries({ predicate: isLocal });
    };
    // Cover the race where the worker emitted VAULT_READY BEFORE the
    // Provider mounted its listener (single full-page VAULT_READY arrives
    // synchronously after init, often before any React effects run). If the
    // worker is already up at mount time, refresh immediately.
    if (isWorkerReady()) refresh();
    // Also re-invalidate when the worker reports background-reindex progress
    // (orphan files adopted, phantom rows swept). VAULT_READY fires BEFORE
    // reindex runs, so the first refresh only sees the freshly-hydrated DB;
    // without this follow-up, the sidebar wouldn't show the newly adopted
    // folders until the next manual reload.
    //
    // Coalesced: a cloud-vault boot replays the server op-log in 500-op
    // batches and dispatches one progress event per batch — invalidating
    // every active query on each one stacks refetches into a main-thread
    // stampede right after first paint (the mobile freeze). One trailing
    // invalidation per burst surfaces the same final data.
    const onProgress = () => {
      if (progressTimer) clearTimeout(progressTimer);
      progressTimer = setTimeout(() => {
        progressTimer = null;
        // Ciblé (pas global) : c'est la voie haute fréquence (un batch d'op-log
        // = un event). Invalider TOUTES les queries à chaque burst empilait les
        // refetch en stampede main-thread juste après le first paint.
        breadcrumb("sync:invalidate");
        void invalidateDataQueries();
      }, 300);
    };
    // Coalescé : une rafale de mutations (déplacement multiple, import) = un refetch.
    let checklistsTimer: ReturnType<typeof setTimeout> | null = null;
    const onNotesMutated = () => {
      if (checklistsTimer) clearTimeout(checklistsTimer);
      checklistsTimer = setTimeout(() => {
        checklistsTimer = null;
        void queryClient.invalidateQueries({ queryKey: [["entities", "noteChecklists"]] });
      }, 100);
    };
    window.addEventListener("supernote:vault-ready", refresh);
    window.addEventListener("supernote:index-progress", onProgress);
    window.addEventListener("supernote:notes-mutated", onNotesMutated);
    return () => {
      window.removeEventListener("supernote:vault-ready", refresh);
      window.removeEventListener("supernote:index-progress", onProgress);
      window.removeEventListener("supernote:notes-mutated", onNotesMutated);
      if (progressTimer) clearTimeout(progressTimer);
      if (checklistsTimer) clearTimeout(checklistsTimer);
    };
  }, [queryClient]);

  return (
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </trpc.Provider>
  );
}
