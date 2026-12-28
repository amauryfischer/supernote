import { useEffect, useMemo } from "react";
import { MAIL_ANNOTATIONS_EVENT, MAIL_ANNOTATION_TYPE_ID } from "@/lib/mail-annotations";
import { trpc, trpcVanillaClient } from "@/lib/trpc/client";
import type { ClientRef } from "./clients";

/**
 * Client rattaché à un fil ou à un interlocuteur, synchronisé avec les repères du mail. Chaque rattachement a son
 * propre repère, que l'objet perso ou la note d'un fil n'écrasent pas ; une ancienne version l'ignore, faute de titre.
 */
export type LinkScope = "thread" | "address";

/** `client: null` = « aucun client », dit par la personne. */
export interface ClientLink {
  scope: LinkScope;
  client: ClientRef | null;
}

const NOBODY = JSON.stringify({ id: "", nom: "" });
const PREFIX = "client-";
// Finit dans un chemin de fichier : rien d'autre que ce qu'une adresse courante contient.
const idOf = (threadOrAddress: string) => PREFIX + threadOrAddress.toLowerCase().replace(/[^a-z0-9@._+-]/g, "_");

/** `undefined` = rien de dit. */
function parse(raw: unknown): ClientRef | null | undefined {
  if (typeof raw !== "string" || !raw) return undefined;
  try {
    const v = JSON.parse(raw) as Partial<ClientRef> | null;
    if (typeof v?.id !== "string" || typeof v.nom !== "string") return undefined;
    return v.id ? { id: v.id, nom: v.nom } : null;
  } catch {
    return undefined;
  }
}

export function useClientLink(accountId: string, threadId: string | null, address: string | null): { ready: boolean; link: ClientLink | null } {
  // Même requête que `useMailAnnotations` : une seule lecture pour les deux.
  const { data, refetch, isSuccess, isError } = trpc.entities.list.useQuery({ typeId: MAIL_ANNOTATION_TYPE_ID, limit: 5000 }, { refetchInterval: 60_000 });
  useEffect(() => {
    const on = () => void refetch();
    window.addEventListener(MAIL_ANNOTATIONS_EVENT, on);
    return () => window.removeEventListener(MAIL_ANNOTATIONS_EVENT, on);
  }, [refetch]);
  const all = useMemo(() => {
    const map = new Map<unknown, ClientRef | null>();
    for (const e of data?.items ?? []) {
      const client = e.fields["ma_account_email"] === accountId ? parse(e.fields["ma_client"]) : undefined;
      if (client !== undefined) map.set(e.fields["ma_thread_id"], client);
    }
    return map;
  }, [data, accountId]);
  return useMemo(() => {
    const own = threadId ? all.get(idOf(threadId)) : undefined;
    const theirs = address ? all.get(idOf(address)) : undefined;
    const link: ClientLink | null = own !== undefined ? { scope: "thread", client: own } : theirs !== undefined ? { scope: "address", client: theirs } : null;
    return { ready: isSuccess || isError, link };
  }, [all, threadId, address, isSuccess, isError]);
}

export async function linkClient(
  accountId: string,
  target: { threadId: string; address: string | null; current: ClientLink | null },
  scope: LinkScope,
  client: ClientRef | null,
): Promise<void> {
  const save = (key: string, value: string) => trpcVanillaClient.mail.setAnnotation.mutate({ accountId, threadId: idOf(key), client: value });
  const value = client ? JSON.stringify({ id: client.id, nom: client.nom }) : NOBODY;
  if (scope === "address" && target.address) {
    await save(target.address, value);
    // Le choix fait pour ce seul mail passerait devant.
    if (target.current?.scope === "thread") await save(target.threadId, "");
  } else await save(target.threadId, value);
  window.dispatchEvent(new CustomEvent(MAIL_ANNOTATIONS_EVENT));
}
