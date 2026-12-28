import { NumeriskError, accessToken, numeriskConfig, relay, sessionStamp } from "./session";

/** Module Projets de Numérisk : formes réduites à ce que Supernote affiche. */

export type Category = "A_FAIRE" | "EN_COURS" | "TERMINE";
export type Priority = "CRITIQUE" | "HAUTE" | "NORMALE" | "BASSE";

export const PRIORITIES: readonly { key: Priority; label: string }[] = [
  { key: "CRITIQUE", label: "Critique" },
  { key: "HAUTE", label: "Haute" },
  { key: "NORMALE", label: "Normale" },
  { key: "BASSE", label: "Basse" },
];
export const priorityLabel = (p: string) => PRIORITIES.find((x) => x.key === p)?.label ?? "";

export const EPIC_STATUS: readonly { key: string; label: string }[] = [
  { key: "EN_COURS", label: "En cours" },
  { key: "A_LANCER", label: "À lancer" },
  { key: "EN_PAUSE", label: "En pause" },
  { key: "TERMINE", label: "Terminé" },
  { key: "ABANDONNE", label: "Abandonné" },
];

export const EPIC_VISIBILITY: readonly { key: string; label: string }[] = [
  { key: "PUBLIC", label: "Public" },
  { key: "POLE", label: "Pôle" },
  { key: "PRIVE", label: "Moi uniquement" },
];

export interface Column {
  id: string;
  name: string;
  category: string;
  position: number;
}

export interface Person {
  id: string;
  name: string;
}

/** Champ facultatif : absent quand Numérisk ne le fournit pas, vide ou `null` quand il n'est pas rempli. */
export interface EpicItem {
  id: string;
  key: string;
  title: string;
  status: string;
  priority: string;
  urgency?: string;
  startDate?: string;
  targetEnd: string;
  driveUrl?: string;
  lastActivity?: string;
  /** Nom du pôle ; son code est dans la clé. */
  pole?: string;
  theme?: { id: string; name: string } | null;
  stories?: { done: number; total: number } | null;
  owners: string[];
  /** Même ordre que `owners`. */
  ownerIds?: string[];
  objective?: string;
  visibility?: string;
  associated?: PoleRef[];
  columns?: Column[];
  tickets?: BoardTicket[];
}

export interface PoleRef {
  id: string;
  code: string;
}

/** Ticket tel que le tableau le reçoit : de quoi compter et montrer une ligne. */
export interface BoardTicket {
  id: string;
  key: string;
  title: string;
  story: boolean;
  parentId: string;
  category: string;
  dueDate: string;
  assigneeId: string;
  visibility: string;
  /** Échéance de chaque bloquant encore ouvert, vide s'il n'en a pas. */
  blockers: string[];
}

export interface Pole extends PoleRef {
  name: string;
  themes: { id: string; name: string }[];
}

export interface SavedView {
  id: string;
  name: string;
  /** Filtres au format de l'adresse de /admin/projets. */
  search: string;
  mine: boolean;
  owner: string;
}

/** L'écran Tableau. `full` : Numérisk rend aussi les tickets, les pôles et les vues. */
export interface Board {
  full: boolean;
  me: Person | null;
  people: Person[];
  poles: Pole[];
  views: SavedView[];
  /** Derniers filtres choisis dans Numérisk. */
  filters: string;
  epics: EpicItem[];
}

export interface TicketItem {
  id: string;
  key: string;
  title: string;
  story: boolean;
  parentId: string;
  dueDate: string;
  priority: string;
  column: string;
  /** Vide quand Numérisk ne la donne pas (liste d'un epic). */
  category: string;
  assignee: string;
  assigneeId: string;
  epicId: string;
  epicKey: string;
  epicTitle: string;
  columnId: string;
  rank: number;
  visibility: string;
  /** Workflow de l'epic ; vide dans la liste d'un epic. */
  columns: Column[];
  poleName: string;
  /** Pôles du ticket quand ce n'est pas celui de son epic. */
  poles: string[];
  parent: { key: string; title: string; story: boolean } | null;
  progress: { done: number; total: number } | null;
  /** Bloquants encore ouverts. */
  blockedBy: string[];
}

export interface EpicDetail extends Omit<EpicItem, "tickets"> {
  objective: string;
  pole: string;
  team: Person[];
  contributors: Person[];
  followers: Person[];
  tickets: TicketItem[];
}

export interface Sibling {
  id: string;
  key: string;
  title: string;
  columnId: string;
  category: string;
  rank: number;
  parentId: string;
  story: boolean;
  assignee: string;
}

export interface Comment {
  id: string;
  text: string;
  createdAt: string;
  author: string;
}

export interface LinkedItem {
  id: string;
  key: string;
  title: string;
  category: string;
  dueDate: string;
}

export interface TicketDetail extends TicketItem {
  description: string;
  startDate: string;
  createdAt: string;
  comments: Comment[];
  siblings: Sibling[];
  followers: Person[];
  blockers: LinkedItem[];
  blocks: LinkedItem[];
  poleIds: string[];
  /** Pôle porteur de l'epic, puis ses pôles associés. */
  epicPoles: PoleRef[];
  /** Personnes qui voient l'epic ; `null` : tout le monde. */
  seers: string[] | null;
  canDelete: boolean;
}

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Raw) : {});
const arr = (v: unknown): Raw[] => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" ? v : 0);

const day = (v: unknown) => str(v).slice(0, 10);
const person = (v: unknown): Person => ({ id: str(obj(v)["id"]), name: str(obj(v)["name"]) });
const pole = (v: Raw): PoleRef => ({ id: str(v["id"]), code: str(v["code"]) });
const column = (c: Raw): Column => ({ id: str(c["id"]), name: str(c["name"]), category: str(c["category"]), position: num(c["position"]) });
const isDone = (c: { category: string }) => c.category === "TERMINE";
export const progressOf = (list: readonly { category: string }[]) => (list.length ? { done: list.filter(isDone).length, total: list.length } : null);

/** Colonnes propres à l'epic, sinon celles de son pôle. */
function workflowOf(epic: Raw): Column[] {
  const own = arr(epic["columns"]);
  return (own.length ? own : arr(obj(epic["pole"])["columns"])).map(column).sort((a, b) => a.position - b.position);
}

function linked(raw: unknown, side: "blocker" | "blocked"): LinkedItem[] {
  return arr(raw).map((l) => {
    const t = obj(l[side]);
    return { id: str(t["id"]), key: str(t["key"]), title: str(t["title"]), category: str(obj(t["column"])["category"]), dueDate: day(t["dueDate"]) };
  });
}

function parseTicket(raw: Raw, epic: Raw = obj(raw["epic"])): TicketItem {
  const parent = obj(raw["parent"]);
  const carrier = str(epic["poleId"]) || str(obj(epic["pole"])["id"]);
  const poles = arr(raw["poles"]).map(pole);
  return {
    id: str(raw["id"]),
    key: str(raw["key"]),
    title: str(raw["title"]),
    story: raw["kind"] === "STORY",
    parentId: str(raw["parentId"]),
    dueDate: day(raw["dueDate"]),
    priority: str(raw["priority"]),
    column: str(obj(raw["column"])["name"]),
    category: str(obj(raw["column"])["category"]),
    assignee: str(obj(raw["assignee"])["name"]),
    assigneeId: str(raw["assigneeId"]) || str(obj(raw["assignee"])["id"]),
    epicId: str(epic["id"]) || str(raw["epicId"]),
    epicKey: str(epic["key"]),
    epicTitle: str(epic["title"]),
    columnId: str(raw["columnId"]),
    rank: num(raw["rank"]),
    visibility: str(raw["visibility"]),
    columns: workflowOf(epic),
    poleName: str(obj(epic["pole"])["name"]),
    poles: poles.length === 1 && poles[0]!.id === carrier ? [] : poles.map((p) => p.code),
    parent: str(parent["key"]) ? { key: str(parent["key"]), title: str(parent["title"]), story: parent["kind"] === "STORY" } : null,
    progress: progressOf(arr(raw["children"]).map((c) => ({ category: str(obj(c["column"])["category"]) }))),
    blockedBy: linked(raw["blockedBy"], "blocker").filter((b) => !isDone(b)).map((b) => b.key),
  };
}

const maybe = <T>(raw: Raw, name: string, parse: (v: unknown) => T): T | undefined => (raw[name] === undefined ? undefined : parse(raw[name]));

function parseEpic(raw: Raw): EpicItem {
  return {
    id: str(raw["id"]),
    key: str(raw["key"]),
    title: str(raw["title"]),
    status: str(raw["status"]),
    priority: str(raw["priority"]),
    urgency: maybe(raw, "urgency", str),
    startDate: maybe(raw, "startDate", day),
    targetEnd: day(raw["targetEnd"]),
    driveUrl: maybe(raw, "driveUrl", (v) => (/^https?:\/\//i.test(str(v)) ? str(v) : "")),
    lastActivity: maybe(raw, "lastActivity", day),
    pole: maybe(raw, "pole", (v) => str(obj(v)["name"])),
    theme: maybe(raw, "theme", (v) => (str(obj(v)["id"]) ? { id: str(obj(v)["id"]), name: str(obj(v)["name"]) } : null)),
    stories: maybe(raw, "stories", (v) => (num(obj(v)["total"]) ? { done: num(obj(v)["done"]), total: num(obj(v)["total"]) } : null)),
    owners: arr(raw["owners"]).map((o) => str(o["name"])),
    ownerIds: arr(raw["owners"]).some((o) => !o["id"]) ? undefined : arr(raw["owners"]).map((o) => str(o["id"])),
    objective: maybe(raw, "objective", str),
    visibility: maybe(raw, "visibility", str),
    associated: maybe(raw, "associatedPoles", (v) => arr(v).map(pole)),
    columns: maybe(raw, "columns", (v) => arr(v).map(column).sort((a, b) => a.position - b.position)),
  };
}

function parseBoardEpic(raw: Raw): EpicItem {
  const epic = parseEpic(raw);
  // Les prestations ne sont pas au tableau : gardées pour leur titre, sans leurs dizaines de tâches.
  if (epic.key.startsWith("PRE-")) return { ...epic, objective: undefined };
  const stories = arr(raw["tickets"]).filter((t) => t["kind"] === "STORY").map((t) => ({ category: str(t["category"]) }));
  return {
    ...epic,
    stories: progressOf(stories),
    tickets: arr(raw["tickets"]).map((t) => ({
      id: str(t["id"]),
      key: str(t["key"]),
      title: str(t["title"]),
      story: t["kind"] === "STORY",
      parentId: str(t["parentId"]),
      category: str(t["category"]),
      dueDate: day(t["dueDate"]),
      assigneeId: str(t["assigneeId"]),
      visibility: str(t["visibility"]),
      blockers: arr(t["blockers"]).filter((b) => b["category"] !== "TERMINE").map((b) => day(b["dueDate"])),
    })),
  };
}

function parseTicketDetail(raw: Raw): TicketDetail {
  const epic = obj(raw["epic"]);
  return {
    ...parseTicket(raw, epic),
    description: str(raw["description"]),
    startDate: day(raw["startDate"]),
    createdAt: str(raw["createdAt"]),
    comments: arr(raw["comments"]).map((c) => ({
      id: str(c["id"]),
      text: str(c["text"]),
      createdAt: str(c["createdAt"]),
      author: str(obj(c["author"])["name"]),
    })),
    followers: arr(raw["followers"]).map((f) => person(f["user"])),
    blockers: linked(raw["blockedBy"], "blocker"),
    blocks: linked(raw["blocks"], "blocked"),
    poleIds: arr(raw["poles"]).map((p) => str(p["id"])),
    epicPoles: [obj(epic["pole"]), ...arr(epic["associatedPoles"])].map(pole).filter((p) => p.id),
    seers: Array.isArray(epic["seers"]) ? epic["seers"].map(str) : null,
    canDelete: raw["canDelete"] === true,
    siblings: arr(epic["tickets"]).map((t) => ({
      id: str(t["id"]),
      key: str(t["key"]),
      title: str(t["title"]),
      columnId: str(t["columnId"]),
      category: str(obj(t["column"])["category"]),
      rank: num(t["rank"]),
      parentId: str(t["parentId"]),
      story: t["kind"] === "STORY",
      assignee: str(obj(t["assignee"])["name"]),
    })),
  };
}

async function call(tool: string, args: Raw = {}): Promise<unknown> {
  if (!navigator.onLine) throw new NumeriskError("offline");
  const token = await accessToken();
  try {
    return (await relay("call", { tool, args }, token))["data"];
  } catch (err) {
    if (!(err instanceof NumeriskError) || err.kind !== "auth") throw err;
    // Jeton refusé avant toute exécution : on peut rejouer, même une écriture.
    return (await relay("call", { tool, args }, await accessToken(token)))["data"];
  }
}

/** Lecture : déconnecté entre-temps, sa réponse ne doit plus rien écrire sur l'appareil. */
async function read(tool: string, args: Raw = {}): Promise<unknown> {
  const from = sessionStamp();
  const data = await call(tool, args);
  if (sessionStamp() !== from) throw new NumeriskError("auth");
  return data;
}

export const fetchMine = async () => arr(obj(await read("mes_tickets"))["tickets"]).map((t) => parseTicket(t));
export const fetchEpics = async () => arr(obj(await read("projets"))["epics"]).map(parseEpic);

export async function fetchBoard(): Promise<Board> {
  let raw: Raw;
  try {
    raw = obj(await read("tableau_projets"));
  } catch (err) {
    if (!(err instanceof NumeriskError) || err.kind !== "unknown") throw err;
    return { full: false, me: null, people: [], poles: [], views: [], filters: "", epics: await fetchEpics() };
  }
  return {
    full: true,
    me: str(obj(raw["me"])["id"]) ? person(raw["me"]) : null,
    people: arr(raw["people"]).map(person),
    poles: arr(raw["poles"]).map((p) => ({ ...pole(p), name: str(p["name"]), themes: arr(p["themes"]).map(person) })),
    views: arr(raw["savedViews"]).map((v) => ({ id: str(v["id"]), name: str(v["name"]), search: str(v["search"]), mine: v["mine"] === true, owner: str(v["ownerName"]) })),
    filters: str(raw["filtres"]),
    epics: arr(raw["epics"]).map(parseBoardEpic),
  };
}

export const fetchPeople = async (): Promise<Person[]> =>
  arr(obj(await read("personnes"))["people"]).map(person);

export async function fetchEpic(key: string): Promise<EpicDetail> {
  const epic = obj(obj(await read("projet", { key }))["epic"]);
  if (!epic["key"]) throw new NumeriskError("server");
  return {
    ...parseEpic(epic),
    objective: str(epic["objective"]),
    pole: str(obj(epic["pole"])["name"]),
    team: arr(epic["owners"]).map(person),
    contributors: arr(epic["contributors"]).map(person),
    followers: arr(epic["followers"]).map(person),
    tickets: arr(epic["tickets"]).map((t) => parseTicket(t, epic)),
  };
}

export async function fetchTicket(key: string): Promise<TicketDetail> {
  const ticket = parseTicketDetail(obj(await read("ticket", { key })));
  if (!ticket.key) throw new NumeriskError("server");
  return ticket;
}

export async function searchTickets(q: string): Promise<{ key: string; title: string }[]> {
  return arr(await read("chercher_ticket", { q: q.slice(0, 60) })).map((t) => ({ key: str(t["key"]), title: str(t["title"]) }));
}

export interface NewTicket {
  title: string;
  priority: Priority;
  kind?: "TICKET" | "STORY";
  epicId?: string;
  /** Sans epic : le « Hors projet » de ce pôle. */
  poleId?: string;
  parentId?: string;
  assigneeId?: string;
  dueDate?: string;
}

export async function createTicket(input: NewTicket): Promise<string> {
  const args = Object.fromEntries(Object.entries(input).filter(([, v]) => v));
  const key = str(obj(await call("creer_ticket", args))["key"]);
  if (!key) throw new NumeriskError("server");
  return key;
}

/** Champs d'un ticket qui se modifient d'ici ; `null` vide le champ. */
export interface TicketPatch {
  title?: string;
  description?: string;
  priority?: string;
  kind?: "TICKET" | "STORY";
  assigneeId?: string | null;
  parentId?: string | null;
  startDate?: string | null;
  dueDate?: string | null;
  poleIds?: string[];
  visibility?: string;
}
export const patchTicket = (id: string, patch: TicketPatch) => call("modifier_ticket", { id, ...patch });
export const followTicket = (id: string, userId: string, on: boolean) => call(on ? "suivre_ticket" : "retirer_suivi_ticket", { id, userId });
export const followEpic = (id: string, userId: string, on: boolean) => call(on ? "suivre_projet" : "retirer_suivi_projet", { id, userId });
export const blockTicket = (id: string, blockerKey: string) => call("bloquer_ticket", { id, blockerKey });
export const unblockTicket = (id: string, blockerId: string) => call("debloquer_ticket", { id, blockerId });
export const moveTicket = (id: string, columnId: string, rank: number) => call("deplacer_ticket", { id, columnId, rank });
export type EpicField = "title" | "status" | "urgency" | "priority" | "startDate" | "targetEnd" | "ownerIds" | "visibility";
export const patchEpic = (id: string, field: EpicField, value: string | string[] | null) => call("modifier_projet", { id, field, value });
export const commentTicket = (id: string, text: string) => call("commenter_ticket", { id, text });

/** Adresse d'un écran de /admin/projets dans Numérisk. */
export const webUrl = (path = "") => `${numeriskConfig()?.appUrl ?? ""}/admin/projets${path}`;
const webBase = () => webUrl("/epics/");
export const epicKeyOf = (ticketKey: string) => ticketKey.split("-").slice(0, 2).join("-");
export const epicUrl = (key: string) => webBase() + key;
export const ticketUrl = (key: string) => `${webBase()}${epicKeyOf(key)}?ticket=${key}`;
