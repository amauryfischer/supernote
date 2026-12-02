/**
 * mail-sections — découpe la liste d'emails en SECTIONS avec un mini-en-tête,
 * au lieu d'un long ruban indifférencié (repère : Shortwave).
 *
 * En tête, « On attend » (demandes à plusieurs sans réponse de tous) puis « À toi de répondre ».
 * Ensuite trois natures de section, dans cet ordre :
 *  1. « Todo » — les fils rangés dans un label de la matrice (cf.
 *     `mail-eisenhower`), repliée par défaut : ils vivent dans le split Todo.
 *  2. « Étoilés » — sorti des buckets temporels. Un fil qu'on a marqué compte
 *     plus que sa date : le remettre à sa place chronologique, c'est le perdre.
 *  3. Les buckets temporels (aujourd'hui, hier, 7 derniers jours, 30 derniers
 *     jours, plus ancien), qui donnent la profondeur de l'arriéré d'un coup d'œil.
 *
 * Contrainte structurante : la NAVIGATION CLAVIER indexe une liste plate de
 * lignes. Les sections ne peuvent donc pas être une arborescence — d'où
 * `flattenSections`, qui rend (a) les lignes réordonnées et repliées et (b) des
 * MARQUEURS disant à quel index insérer chaque en-tête. L'ordre visuel et
 * l'ordre clavier restent le même tableau, par construction.
 *
 * Tout est PUR (`now` injecté) sauf la persistance du repli.
 */

import { rowHasStar, type OverlayRow } from "./mail-overlay";

export type MailSectionId =
  | "awaiting"
  | "pending"
  | "starred"
  | "todo"
  | "today"
  | "yesterday"
  | "week"
  | "month"
  | "older"
  | "cendres";

export interface MailSection {
  id: MailSectionId;
  title: string;
  rows: OverlayRow[];
}

/** Libellés affichés, dans l'ordre d'apparition. */
const SECTION_TITLES: Record<MailSectionId, string> = {
  awaiting: "À toi de répondre",
  pending: "On attend",
  starred: "Étoilés",
  todo: "Todo",
  today: "Aujourd'hui",
  yesterday: "Hier",
  week: "7 derniers jours",
  month: "30 derniers jours",
  older: "Plus ancien",
  cendres: "Cendres",
};

/** Ordre canonique des sections. */
// Ce qui demande une action d'abord, puis ce que l'utilisateur a mis de côté, puis la chronologie.
// « On attend » d'abord : courte, elle tient dans le premier écran d'un téléphone ; sous « À toi » elle n'y apparaissait jamais.
const SECTION_ORDER: readonly MailSectionId[] = [
  "pending",
  "awaiting",
  "starred",
  "todo",
  "today",
  "yesterday",
  "week",
  "month",
  "older",
  "cendres",
];

/** Date la plus récente d'une ligne (ISO ; `""` si inconnue). PUR. */
export function rowDate(row: OverlayRow): string {
  return row.kind === "single" ? row.item.date : row.date;
}

/** Nombre de FILS d'une ligne (1 pour une ligne seule, N pour un groupe). PUR. */
export function rowThreadCount(row: OverlayRow): number {
  return row.kind === "single" ? 1 : row.count;
}

/** Ids des fils non lus d'une ligne. PUR. */
export function rowUnreadIds(row: OverlayRow): string[] {
  const items = row.kind === "single" ? [row.item] : row.items;
  return items.filter((it) => it.labelIds.includes("UNREAD")).map((it) => it.id);
}

/** Minuit local du jour de `ts`. PUR. */
function startOfDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * Bucket temporel d'une ligne. Une date vide ou illisible retombe sur `older` :
 * mieux vaut une ligne rangée au fond qu'une ligne prétendument du jour. PUR.
 */
function timeBucket(row: OverlayRow, now: number): MailSectionId {
  const iso = rowDate(row);
  const t = iso ? new Date(iso).getTime() : Number.NaN;
  if (Number.isNaN(t)) return "older";
  const today = startOfDay(now);
  const day = 24 * 60 * 60 * 1000;
  // Un fil daté du futur (horloge désynchronisée, en-tête bidon) reste « aujourd'hui ».
  if (t >= today) return "today";
  if (t >= today - day) return "yesterday";
  if (t >= today - 7 * day) return "week";
  if (t >= today - 30 * day) return "month";
  return "older";
}

type RowItem = Extract<OverlayRow, { kind: "group" }>["items"][number];

function rowItems(row: OverlayRow): RowItem[] {
  return row.kind === "single" ? [row.item] : row.items;
}

/**
 * Un groupe mêlant fils étoilés (ou todo) et les autres est coupé en deux :
 * sinon un seul fil emporterait tout le groupe dans la section. La moitié
 * retenue garde la clé suffixée (deux lignes rendues ne partagent pas une clé).
 */
function splitRow(row: OverlayRow, test: (it: RowItem) => boolean, suffix: string): OverlayRow[] {
  if (row.kind === "single") return [row];
  const hit = row.items.filter(test);
  if (hit.length === 0 || hit.length === row.items.length) return [row];
  const rest = row.items.filter((it) => !test(it));
  const latest = (items: RowItem[]) =>
    items.reduce((max, it) => (it.date > max ? it.date : max), "");
  // Une moitié réduite à un fil redevient une ligne seule : un « groupe » de 1 masquerait l'expéditeur.
  const part = (items: RowItem[], key: string): OverlayRow =>
    items.length === 1 ? { kind: "single", item: items[0]! } : { ...row, key, items, count: items.length, date: latest(items) };
  return [keepPart(row, part(hit, `${row.key}${suffix}`)), keepPart(row, part(rest, row.key))];
}

// Les moitiés sont recréées à chaque calcul : on rend celles d'avant quand elles portent les mêmes fils,
// sinon leurs lignes mémoïsées se redessinent toutes à chaque changement de fil.
const splitParts = new WeakMap<OverlayRow, Map<string, OverlayRow>>();
function keepPart(src: OverlayRow, part: OverlayRow): OverlayRow {
  const key = part.kind === "single" ? `t:${part.item.id}` : part.key;
  let cache = splitParts.get(src);
  if (!cache) splitParts.set(src, (cache = new Map()));
  const old = cache.get(key);
  const items = rowItems(part);
  if (old && rowItems(old).length === items.length && rowItems(old).every((it, i) => it === items[i])) return old;
  cache.set(key, part);
  return part;
}

/**
 * Range les lignes en sections, en PRÉSERVANT leur ordre relatif à l'intérieur
 * de chaque section (la liste arrive déjà triée par date). Les sections vides
 * ne sont pas rendues. PUR.
 */
export function buildMailSections(
  rows: readonly OverlayRow[],
  now: number,
  todoLabelIds: ReadonlySet<string>,
  isAwaiting: (it: RowItem) => boolean = () => false,
  isPending: (it: RowItem) => boolean = () => false,
  cendresLabelId: string | null = null,
): MailSection[] {
  // Une demande à plusieurs encore ouverte passe avant Étoilés et Todo : rangée là, elle resterait
  // cachée dans une section repliée. Si c'est à moi de répondre, « À toi » garde la main.
  const waitsOnThem = (it: RowItem) => isPending(it) && !isAwaiting(it);
  const isTodo = (it: RowItem) => it.labelIds.some((id) => todoLabelIds.has(id));
  const isAshed = (it: RowItem) => cendresLabelId !== null && it.labelIds.includes(cendresLabelId);
  const isStarred = (it: RowItem) => it.labelIds.includes("STARRED");
  const buckets = new Map<MailSectionId, OverlayRow[]>();
  // Étoiler ou passer en Todo, c'est ranger : le fil quitte « À toi » pour sa section.
  const onThem = (r: OverlayRow) => rowItems(r).some(waitsOnThem);
  // Les cendres passent avant tout : rangées ailleurs, elles reviendraient sous les yeux au lieu de rester à part.
  const ashed = (r: OverlayRow) => rowItems(r).some(isAshed);
  const split = rows
    .flatMap((r) => splitRow(r, isAshed, "#ash"))
    .flatMap((r) => (ashed(r) ? [r] : splitRow(r, waitsOnThem, "#pend")))
    .flatMap((r) => (ashed(r) || onThem(r) ? [r] : splitRow(r, isTodo, "#todo")))
    .flatMap((r) => (ashed(r) || onThem(r) || rowItems(r).some(isTodo) ? [r] : splitRow(r, isStarred, "#star")))
    .flatMap((r) => (ashed(r) || onThem(r) || rowItems(r).some(isTodo) || rowHasStar(r) ? [r] : splitRow(r, isAwaiting, "#await")));
  for (const row of split) {
    const id = ashed(row)
      ? "cendres"
      : onThem(row)
      ? "pending"
      : rowItems(row).some(isTodo)
      ? "todo"
      : rowHasStar(row)
        ? "starred"
        : rowItems(row).some(isAwaiting)
          ? "awaiting"
          : timeBucket(row, now);
    const arr = buckets.get(id);
    if (arr) arr.push(row);
    else buckets.set(id, [row]);
  }
  return SECTION_ORDER.flatMap((id) => {
    const rowsOf = buckets.get(id) ?? [];
    // La section Cendres reste affichée même vide : rien de ce qu'on y met ne doit sembler perdu.
    if (rowsOf.length === 0 && !(id === "cendres" && cendresLabelId !== null)) return [];
    return [{ id, title: SECTION_TITLES[id], rows: rowsOf }];
  });
}

/** En-tête de section, positionné dans la liste plate des lignes. */
export interface MailSectionMarker {
  id: MailSectionId;
  title: string;
  /** Index, dans les lignes rendues, AVANT lequel poser l'en-tête. */
  index: number;
  /** Nombre de fils de la section (groupes dépliés). */
  count: number;
  /** Fils non lus de la section. */
  unread: number;
  /** Ids des fils non lus — cible de « tout marquer lu ». */
  unreadIds: string[];
  /** Tous les fils de la section : sert à signaler ce qu'une section repliée cache. */
  threadIds: string[];
  collapsed: boolean;
}

export interface FlatSections {
  /** Lignes réellement rendues, dans l'ordre d'affichage ET de navigation. */
  rows: OverlayRow[];
  markers: MailSectionMarker[];
}

/**
 * Aplatit les sections en une liste de lignes + des marqueurs d'en-tête. Une
 * section repliée garde son marqueur (donc son en-tête, donc le moyen de la
 * rouvrir) mais n'apporte aucune ligne — le curseur clavier ne peut pas se
 * poser sur ce qui n'est pas affiché. PUR.
 */
export function flattenSections(
  sections: readonly MailSection[],
  collapsed: ReadonlySet<MailSectionId>,
): FlatSections {
  const rows: OverlayRow[] = [];
  const markers: MailSectionMarker[] = [];
  for (const section of sections) {
    const isCollapsed = collapsed.has(section.id);
    const unreadIds = section.rows.flatMap(rowUnreadIds);
    markers.push({
      id: section.id,
      title: section.title,
      index: rows.length,
      count: section.rows.reduce((n, r) => n + rowThreadCount(r), 0),
      unread: unreadIds.length,
      unreadIds,
      threadIds: section.rows.flatMap((r) => (r.kind === "single" ? [r.item.id] : r.items.map((it) => it.id))),
      collapsed: isCollapsed,
    });
    if (!isCollapsed) rows.push(...section.rows);
  }
  return { rows, markers };
}

// ── Persistance du repli ────────────────────────────────────────────────────

const COLLAPSED_KEY = "supernote.mail.collapsedSections";

// Le stockage garde les ÉCARTS à ce défaut, pas l'état brut : une valeur
// enregistrée avant l'ajout d'une section repliée par défaut reste valable.
const DEFAULT_COLLAPSED: readonly MailSectionId[] = ["todo", "starred", "cendres"];

function flipDefaults(ids: Iterable<MailSectionId>): Set<MailSectionId> {
  const out = new Set(DEFAULT_COLLAPSED);
  for (const id of ids) {
    if (out.has(id)) out.delete(id);
    else out.add(id);
  }
  return out;
}

export function loadCollapsedSections(): Set<MailSectionId> {
  if (typeof window === "undefined") return new Set(DEFAULT_COLLAPSED);
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(COLLAPSED_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return new Set(DEFAULT_COLLAPSED);
    return flipDefaults(
      parsed.filter((v): v is MailSectionId =>
        typeof v === "string" && (SECTION_ORDER as readonly string[]).includes(v),
      ),
    );
  } catch {
    return new Set(DEFAULT_COLLAPSED);
  }
}

export function saveCollapsedSections(ids: ReadonlySet<MailSectionId>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...flipDefaults(ids)]));
  } catch {
    /* quota — best-effort */
  }
}

console.assert(
  buildMailSections([], Date.now(), new Set(), undefined, undefined, "L").some((x) => x.id === "cendres" && x.rows.length === 0) &&
    buildMailSections([], Date.now(), new Set()).length === 0,
);
