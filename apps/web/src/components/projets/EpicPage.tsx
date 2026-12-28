"use client";

import { useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { CaretDown, CaretRight, MagnifyingGlass, Plus } from "@phosphor-icons/react";
import { Button, EmptyState, Input } from "@supernote/ui";
import { FeedbackIcon } from "@/lib/action-feedback";
import { ticketsTitled, useQuickTicket } from "@/lib/numerisk/actions";
import { progressOf, type BoardTicket, type Column, type EpicDetail, type EpicItem, type Person, type Priority, type TicketItem } from "@/lib/numerisk/api";
import { useEpicMails } from "@/lib/numerisk/links";
import { useBoard, useEpic, usePeople } from "@/lib/numerisk/queries";
import { useNumerisk } from "@/lib/numerisk/session";
import { NO_FILTERS, poleOf, setPrefs } from "@/lib/numerisk/tableau";
import { matches } from "@/lib/numerisk/text";
import { formatDateFull } from "@/lib/dateFormat";
import { ConnectNotice, Freshness, errorText, isoDay } from "./bits";
import { CONTROL, OVER, OutLink, Segmented, projetsUrl } from "./chrome";
import { CategoryMark, Initials, PriorityTag, StatusTag } from "./epicCells";
import { EpicFacts } from "./EpicFacts";
import { Choose, DateField, FIELD, Labeled, PersonSelect, PrioritySelect } from "./fields";
import { Kanban } from "./Kanban";
import { MailLinks } from "./MailLinks";
import { Loading } from "./states";

const NO_STORY = "sans";
const number = (t: { key: string }) => Number(t.key.split("-").at(-1));

/** Ce que la fiche affiche, à partir de l'epic et de ce que le tableau sait déjà de ses tickets. */
function assemble(epic: EpicDetail, row: EpicItem | undefined) {
  const known = new Map(row?.tickets?.map((t) => [t.id, t]));
  const byId = new Map(epic.tickets.map((t) => [t.id, t]));
  const chain = (t: TicketItem) => {
    // Deux rattachements simultanés peuvent laisser un cycle en base.
    const up: TicketItem[] = [];
    for (let p = byId.get(t.parentId); p && !up.includes(p); p = byId.get(p.parentId)) up.push(p);
    return up;
  };
  const cards = epic.tickets.map((t): TicketItem => {
    const parent = byId.get(t.parentId);
    const seen = known.get(t.id);
    return {
      ...t,
      epicTitle: "",
      poleName: epic.pole,
      // Dans le bandeau de sa story, une carte n'a pas à la rappeler.
      parent: parent && !parent.story ? { key: parent.key, title: parent.title, story: false } : null,
      progress: progressOf(epic.tickets.filter((x) => x.parentId === t.id)),
      visibility: seen?.visibility ?? "",
      blockedBy: (seen?.blockers ?? []).map(() => ""),
    };
  });
  const byCard = new Map(cards.map((c) => [c.id, c]));
  const stories = cards.filter((c) => c.story).sort((a, b) => number(a) - number(b));
  const tickets = cards.filter((c) => !c.story);
  const laneOf = new Map(tickets.map((t) => [t.id, chain(byId.get(t.id)!).find((p) => p.story)?.id ?? ""]));
  const lanes = [...stories, null].map((story) => {
    const own = tickets.filter((t) => laneOf.get(t.id) === (story?.id ?? ""));
    return { story, tickets: own, progress: story && progressOf(own) };
  });
  const item: EpicItem = {
    ...epic,
    // Le tableau suit déjà les modifications d'ici ; la fiche les rattrape à sa relecture.
    ...(row && { lastActivity: row.lastActivity, visibility: row.visibility ?? epic.visibility, associated: row.associated ?? epic.associated, urgency: epic.urgency ?? row.urgency, startDate: epic.startDate ?? row.startDate, driveUrl: epic.driveUrl ?? row.driveUrl }),
    tickets: row?.tickets ? epic.tickets.map((t): BoardTicket => ({ id: t.id, key: t.key, title: t.title, story: t.story, parentId: t.parentId, category: t.category, dueDate: t.dueDate, assigneeId: "", visibility: "", blockers: known.get(t.id)?.blockers ?? [] })) : undefined,
  };
  return { cards, stories, tickets, lanes, item, ancestorsOf: (t: TicketItem) => chain(byId.get(t.id)!).map((p) => byCard.get(p.id)!) };
}
type Page = ReturnType<typeof assemble>;

function search(page: Page, q: string) {
  if (!q) return page;
  const hit = (c: TicketItem) => matches(`${c.key} ${c.title} ${c.assignee}`, q);
  // Une story trouvée garde tous ses tickets.
  const lanes = page.lanes
    .map((l) => (l.story && hit(l.story) ? l : { ...l, tickets: l.tickets.filter(hit) }))
    .filter((l) => l.tickets.length > 0 || (l.story && hit(l.story)));
  const tickets = lanes.flatMap((l) => l.tickets);
  const listed = new Set([...tickets, ...page.stories.filter(hit)].flatMap((c) => [c.id, ...page.ancestorsOf(c).map((a) => a.id)]));
  return { ...page, cards: page.cards.filter((c) => listed.has(c.id)), tickets, lanes };
}

export function EpicPage({ epicKey, isMobile, left, hrefOf }: { epicKey: string; isMobile: boolean; left?: ReactNode; hrefOf: (key: string) => string }) {
  const query = useEpic(epicKey);
  if (query.data) return <Content key={epicKey} epic={query.data} query={query} isMobile={isMobile} left={left} hrefOf={hrefOf} />;
  if (query.error) return <EmptyState title="Epic indisponible" description={errorText(query.error)} action={{ label: "Réessayer", onClick: () => void query.refetch() }} />;
  if (query.isFetching) return <Loading />;
  return (
    <div className="flex flex-col gap-3 p-4">
      <ConnectNotice />
      <EmptyState title={epicKey} description="Connecte-toi à Numérisk pour lire cet epic : il n'a pas encore été ouvert sur cet appareil." />
    </div>
  );
}

function Content({ epic, query, isMobile, left, hrefOf }: { epic: EpicDetail; query: ReturnType<typeof useEpic>; isMobile: boolean; left?: ReactNode; hrefOf: (key: string) => string }) {
  const board = useBoard().data;
  const everyone = usePeople().data ?? board?.people ?? [];
  const mails = useEpicMails(epic.key);
  const row = board?.epics.find((e) => e.key === epic.key);
  const page = useMemo(() => assemble(epic, row), [epic, row]);
  const [text, setText] = useState("");
  const q = text.trim();
  const shown = useMemo(() => search(page, q), [page, q]);
  const [layout, setLayout] = useState<"kanban" | "liste">("kanban");
  const [target, setTarget] = useState({ story: false, storyId: "" });
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const form = useRef<HTMLFormElement>(null);
  const today = isoDay(new Date());
  const pole = poleOf(page.item);
  const isService = pole === "PRE";
  const { stories, tickets } = page;
  const theme = epic.theme?.name ?? row?.theme?.name;
  const out = `/epics/${epic.key}`;
  const done = tickets.filter((t) => t.category === "TERMINE").length;
  const href = (t: TicketItem) => hrefOf(t.key);
  const crumb = "hover:text-[var(--projets-lien)] hover:underline max-md:inline-flex max-md:min-h-8 max-md:items-center";
  const kanban = (own: readonly TicketItem[], aligned: boolean) => <Kanban tickets={own} columns={epic.columns ?? []} people={everyone} hrefOf={href} aligned={aligned} />;
  return (
    <div className="flex min-h-full flex-col" style={{ background: "var(--surface-1)" }}>
      <header className="flex flex-wrap items-end gap-x-4 gap-y-3 border-b px-4 pb-3 pt-4 md:px-6" style={{ borderColor: "var(--border)", background: "var(--surface-0)" }}>
        <div className="flex min-w-0 flex-1 basis-72 flex-col gap-1">
          <nav aria-label="Fil d'Ariane" className="flex flex-wrap items-center gap-x-2 text-[13px]" style={{ color: "var(--text-muted)" }}>
            <Link to={projetsUrl("tableau")} className={crumb}>Projets</Link>
            <span aria-hidden>/</span>
            {board?.full && !isService ? (
              <Link to={projetsUrl("tableau")} className={crumb} onClick={() => setPrefs({ ...NO_FILTERS, poles: [pole] })}>{epic.pole}</Link>
            ) : (
              <span>{epic.pole}</span>
            )}
            {theme && <><span aria-hidden>/</span><span>{theme}</span></>}
            <span aria-hidden>/</span>
            <span aria-current="page">{epic.key}</span>
          </nav>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="min-w-0 text-[22px] font-semibold leading-tight [overflow-wrap:anywhere]">{epic.title}</h1>
            <StatusTag status={epic.status} />
            <Freshness query={query} />
            {left}
          </div>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2 max-md:-mx-4 max-md:flex-nowrap max-md:overflow-x-auto max-md:px-4 max-md:[scrollbar-width:none]">
          <Segmented label="Affichage" options={[{ id: "kanban", label: "Kanban" }, { id: "liste", label: "Liste" }]} value={layout} onChange={setLayout} />
          {!isService && (
            <>
              <OutLink path={out} className={CONTROL}>Workflow · Pôle</OutLink>
              {page.cards.length > 0 && <OutLink path={out} className={`${CONTROL} border-[var(--border-strong)]! text-[var(--text-primary)]!`}>Transférer les tickets</OutLink>}
              <OutLink path={out} className={`${CONTROL} border-[var(--border-strong)]! text-[var(--text-primary)]!`}>Modifier</OutLink>
            </>
          )}
        </div>
      </header>
      <div className="flex flex-1 flex-col lg:flex-row">
        <div className="flex min-w-0 flex-1 flex-col gap-3 px-4 py-5 md:px-6">
          <ConnectNotice />
          <NewTicketForm ref={form} epic={epic} people={everyone} stories={isService ? undefined : stories} target={target} onTarget={setTarget} onAdded={() => setText("")} />
          <MailLinks mails={mails} showTicket />
          {!page.cards.length ? (
            <p className="text-sm" style={{ color: "var(--text-muted)" }}>Aucun ticket.</p>
          ) : (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px]" style={{ color: "var(--text-secondary)" }}>
              <Input
                type="search"
                aria-label="Rechercher dans l'epic"
                placeholder="Rechercher un ticket, un responsable…"
                value={text}
                startContent={<MagnifyingGlass size={14} aria-hidden />}
                wrapperClassName="w-80 max-w-full"
                className={`${FIELD} pl-8`}
                onChange={(e) => setText(e.target.value)}
              />
              {q ? (
                <span role="status">{shown.tickets.length} sur {tickets.length} tickets</span>
              ) : (
                stories.length > 0 && <span>{stories.length} stor{stories.length > 1 ? "ies" : "y"} · {done} / {tickets.length} tickets terminés</span>
              )}
            </div>
          )}
          {!page.cards.length ? null : q && !shown.cards.length ? (
            <p className="text-sm" style={{ color: "var(--text-muted)" }}>Aucun ticket ne correspond à cette recherche.</p>
          ) : layout === "liste" ? (
            <TicketTable tickets={shown.cards} columns={epic.columns ?? []} hrefOf={href} isMobile={isMobile} />
          ) : !stories.length ? (
            kanban(shown.tickets, false)
          ) : (
            <div className="flex flex-col gap-4">
              {shown.lanes.map(({ story, tickets: own, progress }) => {
                if (!story && !own.length) return null;
                const id = story?.id ?? NO_STORY;
                const open = Boolean(q) || !closed.has(id);
                return (
                  <StoryLane
                    key={id}
                    story={story}
                    columns={epic.columns ?? []}
                    progress={progress}
                    open={open}
                    href={story ? href(story) : ""}
                    onToggle={() => {
                      if (q) return;
                      const next = new Set(closed);
                      if (!next.delete(id)) next.add(id);
                      setClosed(next);
                    }}
                    onAdd={() => {
                      setTarget({ story: false, storyId: story?.id ?? "" });
                      const title = form.current?.querySelector<HTMLInputElement>("[data-title]");
                      title?.focus();
                      title?.scrollIntoView({ block: "center" });
                    }}
                  >
                    {own.length ? kanban(own, true) : <p className="border px-3 py-3 text-[13px]" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}>Aucun ticket.</p>}
                  </StoryLane>
                );
              })}
            </div>
          )}
        </div>
        <EpicFacts epic={epic} item={page.item} people={everyone} me={board?.me ?? null} today={today} />
      </div>
    </div>
  );
}

function StoryLane({ story, columns, progress, open, href, onToggle, onAdd, children }: { story: TicketItem | null; columns: readonly Column[]; progress: { done: number; total: number } | null; open: boolean; href: string; onToggle: () => void; onAdd: () => void; children: ReactNode }) {
  const { status } = useNumerisk();
  const id = `story-${story?.id ?? NO_STORY}`;
  return (
    <section aria-label={story ? `Story ${story.key}` : "Sans story"} className="flex flex-col">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border border-b-0 px-2 py-1.5" style={{ borderColor: "var(--border)", background: "var(--surface-0)" }}>
        <Button variant="ghost" size="icon" aria-expanded={open} aria-controls={id} aria-label={open ? "Replier" : "Déplier"} className="h-8 min-h-8 w-8 min-w-8" onPress={onToggle}>
          {open ? <CaretDown size={16} weight="bold" aria-hidden /> : <CaretRight size={16} weight="bold" aria-hidden />}
        </Button>
        {story ? (
          <Link to={href} state={OVER} className="flex min-w-0 items-baseline gap-2 hover:underline max-md:min-h-8 max-md:flex-1">
            <span className="shrink-0 text-xs font-medium tabular-nums" style={{ color: "var(--text-secondary)" }}>{story.key}</span>
            <span className="truncate text-sm font-semibold max-md:whitespace-normal">{story.title}</span>
          </Link>
        ) : (
          <span className="text-sm font-semibold" style={{ color: "var(--text-secondary)" }}>Sans story</span>
        )}
        {story?.column && (
          <span className="flex items-center gap-1 text-xs" style={{ color: "var(--text-secondary)" }}>
            <CategoryMark category={story.category} column={story.columnId} workflow={columns} />
            {story.column}
          </span>
        )}
        <span className="ml-auto flex items-center gap-3">
          {progress && (
            <span className="flex items-center gap-2" title="Tickets terminés">
              <span aria-hidden className="h-1 w-24 overflow-hidden rounded" style={{ background: "var(--surface-3)" }}>
                <span className="block h-full" style={{ width: `${(100 * progress.done) / progress.total}%`, background: "var(--btn-primary-bg)" }} />
              </span>
              <span className="whitespace-nowrap text-xs tabular-nums" style={{ color: "var(--text-secondary)" }}>{progress.done} / {progress.total}</span>
            </span>
          )}
          {story?.assignee && <span title={story.assignee}><Initials name={story.assignee} /><span className="sr-only">{story.assignee}</span></span>}
          {status === "connected" && (
            <Button variant="ghost" className="h-8 min-h-8 gap-2 px-3 text-[13px] font-normal" aria-label={story ? `Ajouter un ticket à ${story.key}` : "Ajouter un ticket sans story"} onPress={onAdd}>
              <Plus size={14} aria-hidden />
              Ticket
            </Button>
          )}
        </span>
      </header>
      <div id={id} hidden={!open}>{children}</div>
    </section>
  );
}

/** Téléphone : titre et « Ajouter » seuls en première ligne, les autres champs une fois le titre commencé. */
export const PHONE_TITLE = "max-md:min-w-0 max-md:grow max-md:basis-[calc(100%-6.5rem)]";
export const phoneField = (title: string, wide = false) => `max-md:order-1 max-md:min-w-0 max-md:grow ${wide ? "max-md:basis-full" : "max-md:basis-40"} ${title ? "" : "max-md:hidden"}`;

export function AddButton({ quick, isDisabled }: { quick: ReturnType<typeof useQuickTicket>; isDisabled?: boolean }) {
  const { status } = useNumerisk();
  return (
    <Button type="submit" variant="primary" isDisabled={isDisabled || quick.isPending || quick.title.trim().length < 2 || status !== "connected"} className="h-8 min-h-8 px-3 text-[13px] max-md:h-11 max-md:min-h-11">
      {quick.state !== "idle" && <FeedbackIcon state={quick.state} error={quick.error} size={14} idle={null} />}
      Ajouter
    </Button>
  );
}

function NewTicketForm({
  ref,
  epic,
  people,
  stories,
  target,
  onTarget,
  onAdded,
}: {
  ref: React.Ref<HTMLFormElement>;
  epic: EpicDetail;
  people: readonly Person[];
  /** Absent : une prestation n'a pas de story. */
  stories?: readonly TicketItem[];
  target: { story: boolean; storyId: string };
  onTarget: (t: { story: boolean; storyId: string }) => void;
  onAdded: () => void;
}) {
  const quick = useQuickTicket(`rapide.${epic.key}`);
  const [assigneeId, setAssignee] = useState("");
  const [dueDate, setDue] = useState("");
  const [priority, setPriority] = useState<Priority>("NORMALE");
  const { title } = quick;
  const label = target.story ? "Story" : "Ticket";
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const input = { epicId: epic.id, kind: target.story ? ("STORY" as const) : undefined, parentId: target.story ? "" : target.storyId, assigneeId, dueDate, priority };
    if (await quick.create(input, epic.key, (t) => ticketsTitled(epic.key, t))) onAdded();
  };
  return (
    <form ref={ref} aria-label="Nouveau ticket" className="flex flex-wrap items-end gap-2" onSubmit={(e) => void submit(e)}>
      {stories && (
        <Labeled label="Type" className={`w-28 ${phoneField(title)}`}>
          <Choose label="Type" options={[{ id: "TICKET", label: "Ticket" }, { id: "STORY", label: "Story" }]} value={target.story ? "STORY" : "TICKET"} onChange={(k) => onTarget({ story: k === "STORY", storyId: "" })} />
        </Labeled>
      )}
      <Labeled label={label} className={`${stories ? "w-72" : "w-96"} max-w-full ${PHONE_TITLE}`}>
        <Input data-title aria-label={`Titre : ${label.toLowerCase()}`} placeholder={target.story ? "Nouvelle story…" : "Nouveau ticket…"} value={title} maxLength={300} autoComplete="off" className={FIELD} onChange={(e) => quick.change(e.target.value)} />
      </Labeled>
      {!target.story && stories && stories.length > 0 && (
        <Labeled label="Story" className={`w-48 ${phoneField(title)}`}>
          <Choose label="Story" options={[{ id: NO_STORY, label: "Sans story" }, ...stories.map((s) => ({ id: s.id, label: `${s.key} · ${s.title}` }))]} value={target.storyId || NO_STORY} onChange={(id) => onTarget({ story: false, storyId: id === NO_STORY ? "" : id })} />
        </Labeled>
      )}
      <Labeled label="Responsable" className={`w-44 ${phoneField(title)}`}>
        <PersonSelect label="Responsable" people={people} value={assigneeId} onChange={(id) => setAssignee(id ?? "")} />
      </Labeled>
      <Labeled label="Échéance" className={`w-36 ${phoneField(title)}`}>
        <DateField label="Échéance" value={dueDate} onChange={setDue} />
      </Labeled>
      {!target.story && (
        <Labeled label="Priorité" className={`w-28 ${phoneField(title)}`}>
          <PrioritySelect value={priority} onChange={setPriority} />
        </Labeled>
      )}
      <AddButton quick={quick} />
      {quick.error && <p role="alert" className="w-full text-xs max-md:order-2" style={{ color: "var(--color-danger)" }}>{quick.error}</p>}
    </form>
  );
}

/** Stories d'abord, chaque ticket sous le sien. */
function tree(tickets: readonly TicketItem[], columns: readonly Column[]) {
  const position = (t: TicketItem) => columns.findIndex((c) => c.id === t.columnId);
  const sorted = [...tickets].sort((a, b) => Number(b.story) - Number(a.story) || position(a) - position(b) || a.rank - b.rank || number(a) - number(b));
  const ids = new Set(sorted.map((t) => t.id));
  const out: { t: TicketItem; depth: number }[] = [];
  const seen = new Set<string>();
  const walk = (t: TicketItem, depth: number) => {
    if (seen.has(t.id)) return;
    seen.add(t.id);
    out.push({ t, depth });
    for (const c of sorted) if (c.parentId === t.id) walk(c, depth + 1);
  };
  for (const t of sorted) if (!ids.has(t.parentId)) walk(t, 0);
  for (const t of sorted) walk(t, 0);
  return out;
}

function TicketTable({ tickets, columns, hrefOf, isMobile }: { tickets: readonly TicketItem[]; columns: readonly Column[]; hrefOf: (t: TicketItem) => string; isMobile: boolean }) {
  const hasDue = tickets.some((t) => t.dueDate);
  const cell = isMobile ? "px-3 py-3" : "px-3 py-2";
  return (
    <div className="overflow-x-auto rounded-lg border" style={{ borderColor: "var(--border)", background: "var(--surface-0)" }}>
      <table className="w-full min-w-[640px] text-sm">
        <thead className="border-b text-left text-[12.5px] font-semibold" style={{ borderColor: "var(--border)", background: "var(--surface-1)", color: "var(--text-secondary)" }}>
          <tr>
            {["ID", "Titre", "Statut", "Priorité", ...(hasDue ? ["Échéance"] : []), "Responsable"].map((h) => <th key={h} scope="col" className="px-3 py-2">{h}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--border)]">
          {tree(tickets, columns).map(({ t, depth }) => (
            <tr key={t.id}>
              <td className={`whitespace-nowrap ${cell}`}>
                <Link to={hrefOf(t)} state={OVER} className="text-[12.5px] font-medium tabular-nums hover:underline" style={{ color: "var(--projets-lien)" }}>{t.key}</Link>
              </td>
              <td className={cell} style={{ paddingLeft: `${0.75 + depth * 1.25}rem` }}>
                <div className="flex items-baseline gap-1.5">
                  {depth > 0 && <span aria-hidden style={{ color: "var(--text-muted)" }}>↳</span>}
                  {t.story && <span className="shrink-0 text-xs font-semibold" style={{ color: "var(--projets-lien)" }}>Story</span>}
                  <Link to={hrefOf(t)} state={OVER} title={t.title} className={`line-clamp-2 min-w-0 [overflow-wrap:anywhere] hover:underline ${t.story ? "font-semibold" : ""}`}>{t.title}</Link>
                  {t.story && t.progress && <span title="Tickets terminés" className="shrink-0 text-xs tabular-nums" style={{ color: "var(--text-secondary)" }}>{t.progress.done} / {t.progress.total}</span>}
                </div>
              </td>
              <td className={`whitespace-nowrap ${cell}`}>
                {t.column && (
                  <span className="inline-flex h-6 items-center gap-1 rounded-[5px] px-1.5 text-xs" style={{ background: "var(--surface-2)" }}>
                    <CategoryMark category={t.category} column={t.columnId} workflow={columns} />
                    {t.column}
                  </span>
                )}
              </td>
              <td className={`whitespace-nowrap ${cell}`}><PriorityTag priority={t.priority} /></td>
              {hasDue && <td className={`whitespace-nowrap tabular-nums ${cell}`}>{t.dueDate && formatDateFull(t.dueDate, "DD/MM/YYYY")}</td>}
              <td className={`whitespace-nowrap ${cell}`}>
                {t.assignee ? <span className="flex items-center gap-1.5"><Initials name={t.assignee} />{t.assignee}</span> : <span style={{ color: "var(--text-muted)" }}>Non assigné</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
