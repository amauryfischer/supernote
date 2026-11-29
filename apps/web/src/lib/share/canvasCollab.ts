import type * as Y from "yjs";
import type { Awareness } from "y-protocols/awareness";
import type { CanvasCollaboration, CanvasExcalidrawElement, CanvasPeer } from "@supernote/canvas";

/** Scène Excalidraw d'une note partagée : un élément par clé, dans le même Y.Doc que le texte. */
export const CANVAS_MAP = "canvas";
const POINTER_FIELD = "canvasPointer";
const THROTTLE_MS = 40;

type El = CanvasExcalidrawElement;

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

// Valeur écrite par un pair, donc non fiable : la clé doit porter l'élément et la version doit être un nombre.
function sharedElement(v: unknown, key: string): El | null {
  return isRecord(v) && v["id"] === key && typeof v["type"] === "string" && Number.isFinite(v["version"])
    ? (v as El)
    : null;
}

/** Même arbitrage que reconcileElements d'Excalidraw : version la plus haute, puis versionNonce le plus bas. */
function beats(a: El, b: El | null | undefined): boolean {
  if (!b) return true;
  const va = Number(a["version"]) || 0;
  const vb = Number(b["version"]) || 0;
  if (va !== vb) return va > vb;
  return (Number(a["versionNonce"]) || 0) < (Number(b["versionNonce"]) || 0);
}

export function isCanvasElement(v: unknown): v is El {
  return isRecord(v) && typeof v["id"] === "string" && typeof v["type"] === "string";
}

export function mapElements(map: Y.Map<unknown>): El[] {
  const out: El[] = [];
  map.forEach((v, k) => {
    const e = sharedElement(v, k);
    if (e) out.push(e);
  });
  return out;
}

/** Union par id ; `changed` dit si `incoming` a apporté un élément gagnant. Une absence ne supprime jamais rien. */
export function mergeElements(base: readonly El[], incoming: readonly El[]): { elements: El[]; changed: boolean } {
  const byId = new Map(base.map((e) => [e.id, e]));
  let changed = false;
  for (const e of incoming) {
    if (beats(e, byId.get(e.id))) {
      byId.set(e.id, e);
      changed = true;
    }
  }
  const elements = [...byId.values()];
  // Ordre de plan d'Excalidraw (index fractionnaire) : sans lui, l'ajout d'un pair finirait toujours au premier plan.
  if (elements.every((e) => typeof e["index"] === "string")) {
    // Comparaison par unité de code, comme Excalidraw : localeCompare mélangerait majuscules et minuscules de l'alphabet base62.
    elements.sort((a, b) => {
      const ia = String(a["index"]);
      const ib = String(b["index"]);
      return ia < ib ? -1 : ia > ib ? 1 : 0;
    });
  }
  return { elements, changed };
}

export function pushNewer(map: Y.Map<unknown>, elements: readonly El[]): void {
  const winners = elements.filter((e) => beats(e, sharedElement(map.get(e.id), e.id)));
  if (winners.length === 0) return;
  // Copie : Excalidraw mute ses éléments en place, la valeur gardée par Yjs suivrait sans jamais être republiée.
  const write = () => winners.forEach((e) => map.set(e.id, structuredClone(e)));
  if (map.doc) map.doc.transact(write);
  else write();
}

export function hasVisibleElements(elements: readonly El[]): boolean {
  return elements.some((e) => !e["isDeleted"]);
}

export type CanvasCollab = CanvasCollaboration & { destroy: () => void };

/** `user` null = lecteur : ni écriture de la scène, ni pointeur publié. */
export function createCanvasCollab(
  doc: Y.Doc,
  awareness: Awareness | null,
  user: { name: string; color: string } | null,
): CanvasCollab {
  const map = doc.getMap<unknown>(CANVAS_MAP);
  const writable = user !== null;
  if (writable && awareness) awareness.setLocalStateField("user", user);

  const remoteCbs = new Set<(elements: El[]) => void>();
  const onMap = (ev: Y.YMapEvent<unknown>) => {
    // Nos propres écritures sont déjà dans la scène.
    if (ev.transaction.local) return;
    try {
      const changed: El[] = [];
      ev.keysChanged.forEach((k) => {
        const e = sharedElement(map.get(k), k);
        if (e) changed.push(e);
      });
      if (changed.length) remoteCbs.forEach((cb) => cb(changed));
    } catch (err) {
      console.error("[canvasCollab] remote change ignored", err);
    }
  };
  map.observe(onMap);

  let pending: readonly El[] | null = null;
  let pushTimer = 0;
  const flush = () => {
    pushTimer = 0;
    const els = pending;
    pending = null;
    if (els) pushNewer(map, els);
  };

  let pointer: { x: number; y: number; button: "up" | "down" } | null = null;
  let pointerTimer = 0;
  const sendPointer = () => {
    pointerTimer = 0;
    awareness?.setLocalStateField(POINTER_FIELD, pointer);
  };

  const peers = (): CanvasPeer[] => {
    const out: CanvasPeer[] = [];
    awareness?.getStates().forEach((raw: unknown, clientId) => {
      if (clientId === awareness.clientID || !isRecord(raw)) return;
      const p = raw[POINTER_FIELD];
      const u = raw["user"];
      if (!isRecord(p) || !isRecord(u) || !Number.isFinite(p["x"]) || !Number.isFinite(p["y"])) return;
      out.push({
        id: String(clientId),
        // `user` est déjà assaini par sanitizePeerAwareness, inscrit avant nous.
        name: typeof u["name"] === "string" ? u["name"] : "Invité",
        color: typeof u["color"] === "string" ? u["color"] : "#888888",
        pointer: { x: p["x"] as number, y: p["y"] as number },
        button: p["button"] === "down" ? "down" : "up",
      });
    });
    return out;
  };

  return {
    getElements: () => mapElements(map),
    onRemoteChange: (cb) => {
      remoteCbs.add(cb);
      return () => remoteCbs.delete(cb);
    },
    pushLocal: (elements) => {
      if (!writable) return;
      pending = elements;
      if (!pushTimer) pushTimer = window.setTimeout(flush, THROTTLE_MS);
    },
    setPointer: (next) => {
      if (!writable || !awareness) return;
      pointer = next;
      if (next === null) {
        window.clearTimeout(pointerTimer);
        sendPointer();
      } else if (!pointerTimer) {
        pointerTimer = window.setTimeout(sendPointer, THROTTLE_MS);
      }
    },
    onPeersChange: (cb) => {
      if (!awareness) return () => {};
      let last = "";
      const onChange = () => {
        const list = peers();
        const key = JSON.stringify(list);
        if (key === last) return;
        last = key;
        cb(list);
      };
      awareness.on("change", onChange);
      onChange();
      return () => awareness.off("change", onChange);
    },
    destroy: () => {
      window.clearTimeout(pushTimer);
      flush();
      window.clearTimeout(pointerTimer);
      map.unobserve(onMap);
      remoteCbs.clear();
    },
  };
}
