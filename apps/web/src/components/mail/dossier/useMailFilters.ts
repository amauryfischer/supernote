import { useCallback, useMemo, useRef, useState } from "react";
import { isWaitingFirst, setWaitingFirst } from "@/lib/mail-layout";
import type { ThreadListItem } from "@/lib/gmail";
import type { OverlayRow } from "@/lib/mail-overlay";
import { subjectTallyStamp } from "@/lib/mail-tour";
import { waitOf } from "./MailWait";

export type MailFilter = "all" | "me" | "them" | "unread" | "star" | `l:${string}`;

export interface MailFilterLabel {
  id: string;
  name: string;
  count: number;
}

export interface MailFilterCounts {
  all: number;
  me: number;
  them: number;
  unread: number;
  star: number;
  today: number;
}

// Label nommé d'après une boîte (alias de réception) : ce n'est pas un rangement.
const EMAIL_LIKE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Date d'arrivée chez Gmail, à défaut celle de l'en-tête du dernier message. */
const orderOf = (it: ThreadListItem) => it.digest?.order || Date.parse(it.date) || 0;

const envelopes = new WeakMap<ThreadListItem, OverlayRow>();

/** Une ligne par conversation, dans l'ordre de Gmail : la plus récente d'abord. */
export function plainRows(items: readonly ThreadListItem[]): OverlayRow[] {
  return [...items]
    .sort((a, b) => orderOf(b) - orderOf(a))
    .map((item) => {
      let row = envelopes.get(item);
      if (!row) envelopes.set(item, (row = { kind: "single", item }));
      return row;
    });
}

/** Lecture « en tête » : place et taille de la section « À toi de répondre » dans les lignes montrées. */
export interface WaitingLead {
  count: number;
  rest: number;
  open: boolean;
}

export function useMailFilters({ rows, inbox, openId, selfEmails, selfNoteIds, labelNames, ashedLabelId }: {
  rows: readonly OverlayRow[];
  /** Boîte de réception ; `null` quand la liste chargée est une autre boîte : les comptes restent ceux d'avant. */
  inbox: readonly ThreadListItem[] | null;
  openId: string | null;
  selfEmails: readonly string[];
  selfNoteIds?: ReadonlySet<string>;
  labelNames: ReadonlyMap<string, string>;
  ashedLabelId: string | null;
}) {
  const [filter, setFilterRaw] = useState<MailFilter>("all");
  // Lire un non-lu ou répondre à un « à toi » le ferait sortir du filtre sous les yeux : il reste jusqu'au prochain choix.
  const kept = useRef(new Set<string>());
  const setFilter = useCallback((next: MailFilter) => {
    kept.current = new Set();
    setFilterRaw(next);
  }, []);
  if (openId && filter !== "all") kept.current.add(openId);

  const tallies = subjectTallyStamp();
  const minute = Math.floor(Date.now() / 60_000);
  const matches = useCallback(
    (it: ThreadListItem, f: MailFilter) => {
      if (f === "all") return true;
      if (f === "unread") return it.labelIds.includes("UNREAD");
      if (f === "star") return it.labelIds.includes("STARRED");
      if (f === "me" || f === "them") return waitOf(it, selfEmails, selfNoteIds)?.side === f;
      return it.labelIds.includes(f.slice(2));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selfEmails, selfNoteIds, tallies],
  );

  const [waitingFirst, setFirst] = useState(isWaitingFirst);
  const [leadOpen, setLeadOpen] = useState(true);
  const shownRef = useRef<OverlayRow[]>([]);
  const { shown, lead } = useMemo(() => {
    let next = filter === "all" ? [...rows] : rows.filter((r) => r.kind === "single" && (matches(r.item, filter) || kept.current.has(r.item.id)));
    let lead: WaitingLead | null = null;
    if (waitingFirst && filter === "all") {
      const mine = next.filter((r) => r.kind === "single" && matches(r.item, "me"));
      const rest = next.filter((r) => !mine.includes(r));
      if (mine.length > 0) lead = { count: mine.length, rest: rest.length, open: leadOpen };
      next = leadOpen ? [...mine, ...rest] : rest;
    }
    const prev = shownRef.current;
    if (prev.length !== next.length || next.some((r, i) => r !== prev[i])) shownRef.current = next;
    return { shown: shownRef.current, lead };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, filter, matches, openId, waitingFirst, leadOpen]);

  const lastInbox = useRef<readonly ThreadListItem[]>([]);
  if (inbox) lastInbox.current = inbox;
  const counted = lastInbox.current;
  const { counts, labels } = useMemo(() => {
    const c: MailFilterCounts = { all: 0, me: 0, them: 0, unread: 0, star: 0, today: 0 };
    const byLabel = new Map<string, number>();
    const today = new Date().toDateString();
    for (const it of counted) {
      if (!it.labelIds.includes("INBOX")) continue;
      c.all++;
      const side = waitOf(it, selfEmails, selfNoteIds)?.side;
      if (side) c[side]++;
      if (it.labelIds.includes("UNREAD")) c.unread++;
      if (it.labelIds.includes("STARRED")) c.star++;
      if (new Date(it.date).toDateString() === today) c.today++;
      for (const id of it.labelIds) byLabel.set(id, (byLabel.get(id) ?? 0) + 1);
    }
    const labels = [...labelNames]
      .filter(([id, name]) => id !== ashedLabelId && !EMAIL_LIKE.test(name) && (byLabel.has(id) || filter === `l:${id}`))
      .map<MailFilterLabel>(([id, name]) => ({ id, name, count: byLabel.get(id) ?? 0 }))
      .sort((a, b) => a.name.localeCompare(b.name, "fr", { sensitivity: "base" }));
    return { counts: c, labels };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [counted, selfEmails, selfNoteIds, labelNames, ashedLabelId, filter, tallies, minute]);

  return {
    filter,
    setFilter,
    shown,
    counts,
    labels,
    lead,
    toggleLead: useCallback(() => setLeadOpen((o) => !o), []),
    waitingFirst,
    toggleWaitingFirst: () => {
      setWaitingFirst(!waitingFirst);
      setFirst(!waitingFirst);
    },
  };
}

export type MailFilters = ReturnType<typeof useMailFilters>;
