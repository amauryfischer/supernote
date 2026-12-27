"use client";

/**
 * useMailMirror — write path du mail (mirror local + outbox).
 *
 * Trois primitives, extraites de la page pour qu'elle n'ait plus à connaître
 * la mécanique mirror/outbox :
 *
 *  - `patchMirror`   : patch best-effort du mirror SANS enqueue (l'appelant a
 *                      déjà poussé Gmail lui-même) ;
 *  - `pushOutboxNow` : flush en tâche de fond (coalescé par compte) ;
 *  - `commitMutation`: chemin OUTBOX-AUTHORITATIVE — persiste + enqueue + push,
 *                      et renvoie l'opId (pour l'« Annuler »). En mode limité
 *                      (pas de worker), retombe sur l'appel Gmail direct fourni
 *                      et renvoie null ;
 *  - `commitMutations`: la même chose pour une sélection, en un envoi groupé.
 */

import { useCallback } from "react";
import { mirrorAvailable, mirrorApplyMutation, mirrorCancelOutbox, type MirrorMutation } from "@/lib/mail-mirror";
import { modifyThreadsLabels, trashThread } from "@/lib/gmail";
import { flushOutbox } from "@/lib/mail-sync";

export interface BatchCommit {
  /** threadId → opId des fils mis en file (vide sans worker). */
  opIds: ReadonlyMap<string, string>;
  /** Fils qui n'ont pas été enregistrés. */
  failed: string[];
  /** Fils refusés ensuite par Gmail : file et miroir déjà remis à l'état d'avant. */
  refused: Promise<string[]>;
}

export interface MailMirrorApi {
  patchMirror: (m: MirrorMutation) => void;
  pushOutboxNow: () => void;
  commitMutation: (m: MirrorMutation, direct: () => Promise<void>) => Promise<string | null>;
  /** Un fil par mutation. Ne lève pas : les échecs sont rendus fil par fil. */
  commitMutations: (ms: MirrorMutation[]) => Promise<BatchCommit>;
}

export function useMailMirror(clientId: string, accountId: string): MailMirrorApi {
  const patchMirror = useCallback(
    (m: MirrorMutation) => {
      if (!mirrorAvailable() || !accountId) return;
      void mirrorApplyMutation(accountId, { ...m, enqueue: false }).catch(() => {
        /* best-effort : la reconciliation rattrapera toute dérive */
      });
    },
    [accountId],
  );

  const pushOutboxNow = useCallback(() => {
    if (!mirrorAvailable() || !accountId || !clientId) return;
    void flushOutbox(clientId, accountId).catch(() => {
      /* best-effort : retry au prochain flush / sync */
    });
  }, [accountId, clientId]);

  const commitMutation = useCallback(
    async (m: MirrorMutation, direct: () => Promise<void>): Promise<string | null> => {
      if (mirrorAvailable() && accountId) {
        const opId = await mirrorApplyMutation(accountId, { ...m, enqueue: true });
        pushOutboxNow();
        return opId;
      }
      await direct();
      return null;
    },
    [accountId, pushOutboxNow],
  );

  const commitMutations = useCallback(
    async (ms: MirrorMutation[]): Promise<BatchCommit> => {
      const opIds = new Map<string, string>();
      const failed: string[] = [];
      const collect = (results: PromiseSettledResult<unknown>[]) =>
        results.forEach((r, i) => {
          if (r.status === "rejected") {
            console.error(r.reason);
            failed.push(ms[i]!.threadId);
          }
        });

      if (!mirrorAvailable() || !accountId) {
        const labels = ms.filter((m) => m.kind !== "trash");
        if (labels.length === 0) {
          collect(await Promise.allSettled(ms.map((m) => trashThread(clientId, m.threadId))));
        } else {
          const errors = await modifyThreadsLabels(clientId, labels.map((m) => ({ ...m, id: m.threadId }))).catch(
            (err: unknown) => new Map(labels.map((m) => [m.threadId, err])),
          );
          for (const [id, err] of errors) {
            console.error(err);
            failed.push(id);
          }
        }
        return { opIds, failed, refused: Promise.resolve([]) };
      }

      collect(
        await Promise.allSettled(
          ms.map(async (m) => opIds.set(m.threadId, await mirrorApplyMutation(accountId, { ...m, enqueue: true }))),
        ),
      );
      const refused = flushOutbox(clientId, accountId)
        .then(async (refusedOps) => {
          const back = ms.filter((m) => refusedOps.has(opIds.get(m.threadId) ?? ""));
          await mirrorCancelOutbox(back.map((m) => opIds.get(m.threadId)!));
          await Promise.all(
            back.map(({ threadId, addLabelIds, removeLabelIds }) =>
              mirrorApplyMutation(accountId, {
                threadId,
                kind: "modifyLabels",
                addLabelIds: removeLabelIds,
                removeLabelIds: addLabelIds,
                enqueue: false,
              }),
            ),
          );
          return back.map((m) => m.threadId);
        })
        .catch(() => []);
      return { opIds, failed, refused };
    },
    [accountId, clientId],
  );

  return { patchMirror, pushOutboxNow, commitMutation, commitMutations };
}
