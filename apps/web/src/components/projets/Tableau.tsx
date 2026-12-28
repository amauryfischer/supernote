"use client";

import { Fragment, memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type Ref } from "react";
import { ArrowDown, ArrowUp, FunnelSimple, MagnifyingGlass } from "@phosphor-icons/react";
import { Button, Input, Switch } from "@supernote/ui";
import { MobileSheet } from "@/components/shell/mobile/MobileSheet";
import { useDebounce } from "@/hooks/useDebounce";
import { useShortcut } from "@/lib/keyboard";
import { epicKeyOf, type Board, type EpicItem, type SavedView } from "@/lib/numerisk/api";
import { useEpicEdits } from "@/lib/numerisk/epicEdits";
import { useMailCounts } from "@/lib/numerisk/links";
import { useBoard, useTicketSearch, willRetry } from "@/lib/numerisk/queries";
import { useNumerisk } from "@/lib/numerisk/session";
import {
  LEGEND, NO_FILTERS, buildRows, countText, factsOf, fromSearch, isFiltered, linesOf, providedColumns, providedSignals, selectEpics, setPrefs, toggleSort, usePrefs,
  type TablePrefs,
} from "@/lib/numerisk/tableau";
import { BarMenu, CheckGroup, CheckMenu, type CheckOption } from "./CheckMenu";
import { EditNote } from "./EditNote";
import { EpicCards } from "./EpicCards";
import { EpicGrid } from "./EpicGrid";
import { ConnectNotice, Freshness, errorText, isoDay } from "./bits";
import { CONTROL, OutLink, Pill, Segmented } from "./chrome";
import { LEGEND_ICON, SIGNAL_OPTIONS, STATUS_OPTIONS, SignalIcon, focusGrid, personOption } from "./epicCells";
import { Failure, Loading } from "./states";

const TYPING_MS = 350;
const EMPTY: Board = { full: false, me: null, people: [], poles: [], views: [], filters: "", epics: [] };
const SHOWN = [
  { id: "showDone", label: "Epics terminés" },
  { id: "showOutside", label: "Hors projet" },
] as const;

function SearchField({ field, canEdit }: { field: Ref<HTMLInputElement>; canEdit: boolean }) {
  const { q } = usePrefs();
  return (
    <Input
      ref={field}
      value={q}
      startContent={<MagnifyingGlass size={14} aria-hidden />}
      placeholder={canEdit ? "Epic, story, ticket, porteur…" : "Epic, porteur…"}
      aria-label="Chercher un epic, une story, un ticket ou un porteur"
      wrapperClassName="min-w-0 max-md:flex-1 md:w-56"
      className="h-8 py-0 text-[13px] max-md:h-11 max-md:text-base"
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

/** Vues enregistrées dans Numérisk : elles s'appliquent ici, elles s'enregistrent là-bas. */
function ViewList({ views }: { views: readonly SavedView[] }) {
  const group = (title: string, list: readonly SavedView[]) =>
    list.length > 0 && (
      <div role="group" aria-label={title} className="flex flex-col">
        <p className="px-2 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wide" style={{ color: "var(--text-muted)" }}>{title}</p>
        {list.map((v) => (
          <Button key={v.id} variant="ghost" className="h-8 min-h-8 justify-start gap-2 px-2 text-[13px] font-normal max-md:h-11 max-md:min-h-11 max-md:text-[15px]" style={{ color: "var(--text-primary)" }} onPress={() => setPrefs(fromSearch(v.search))}>
            <span className="min-w-0 flex-1 truncate text-left">{v.name}</span>
            {!v.mine && <span className="text-xs" style={{ color: "var(--text-muted)" }}>{v.owner}</span>}
          </Button>
        ))}
      </div>
    );
  return (
    <>
      {group("Mes vues", views.filter((v) => v.mine))}
      {group("Vues partagées", views.filter((v) => !v.mine))}
      <OutLink path="" className="min-h-8 px-2 text-[13px] font-medium text-[var(--projets-lien)] hover:underline max-md:min-h-11">Enregistrer les filtres actuels…</OutLink>
    </>
  );
}

interface TableauProps {
  isMobile: boolean;
  onOpen: (epicKey: string) => void;
  onOpenTicket: (epicKey: string, ticketKey: string) => void;
}

/** Les epics de Numérisk en tableau : celui de /admin/projets, dans Supernote. */
export function Tableau(props: TableauProps) {
  const live = usePrefs();
  const q = useDeferredValue(live.q);
  // En texte : une lettre tapée ne change rien pour le tableau tant que `q` n'a pas suivi.
  const settled = JSON.stringify({ ...live, q });
  return <Screen {...props} prefs={useMemo(() => JSON.parse(settled) as TablePrefs, [settled])} />;
}

const Screen = memo(function Screen({ prefs, isMobile, onOpen, onOpenTicket }: TableauProps & { prefs: TablePrefs }) {
  const { status } = useNumerisk();
  const query = useBoard();
  const { cells, last } = useEpicEdits();
  const mails = useMailCounts();
  const [editing, setEditing] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const today = isoDay(new Date());
  const canEdit = status === "connected";

  const board = useMemo(() => {
    const data = query.data ?? EMPTY;
    const saving = [...cells].filter(([, c]) => c.state === "saving");
    if (!saving.length) return data;
    return { ...data, epics: data.epics.map((e) => {
      const own = saving.filter(([id]) => id.startsWith(`${e.key}.`));
      return own.length ? (Object.assign({}, e, ...own.map(([, c]) => c.patch)) as EpicItem) : e;
    }) };
  }, [query.data, cells]);
  const { epics, full } = board;
  useEffect(() => {
    if (full && board.filters !== prefs.seen) setPrefs({ ...fromSearch(board.filters), seen: board.filters });
  }, [full, board.filters, prefs.seen]);

  // Les tickets sont déjà là ; un Numérisk plus ancien les cherche à notre place.
  const found = useTicketSearch(useDebounce(full ? "" : prefs.q, TYPING_MS));
  const remote = useMemo(() => {
    const map = new Map<string, { key: string; title: string }[]>();
    if (!full && prefs.q.trim().length >= 2) for (const h of found.data ?? []) map.set(epicKeyOf(h.key), [...(map.get(epicKeyOf(h.key)) ?? []), h]);
    return map;
  }, [found.data, prefs.q, full]);

  const provided = useMemo(() => providedColumns(epics), [epics]);
  const longestKey = useMemo(() => Math.max(0, ...epics.map((e) => e.key.length)), [epics]);
  const columns = useMemo(
    () =>
      provided
        .filter((c) => c.id === "key" || c.id === "title" || !prefs.hidden.includes(c.id))
        .map((c) => (c.id === "key" ? { ...c, width: Math.max(c.width, 32 + Math.ceil(longestKey * 8.3)) } : c)),
    [provided, prefs.hidden, longestKey],
  );
  const hasTheme = epics.some((e) => e.theme);
  // Un filtre que Numérisk ne permet plus de poser ne doit pas vider le tableau sans se montrer.
  const view = useMemo(() => ({ ...prefs, grouped: prefs.grouped && hasTheme, ...(full ? {} : { poles: [], signals: prefs.signals.filter((s) => s === "FIN_DEPASSEE" || s === "SILENCE"), legend: LEGEND.some((l) => l.key === prefs.legend && !l.fromTickets) ? prefs.legend : "" }) }), [prefs, hasTheme, full]);
  const held = useMemo(() => new Set([...[...cells].filter(([, c]) => c.state !== "error").map(([id]) => id.split(".")[0]!), ...(editing ? [editing] : [])]), [cells, editing]);
  const selection = useMemo(() => selectEpics(epics, view, today, new Set(remote.keys()), held), [epics, view, today, remote, held]);
  const rows = useMemo(() => buildRows(selection.rows, board, view, (e) => linesOf(e, view, today, remote.get(e.key))), [selection.rows, board, view, today, remote]);
  const owners = useMemo(() => {
    const names = new Map(board.people.map((p) => [p.id, p.name]));
    for (const e of epics) if (!e.key.startsWith("PRE-")) e.owners.forEach((name, i) => names.set(e.ownerIds?.[i] ?? name, name));
    const used = new Set(epics.filter((e) => !e.key.startsWith("PRE-")).flatMap((e) => e.ownerIds ?? e.owners));
    return [...used, ...prefs.owners.filter((o) => !used.has(o))].map((id) => personOption(id, names.get(id) ?? id)).sort((a, b) => a.label.localeCompare(b.label, "fr"));
  }, [epics, board.people, prefs.owners]);

  const toggleGroup = (id: string) => setPrefs({ closedGroups: prefs.closedGroups.includes(id) ? prefs.closedGroups.filter((x) => x !== id) : [...prefs.closedGroups, id] });
  const focusSearch = useCallback(() => {
    search.current?.focus();
    search.current?.select();
  }, []);
  useShortcut(useMemo(() => ({ id: "projets.search", keys: "/", description: "Chercher dans les projets", handler: () => (focusSearch(), true) }), [focusSearch]));

  const clear = () => setPrefs(NO_FILTERS);
  const setShown = (ids: string[]) => setPrefs({ showDone: ids.includes("showDone"), showOutside: ids.includes("showOutside") });
  const signals = providedSignals(board);
  const filters: { label: string; options: readonly CheckOption[]; value: string[]; onChange: (ids: string[]) => void }[] = [
    { label: "Porteur", options: owners, value: prefs.owners, onChange: (v) => setPrefs({ owners: v }) },
    ...(full ? [{ label: "Pôle", options: board.poles.filter((p) => p.code !== "PRE").map((p) => ({ id: p.code, label: p.name })), value: prefs.poles, onChange: (v: string[]) => setPrefs({ poles: v }) }] : []),
    { label: "Statut", options: STATUS_OPTIONS, value: prefs.statuses, onChange: (v) => setPrefs({ statuses: v }) },
    { label: "Signal", options: SIGNAL_OPTIONS.filter((o) => signals.some((s) => s.id === o.id)), value: view.signals, onChange: (v) => setPrefs({ signals: v }) },
    { label: "Afficher", options: SHOWN, value: SHOWN.filter((s) => prefs[s.id]).map((s) => s.id), onChange: setShown },
  ];
  const maskable = provided.filter((c) => c.id !== "key" && c.id !== "title");
  const columnGroup = (
    <CheckGroup label="Colonnes" options={maskable} value={maskable.map((c) => c.id).filter((id) => !prefs.hidden.includes(id))} onChange={(ids) => setPrefs({ hidden: [...prefs.hidden.filter((h) => !maskable.some((c) => c.id === h)), ...maskable.map((c) => c.id).filter((id) => !ids.includes(id))] })} />
  );
  const layout = (
    <Segmented label="Affichage" options={hasTheme ? [{ id: "liste", label: "Liste" }, { id: "theme", label: "Par thème" }] : [{ id: "liste", label: "Liste" }]} value={view.grouped ? "theme" : "liste"} onChange={(id) => setPrefs({ grouped: id === "theme" })}>
      <OutLink path="?vue=roadmap" className="border-l px-3 text-[13px] text-[var(--text-secondary)] [border-color:var(--border)] hover:bg-[var(--surface-2)]">Roadmap</OutLink>
    </Segmented>
  );
  const stories = full && (
    <Switch isSelected={prefs.stories} onChange={(on: boolean) => setPrefs({ stories: on })} className="min-h-8 shrink-0 [&_[data-slot=switch-content]]:text-[13px] [&_[data-slot=switch-content]]:text-[var(--text-secondary)]">Stories</Switch>
  );
  const lateOnly = view.signals.join() === "FIN_DEPASSEE";
  const legend = query.data && (
    <div role="group" aria-label="Filtres rapides" className="flex min-w-0 flex-1 gap-2 max-md:-mx-3 max-md:overflow-x-auto max-md:px-3 max-md:[scrollbar-width:none] md:flex-wrap">
      <Pill icon={<SignalIcon signal="FIN_DEPASSEE" tone="var(--color-danger)" />} count={selection.base.filter((e) => factsOf(e, today).signals.includes("FIN_DEPASSEE")).length} label="en retard" active={lateOnly} alert onPress={() => setPrefs({ signals: lateOnly ? [] : ["FIN_DEPASSEE"] })} />
      {LEGEND.filter((l) => full || !l.fromTickets).map((l) => {
        const hits = selection.base.filter((e) => l.test(e, today));
        const n = l.key === "retard" ? hits.reduce((sum, e) => sum + factsOf(e, today).lateTickets, 0) : hits.length;
        const label = n > 1 ? l.label : l.one;
        if (l.key === "ouverts" && view.legend !== l.key)
          return (
            <span key={l.key} className="flex shrink-0 items-center gap-1.5 whitespace-nowrap px-1 text-[13px]" style={{ color: "var(--text-secondary)" }}>
              {LEGEND_ICON[l.key]}
              <b className="font-semibold tabular-nums">{n}</b>
              {label}
            </span>
          );
        return (
          <Fragment key={l.key}>
            {l.key === "retard" && <span aria-hidden className="h-5 w-px shrink-0 self-center" style={{ background: "var(--border)" }} />}
            <Pill icon={LEGEND_ICON[l.key]} count={n} label={label} active={view.legend === l.key} alert={l.key === "retard"} onPress={() => setPrefs({ legend: view.legend === l.key ? "" : l.key })} />
          </Fragment>
        );
      })}
    </div>
  );
  const field = <SearchField field={search} canEdit={canEdit} />;
  const filtered = isFiltered(prefs);
  const count = countText(selection);
  const empty = (
    <div className="flex flex-col items-center gap-2 px-4 py-10 text-[13px]" style={{ color: "var(--text-muted)" }}>
      <p>{epics.length ? "Aucun epic ne correspond à ces filtres." : "Aucun epic visible pour toi dans Numérisk."}</p>
      {selection.hiddenDone > 0 && (
        <Button variant="outline" className={CONTROL} onPress={() => setPrefs({ showDone: true })}>
          {selection.hiddenDone > 1 ? `Voir les ${selection.hiddenDone} terminés` : "Voir le terminé"}
        </Button>
      )}
      {filtered && <Button variant="ghost" className="h-8 min-h-8 px-2 text-[13px] font-medium max-md:h-11 max-md:min-h-11" style={{ color: "var(--projets-lien)" }} onPress={clear}>Effacer les filtres</Button>}
    </div>
  );
  const body = !query.data ? (
    <div className="min-h-0 flex-1">{query.isFetching ? <Loading /> : query.error ? <Failure error={query.error} /> : null}</div>
  ) : null;
  const shared = { rows, columns, today, canEdit, people: board.people, mails, empty, onOpen, onOpenTicket, onToggleGroup: toggleGroup, onEditing: setEditing };
  const unsearched = !full && prefs.q.trim().length >= 2 && found.error && !found.isFetching && (
    <span role="status" className="px-2 text-[12.5px]" style={{ color: "var(--color-danger)" }}>
      Tickets non cherchés : {errorText(found.error)}{willRetry(found.error) && " Nouvel essai dans une minute."}
    </span>
  );
  const clearButton = filtered && (
    <Button variant="ghost" aria-label="Effacer les filtres" className="h-6 min-h-6 px-1.5 text-xs font-normal max-md:h-9 max-md:min-h-9" style={{ color: "var(--projets-lien)" }} onPress={clear}>Effacer</Button>
  );
  const views = board.full && <ViewList views={board.views} />;

  if (isMobile) {
    const active = filters.filter((f) => f.label !== "Afficher" && f.value.length).length;
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 flex-col gap-2 border-b px-3 py-2" style={{ borderColor: "var(--border)" }}>
          {legend}
          <div className="flex items-center gap-2">
            {field}
            <Button variant="outline" className={`${CONTROL} h-11! min-h-11! px-3 text-[14px]`} onPress={() => setSheet(true)}>
              <FunnelSimple size={16} aria-hidden />
              Filtres{active > 0 && ` ${active}`}
            </Button>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 text-[12.5px]" style={{ color: "var(--text-muted)" }}>
            <span role="status" className="min-w-0">{count}</span>
            {clearButton}
            <span className="ml-auto"><Freshness query={query} /></span>
          </div>
          {unsearched}
        </div>
        <div className="px-3 pt-2 empty:hidden"><ConnectNotice /></div>
        {body ?? <EpicCards {...shared} epics={epics} />}
        <div className="shrink-0 border-t px-3 py-1.5 pr-20 text-[12.5px] empty:hidden" style={{ borderColor: "var(--border)", color: "var(--text-secondary)" }}>{!editing && <EditNote canEdit={canEdit} errors={!rows.some((r) => r.id === last?.change.epicKey)} />}</div>
        <MobileSheet isOpen={sheet} onClose={() => setSheet(false)} title="Filtres et tri" size="lg">
          <div className="projets-root flex flex-col gap-5">
            <div className="flex flex-wrap items-center gap-3">{layout}{stories}</div>
            {views && <section className="flex flex-col gap-1"><h3 className="sn-eyebrow">Vues</h3>{views}</section>}
            <section className="flex flex-col gap-1">
              <h3 className="sn-eyebrow">Trier par</h3>
              <div className="flex flex-wrap gap-1">
                {columns.map((c) => (
                  <Button key={c.id} variant={prefs.sortBy === c.id ? "tertiary" : "outline"} aria-pressed={prefs.sortBy === c.id} className="h-10 min-h-10 gap-1 px-2.5 text-[14px] font-normal" onPress={() => toggleSort(c.id)}>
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
              <h3 className="sn-eyebrow">Colonnes</h3>
              {columnGroup}
            </section>
            <OutLink path="" className="min-h-11 text-[15px] text-[var(--projets-lien)]">Nouvel epic</OutLink>
          </div>
        </MobileSheet>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <h1 className="sr-only">Tableau</h1>
      <div className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b px-6 py-2" style={{ borderColor: "var(--border)" }}>
        {legend}
        <OutLink path="" className="ml-auto h-8 rounded-[var(--radius-md)] bg-[var(--btn-primary-bg)] px-3 text-[13px] font-medium text-[var(--btn-primary-fg)] hover:bg-[var(--btn-primary-bg-hover)]">Nouvel epic</OutLink>
      </div>
      <div className="flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-b px-6 py-2" style={{ borderColor: "var(--border)" }}>
        {field}
        {query.data && (
          <>
            {filters.map((f) => <CheckMenu key={f.label} {...f} />)}
            {unsearched}
            <div className="ml-auto flex items-center gap-1 text-xs tabular-nums" style={{ color: "var(--text-muted)" }}>
              <span role="status">{count}</span>
              {clearButton}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {views && <BarMenu label="Vues" width="w-72">{views}</BarMenu>}
              {stories}
              <BarMenu label="Colonnes" width="w-52">{columnGroup}</BarMenu>
              {layout}
            </div>
          </>
        )}
      </div>
      <div className="px-6 py-2 empty:hidden"><ConnectNotice /></div>
      {body ?? <EpicGrid {...shared} prefs={view} onSearch={focusSearch} foot={<span className="shrink-0"><Freshness query={query} /></span>} />}
    </div>
  );
});
