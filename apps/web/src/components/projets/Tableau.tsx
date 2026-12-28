"use client";

import { memo, useCallback, useDeferredValue, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { Popover } from "@heroui/react";
import { ArrowDown, ArrowUp, Columns, FunnelSimple, MagnifyingGlass, Plus, X } from "@phosphor-icons/react";
import { Button, Input, Tooltip } from "@supernote/ui";
import { MobileSheet } from "@/components/shell/mobile/MobileSheet";
import { useDebounce } from "@/hooks/useDebounce";
import { useShortcut } from "@/lib/keyboard";
import type { EpicItem } from "@/lib/numerisk/api";
import { useEpicEdits } from "@/lib/numerisk/epicEdits";
import { useMailCounts } from "@/lib/numerisk/links";
import { openTicketPanel } from "@/lib/numerisk/panel";
import { useEpics, useTicketSearch, willRetry } from "@/lib/numerisk/queries";
import { useNumerisk } from "@/lib/numerisk/session";
import {
  NO_FILTERS, buildRows, countText, filterCount, hitsByEpic, providedColumns, selectEpics, setPrefs, toggleSort, usePrefs,
  type TablePrefs,
} from "@/lib/numerisk/tableau";
import { CheckGroup, CheckMenu, type CheckOption } from "./CheckMenu";
import { EditNote } from "./EditNote";
import { EpicCards } from "./EpicCards";
import { EpicGrid } from "./EpicGrid";
import { ConnectNotice, Freshness, errorText, isoDay } from "./bits";
import { PRIORITY_OPTIONS, STATUS_OPTIONS, URGENCY_OPTIONS, focusGrid, personOption } from "./epicCells";
import { Failure, Loading } from "./states";

const TYPING_MS = 350;
const NONE: readonly EpicItem[] = [];
const SHOWN = [
  { id: "showDone", label: "Epics terminés" },
  { id: "showOutside", label: "Hors projet" },
] as const;

/** Epics dépliés, gardés tant que l'application reste ouverte. */
let unfolded: ReadonlySet<string> = new Set();

function Segments({ label, options, value, onChange }: { label: string; options: readonly { id: string; label: string }[]; value: string; onChange: (id: string) => void }) {
  return (
    <div role="group" aria-label={label} className="flex shrink-0 gap-0.5 rounded-[var(--radius-md)] p-0.5" style={{ background: "var(--surface-2)" }}>
      {options.map((o) => (
        <Button
          key={o.id}
          variant="ghost"
          aria-pressed={value === o.id}
          className="h-9 min-h-9 flex-1 px-2.5 text-[13px] md:h-7 md:min-h-7"
          style={value === o.id ? { background: "var(--surface-0)", color: "var(--text-primary)", boxShadow: "var(--shadow-sm)" } : { color: "var(--text-muted)" }}
          onPress={() => onChange(o.id)}
        >
          {o.label}
        </Button>
      ))}
    </div>
  );
}
export { Segments };

function SearchField({ field, canEdit }: { field: Ref<HTMLInputElement>; canEdit: boolean }) {
  const { q } = usePrefs();
  return (
    <Input
      ref={field}
      value={q}
      startContent={<MagnifyingGlass size={14} aria-hidden />}
      placeholder={canEdit ? "Epic, story, ticket, porteur…" : "Epic, porteur…"}
      aria-label="Chercher un epic, une story, un ticket ou un porteur"
      wrapperClassName="min-w-0 flex-1 md:min-w-48 md:max-w-xs"
      className="py-1.5 max-md:min-h-11 max-md:text-base"
      onChange={(e) => setPrefs({ q: e.target.value })}
      onKeyDown={(e) => {
        if (e.key === "Escape" && q) {
          e.stopPropagation();
          setPrefs({ q: "" });
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          focusGrid();
        }
      }}
    />
  );
}

interface TableauProps {
  lead: ReactNode;
  isMobile: boolean;
  epicKey: string | null;
  ticketKey: string | null;
  onOpen: (epicKey: string) => void;
  onOpenTicket: (epicKey: string, ticketKey: string) => void;
}

/** Les epics de Numérisk en tableau : celui de /admin/projets, dans Supernote. */
export function Tableau(props: TableauProps) {
  const live = usePrefs();
  const q = useDeferredValue(live.q);
  // En texte : une lettre tapée ne change rien pour le tableau tant que `q` n'a pas suivi.
  const settled = JSON.stringify({ ...live, q });
  return <Board {...props} prefs={useMemo(() => JSON.parse(settled) as TablePrefs, [settled])} />;
}

const Board = memo(function Board({ prefs, lead, isMobile, epicKey, ticketKey, onOpen, onOpenTicket }: TableauProps & { prefs: TablePrefs }) {
  const { status } = useNumerisk();
  const query = useEpics();
  const { cells, last } = useEpicEdits();
  const mails = useMailCounts();
  const [editing, setEditing] = useState<string | null>(null);
  const [open, setOpen] = useState(unfolded);
  const [sheet, setSheet] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const today = isoDay(new Date());
  const canEdit = status === "connected";

  const found = useTicketSearch(useDebounce(prefs.q, TYPING_MS));
  const hits = useMemo(() => (prefs.q.trim().length >= 2 ? hitsByEpic(found.data ?? []) : new Map<string, { key: string; title: string }[]>()), [found.data, prefs.q]);
  const epics = useMemo(() => {
    const saving = [...cells].filter(([, c]) => c.state === "saving");
    if (!saving.length) return query.data ?? NONE;
    return (query.data ?? NONE).map((e) => Object.assign({}, e, ...saving.filter(([id]) => id.startsWith(`${e.key}.`)).map(([, c]) => c.patch)) as EpicItem);
  }, [query.data, cells]);
  const provided = useMemo(() => providedColumns(epics), [epics]);
  const columns = useMemo(() => provided.filter((c) => c.id === "key" || !prefs.hidden.includes(c.id)), [provided, prefs.hidden]);
  const hasTheme = epics.some((e) => e.theme);
  const view = useMemo(() => (hasTheme ? prefs : { ...prefs, grouped: false }), [prefs, hasTheme]);
  const held = useMemo(() => new Set([...[...cells].filter(([, c]) => c.state !== "error").map(([id]) => id.split(".")[0]!), ...(editing ? [editing] : [])]), [cells, editing]);
  const selection = useMemo(() => selectEpics(epics, view, today, new Set(hits.keys()), held), [epics, view, today, hits, held]);
  const rows = useMemo(() => buildRows(selection.rows, epics, view, (key) => open.has(key) || hits.has(key)), [selection.rows, epics, view, open, hits]);
  const owners = useMemo(
    () => [...new Set([...epics.filter((e) => !e.key.startsWith("PRE-")).flatMap((e) => e.owners), ...prefs.owners])].sort((a, b) => a.localeCompare(b, "fr")).map((n) => personOption(n, n)),
    [epics, prefs.owners],
  );

  const toggle = (key: string) => {
    const next = new Set(open);
    if (!next.delete(key)) next.add(key);
    unfolded = next;
    setOpen(next);
  };
  const toggleGroup = (id: string) => setPrefs({ closedGroups: prefs.closedGroups.includes(id) ? prefs.closedGroups.filter((x) => x !== id) : [...prefs.closedGroups, id] });
  const focusSearch = useCallback(() => {
    search.current?.focus();
    search.current?.select();
  }, []);
  useShortcut(useMemo(() => ({ id: "projets.search", keys: "/", description: "Chercher dans les projets", handler: () => (focusSearch(), true) }), [focusSearch]));

  const count = filterCount(prefs) + Number(Boolean(prefs.q.trim()));
  const clear = () => setPrefs(NO_FILTERS);
  const shownIds = SHOWN.filter((s) => prefs[s.id]).map((s) => s.id);
  const setShown = (ids: string[]) => setPrefs({ showDone: ids.includes("showDone"), showOutside: ids.includes("showOutside") });
  const filters: { label: string; options: readonly CheckOption[]; value: string[]; onChange: (ids: string[]) => void }[] = [
    { label: "Porteur", options: owners, value: prefs.owners, onChange: (v) => setPrefs({ owners: v }) },
    { label: "Statut", options: STATUS_OPTIONS, value: prefs.statuses, onChange: (v) => setPrefs({ statuses: v }) },
    { label: "Priorité", options: PRIORITY_OPTIONS, value: prefs.priorities, onChange: (v) => setPrefs({ priorities: v }) },
    ...(provided.some((c) => c.id === "urgency") ? [{ label: "Urgence", options: URGENCY_OPTIONS, value: prefs.urgencies, onChange: (v: string[]) => setPrefs({ urgencies: v }) }] : []),
    { label: "Afficher", options: SHOWN, value: shownIds, onChange: setShown },
  ];
  const maskable = provided.filter((c) => c.id !== "key" && c.id !== "title");
  const columnGroup = (
    <CheckGroup label="Colonnes" options={maskable} value={maskable.map((c) => c.id).filter((id) => !prefs.hidden.includes(id))} onChange={(ids) => setPrefs({ hidden: [...prefs.hidden.filter((h) => !maskable.some((c) => c.id === h)), ...maskable.map((c) => c.id).filter((id) => !ids.includes(id))] })} />
  );
  const grouping = hasTheme && (
    <Segments label="Affichage" options={[{ id: "liste", label: "Liste" }, { id: "theme", label: "Par thème" }]} value={prefs.grouped ? "theme" : "liste"} onChange={(id) => setPrefs({ grouped: id === "theme" })} />
  );
  const columnMenu = (
    <Popover>
      <Tooltip content="Colonnes affichées">
        <Button variant="ghost" className="h-8 min-h-8 gap-1.5 px-2 text-[13px] font-normal">
          <Columns size={14} aria-hidden style={{ width: 14, height: 14 }} />
          Colonnes
        </Button>
      </Tooltip>
      <Popover.Content placement="bottom end" className="w-52 p-1">
        <Popover.Dialog aria-label="Colonnes" className="outline-none">{columnGroup}</Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
  const late = (
    <Button variant={prefs.late ? "secondary" : "ghost"} aria-pressed={prefs.late} className="h-11 min-h-11 gap-1.5 px-2 text-[15px] font-normal md:h-8 md:min-h-8 md:text-[13px]" onPress={() => setPrefs({ late: !prefs.late })}>
      En retard
      <span className="font-mono text-[11.5px] font-semibold tabular-nums" style={{ color: selection.late ? "var(--color-danger)" : undefined }}>{selection.late}</span>
    </Button>
  );
  const field = <SearchField field={search} canEdit={canEdit} />;
  const clearButton = count > 0 && (
    <Button variant="ghost" className="h-11 min-h-11 gap-1 px-2 text-[13px] md:h-8 md:min-h-8" onPress={clear}>
      <X size={12} aria-hidden style={{ width: 12, height: 12 }} />
      Effacer
    </Button>
  );
  const empty = (
    <div className="flex flex-col items-center gap-2 px-4 py-10 text-[13px]" style={{ color: "var(--text-muted)" }}>
      <p>{epics.length ? "Aucun epic ne correspond à ces filtres." : "Aucun epic visible pour toi dans Numérisk."}</p>
      {epics.length > 0 && selection.hiddenDone > 0 && (
        <Button variant="secondary" className="h-11 min-h-11 md:h-8 md:min-h-8" onPress={() => setPrefs({ showDone: true })}>
          {selection.hiddenDone > 1 ? `Voir les ${selection.hiddenDone} terminés` : "Voir le terminé"}
        </Button>
      )}
      {count > 0 && <Button variant="secondary" className="h-11 min-h-11 md:h-8 md:min-h-8" onPress={clear}>Effacer les filtres</Button>}
    </div>
  );
  const body = !query.data ? (
    <div className="min-h-0 flex-1">{query.isFetching ? <Loading /> : query.error ? <Failure error={query.error} /> : null}</div>
  ) : null;
  const shared = { rows, columns, today, canEdit, ticketKey, open, hits, mails, empty, onOpen, onOpenTicket, onToggle: toggle, onToggleGroup: toggleGroup, onEditing: setEditing };
  const unsearched = prefs.q.trim().length >= 2 && found.error && !found.isFetching && (
    <span role="status" className="px-2 text-[12.5px]" style={{ color: "var(--color-danger)" }}>
      Tickets non cherchés : {errorText(found.error)}{willRetry(found.error) && " Nouvel essai dans une minute."}
    </span>
  );

  if (isMobile) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex shrink-0 flex-col gap-2 border-b px-3 py-2.5" style={{ borderColor: "var(--border-subtle)" }}>
          {lead}
          <div className="flex items-center gap-2">
            {field}
            <Button variant={filterCount(prefs) ? "secondary" : "ghost"} className="h-11 min-h-11 shrink-0 gap-1.5 px-3 text-[14px]" onPress={() => setSheet(true)}>
              <FunnelSimple size={16} aria-hidden />
              Filtres{filterCount(prefs) > 0 && ` ${filterCount(prefs)}`}
            </Button>
          </div>
          <div className="flex min-w-0 items-center justify-between gap-x-2 text-[12.5px]" style={{ color: "var(--text-muted)" }}>
            {query.data && <span role="status">{countText(selection, true)}</span>}
            <Freshness query={query} />
          </div>
          {unsearched}
        </div>
        <div className="px-3 pt-2 empty:hidden"><ConnectNotice /></div>
        {body ?? <EpicCards {...shared} epics={epics} />}
        <div className="shrink-0 border-t px-3 py-1.5 pr-20 text-[12.5px] empty:hidden" style={{ borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }}>{!editing && <EditNote canEdit={canEdit} errors={!rows.some((r) => r.id === last?.change.epicKey)} />}</div>
        <MobileSheet isOpen={sheet} onClose={() => setSheet(false)} title="Filtres et tri" size="lg">
          <div className="flex flex-col gap-5">
            <div className="flex flex-wrap items-center gap-2">
              {grouping}
              {late}
              {clearButton}
            </div>
            <section className="flex flex-col gap-1">
              <h3 className="sn-eyebrow">Trier par</h3>
              <div className="flex flex-wrap gap-1">
                {columns.map((c) => (
                  <Button key={c.id} variant={prefs.sortBy === c.id ? "secondary" : "outline"} aria-pressed={prefs.sortBy === c.id} className="h-10 min-h-10 gap-1 px-2.5 text-[14px] font-normal" onPress={() => toggleSort(c.id)}>
                    {c.label}
                    {prefs.sortBy === c.id && (prefs.sortDown ? <ArrowDown size={13} aria-label="décroissant" /> : <ArrowUp size={13} aria-label="croissant" />)}
                  </Button>
                ))}
              </div>
            </section>
            {filters.map((f) => (
              <section key={f.label} className="flex flex-col gap-1">
                <h3 className="sn-eyebrow">{f.label}</h3>
                <CheckGroup {...f} />
              </section>
            ))}
            <section className="flex flex-col gap-1">
              <h3 className="sn-eyebrow">Champs affichés</h3>
              {columnGroup}
            </section>
          </div>
        </MobileSheet>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 px-4 pt-2">
        {lead}
        {field}
        <Freshness query={query} />
        <span className="ml-auto flex shrink-0 items-center gap-2">{query.data && columnMenu}{grouping}</span>
        <Button size="sm" variant="secondary" className="shrink-0 text-[13px]" isDisabled={status !== "connected"} onPress={() => openTicketPanel({ mode: "create" })}>
          <Plus size={14} aria-hidden />
          Nouveau ticket
        </Button>
      </div>
      <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-1 gap-y-1 border-b px-3 py-1.5" style={{ borderColor: "var(--border-subtle)" }}>
        {query.data && (
          <>
            {filters.map((f) => <CheckMenu key={f.label} {...f} />)}
            {late}
            <span role="status" className="px-2 text-[12.5px] tabular-nums" style={{ color: "var(--text-muted)" }}>{countText(selection)}</span>
            {clearButton}
            {unsearched}
          </>
        )}
      </div>
      <div className="px-4 py-2 empty:hidden"><ConnectNotice /></div>
      {body ?? <EpicGrid {...shared} prefs={prefs} epicKey={epicKey} onSearch={focusSearch} />}
    </div>
  );
});
