"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "react-router-dom";
import { ArrowCounterClockwise, X } from "@phosphor-icons/react";
import { Button, Checkbox, DrawerBackdrop, DrawerContent, DrawerDialog, DrawerRoot, EmptyState, Input, Skeleton, Textarea } from "@supernote/ui";
import { formatDateFull } from "@/lib/dateFormat";
import { FeedbackIcon, useActionFeedback } from "@/lib/action-feedback";
import { ClashError, patchText, sendComment, ticketsTitled, useQuickTicket, useTicketMove, useTicketWrites } from "@/lib/numerisk/actions";
import { blockTicket, epicKeyOf, followTicket, patchTicket, unblockTicket, type LinkedItem, type Person, type TicketDetail } from "@/lib/numerisk/api";
import { loadText, saveText } from "@/lib/numerisk/draft";
import { useTicketMails } from "@/lib/numerisk/links";
import { refreshAfterWrite, useBoard, usePeople, useTicket, useTicketSearch } from "@/lib/numerisk/queries";
import { NumeriskError, useNumerisk } from "@/lib/numerisk/session";
import { MailConfirm } from "./MailConfirm";
import { MailLinks } from "./MailLinks";
import { PickField } from "./PickField";
import { BOX } from "./CheckMenu";
import { ConnectNotice, Freshness, errorText, isoDay } from "./bits";
import { OutLink } from "./chrome";
import { CATEGORY_NAMES, CategoryMark, Initials } from "./epicCells";
import { Choose, DateField, FollowSection, HEADING, Labeled, PersonSelect, PrioritySelect } from "./fields";

const RED = "var(--color-danger)";
const BLOCK = "flex flex-col gap-2 border-t pt-4";
const LINE = "flex min-h-9 items-center gap-2 border-b py-1 text-[13px] last:border-b-0 max-md:min-h-11";
const NONE = "aucun";
const border = { borderColor: "var(--border)" };
const crumb = "inline-flex items-center hover:text-[var(--projets-lien)] hover:underline max-md:min-h-8";
const TICKET_VISIBILITY = [
  { id: "PUBLIC", label: "Public" },
  { id: "EQUIPE", label: "Pôle" },
  { id: "PRIVE", label: "Moi uniquement" },
];

interface Nav {
  hrefOf: (ticketKey: string) => string;
  epicHref: (epicKey: string) => string;
}

/** Ticket par-dessus la page, à droite ; tout l'écran sur téléphone. */
export function TicketDrawer({ ticketKey, closeLabel, onClose, ...nav }: Nav & { ticketKey: string | null; closeLabel: string; onClose: () => void }) {
  // Le dernier ticket reste affiché pendant l'animation de fermeture, quand la clé est déjà partie.
  const [last, setLast] = useState(ticketKey);
  if (ticketKey && ticketKey !== last) setLast(ticketKey);
  const close = () => {
    // Le champ en cours s'enregistre en perdant la main.
    (document.activeElement as HTMLElement | null)?.blur();
    onClose();
  };
  return (
    <DrawerRoot isOpen={ticketKey !== null} onOpenChange={(open) => !open && close()}>
      <DrawerBackdrop isDismissable className="fixed inset-0 z-[var(--z-overlay)] bg-black/50">
        <DrawerContent placement="right" className="z-[var(--z-modal)]">
          <DrawerDialog aria-label={`Ticket ${last ?? ""}`} className="projets-root h-full w-full max-w-none! rounded-none border-0 bg-[var(--surface-0)] p-0 md:w-[444px] [box-shadow:var(--shadow-2xl)]">
            {last && <Body key={last} ticketKey={last} closeLabel={closeLabel} onClose={close} {...nav} />}
          </DrawerDialog>
        </DrawerContent>
      </DrawerBackdrop>
    </DrawerRoot>
  );
}

function Body({ ticketKey, closeLabel, onClose, ...nav }: Nav & { ticketKey: string; closeLabel: string; onClose: () => void }) {
  // D'un ticket à l'autre, fermer ramène toujours là d'où l'on est venu.
  const { state } = useLocation();
  const query = useTicket(ticketKey);
  const ticket = query.data;
  const missing = query.error instanceof NumeriskError && query.error.kind === "missing";
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // Après l'animation : ouvert par l'adresse, le tiroir laisserait Tab parcourir la page derrière.
    const timer = setTimeout(() => closeRef.current?.focus(), 50);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center gap-2 border-b px-4 py-3" style={border}>
        <nav aria-label="Fil du ticket" className="flex min-w-0 flex-1 flex-wrap items-center gap-1 text-xs" style={{ color: "var(--text-secondary)" }}>
          <Link to={nav.epicHref(epicKeyOf(ticketKey))} title={ticket?.epicTitle} className={crumb}>{epicKeyOf(ticketKey)}</Link>
          {ticket && ancestors(ticket).map((a) => (
            <span key={a.id} className="flex items-center gap-1">
              <span aria-hidden>›</span>
              <Link to={nav.hrefOf(a.key)} replace state={state} title={a.title} className={crumb}>{a.key}</Link>
            </span>
          ))}
          <span aria-hidden>›</span>
          <h2 className="text-[13px] font-medium" style={{ color: "var(--projets-lien)" }}>{ticket?.story ? `Story ${ticketKey}` : ticketKey}</h2>
        </nav>
        {ticket && <Freshness query={query} />}
        <Button ref={closeRef} variant="ghost" size="icon" aria-label={closeLabel} className="h-9 min-h-9 w-9 min-w-9 max-md:h-11 max-md:min-h-11 max-md:w-11 max-md:min-w-11" onPress={onClose}>
          <X size={16} aria-hidden />
        </Button>
      </header>
      {ticket ? (
        <Panel ticket={ticket} {...nav} />
      ) : query.error ? (
        <EmptyState
          title={missing ? `${ticketKey} est introuvable` : "Ticket indisponible"}
          description={missing ? "Il a été supprimé, déplacé vers un autre projet (sa clé change alors), ou il est masqué pour toi." : errorText(query.error)}
          action={{ label: "Réessayer", onClick: () => void query.refetch() }}
        />
      ) : query.isFetching ? (
        <div className="flex flex-col gap-3 p-4" aria-busy="true" aria-label="Chargement du ticket">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
      ) : (
        <div className="flex flex-col gap-3 p-4">
          <ConnectNotice />
          <EmptyState title={ticketKey} description="Connecte-toi à Numérisk pour lire ce ticket : il n'a pas encore été ouvert sur cet appareil." />
        </div>
      )}
    </div>
  );
}

function ancestors(ticket: TicketDetail) {
  const byId = new Map(ticket.siblings.map((s) => [s.id, s]));
  const chain: TicketDetail["siblings"] = [];
  // Deux rattachements simultanés peuvent laisser un cycle en base.
  for (let up = byId.get(ticket.parentId); up && !chain.includes(up); up = byId.get(up.parentId)) chain.unshift(up);
  return chain;
}

function parentChoices(ticket: TicketDetail) {
  const below = new Set([ticket.id]);
  for (let size = 0; size !== below.size; ) {
    size = below.size;
    for (const s of ticket.siblings) if (below.has(s.parentId)) below.add(s.id);
  }
  return ticket.siblings.filter((s) => !below.has(s.id)).sort((a, b) => Number(b.story) - Number(a.story));
}

/** Texte enregistré en quittant le champ ; refusé ou jamais parti, il reste ici et se retrouve en rouvrant la fiche. */
function useOwnText(ticket: TicketDetail, field: "title" | "description", run: ReturnType<typeof useTicketWrites>["run"]) {
  const slot = `${field}.${ticket.key}`;
  const server = ticket[field];
  const [draft, setDraft] = useState(() => loadText(slot) || null);
  const [restored] = useState(draft !== null);
  /** Texte de Numérisk sur lequel la saisie a commencé. */
  const base = useRef(draft === null ? server : loadText(`${slot}.base`));
  const sending = useRef(false);
  const dirty = draft !== null && draft !== server;
  if (!dirty) base.current = server;
  const change = (text: string) => {
    setDraft(text);
    saveText(slot, text === server ? "" : text);
    saveText(`${slot}.base`, text === server ? "" : base.current);
  };
  const forget = () => {
    saveText(slot, "");
    saveText(`${slot}.base`, "");
  };
  const save = async () => {
    if (!dirty || sending.current) return;
    const text = field === "title" ? draft.trim() : draft;
    sending.current = true;
    const ok = await run(() =>
      patchText(ticket.key, field, base.current, text).catch((err: unknown) => {
        // Prévenu une fois ; le réenregistrer remplace alors le texte du collègue.
        if (err instanceof ClashError) base.current = err.theirs;
        throw err;
      }),
    );
    sending.current = false;
    if (ok && loadText(slot) === draft) forget();
  };
  const reset = () => {
    setDraft(null);
    forget();
  };
  return { text: draft ?? server, restored: restored && dirty, change, save, reset };
}

function Panel({ ticket, hrefOf }: Nav & { ticket: TicketDetail }) {
  const { status } = useNumerisk();
  const canEdit = status === "connected";
  const me = useBoard().data?.me ?? null;
  const known = usePeople().data ?? [];
  // Epic restreint : ceux qui le voient, et le responsable actuel pour que son champ ne paraisse pas vide.
  const people = ticket.seers ? known.filter((p) => ticket.seers!.includes(p.id) || p.id === ticket.assigneeId) : known;
  const { run, error, busy } = useTicketWrites(ticket.key);
  const move = useTicketMove(ticket.key);
  const mails = useTicketMails(ticket.key);
  const title = useOwnText(ticket, "title", run);
  const description = useOwnText(ticket, "description", run);
  const isService = ticket.key.startsWith("PRE-");
  const off = !canEdit;
  const poleIds = ticket.poleIds;
  const setPole = (id: string, on: boolean) => {
    const next = on ? [...poleIds, id] : poleIds.filter((p) => p !== id);
    // Aucun pôle coché : Numérisk remet celui de l'epic.
    void run(() => patchTicket(ticket.id, { poleIds: next }), { poleIds: next.length ? next : ticket.epicPoles.slice(0, 1).map((p) => p.id) });
  };
  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
        <ConnectNotice compact />
        <div className="flex flex-col gap-1">
          <Input
            aria-label="Titre"
            value={title.text}
            maxLength={300}
            disabled={off}
            className="bg-[var(--surface-0)] px-3 py-1.5 text-[1.2rem] font-medium max-md:min-h-11"
            onChange={(e) => title.change(e.target.value)}
            onBlur={() => void title.save()}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur();
            }}
          />
          {title.restored && <Restored onReset={title.reset} />}
        </div>
        {error && <p role="alert" className="text-xs" style={{ color: RED }}>{error}</p>}
        <div className="grid grid-cols-2 gap-3">
          <Labeled label="Statut">
            <Choose
              label="Statut"
              options={ticket.columns.map((c) => ({ id: c.id, label: c.name, icon: <CategoryMark category={c.category} column={c.id} workflow={ticket.columns} /> }))}
              value={ticket.columnId}
              isDisabled={off || move.isPending}
              onChange={(id) => move.move(ticket.columns.find((c) => c.id === id)!)}
            />
          </Labeled>
          <Labeled label="Priorité">
            <PrioritySelect icons value={ticket.priority} isDisabled={off} onChange={(priority) => void run(() => patchTicket(ticket.id, { priority }), { priority })} />
          </Labeled>
          <MoveNote move={move} />
          <Labeled label="Responsable">
            <PersonSelect
              label="Responsable"
              people={people}
              value={ticket.assigneeId}
              isDisabled={off}
              onChange={(id) => void run(() => patchTicket(ticket.id, { assigneeId: id }), { assigneeId: id ?? "", assignee: people.find((p) => p.id === id)?.name ?? "" })}
            />
          </Labeled>
          {ticket.story && (
            <Labeled label="Début">
              <DateField label="Début" value={ticket.startDate} isDisabled={off} onChange={(iso) => void run(() => patchTicket(ticket.id, { startDate: iso || null }), { startDate: iso })} />
            </Labeled>
          )}
          <Labeled label="Échéance">
            <DateField label="Échéance" value={ticket.dueDate} isDisabled={off} onChange={(iso) => void run(() => patchTicket(ticket.id, { dueDate: iso || null }), { dueDate: iso })} />
          </Labeled>
          {!isService && (
            <Labeled label="Type">
              <Choose
                label="Type"
                // Une story reste directement sous l'epic.
                options={[{ id: "TICKET", label: "Ticket" }, { id: "STORY", label: "Story", off: Boolean(ticket.parentId) }]}
                value={ticket.story ? "STORY" : "TICKET"}
                isDisabled={off}
                onChange={(kind) => void run(() => patchTicket(ticket.id, { kind: kind as "TICKET" | "STORY" }), { story: kind === "STORY" })}
              />
            </Labeled>
          )}
          {!ticket.story && (
            <Labeled label={isService ? "Parent" : "Story ou parent"} className={isService ? "col-span-2" : ""}>
              <Choose
                label={isService ? "Parent" : "Story ou parent"}
                options={[{ id: NONE, label: "Aucun" }, ...parentChoices(ticket).map((s) => ({ id: s.id, label: `${s.story ? "Story · " : ""}${s.key} · ${s.title}` }))]}
                value={ticket.parentId || NONE}
                isDisabled={off}
                onChange={(id) => {
                  const parentId = id === NONE ? "" : id;
                  void run(() => patchTicket(ticket.id, { parentId: parentId || null }), { parentId });
                }}
              />
            </Labeled>
          )}
        </div>
        {(ticket.epicPoles.length > 1 || (!isService && ticket.visibility)) && (
          <div className="flex flex-col gap-3">
            {ticket.epicPoles.length > 1 && (
              <div role="group" aria-label="Pôles" className="flex flex-col gap-1.5">
                <span aria-hidden className="text-xs font-semibold" style={{ color: "var(--text-secondary)" }}>Pôles</span>
                <div className="flex flex-wrap gap-x-4">
                  {ticket.epicPoles.map((p) => (
                    <Checkbox key={p.id} isSelected={poleIds.includes(p.id)} isDisabled={off} onChange={(on) => setPole(p.id, on)} className={`min-h-8 min-w-0 text-[13px] max-md:min-h-11 ${BOX}`}>{p.code}</Checkbox>
                  ))}
                </div>
              </div>
            )}
            {!isService && ticket.visibility && (
              <div className="flex items-center justify-between gap-3">
                <span aria-hidden className="text-xs font-semibold" style={{ color: "var(--text-secondary)" }}>Visibilité</span>
                <div className="w-40">
                  <Choose label="Visibilité" options={TICKET_VISIBILITY} value={ticket.visibility} isDisabled={off || Boolean(ticket.parentId)} onChange={(visibility) => void run(() => patchTicket(ticket.id, { visibility }), { visibility })} />
                </div>
              </div>
            )}
          </div>
        )}
        <Labeled label="Description">
          <Textarea
            aria-label="Description"
            placeholder="Description…"
            rows={Math.min(14, Math.max(4, description.text.split("\n").reduce((n, l) => n + Math.ceil((l.length + 1) / 58), 1)))}
            value={description.text}
            disabled={off}
            className="bg-[var(--surface-0)] text-[13.5px] leading-relaxed max-md:text-base"
            onChange={(e) => description.change(e.target.value)}
            onBlur={() => void description.save()}
          />
          {description.restored && <Restored onReset={description.reset} />}
          <MailTo before={ticket.description} text={description.text} people={known} />
          <Addresses text={description.text} />
        </Labeled>
        <MailLinks mails={mails} />
        <FollowSection
          followers={ticket.followers}
          people={people}
          me={me}
          isDisabled={off || busy}
          onFollow={(p, on) => void run(() => followTicket(ticket.id, p.id, on), { followers: on ? [...ticket.followers, p] : ticket.followers.filter((f) => f.id !== p.id) })}
        />
        <Children ticket={ticket} hrefOf={hrefOf} canEdit={canEdit} />
        <Blockers ticket={ticket} hrefOf={hrefOf} canEdit={canEdit} run={run} />
        <Comments ticket={ticket} people={known} />
      </div>
      {ticket.canDelete && (
        <footer className="flex min-h-14 shrink-0 items-center justify-between border-t px-7 text-[13px]" style={border}>
          <OutLink path={`/epics/${ticket.epicKey}?ticket=${ticket.key}`} className="min-h-8 text-[var(--color-danger)] hover:underline">Supprimer</OutLink>
          {!isService && <OutLink path={`/epics/${ticket.epicKey}?ticket=${ticket.key}`} className="min-h-8 hover:underline">Transférer</OutLink>}
        </footer>
      )}
    </>
  );
}

const Restored = ({ onReset }: { onReset: () => void }) => (
  <p role="status" className="flex flex-wrap items-center gap-2 text-xs" style={{ color: "var(--text-secondary)" }}>
    Brouillon repris, pas encore enregistré.
    <Button variant="ghost" className="h-7 min-h-7 px-2 text-xs max-md:h-9 max-md:min-h-9" onPress={onReset}>Revenir au texte actuel</Button>
  </p>
);

/** Un champ de saisie ne rend pas les adresses cliquables. */
function Addresses({ text }: { text: string }) {
  const links = [...new Set(text.match(/https?:\/\/[^\s<>"]+[^\s<>".,;:!?)]/g))].slice(0, 6);
  if (!links.length) return null;
  return (
    <ul className="flex flex-col text-xs">
      {links.map((l) => <li key={l}><a href={l} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-center truncate underline underline-offset-2 max-md:min-h-8" style={{ color: "var(--projets-lien)" }}>{l}</a></li>)}
    </ul>
  );
}

function MoveNote({ move }: { move: ReturnType<typeof useTicketMove> }) {
  if (!move.asking && !move.error && !move.undoTo && !move.isPending) return null;
  return (
    <div className="col-span-2 flex flex-col gap-1">
      {move.asking && <MailConfirm {...move.asking} />}
      {move.error && <p role="alert" className="text-xs" style={{ color: RED }}>{move.error}</p>}
      {!move.asking && (move.undoTo || move.isPending) && (
        <span role="status" className="flex flex-wrap items-center gap-2 text-xs" style={{ color: "var(--text-secondary)" }}>
          <Button variant="outline" isDisabled={move.isPending} className="h-8 min-h-8 gap-1.5 px-2.5 text-[13px] font-normal max-md:h-10 max-md:min-h-10" onPress={move.undo}>
            <FeedbackIcon state={move.state} error={move.error} size={14} idle={<ArrowCounterClockwise size={14} aria-hidden />} />
            {move.isPending ? "Déplacement…" : `Remettre dans « ${move.undoTo} »`}
          </Button>
          {move.finished && "Le mail est parti : ce bouton ne le rattrape pas."}
        </span>
      )}
    </div>
  );
}

function Children({ ticket, hrefOf, canEdit }: { ticket: TicketDetail; hrefOf: Nav["hrefOf"]; canEdit: boolean }) {
  const { state } = useLocation();
  const id = useId();
  const quick = useQuickTicket(`sous.${ticket.key}`);
  const [adding, setAdding] = useState(Boolean(quick.title));
  const children = ticket.siblings.filter((s) => s.parentId === ticket.id);
  const done = children.filter((c) => c.category === "TERMINE").length;
  return (
    <section aria-labelledby={id} className={BLOCK} style={border}>
      <h3 id={id} className={HEADING}>
        {ticket.story ? "Tickets" : "Sous-tickets"}
        {children.length > 0 && (ticket.story ? ` · ${done} / ${children.length} terminés` : ` · ${children.length}`)}
      </h3>
      {children.length > 0 && (
        <ul className="flex flex-col">
          {children.map((c) => (
            <li key={c.id} className={LINE} style={border}>
              <CategoryMark category={c.category} />
              <span className="sr-only">{CATEGORY_NAMES[c.category]}</span>
              <span className="text-xs tabular-nums" style={{ color: "var(--text-secondary)" }}>{c.key}</span>
              <Link to={hrefOf(c.key)} replace state={state} className="min-w-0 flex-1 truncate font-medium hover:text-[var(--projets-lien)] hover:underline max-md:py-2">{c.title}</Link>
              {c.assignee && <span title={c.assignee}><Initials name={c.assignee} /></span>}
            </li>
          ))}
        </ul>
      )}
      {canEdit && !adding && (
        <Button variant="ghost" className="-ml-2 h-8 min-h-8 self-start px-2 text-[13px] font-medium text-[var(--projets-lien)] max-md:h-10 max-md:min-h-10" onPress={() => setAdding(true)}>
          {ticket.story ? "+ Ticket" : "+ Sous-ticket"}
        </Button>
      )}
      {canEdit && adding && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void quick.create({ epicId: ticket.epicId, parentId: ticket.id, priority: "NORMALE" }, ticket.epicKey, (t) => ticketsTitled(ticket.epicKey, t));
          }}
        >
          <Input
            autoFocus
            aria-label={ticket.story ? "Titre du ticket" : "Titre du sous-ticket"}
            placeholder="Titre, puis Entrée"
            value={quick.title}
            maxLength={300}
            readOnly={quick.isPending}
            errorMessage={quick.error}
            endContent={quick.state === "idle" ? undefined : <FeedbackIcon state={quick.state} error={quick.error} size={14} idle={null} />}
            className="h-8 bg-[var(--surface-0)] py-0 text-[13px] max-md:h-11 max-md:text-base"
            onChange={(e) => quick.change(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              // Ferme ce champ, pas le tiroir.
              e.stopPropagation();
              setAdding(false);
            }}
          />
        </form>
      )}
    </section>
  );
}

const SEARCH_MS = 350;

function Blockers({ ticket, hrefOf, canEdit, run }: { ticket: TicketDetail; hrefOf: Nav["hrefOf"]; canEdit: boolean; run: ReturnType<typeof useTicketWrites>["run"] }) {
  const { state } = useLocation();
  const id = useId();
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQ(typed), SEARCH_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  const found = useTicketSearch(q);
  const known = new Map([...ticket.siblings, ...(found.data ?? [])].map((t) => [t.key, t.title]));
  for (const key of [ticket.key, ...ticket.blockers.map((b) => b.key)]) known.delete(key);
  const today = isoDay(new Date());
  const row = (b: LinkedItem, action?: ReactNode) => {
    const done = b.category === "TERMINE";
    return (
      <li key={b.id} className={LINE} style={border}>
        <CategoryMark category={b.category} />
        <span className="sr-only">{CATEGORY_NAMES[b.category]}</span>
        <Link to={hrefOf(b.key)} replace state={state} className={`min-w-0 flex-1 truncate hover:text-[var(--projets-lien)] hover:underline max-md:py-2 ${done ? "line-through" : "font-medium"}`} style={done ? { color: "var(--text-muted)" } : undefined}>
          <span className="mr-1.5 text-xs tabular-nums" style={{ color: "var(--text-secondary)" }}>{b.key}</span>
          {b.title}
        </Link>
        {b.dueDate && <span className={`text-xs tabular-nums ${!done && b.dueDate < today ? "font-semibold" : ""}`} style={{ color: !done && b.dueDate < today ? RED : "var(--text-secondary)" }}>{formatDateFull(b.dueDate, "DD/MM/YYYY")}</span>}
        {action}
      </li>
    );
  };
  return (
    <section aria-labelledby={id} className={BLOCK} style={border}>
      <h3 id={id} className={HEADING}>Bloqué par{ticket.blockers.length > 0 && ` · ${ticket.blockers.length}`}</h3>
      {ticket.blockers.length > 0 && (
        <ul className="flex flex-col">
          {ticket.blockers.map((b) =>
            row(
              b,
              canEdit && (
                <Button variant="ghost" aria-label={`Retirer le bloquant ${b.key}`} className="h-7 min-h-7 px-1.5 text-xs text-[var(--projets-lien)] max-md:h-10 max-md:min-h-10" onPress={() => void run(() => unblockTicket(ticket.id, b.id), { blockers: ticket.blockers.filter((x) => x.id !== b.id) })}>
                  Retirer
                </Button>
              ),
            ),
          )}
        </ul>
      )}
      {canEdit && (
        <PickField
          floating
          label="Ajouter un bloquant"
          placeholder="Clé ou titre d'un ticket…"
          options={[...known].map(([key, title]) => ({ id: key, label: title, hint: key }))}
          value=""
          isLoading={found.isFetching || typed !== q}
          onQuery={setTyped}
          onChange={(key) => void run(() => blockTicket(ticket.id, key))}
        />
      )}
      {ticket.blocks.length > 0 && (
        <>
          <h4 className="pt-2 text-xs font-semibold" style={{ color: "var(--text-secondary)" }}>Bloque · {ticket.blocks.length}</h4>
          <ul className="flex flex-col">{ticket.blocks.map((b) => row(b))}</ul>
        </>
      )}
    </section>
  );
}

function Comments({ ticket, people }: { ticket: TicketDetail; people: readonly Person[] }) {
  const id = useId();
  const client = useQueryClient();
  const { status } = useNumerisk();
  const [text, setText] = useState(() => loadText(ticket.key));
  const send = useActionFeedback();
  const since = useRef(Date.now());
  const [error, setError] = useState<string | null>(null);
  const change = (value: string) => {
    setText(value);
    setError(null);
    saveText(ticket.key, value);
  };
  const submit = () => {
    if (!text.trim() || send.isPending) return;
    void send.run(async () => {
      setError(null);
      await sendComment(ticket, text.trim(), since.current);
      since.current = Date.now();
      change("");
      refreshAfterWrite(client, ticket.key);
    }, setError);
  };
  return (
    <section aria-labelledby={id} className={BLOCK} style={border}>
      <h3 id={id} className={HEADING}>Commentaires · {ticket.comments.length}</h3>
      <ul className="flex flex-col gap-3">
        {ticket.comments.map((c) => (
          <li key={c.id} className="flex gap-2">
            <Initials name={c.author} />
            <div className="min-w-0">
              <div className="text-xs" style={{ color: "var(--text-secondary)" }}>{c.author} · {formatDateFull(c.createdAt, "DD/MM/YYYY")}</div>
              <PlainText people={people}>{c.text}</PlainText>
            </div>
          </li>
        ))}
      </ul>
      <Textarea
        aria-label="Nouveau commentaire"
        placeholder="Écrire un commentaire, visible par l'équipe"
        value={text}
        maxLength={10_000}
        rows={2}
        className="min-h-0 bg-[var(--surface-0)] text-[13.5px] max-md:text-base"
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            submit();
          }
        }}
      />
      <MailTo text={text} people={people} />
      {error && <p role="alert" className="text-xs" style={{ color: RED }}>{error} Ton texte est gardé.</p>}
      <Button variant="primary" isDisabled={!text.trim() || send.isPending || status !== "connected"} className="h-8 min-h-8 gap-1.5 self-end px-3 text-[13px] max-md:h-11 max-md:min-h-11" onPress={submit}>
        {send.state !== "idle" && <FeedbackIcon state={send.state} error={send.error} size={14} idle={null} />}
        Commenter
      </Button>
    </section>
  );
}

/** « @Prénom Nom » ; le nom le plus long d'abord, « @Anne Marie » ne se lit pas « @Anne ». */
function citing(people: readonly Person[]) {
  const names = people.map((p) => p.name).filter(Boolean).sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return names.length ? `(?<![\\p{L}\\p{N}])@(?:${names.join("|")})(?![\\p{L}\\p{N}])` : "(?!)";
}

/** Numérisk écrit à chaque personne citée pour la première fois dans un texte : le dire avant l'envoi. */
function MailTo({ before = "", text, people }: { before?: string; text: string; people: readonly Person[] }) {
  const cited = (t: string) => t.match(new RegExp(citing(people), "giu"))?.map((m) => m.slice(1).toLowerCase()) ?? [];
  const old = cited(before);
  const names = [...new Set(cited(text))].filter((n) => !old.includes(n)).map((n) => people.find((p) => p.name.toLowerCase() === n)?.name ?? n);
  if (!names.length) return null;
  return <p role="status" className="text-xs" style={{ color: "var(--text-secondary)" }}>{names.join(", ")} {names.length > 1 ? "recevront" : "recevra"} un mail à l'enregistrement.</p>;
}

/** Texte brut de Numérisk : adresses cliquables, personnes citées en gras. */
function PlainText({ people, children }: { people: readonly Person[]; children: string }) {
  return (
    <p className="whitespace-pre-wrap break-words text-[14px] leading-relaxed">
      {children.split(new RegExp(`(https?:\\/\\/[^\\s<>"]+[^\\s<>".,;:!?)]|${citing(people)})`, "giu")).map((part, i) =>
        i % 2 === 0 ? part : part.startsWith("@") ? <strong key={i}>{part}</strong> : <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{part}</a>,
      )}
    </p>
  );
}
