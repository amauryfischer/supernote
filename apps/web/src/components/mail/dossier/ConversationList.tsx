"use client";

import { memo, useEffect, useMemo, useState, type ComponentProps } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Button, Checkbox, Tooltip } from "@supernote/ui";
import { CheckCircle, Clock, DotsThree, NotePencil, Paperclip, Snowflake, Sparkle, Star, User, UsersThree } from "@phosphor-icons/react";
import { useSettings } from "@/components/settings/SettingsContext";
import { ContactAvatar } from "@/components/contacts/ContactAvatar";
import { StateIcon } from "@/components/projets/bits";
import { useIsMobile } from "@/hooks/useIsMobile";
import type { EmailAddress, GmailLabelColor, ThreadListItem } from "@/lib/gmail";
import { displaySubject } from "@/lib/mail-annotations";
import { avatarColor } from "@/lib/mail-avatar";
import { isSelfAddress } from "@/lib/mail-awaiting";
import { formatMailDate } from "@/lib/mail-date";
import type { OverlayRow } from "@/lib/mail-overlay";
import { isUnsureTally, shortName, subjectTally, subjectTallyStamp } from "@/lib/mail-tour";
import { useThreadLinks, type TicketLink } from "@/lib/numerisk/links";
import { labelHueCss } from "../LabelMarker";
import { MailRowContextMenu, senderLogoUrl, useRelay, type MailOverlayList } from "../MailOverlayList";
import { SwipeableRow } from "../SwipeableRow";
import { isSelfNote, WaitMark, waitOf, waitRow, WaitSection } from "./MailWait";
import type { WaitingLead } from "./useMailFilters";

type SharedProps = Pick<
  ComponentProps<typeof MailOverlayList>,
  | "onPick" | "onToggleStar" | "labelColors" | "selectedIndex" | "selectedThreadIds" | "onToggleRowSelection" | "onConvertRowToTodo"
  | "onTriageRow" | "canTriage" | "onSnoozeRow" | "onTaskRow" | "onRemindRow" | "onMarkRowRead" | "onApplyLabel" | "userLabels"
  | "scrollElementRef" | "onSwipeRow" | "onLongPressRow" | "summaries" | "annotations" | "selfNoteIds" | "onRestoreRow" | "coolStages"
  | "ashedLabelId" | "menuRequest" | "activeKey" | "rows"
> & { selfEmails: readonly string[]; lead: WaitingLead | null; onToggleLead: () => void };

type Single = Extract<OverlayRow, { kind: "single" }>;

interface RowShared extends Pick<SharedProps, "labelColors" | "canTriage" | "userLabels" | "summaries" | "annotations" | "selfNoteIds" | "coolStages" | "ashedLabelId" | "selfEmails"> {
  onPick: (row: OverlayRow) => void;
  onToggleSelection?: (row: OverlayRow) => void;
  onTriage?: (row: OverlayRow, action: "archive") => void;
  onSnooze?: (row: OverlayRow) => void;
  onSwipe?: SharedProps["onSwipeRow"];
  onLongPress?: (row: OverlayRow) => void;
  onMenu: (row: OverlayRow, x: number, y: number) => void;
  selecting: boolean;
  isMobile: boolean;
  tickets: ReadonlyMap<string, readonly TicketLink[]>;
  tallyStamp: string;
  minute: number;
}

const ROW_HEIGHT = 50;
const ROW_HEIGHT_MOBILE = 62;
const SECTION_HEIGHT = 34;
const SECTION_HEIGHT_MOBILE = 40;
const LABELS_MAX = 1;
const EMAIL_LIKE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Prénoms comme dans Gmail ; au-delà de trois, le premier et les deux derniers. */
export function senderNames(item: ThreadListItem, selfEmails: readonly string[]): Array<{ text: string; fresh: boolean }> {
  const unread = item.labelIds.includes("UNREAD");
  const people: Array<EmailAddress & { fresh?: boolean }> = item.digest?.people ?? [{ ...item.from, fresh: true }];
  const name = (p: EmailAddress) =>
    isSelfAddress(p.email, selfEmails) ? "moi" : people.length === 1 ? p.name || p.email : shortName(p);
  const all = people.map((p) => ({ text: name(p), fresh: unread && Boolean(p.fresh) })).filter((p, i, xs) => xs.findIndex((x) => x.text === p.text) === i);
  // Le condensé peut ne pas dire quel message est non lu (refait depuis les corps) : le dernier à avoir écrit.
  if (unread && !all.some((p) => p.fresh)) (all.find((p) => p.text === name(item.from)) ?? all.at(-1)!).fresh = true;
  return all.length > 3 ? [all[0]!, { text: "…", fresh: false }, ...all.slice(-2)] : all;
}

/** Le visage d'une ligne : le dernier à avoir écrit, hors moi. */
const partnerOf = (item: ThreadListItem, selfEmails: readonly string[]): EmailAddress =>
  isSelfAddress(item.from.email, selfEmails)
    ? ([...(item.digest?.people ?? [])].reverse().find((p) => !isSelfAddress(p.email, selfEmails)) ?? item.from)
    : item.from;

export function PersonFace({ address, self, size }: { address: EmailAddress; self: boolean; size: number }) {
  if (self) {
    return (
      <span
        aria-hidden
        className="flex shrink-0 items-center justify-center rounded-full"
        style={{ width: size, height: size, background: "var(--surface-3)", color: "var(--text-secondary)" }}
      >
        <User size={size * 0.55} style={{ width: size * 0.55, height: size * 0.55 }} />
      </span>
    );
  }
  return (
    <ContactAvatar
      name={address.name || address.email}
      photoUrl={senderLogoUrl(address.email)}
      colors={avatarColor(address.email || address.name)}
      size={size}
      minImageSize={32}
      className="shrink-0"
    />
  );
}

/** Étiquette teintée d'un label, dans la liste et en tête de conversation. */
export function labelTagStyle(name: string, color: GmailLabelColor | undefined) {
  const tint = labelHueCss(name, color);
  return {
    backgroundColor: `color-mix(in oklab, ${tint} 16%, transparent)`,
    color: `color-mix(in oklab, ${tint} 45%, var(--text-primary))`,
  };
}

export const labelText = (name: string) => name.replace(/^(Supernote|Sujet)\//, "");

const Row = memo(function Row({ row, idx, active, cursored, checked, shared }: {
  row: Single;
  idx: number;
  active: boolean;
  cursored: boolean;
  checked: boolean;
  shared: RowShared;
}) {
  const { item } = row;
  const { selfEmails, isMobile, annotations, summaries, userLabels, labelColors, canTriage } = shared;
  const [hot, setHot] = useState(false);
  const unread = item.labelIds.includes("UNREAD");
  const ashed = Boolean(shared.ashedLabelId && item.labelIds.includes(shared.ashedLabelId));
  const cool = shared.coolStages?.get(item.id);
  const selfNote = isSelfNote(item, selfEmails, shared.selfNoteIds);
  // En cendres, on l'a laissé mourir : plus d'attente.
  const wait = ashed ? null : waitOf(item, selfEmails, shared.selfNoteIds);
  const tally = subjectTally(item.id);
  const annotation = annotations?.get(item.id);
  const note = annotation?.note || undefined;
  const aiSummary = note ? undefined : summaries?.get(item.id);
  const preview = note ?? aiSummary ?? item.snippet;
  const subject = displaySubject(item.subject, item.snippet, annotation) || "(sans objet)";
  const labels = item.labelIds.flatMap((id) => {
    const name = userLabels?.get(id);
    return name === undefined || id === shared.ashedLabelId || EMAIL_LIKE.test(name) ? [] : [{ id, name }];
  });
  const tickets = shared.tickets.get(item.id) ?? [];
  const ticket = tickets.find((t) => t.category !== "TERMINE") ?? tickets[0];
  const names = senderNames(item, selfEmails);
  const can = (action: "archive" | "snooze" | "delete") => canTriage?.(action, item.labelIds) ?? true;
  const showBox = Boolean(shared.onToggleSelection) && (shared.selecting || checked);
  const icon = { width: 13, height: 13 };
  const { bar, background } = waitRow(wait, hot);

  const body = (
    <div
      className="sn-motion-colors group/row relative flex items-stretch border-b"
      style={{
        height: isMobile ? ROW_HEIGHT_MOBILE : ROW_HEIGHT,
        borderColor: "var(--border-subtle)",
        background: active || checked ? "var(--nav-active-bg)" : background ?? (cursored || hot ? "var(--nav-hover-bg)" : undefined),
        ...(cursored && !active ? { outline: "1.5px solid var(--text-secondary)", outlineOffset: "-1.5px" } : {}),
      }}
      onPointerEnter={(e) => e.pointerType === "mouse" && setHot(true)}
      onPointerLeave={() => setHot(false)}
      onFocus={(e) => !isMobile && e.target.matches(":focus-visible") && setHot(true)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setHot(false)}
      onContextMenu={(e) => {
        e.preventDefault();
        shared.onMenu(row, e.clientX, e.clientY);
      }}
    >
      {bar && <span aria-hidden className="absolute inset-y-0 left-0" style={bar} />}
      {/* L'avatar et sa case vivent hors du Button : un contrôle dans un bouton serait invalide. */}
      <span className="group/av relative flex w-[38px] shrink-0 items-center justify-end max-md:w-[46px]">
        <span className={`flex transition-opacity ${shared.onToggleSelection ? "group-hover/av:opacity-0 group-focus-within/av:opacity-0" : ""} ${showBox ? "opacity-0" : ""}`}>
          <PersonFace address={partnerOf(item, selfEmails)} self={selfNote} size={isMobile ? 34 : 28} />
        </span>
        {shared.onToggleSelection && (
          <Checkbox
            isSelected={checked}
            onChange={() => shared.onToggleSelection!(row)}
            className={`sn-checkbox-outline absolute inset-y-0 right-0 flex w-7 items-center justify-center transition-opacity focus-within:opacity-100 group-hover/av:opacity-100 max-md:w-[34px] ${showBox ? "opacity-100" : "opacity-0"}`}
            aria-label={checked ? "Désélectionner cette ligne" : "Sélectionner cette ligne"}
          />
        )}
      </span>
      <Button
        data-mail-row-index={idx}
        variant="ghost"
        aria-selected={active || cursored}
        onPress={() => shared.onPick(row)}
        className="h-full min-h-0 min-w-0 flex-1 flex-col items-stretch justify-center gap-0 whitespace-nowrap rounded-none bg-transparent py-0 pl-2.5 pr-3 text-left font-normal hover:bg-transparent max-md:pr-3.5"
      >
        <span className="flex w-full min-w-0 flex-col" data-cool={ashed ? "ashed" : cool?.stage}>
          <span className="flex min-w-0 items-center gap-[7px] leading-[19px] max-md:leading-[22px]">
            <span className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden text-[13px] max-md:text-[15px]" style={{ color: "var(--text-primary)" }}>
              <span className="min-w-14 shrink truncate" title={item.digest?.people.map((p) => p.name || p.email).join(", ") || item.from.email}>
                {selfNote
                  ? "Note à moi"
                  : names.map((n, i) => (
                      <span key={i}>
                        {i > 0 && (names[i - 1]!.text === "…" || n.text === "…" ? " " : ", ")}
                        <span style={n.fresh ? { fontWeight: 680 } : undefined}>{n.text}</span>
                      </span>
                    ))}
              </span>
              {(item.digest?.count ?? 1) > 1 && (
                <span className="shrink-0 text-[11.5px] tabular-nums" style={{ color: "var(--text-muted)" }}>
                  {item.digest!.count}
                </span>
              )}
              {tally && (
                <span
                  className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium"
                  title={isUnsureTally(tally) ? "Réponses probablement arrivées dans d'autres fils : ouvre le fil pour les réunir" : `Sans réponse : ${tally}`}
                  style={{ color: "var(--text-secondary)" }}
                >
                  <UsersThree size={12} aria-hidden style={{ width: 12, height: 12 }} />
                  {tally}
                </span>
              )}
              {labels.slice(0, LABELS_MAX).map((l) => (
                <span
                  key={l.id}
                  title={l.name}
                  className="min-w-0 max-w-[9rem] shrink truncate rounded-[4px] px-[5px] text-[11px] font-medium leading-[17px]"
                  style={labelTagStyle(l.name, labelColors?.get(l.id))}
                >
                  {labelText(l.name)}
                </span>
              ))}
              {labels.length > LABELS_MAX && (
                <span className="shrink-0 text-[11px]" title={labels.slice(LABELS_MAX).map((l) => l.name).join(", ")} style={{ color: "var(--text-muted)" }}>
                  +{labels.length - LABELS_MAX}
                </span>
              )}
            </span>
            <WaitMark wait={wait} />
            {cool?.stage === "cold" && !ashed && (
              <Snowflake size={11} weight="bold" className="sn-frost" style={{ width: 11, height: 11 }} aria-label={cool.days > 0 ? `Froid depuis ${cool.days} j` : "Froid"} />
            )}
            <span
              className={`w-[50px] shrink-0 text-right font-mono text-[11.5px] tabular-nums max-md:text-[12px] ${unread ? "font-semibold" : ""}`}
              style={{ color: unread ? "var(--text-primary)" : "var(--text-secondary)" }}
            >
              {formatMailDate(item.date)}
            </span>
          </span>
          <span className="flex min-w-0 items-center gap-[7px] text-[13px] leading-[19px] max-md:text-[13.5px] max-md:leading-[22px]">
            <span
              className="min-w-0 flex-1 truncate"
              title={annotation?.title ? `Objet réel : ${item.subject || "(sans objet)"}` : aiSummary ? `Résumé par l'IA locale : ${aiSummary}` : note ? `Ta note : ${note}` : undefined}
            >
              <span style={{ color: "var(--text-primary)", fontWeight: unread ? 680 : 450 }}>{subject}</span>
              {preview && (
                <span style={{ color: note ? "var(--text-secondary)" : "var(--text-muted)" }}>
                  {" – "}
                  {note && <NotePencil size={12} aria-label="Ta note" className="mr-1 inline-block align-[-2px]" style={{ width: 12, height: 12 }} />}
                  {aiSummary && <Sparkle size={10} weight="fill" aria-label="Résumé IA" className="mr-1 inline-block align-[-1px]" style={{ width: 10, height: 10 }} />}
                  {preview}
                </span>
              )}
            </span>
            {item.digest?.file && <Paperclip size={13} aria-label="Pièce jointe" className="shrink-0" style={{ ...icon, color: "var(--text-secondary)" }} />}
            {item.labelIds.includes("STARRED") && <Star size={13} weight="fill" aria-label="Étoilé" className="shrink-0" style={{ ...icon, color: "var(--sn-ember)" }} />}
            {ticket && (
              <span
                className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px]"
                style={{ color: "var(--text-secondary)" }}
                title={tickets.map((l) => `${l.key} · ${l.title}${l.column ? ` (${l.column})` : ""}`).join("\n")}
              >
                <StateIcon category={ticket.category} size={12} />
                {ticket.key}
                {tickets.length > 1 && <span style={{ color: "var(--text-muted)" }}>+{tickets.length - 1}</span>}
              </span>
            )}
          </span>
        </span>
        {(unread || wait?.side === "me" || ashed) && (
          <span className="sr-only">{[unread && "Non lu", wait?.side === "me" && "À toi de répondre", ashed && "En cendres"].filter(Boolean).join(", ")}</span>
        )}
      </Button>
      {hot && !isMobile && (
        <span
          className="absolute inset-y-0 right-0 z-[1] flex items-center pl-3.5 pr-1.5"
          style={{
            ["--row" as string]: (!active && background) || `color-mix(in oklab, var(--surface-0), var(--text-primary) ${active ? 9 : 5}%)`,
            background: "linear-gradient(90deg, transparent, var(--row) 14px)",
          }}
        >
          {shared.onSnooze && can("snooze") && (
            <RowAction label="Reporter (h)" onPress={() => shared.onSnooze!(row)}>
              <Clock size={16} />
            </RowAction>
          )}
          {shared.onTriage && can("archive") && (
            <RowAction label="Fait (e)" onPress={() => shared.onTriage!(row, "archive")}>
              <CheckCircle size={16} />
            </RowAction>
          )}
          <Tooltip content="Toutes les actions">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Toutes les actions"
              onPress={(e) => {
                const r = e.target.getBoundingClientRect();
                shared.onMenu(row, r.left, r.bottom);
              }}
            >
              <DotsThree size={16} />
            </Button>
          </Tooltip>
        </span>
      )}
    </div>
  );

  if (!shared.onSwipe) return body;
  return (
    <SwipeableRow
      onSwipe={(action) => shared.onSwipe!(row, action)}
      allowArchive={can("archive")}
      allowDelete={can("delete")}
      className="relative overflow-hidden"
      {...(shared.onLongPress ? { onLongPress: () => shared.onLongPress!(row) } : {})}
    >
      {body}
    </SwipeableRow>
  );
}, (a, b) => {
  for (const k of ["row", "idx", "active", "cursored", "checked"] as const) if (a[k] !== b[k]) return false;
  return (Object.keys(b.shared) as (keyof RowShared)[]).every((k) => a.shared[k] === b.shared[k]);
});

function RowAction({ label, onPress, children }: { label: string; onPress: () => void; children: React.ReactNode }) {
  return (
    <Tooltip content={label}>
      <Button variant="ghost" size="icon" aria-label={label} onPress={onPress}>
        {children}
      </Button>
    </Tooltip>
  );
}

/** Une ligne par conversation, dans l'ordre de Gmail. Hauteur fixe : seules les lignes visibles sont montées. */
export function ConversationList({
  rows, activeKey, selectedIndex, selectedThreadIds, scrollElementRef, menuRequest = 0, onPick, onToggleRowSelection, onTriageRow,
  onSnoozeRow, onSwipeRow, onLongPressRow, onToggleStar, onConvertRowToTodo, onTaskRow, onRemindRow, onMarkRowRead, onApplyLabel, onRestoreRow, lead,
  onToggleLead, ...rest
}: SharedProps) {
  const isMobile = useIsMobile();
  const height = isMobile ? ROW_HEIGHT_MOBILE : ROW_HEIGHT;
  // Rangs montrés : un en-tête de section vaut « me » ou « rest », une ligne vaut son index dans `rows`.
  const entries = useMemo<Array<number | "me" | "rest">>(() => {
    const all = rows.map((_, i) => i);
    if (!lead) return all;
    const cut = lead.open ? lead.count : 0;
    return ["me", ...all.slice(0, cut), "rest", ...all.slice(cut)];
  }, [rows, lead]);
  const [menu, setMenu] = useState<{ row: OverlayRow; x: number; y: number } | null>(null);
  // Au premier rendu, le conteneur du parent n'est pas encore attaché.
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  useEffect(() => setScroller(scrollElementRef?.current ?? null), [scrollElementRef]);
  const virtualizer = useVirtualizer({
    count: entries.length,
    getScrollElement: () => scroller,
    estimateSize: (i) => (typeof entries[i] === "number" ? height : isMobile ? SECTION_HEIGHT_MOBILE : SECTION_HEIGHT),
    overscan: 6,
    initialRect: { width: 372, height: typeof window === "undefined" ? 900 : window.innerHeight },
    getItemKey: (i) => {
      const at = entries[i];
      const r = typeof at === "number" ? rows[at] : undefined;
      return r?.kind === "single" ? r.item.id : (at ?? i);
    },
  });
  useEffect(() => virtualizer.measure(), [virtualizer, height, entries]);

  useEffect(() => {
    if (!scroller || selectedIndex == null || selectedIndex < 0) return;
    virtualizer.scrollToIndex(entries.indexOf(selectedIndex), { align: "auto" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIndex, scroller]);

  const openMenu = useRelay((row: OverlayRow, x: number, y: number) => setMenu({ row, x, y }))!;
  useEffect(() => {
    const row = rows[selectedIndex ?? -1];
    if (!menuRequest || !row) return;
    const r = document.querySelector(`[data-mail-row-index="${selectedIndex}"]`)?.getBoundingClientRect();
    if (r) setMenu({ row, x: r.left + 24, y: r.bottom });
    // Seul un nouvel appui compte, pas un déplacement du curseur.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menuRequest]);

  const shared: RowShared = {
    labelColors: rest.labelColors,
    canTriage: rest.canTriage,
    userLabels: rest.userLabels,
    summaries: rest.summaries,
    annotations: rest.annotations,
    selfNoteIds: rest.selfNoteIds,
    coolStages: rest.coolStages,
    ashedLabelId: rest.ashedLabelId,
    selfEmails: rest.selfEmails,
    onPick: useRelay(onPick)!,
    onToggleSelection: useRelay(onToggleRowSelection),
    onTriage: useRelay(onTriageRow),
    onSnooze: useRelay(onSnoozeRow),
    onSwipe: useRelay(onSwipeRow),
    onLongPress: useRelay(onLongPressRow),
    onMenu: openMenu,
    selecting: (selectedThreadIds?.size ?? 0) > 0,
    isMobile,
    tickets: useThreadLinks(useSettings().settings.gmail.connectedEmail),
    tallyStamp: subjectTallyStamp(),
    minute: Math.floor(Date.now() / 60_000),
  };

  const menuTally = menu?.row.kind === "single" ? subjectTally(menu.row.item.id) : null;
  return (
    <>
      <div role="listbox" aria-label="Boîte mail" className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((v) => {
          const at = entries[v.index];
          const row = typeof at === "number" ? rows[at] : undefined;
          const place = { transform: `translateY(${v.start}px)`, height: v.size };
          if (at === "me" || at === "rest") {
            return (
              <div key={v.key} className="absolute left-0 top-0 w-full" style={place}>
                <WaitSection side={at} count={at === "me" ? lead!.count : lead!.rest} open={lead!.open} onToggle={onToggleLead} />
              </div>
            );
          }
          if (typeof at !== "number" || row?.kind !== "single") return null;
          return (
            <div key={v.key} className="absolute left-0 top-0 w-full" style={place}>
              <Row
                row={row}
                idx={at}
                active={activeKey === `t:${row.item.id}`}
                cursored={selectedIndex === at}
                checked={selectedThreadIds?.has(row.item.id) ?? false}
                shared={shared}
              />
            </div>
          );
        })}
      </div>
      {menu && (
        <MailRowContextMenu
          x={menu.x}
          y={menu.y}
          row={menu.row}
          onClose={() => setMenu(null)}
          onPick={onPick}
          onToggleStar={onToggleStar}
          onConvert={onConvertRowToTodo}
          onTriage={onTriageRow}
          canTriage={rest.canTriage}
          onMarkRead={onMarkRowRead}
          onApplyLabel={onApplyLabel}
          onRestore={onRestoreRow}
          onTask={menu.row.kind === "single" && (rest.canTriage?.("todo", menu.row.item.labelIds) ?? true) ? onTaskRow : undefined}
          onRemind={onRemindRow && menuTally && !isUnsureTally(menuTally) ? { label: `Relancer ${menuTally}`, run: onRemindRow } : undefined}
          userLabels={rest.userLabels}
        />
      )}
    </>
  );
}
