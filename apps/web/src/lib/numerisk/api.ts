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
  epicKey: string;
  epicTitle: string;
}

export interface EpicDetail extends EpicItem {
  objective: string;
  pole: string;
  team: Person[];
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

export interface TicketDetail extends TicketItem {
  description: string;
  columnId: string;
  rank: number;
  createdAt: string;
  comments: Comment[];
  columns: Column[];
  blockedBy: string[];
  siblings: Sibling[];
}

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Raw) : {});
const arr = (v: unknown): Raw[] => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" ? v : 0);

function parseTicket(raw: Raw, epic: Raw = obj(raw["epic"])): TicketItem {
  return {
    id: str(raw["id"]),
    key: str(raw["key"]),
    title: str(raw["title"]),
    story: raw["kind"] === "STORY",
    parentId: str(raw["parentId"]),
    dueDate: str(raw["dueDate"]).slice(0, 10),
    priority: str(raw["priority"]),
    column: str(obj(raw["column"])["name"]),
    category: str(obj(raw["column"])["category"]),
    assignee: str(obj(raw["assignee"])["name"]),
    epicKey: str(epic["key"]),
    epicTitle: str(epic["title"]),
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
    startDate: maybe(raw, "startDate", (v) => str(v).slice(0, 10)),
    targetEnd: str(raw["targetEnd"]).slice(0, 10),
    driveUrl: maybe(raw, "driveUrl", (v) => (/^https?:\/\//i.test(str(v)) ? str(v) : "")),
    lastActivity: maybe(raw, "lastActivity", (v) => str(v).slice(0, 10)),
    pole: maybe(raw, "pole", (v) => str(obj(v)["name"])),
    theme: maybe(raw, "theme", (v) => (str(obj(v)["id"]) ? { id: str(obj(v)["id"]), name: str(obj(v)["name"]) } : null)),
    stories: maybe(raw, "stories", (v) => (num(obj(v)["total"]) ? { done: num(obj(v)["done"]), total: num(obj(v)["total"]) } : null)),
    owners: arr(raw["owners"]).map((o) => str(o["name"])),
  };
}

function parseTicketDetail(raw: Raw): TicketDetail {
  const epic = obj(raw["epic"]);
  const own = arr(epic["columns"]);
  const columns = (own.length ? own : arr(obj(epic["pole"])["columns"]))
    .map((c) => ({ id: str(c["id"]), name: str(c["name"]), category: str(c["category"]), position: num(c["position"]) }))
    .sort((a, b) => a.position - b.position);
  return {
    ...parseTicket(raw, epic),
    description: str(raw["description"]),
    columnId: str(raw["columnId"]),
    rank: num(raw["rank"]),
    createdAt: str(raw["createdAt"]),
    comments: arr(raw["comments"]).map((c) => ({
      id: str(c["id"]),
      text: str(c["text"]),
      createdAt: str(c["createdAt"]),
      author: str(obj(c["author"])["name"]),
    })),
    columns,
    blockedBy: arr(raw["blockedBy"]).map((b) => str(b["key"]) || str(obj(b["blocker"])["key"])).filter(Boolean),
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
export const fetchPeople = async (): Promise<Person[]> =>
  arr(obj(await read("personnes"))["people"]).map((p) => ({ id: str(p["id"]), name: str(p["name"]) }));

export async function fetchEpic(key: string): Promise<EpicDetail> {
  const epic = obj(obj(await read("projet", { key }))["epic"]);
  if (!epic["key"]) throw new NumeriskError("server");
  return {
    ...parseEpic(epic),
    objective: str(epic["objective"]),
    pole: str(obj(epic["pole"])["name"]),
    team: arr(epic["owners"]).map((o) => ({ id: str(o["id"]), name: str(o["name"]) })),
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
  epicId: string;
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

export const describeTicket = (id: string, description: string) => call("modifier_ticket", { id, description });
export const moveTicket = (id: string, columnId: string, rank: number) => call("deplacer_ticket", { id, columnId, rank });
export type EpicField = "title" | "status" | "urgency" | "priority" | "targetEnd" | "ownerIds";
export const patchEpic = (id: string, field: EpicField, value: string | string[] | null) => call("modifier_projet", { id, field, value });
export const commentTicket = (id: string, text: string) => call("commenter_ticket", { id, text });

const webBase = () => `${numeriskConfig()?.appUrl ?? ""}/admin/projets/epics/`;
export const epicKeyOf = (ticketKey: string) => ticketKey.split("-").slice(0, 2).join("-");
export const epicUrl = (key: string) => webBase() + key;
export const ticketUrl = (key: string) => `${webBase()}${epicKeyOf(key)}?ticket=${key}`;
