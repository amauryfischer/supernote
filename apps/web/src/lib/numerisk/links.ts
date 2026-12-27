import { useEffect, useMemo } from "react";
import { trpc, trpcVanillaClient } from "@/lib/trpc/client";
import { epicKeyOf, type TicketItem } from "./api";

/** Doit rester égal à `MAIL_TICKET_TYPE_ID` du seed worker (non importable côté client). */
const MAIL_TICKET_TYPE_ID = "mail_ticket";
const LINKS_EVENT = "supernote:mail-tickets";

/** Lien fil ↔ ticket, synchronisé entre appareils, avec le dernier état connu du ticket. */
export interface TicketLink {
  accountId: string;
  threadId: string;
  key: string;
  title: string;
  category: string;
  column: string;
  assignee: string;
  subject: string;
}

type Known = Pick<TicketItem, "key" | "title" | "category" | "column" | "assignee">;

function fromEntity(e: { fields?: Record<string, unknown> }): TicketLink | null {
  const f = e.fields ?? {};
  const s = (k: string) => (typeof f[k] === "string" ? f[k] : "");
  if (!s("mt_thread_id") || !s("mt_key") || f["mt_off"] === true) return null;
  return {
    accountId: s("mt_account_email"),
    threadId: s("mt_thread_id"),
    key: s("mt_key"),
    title: s("mt_title"),
    category: s("mt_state"),
    column: s("mt_column"),
    assignee: s("mt_assignee"),
    subject: s("mt_subject"),
  };
}

const QUERY = { typeId: MAIL_TICKET_TYPE_ID, limit: 5000 };

function useAllLinks(): TicketLink[] {
  // Les écritures d'un autre appareil n'invalident pas les requêtes : le poll local est gratuit (worker).
  const { data, refetch } = trpc.entities.list.useQuery(QUERY, { refetchInterval: 60_000 });
  useEffect(() => {
    const on = () => void refetch();
    window.addEventListener(LINKS_EVENT, on);
    return () => window.removeEventListener(LINKS_EVENT, on);
  }, [refetch]);
  return useMemo(() => (data?.items ?? []).map(fromEntity).filter((l): l is TicketLink => l !== null), [data]);
}

const NONE: readonly TicketLink[] = [];

/** Tickets liés, par fil du compte. */
export function useThreadLinks(accountId: string): ReadonlyMap<string, readonly TicketLink[]> {
  const links = useAllLinks();
  return useMemo(() => {
    const map = new Map<string, TicketLink[]>();
    for (const l of links) if (l.accountId === accountId) map.set(l.threadId, [...(map.get(l.threadId) ?? []), l]);
    return map;
  }, [links, accountId]);
}

export function useLinksOf(accountId: string, threadId: string): readonly TicketLink[] {
  return useThreadLinks(accountId).get(threadId) ?? NONE;
}

/** Mails liés à un ticket. */
export function useTicketMails(key: string): TicketLink[] {
  const links = useAllLinks();
  return useMemo(() => links.filter((l) => l.key === key), [links, key]);
}

/** Mails liés aux tickets d'un epic. */
export function useEpicMails(epicKey: string): TicketLink[] {
  const links = useAllLinks();
  return useMemo(() => links.filter((l) => epicKeyOf(l.key) === epicKey), [links, epicKey]);
}

/** Nombre de mails liés, par ticket et par epic. */
export function useMailCounts(): ReadonlyMap<string, number> {
  const links = useAllLinks();
  return useMemo(() => {
    const threads = new Map<string, Set<string>>();
    for (const l of links) for (const key of new Set([l.key, epicKeyOf(l.key)])) threads.set(key, (threads.get(key) ?? new Set()).add(l.threadId));
    return new Map([...threads].map(([key, set]) => [key, set.size]));
  }, [links]);
}

const changed = () => window.dispatchEvent(new CustomEvent(LINKS_EVENT));

export async function linkTicket(
  thread: { accountId: string; threadId: string; subject: string },
  ticket: { key: string; title: string } & Partial<Known>,
): Promise<void> {
  await trpcVanillaClient.mail.setTicketLink.mutate({
    accountId: thread.accountId,
    threadId: thread.threadId,
    subject: thread.subject,
    key: ticket.key,
    title: ticket.title,
    state: ticket.category || undefined,
    column: ticket.column || undefined,
    assignee: ticket.assignee,
    off: false,
  });
  changed();
}

export async function setLinkOff(link: TicketLink, off: boolean): Promise<void> {
  await trpcVanillaClient.mail.setTicketLink.mutate({ accountId: link.accountId, threadId: link.threadId, key: link.key, off });
  changed();
}

/** Reporte l'état frais des tickets sur les liens qui les citent ; n'écrit que ce qui a changé. */
export async function refreshLinks(tickets: readonly Known[]): Promise<void> {
  const known = new Map(tickets.map((t) => [t.key, t]));
  const { items } = await trpcVanillaClient.entities.list.query(QUERY);
  let wrote = false;
  for (const item of items) {
    const link = fromEntity(item);
    const t = link && known.get(link.key);
    if (!link || !t || (t.title === link.title && t.category === link.category && t.column === link.column && t.assignee === link.assignee)) continue;
    await trpcVanillaClient.mail.setTicketLink.mutate({
      accountId: link.accountId,
      threadId: link.threadId,
      key: link.key,
      title: t.title,
      state: t.category,
      column: t.column,
      assignee: t.assignee,
    });
    wrote = true;
  }
  if (wrote) changed();
}
