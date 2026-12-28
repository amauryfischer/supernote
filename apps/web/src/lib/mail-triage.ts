/**
 * mail-triage — logique PURE + persistance localStorage du triage d'un thread
 * Gmail (Done / Archive / Snooze).
 *
 * Modèle mental :
 *  - "Done"    : le thread est traité → on le retire de la boîte de réception
 *                (retrait du label système `INBOX`). Gmail conserve le fil dans
 *                « Tous les messages », rien n'est supprimé.
 *  - "Archive" : sémantiquement identique côté Gmail (retrait d'`INBOX`). On
 *                garde l'action séparée parce qu'elle a une intention UX
 *                différente (« je range » vs « c'est fini »).
 *  - "Snooze"  : on retire le thread de l'inbox MAINTENANT et on note une
 *                échéance `{threadId, until}`.
 *
 * Gmail n'expose pas de primitive « snooze » : l'échéance vit dans le coffre
 * (`mail-returns`), partagée entre les appareils et avec le serveur, qui remet le
 * fil en boîte app fermée. Le localStorage n'est que la file d'attente vers le
 * coffre, et le seul stockage quand il n'y en a pas.
 *
 * Les mutations réseau (appel Gmail) vivent dans `applyTriage`, qui délègue à
 * `modifyThreadLabels` importé de `@/lib/gmail`. Le mapping action → labels est
 * isolé dans `actionToLabelOps`, 100 % pur et testé.
 */

import { modifyThreadLabels, trashThread, untrashThread } from "./gmail";
import { clearVaultReturn, RETURN_EVENTS, vaultReturns } from "./mail-returns";

/** Actions de triage exposées par la barre d'actions du thread. */
export type TriageAction = "archive" | "snooze" | "spam" | "delete";

/** Sous-ensemble géré par mutation de labels (la corbeille a son propre endpoint). */
type LabelTriageAction = Exclude<TriageAction, "delete">;

/** Label système Gmail retiré pour « sortir de la boîte de réception ». */
export const INBOX_LABEL = "INBOX";
const SPAM_LABEL = "SPAM";

/** Opérations de labels Gmail (forme attendue par `modifyThreadLabels`). */
export interface LabelOps {
  addLabelIds: string[];
  removeLabelIds: string[];
}

/**
 * Mappe une action de triage sur les opérations de labels Gmail correspondantes.
 * PUR — ne touche ni au réseau ni au localStorage. Archive et Snooze retirent
 * tous deux `INBOX` (le suivi de l'échéance est géré séparément par le store
 * snooze).
 */
export function actionToLabelOps(action: LabelTriageAction): LabelOps {
  switch (action) {
    case "archive":
    case "snooze":
      return { addLabelIds: [], removeLabelIds: [INBOX_LABEL] };
    case "spam":
      return { addLabelIds: [SPAM_LABEL], removeLabelIds: [INBOX_LABEL] };
    default: {
      // Exhaustivité : si un nouveau membre d'union est ajouté sans branche,
      // TS lèvera une erreur ici (jamais atteint au runtime).
      const never: never = action;
      throw new Error(`Action de triage inconnue : ${String(never)}`);
    }
  }
}

// ─── Store snooze (persistance localStorage, PUR sur les helpers) ─────────────

/** Une entrée de snooze : un thread à faire réapparaître à `until` (epoch ms). */
export interface SnoozeEntry {
  threadId: string;
  /** Échéance en millisecondes (Date.now()). */
  until: number;
  /** Mémorisés au report : le fil quitte le mirror au sync suivant, la liste « Reportés » n'aurait plus rien à montrer. */
  subject?: string;
  from?: string;
}

/** Clé localStorage du store snooze. */
export const SNOOZE_STORAGE_KEY = "supernote.mail.snooze";
/** Émis à chaque changement du store snooze (report, réveil, annulation). */
export const MAIL_SNOOZE_EVENT = RETURN_EVENTS.snooze;

/** Garde de type runtime : `v` est une `SnoozeEntry` exploitable. */
function isSnoozeEntry(v: unknown): v is SnoozeEntry {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  return typeof o.threadId === "string" && o.threadId.length > 0 && typeof o.until === "number" && Number.isFinite(o.until);
}

/** Fils reportés : ceux du coffre, plus ceux de cet appareil qui n'y sont pas encore. */
export function loadSnoozed(): SnoozeEntry[] {
  const local = localSnoozed();
  const mine = new Set(local.map((e) => e.threadId));
  return [
    ...local,
    ...vaultReturns("snooze")
      .filter((r) => !mine.has(r.threadId))
      .map(({ threadId, until, subject, from }) => ({ threadId, until, subject, from })),
  ];
}

/**
 * Reports pas encore versés au coffre. Tolérant : JSON invalide, valeur
 * absente, entrées malformées → renvoie un tableau (filtré). Jamais d'exception.
 */
export function localSnoozed(): SnoozeEntry[] {
  if (typeof window === "undefined") return [];
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(SNOOZE_STORAGE_KEY);
  } catch {
    return [];
  }
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isSnoozeEntry);
  } catch {
    return [];
  }
}

/**
 * Écrit les reports de cet appareil. Best-effort (quota / storage désactivé →
 * silencieux). On dédoublonne par `threadId` (la dernière entrée gagne) afin
 * qu'un re-snooze écrase l'échéance précédente.
 */
export function saveSnoozed(entries: SnoozeEntry[]): void {
  if (typeof window === "undefined") return;
  const byThread = new Map<string, SnoozeEntry>();
  for (const e of entries) {
    if (isSnoozeEntry(e)) byThread.set(e.threadId, e);
  }
  try {
    window.localStorage.setItem(SNOOZE_STORAGE_KEY, JSON.stringify([...byThread.values()]));
  } catch {
    /* quota / storage désactivé — best-effort */
  }
  window.dispatchEvent(new CustomEvent(MAIL_SNOOZE_EVENT));
}

/** Ajoute (ou remplace) une échéance de snooze pour un thread, puis persiste. */
export function addSnooze(
  threadId: string,
  until: number,
  meta: { subject?: string; from?: string } = {},
): void {
  saveSnoozed([...localSnoozed().filter((e) => e.threadId !== threadId), { threadId, until, ...meta }]);
}

/** Retire l'échéance de snooze d'un thread (no-op si absent), puis persiste. */
export function removeSnooze(threadId: string): void {
  if (!loadSnoozed().some((e) => e.threadId === threadId)) return;
  clearVaultReturn("snooze", threadId);
  saveSnoozed(localSnoozed().filter((e) => e.threadId !== threadId));
}

/**
 * Liste les threads dont l'échéance de snooze est atteinte (`until <= nowMs`).
 * PUR par rapport à `nowMs` (l'appelant injecte l'horloge → testable sans mock
 * global). Lecture seule du store.
 */
export function listDue(nowMs: number): SnoozeEntry[] {
  return loadSnoozed().filter((e) => e.until <= nowMs);
}

// ─── Calcul des échéances rapides (PUR, horloge injectée) ─────────────────────

/** Option de snooze proposée dans le Popover. */
export interface SnoozePreset {
  id: "later" | "tonight" | "tomorrow" | "weekend" | "monday";
  label: string;
  /** Calcule l'échéance (epoch ms) à partir d'une date « maintenant ». */
  computeUntil: (now: Date) => number;
}

/** Renvoie une copie de `now` à `hour:00:00.000`. PUR. */
function atHour(now: Date, hour: number): Date {
  const d = new Date(now.getTime());
  d.setHours(hour, 0, 0, 0);
  return d;
}

/**
 * « Ce soir » = 18 h aujourd'hui. Si on est déjà après 18 h, on bascule à 18 h
 * demain (sinon l'échéance serait déjà passée et le thread réapparaîtrait
 * immédiatement).
 */
export function tonight(now: Date): number {
  const target = atHour(now, 18);
  if (target.getTime() <= now.getTime()) {
    target.setDate(target.getDate() + 1);
  }
  return target.getTime();
}

/** « Demain » = 8 h le lendemain. PUR. */
export function tomorrowMorning(now: Date): number {
  const target = atHour(now, 8);
  target.setDate(target.getDate() + 1);
  return target.getTime();
}

/**
 * « Lundi prochain » = 8 h du prochain lundi STRICTEMENT futur. Si on est déjà
 * lundi, on vise le lundi de la semaine suivante (et non « tout à l'heure »).
 * PUR.
 */
export function nextMonday(now: Date): number {
  const target = atHour(now, 8);
  // getDay(): 0=dimanche … 1=lundi. Jours jusqu'au prochain lundi (1..7).
  const delta = ((1 - target.getDay() + 7) % 7) || 7;
  target.setDate(target.getDate() + delta);
  return target.getTime();
}

/**
 * « Plus tard » = dans 3 h, arrondi à l'heure pleine suivante. PUR.
 * Sert au report « je reviens dessus dans la journée » sans choisir de date.
 */
export function laterToday(now: Date): number {
  const target = new Date(now.getTime());
  target.setMinutes(0, 0, 0);
  target.setHours(target.getHours() + 3);
  return target.getTime();
}

/**
 * « Ce week-end » = samedi 9 h. Si on est déjà samedi ou dimanche, on vise le
 * samedi SUIVANT (sinon l'échéance tomberait dans le week-end en cours, voire
 * dans le passé). PUR.
 */
export function thisWeekend(now: Date): number {
  const target = atHour(now, 9);
  // getDay(): 6 = samedi. Jours jusqu'au prochain samedi strictement futur.
  const delta = ((6 - target.getDay() + 7) % 7) || 7;
  target.setDate(target.getDate() + delta);
  return target.getTime();
}

/** Presets de snooze, dans l'ordre d'affichage du Popover de la TriageBar. */
export const SNOOZE_PRESETS: readonly SnoozePreset[] = [
  { id: "tonight", label: "Ce soir", computeUntil: tonight },
  { id: "tomorrow", label: "Demain", computeUntil: tomorrowMorning },
  { id: "monday", label: "Lundi prochain", computeUntil: nextMonday },
];

/**
 * Jeu COMPLET d'échéances proposé par le menu « Reporter à… » (raccourci `h`,
 * bottom sheet mobile). Superset de `SNOOZE_PRESETS`, avec les options fines.
 */
export const SNOOZE_PRESETS_FULL: readonly SnoozePreset[] = [
  { id: "later", label: "Plus tard (3 h)", computeUntil: laterToday },
  { id: "tonight", label: "Ce soir (18 h)", computeUntil: tonight },
  { id: "tomorrow", label: "Demain (8 h)", computeUntil: tomorrowMorning },
  { id: "weekend", label: "Ce week-end (sam. 9 h)", computeUntil: thisWeekend },
  { id: "monday", label: "Lundi prochain (8 h)", computeUntil: nextMonday },
];

const DAY_INDEX: Record<string, number> = {
  dim: 0, dimanche: 0,
  lun: 1, lundi: 1,
  mar: 2, mardi: 2,
  mer: 3, mercredi: 3,
  jeu: 4, jeudi: 4,
  ven: 5, vendredi: 5,
  sam: 6, samedi: 6,
};

const DURATION_RE =
  /^(\d+)\s*(m|min|minutes?|h|heures?|d|j|jours?|w|s|sem|semaines?|mo|mois)$/;
const DAY_RE = new RegExp(`^(demain|${Object.keys(DAY_INDEX).join("|")})\\.?(?:\\s+(?:à\\s+)?(.+))?$`);
const CLOCK_RE = /^(\d{1,2})\s*(?:h\s*(\d{2})?|:\s*(\d{2}))$/;

function parseClock(s: string): { h: number; m: number } | null {
  const c = CLOCK_RE.exec(s);
  if (!c) return null;
  const h = Number(c[1]);
  const m = Number(c[2] ?? c[3] ?? 0);
  return h < 24 && m < 60 ? { h, m } : null;
}

/**
 * Saisie libre de la barre « Reporter à… », façon Shortwave. PUR.
 *  - `30m` `32h` : maintenant + durée ;
 *  - `10d`/`10j` `2w`/`2s` `3mo` : ce jour-là à 8 h (même repère que « Demain ») ;
 *  - `lun`, `ven 14h`, `demain 9h30` : prochain jour visé, 8 h par défaut ;
 *  - `à 14h`, `14h30`, `9:15` : aujourd'hui, demain si l'heure est passée.
 * `14h` seul reste une durée (32h doit dire « dans 32 heures »).
 */
export function parseSnoozeInput(raw: string, now: Date): number | null {
  const q = raw.trim().toLowerCase().replace(/\s+/g, " ");
  const until = parseSnoozeTarget(q, now);
  return until !== null && until > now.getTime() ? until : null;
}

function parseSnoozeTarget(q: string, now: Date): number | null {
  const dur = DURATION_RE.exec(q);
  if (dur) {
    const n = Number(dur[1]);
    const unit = dur[2]!;
    if (unit.startsWith("m") && !unit.startsWith("mo")) return now.getTime() + n * 60_000;
    if (unit.startsWith("h")) return now.getTime() + n * 3_600_000;
    const d = atHour(now, 8);
    if (unit.startsWith("mo")) d.setMonth(d.getMonth() + n);
    else d.setDate(d.getDate() + n * (/^[dj]/.test(unit) ? 1 : 7));
    return d.getTime();
  }

  const day = DAY_RE.exec(q);
  if (day) {
    const clock = day[2] ? parseClock(day[2]) : { h: 8, m: 0 };
    if (!clock) return null;
    const d = new Date(now.getTime());
    d.setHours(clock.h, clock.m, 0, 0);
    const target = day[1] === "demain" ? (now.getDay() + 1) % 7 : DAY_INDEX[day[1]!]!;
    d.setDate(d.getDate() + (((target - now.getDay() + 7) % 7) || 7));
    return d.getTime();
  }

  const clock = parseClock(q.replace(/^[àa] /, ""));
  if (!clock) return null;
  const d = new Date(now.getTime());
  d.setHours(clock.h, clock.m, 0, 0);
  if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1);
  return d.getTime();
}

/**
 * Échéance appliquée par le raccourci clavier `s` (report « par défaut ») :
 * demain matin. Le choix fin passe par `h` / le Popover de la TriageBar.
 */
export const DEFAULT_SNOOZE_PRESET: SnoozePreset = {
  id: "tomorrow",
  label: "Demain",
  computeUntil: tomorrowMorning,
};

// ─── Exécution réseau (effet de bord isolé) ──────────────────────────────────

/**
 * Applique une action de triage côté Gmail (mutation des labels du thread).
 * Pour `snooze`, l'appelant doit appeler `addSnooze` séparément avec l'échéance
 * choisie — cette fonction ne gère QUE la mutation réseau, afin de rester
 * facilement composable et de garder le store local en dehors du chemin réseau.
 *
 * Lève en cas d'échec réseau (propage l'erreur de `modifyThreadLabels`) →
 * l'appelant affiche un toast et restaure l'état optimiste.
 */
export async function applyTriage(
  clientId: string,
  threadId: string,
  action: TriageAction,
): Promise<void> {
  // « Supprimer » = corbeille (endpoint dédié, pas une mutation de labels).
  if (action === "delete") {
    await trashThread(clientId, threadId);
    return;
  }
  const ops = actionToLabelOps(action);
  await modifyThreadLabels(clientId, threadId, ops);
}

// ─── Annulation (undo) d'un triage ────────────────────────────────────────────

/**
 * Fil jeté (corbeille ou spam). Les labels d'un fil sont l'union de ceux de ses messages : une réponse
 * arrivée après la suppression le remet en boîte alors que les anciens messages gardent `TRASH`. PUR.
 */
export const isDiscarded = (labelIds: readonly string[], where: "TRASH" | "SPAM"): boolean =>
  labelIds.includes(where) && !labelIds.includes(INBOX_LABEL);

/**
 * Ce geste a-t-il un sens sur un fil portant ces labels ? Dans les brouillons,
 * aucun : la ligne montre un brouillon, le geste emporterait toute la conversation. PUR.
 */
export function canTriage(action: TriageAction | "todo", labelIds: readonly string[], inDrafts: boolean): boolean {
  if (inDrafts) return false;
  if (action === "archive" || action === "snooze") return labelIds.includes(INBOX_LABEL);
  if (action === "delete") return !isDiscarded(labelIds, "TRASH");
  return action === "todo" || !(isDiscarded(labelIds, SPAM_LABEL) || isDiscarded(labelIds, "TRASH"));
}

/**
 * Opérations qui défont un changement de labels. `before` = labels du fil avant
 * le geste : on ne remet que ce qui y était (un mail envoyé n'entre pas dans la
 * boîte de réception parce qu'on annule). PUR.
 */
export function undoLabelOps(change: { addLabelIds?: string[]; removeLabelIds?: string[] }, before?: readonly string[]): LabelOps {
  return {
    addLabelIds: (change.removeLabelIds ?? []).filter((id) => !before || before.includes(id)),
    removeLabelIds: (change.addLabelIds ?? []).filter((id) => !before?.includes(id)),
  };
}

/**
 * Annule un triage directement côté Gmail (sans worker) : sortie de la corbeille
 * si besoin, puis `ops` (cf. `undoLabelOps`). Lève en cas d'échec réseau.
 */
export async function undoTriage(clientId: string, threadId: string, action: TriageAction, ops: LabelOps): Promise<void> {
  if (action === "delete") await untrashThread(clientId, threadId);
  if (ops.addLabelIds.length > 0 || ops.removeLabelIds.length > 0) await modifyThreadLabels(clientId, threadId, ops);
}
