/**
 * mail-mirror-backend — tient à jour, app fermée, la boîte partagée par le salon.
 *
 * Le serveur lit Gmail avec l'autorisation hors ligne et publie dans l'op-log les
 * mêmes entités `email_ai_cache` qu'un appareil (cf. `mail-routes.ts`) : au retour,
 * l'appareil les reçoit par la synchro au lieu de relire Gmail. Expéditeur, objet,
 * extrait et libellés seulement, jamais le corps.
 *
 * Il n'amorce rien : sans boîte déjà publiée par un appareil, il ne fait rien.
 *
 * Curseur propre au serveur : un appareil avance le curseur partagé dès qu'il a tiré
 * l'historique, le reprendre ferait manquer ce qu'il n'a pas publié.
 */

import { randomUUID } from "node:crypto";

export const CLIENT_ID = "server-mail";
const TYPE_ID = "email_ai_cache";
const STATE_THREAD_ID = "__state";
const THREAD_QS = "format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Bcc";
// `threads.get` coûte 40 unités sur les 6 000 par minute partagées avec les appareils.
const SLICE = 25;
const SLICE_GAP_MS = 60_000;
const CONCURRENCY = 5;
const QUOTA_PAUSE_MS = 5 * 60_000;

const isId = (v) => typeof v === "string" && /^\d+$/.test(v);
const atLeast = (a, b) => isId(a) && isId(b) && BigInt(a) >= BigInt(b);

export const entityIdOf = (email, threadId) => `eac_${email.replace(/[^a-zA-Z0-9]/g, "_")}_${threadId}`;
export const fieldsOf = (op) => (op?.kind === "upsert" ? (op.payload?.fields ?? {}) : {});
export const inInbox = (op) => String(fieldsOf(op).eac_label_ids ?? "").includes('"INBOX"');

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };

/** Gmail échappe l'extrait en HTML ; une seule passe, comme `decodeSnippet` côté app. */
function decodeSnippet(s) {
  return s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (all, dec, hex, name) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? all;
    const code = dec ? Number(dec) : parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}

function parseAddress(raw) {
  const s = raw.trim();
  const m = s.match(/^(.*?)\s*<([^>]+)>$/);
  return m ? { name: m[1].trim().replace(/^"|"$/g, ""), email: m[2].trim() } : { name: s, email: s };
}

/** ⚠️ Jumeau de `lib/mail-digest.ts` : un texte JSON différent ferait republier chaque fil sans fin. */
function digestOf(messages) {
  const read = messages.map((m) => {
    const header = (name) => m.payload?.headers?.find((h) => h.name.toLowerCase() === name)?.value ?? "";
    return {
      from: parseAddress(header("from")),
      to: ["to", "cc", "bcc"].map(header).join(),
      at: Date.parse(header("date")) || 0,
      order: Number(m.internalDate) || 0,
      mine: !!m.labelIds?.includes("SENT"),
      unread: !!m.labelIds?.includes("UNREAD"),
      file: m.payload?.mimeType === "multipart/mixed",
    };
  });
  const last = read.at(-1);
  if (!last) return "";
  const people = new Map();
  for (const m of read) {
    const key = m.from.email.toLowerCase();
    const known = people.get(key);
    if (!known && people.size >= 12) continue;
    const fresh = m.unread || known?.fresh;
    people.set(key, { name: known?.name || m.from.name, email: m.from.email, ...(fresh ? { fresh: true } : {}) });
  }
  const turn = read[read.findLastIndex((m) => m.mine !== last.mine) + 1];
  const to = new Set(read.every((m) => m.mine) ? read.flatMap((m) => m.to.toLowerCase().match(/[^\s<>,;:"\\]+@[^\s<>,;:"\\]+/g) ?? []) : []);
  for (const email of people.keys()) to.delete(email);
  return JSON.stringify({
    at: last.at,
    ...(last.order ? { order: last.order } : {}),
    count: read.length,
    people: [...people.values()],
    turnAt: turn.at,
    ...(to.size > 0 ? { to: [...to].slice(0, 12) } : {}),
    ...(read.some((m) => m.file) ? { file: true } : {}),
  });
}

/** Mêmes valeurs que `buildThreadListItem` + `mailSyncUpsert` : un écart de date ferait relire le corps du fil. */
function threadFields(thread) {
  const messages = thread.messages ?? [];
  const last = messages.at(-1);
  const header = (name) => last?.payload?.headers?.find((h) => h.name.toLowerCase() === name)?.value ?? "";
  const from = parseAddress(header("from"));
  const at = Date.parse(header("date"));
  return {
    eac_subject: header("subject") || "(sans objet)",
    eac_from_name: from.name,
    eac_from_email: from.email,
    eac_snippet: decodeSnippet(thread.snippet ?? last?.snippet ?? ""),
    eac_date: Number.isNaN(at) ? "" : new Date(at).toISOString(),
    eac_internal_date: Number.isNaN(at) ? 0 : at,
    eac_label_ids: JSON.stringify([...new Set(messages.flatMap((m) => m.labelIds ?? []))]),
    eac_thread_history_id: thread.historyId ? String(thread.historyId) : "",
    eac_digest: digestOf(messages),
  };
}

/**
 * Historique rejoué par fil, comme `listHistory` côté app : `inbox` = un message touché
 * y est encore, `structural` = message arrivé ou parti, ou retour en boîte (le reste
 * n'est que lecture, étoile ou libellé). `null` si le curseur a expiré.
 */
async function readHistory(gmail, startHistoryId) {
  const threads = new Map();
  const touch = (message, recordId) => {
    if (!message?.threadId) return null;
    let t = threads.get(message.threadId);
    if (!t) threads.set(message.threadId, (t = { last: "", structural: false, messages: new Map() }));
    if (recordId) t.last = String(recordId);
    return t;
  };
  let historyId = startHistoryId;
  let pageToken = "";
  do {
    let page;
    try {
      page = await gmail(`history?startHistoryId=${startHistoryId}&maxResults=500${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`);
    } catch (err) {
      if (err?.status === 404) return null;
      throw err;
    }
    for (const h of page.history ?? []) {
      for (const m of h.messages ?? []) touch(m, h.id);
      for (const { message } of h.messagesAdded ?? []) {
        const t = touch(message, h.id);
        if (!t) continue;
        t.structural = true;
        if (message.labelIds) t.messages.set(message.id, message.labelIds.includes("INBOX"));
      }
      for (const [changes, present] of [[h.labelsAdded, true], [h.labelsRemoved, false]]) {
        for (const { message, labelIds } of changes ?? []) {
          const t = touch(message, h.id);
          if (!t) continue;
          if (labelIds?.includes("INBOX")) {
            t.messages.set(message.id, present);
            if (present) t.structural = true;
          } else if (message.labelIds) t.messages.set(message.id, message.labelIds.includes("INBOX"));
        }
      }
      for (const { message } of h.messagesDeleted ?? []) {
        const t = touch(message, h.id);
        if (!t) continue;
        t.structural = true;
        t.messages.set(message.id, false);
      }
    }
    if (page.historyId) historyId = String(page.historyId);
    pageToken = page.nextPageToken ?? "";
  } while (pageToken);
  for (const t of threads.values()) {
    t.inbox = [...t.messages.values()].includes(true);
    t.left = t.messages.size > 0 && !t.inbox;
  }
  return { historyId, threads };
}

/**
 * @param gmailFor     (email) → (path) → JSON Gmail, ou `null` sans autorisation serveur
 * @param listVaults   (email) → salons liés à cette adresse
 * @param vaultProtected (vault) → le salon a un mot de passe (un salon libre se lit avec son seul nom)
 * @param cursors      { get(email, vault), set(email, vault, historyId) }
 * @param latestOp     (vault, entityId) → op gagnante de l'entité, ou `null`
 * @param publishOps   (vault, ops) → écrit dans l'op-log et diffuse
 */
export function createMailMirror({ gmailFor, listVaults, vaultProtected, cursors, latestOp, publishOps, sliceGapMs = SLICE_GAP_MS }) {
  const running = new Map(); // email → passe demandée pendant la passe en cours ({ full }) ou null
  const pausedUntil = new Map(); // email → fin de la pause après un refus de quota

  /** Op prête à publier, ou `null` si l'op-log en sait déjà autant. `fields` nul = sorti de la boîte. */
  async function buildOp(vault, email, threadId, fields, seenAt) {
    const entityId = entityIdOf(email, threadId);
    // Relue au dernier moment : un appareil a pu publier pendant la lecture Gmail.
    const prev = await latestOp(vault, entityId);
    const known = fieldsOf(prev).eac_thread_history_id;
    // La plus récente gagne côté appareil : jamais avant l'op déjà publiée, même horloge décalée.
    const ts = Math.max(Date.now(), (prev?.ts ?? 0) + 1);
    const base = { opId: `${ts.toString(36)}-${randomUUID()}`, clientId: CLIENT_ID, entityId, ts };
    if (!fields) {
      if (prev?.kind !== "upsert" || (isId(known) && !atLeast(seenAt, known))) return null;
      return { ...base, kind: "delete" };
    }
    if (inInbox(prev) && atLeast(known, fields.eac_thread_history_id)) return null;
    const updatedAt = new Date(ts).toISOString();
    return {
      ...base,
      kind: "upsert",
      payload: {
        id: entityId,
        typeId: TYPE_ID,
        typeName: TYPE_ID,
        filePath: `@system/email-ai/${threadId}`,
        // Catégorie et résumé IA vivent sur la même entité : à conserver.
        fields: { eac_thread_id: threadId, eac_account_email: email, ...fieldsOf(prev), ...fields },
        body: "",
        tags: [],
        createdAt: prev?.payload?.createdAt ?? updatedAt,
        updatedAt,
      },
    };
  }

  async function publish(vault, email, changes, seenAt) {
    const ops = [];
    for (const [threadId, fields] of changes) {
      const op = await buildOp(vault, email, threadId, fields, seenAt);
      if (op) ops.push(op);
    }
    if (ops.length > 0) await publishOps(vault, ops);
    return ops.length;
  }

  /**
   * `full` : relit aussi les fils dont seuls les libellés ont bougé. Sinon ils attendent la
   * passe périodique, l'appareil qui trie les a le plus souvent déjà publiés d'ici là.
   */
  async function updateVault(gmail, email, vault, full, readThread) {
    const shared = fieldsOf(await latestOp(vault, entityIdOf(email, STATE_THREAD_ID))).eac_history_id;
    if (!isId(shared)) return;
    const own = await cursors.get(email, vault);
    const start = isId(own) ? own : shared;
    const hist = await readHistory(gmail, start);
    if (!hist) {
      // Curseur expiré : repartir de celui des appareils, qui réconcilient eux-mêmes.
      if (isId(own)) await cursors.set(email, vault, null);
      return;
    }

    // Déjà publié après son dernier changement, le plus souvent par l'appareil qui l'a fait.
    const upToDate = (op, threadId) => inInbox(op) && atLeast(fieldsOf(op).eac_thread_history_id, hist.threads.get(threadId).last);
    const toRead = [];
    const left = [];
    let gone = [];
    let postponed = false;
    for (const [threadId, t] of hist.threads) {
      const op = await latestOp(vault, entityIdOf(email, threadId));
      const mirrored = inInbox(op);
      if (upToDate(op, threadId) || (!mirrored && !t.inbox)) continue;
      if (t.left) left.push(threadId);
      else if (full || t.structural || !mirrored) toRead.push(threadId);
      else postponed = true;
    }

    // Départ confirmé par la liste : l'historique ignore un message plus ancien resté en boîte.
    if (left.length > 0) {
      const page = await gmail("threads?q=in%3Ainbox&maxResults=500");
      const listed = page.nextPageToken ? null : new Set((page.threads ?? []).map((t) => t.id));
      gone = left.filter((id) => listed && !listed.has(id));
      toRead.push(...left.filter((id) => !gone.includes(id)));
      await publish(vault, email, gone.map((id) => [id, null]), hist.historyId);
    }

    // Les plus récents d'abord, par tranches publiées aussitôt : une passe interrompue garde ce qu'elle a lu.
    const at = (id) => (isId(hist.threads.get(id).last) ? BigInt(hist.threads.get(id).last) : 0n);
    toRead.sort((a, b) => (at(b) > at(a) ? 1 : at(b) < at(a) ? -1 : 0));
    for (let i = 0; i < toRead.length; i += SLICE) {
      if (i > 0) await new Promise((resolve) => setTimeout(resolve, sliceGapMs));
      const changes = [];
      const slice = [];
      for (const id of toRead.slice(i, i + SLICE)) {
        if (!upToDate(await latestOp(vault, entityIdOf(email, id)), id)) slice.push(id);
      }
      for (let j = 0; j < slice.length; j += CONCURRENCY) {
        changes.push(...(await Promise.all(slice.slice(j, j + CONCURRENCY).map(async (id) => [id, await readThread(id)]))));
      }
      await publish(vault, email, changes, hist.historyId);
    }

    if (toRead.length + gone.length > 0) {
      console.log(`[mail-mirror] ${toRead.length} fil(s) à jour, ${gone.length} départ(s)`);
    }

    // Curseurs en dernier, et seulement si tout est publié : l'appareil qui l'adopte ne relira pas l'historique.
    if (postponed) {
      if (!isId(own)) await cursors.set(email, vault, start);
      return;
    }
    if (hist.threads.size > 0) {
      const state = await latestOp(vault, entityIdOf(email, STATE_THREAD_ID));
      if (!atLeast(fieldsOf(state).eac_history_id, hist.historyId)) {
        const op = await buildOp(vault, email, STATE_THREAD_ID, { eac_history_id: hist.historyId }, hist.historyId);
        if (op) await publishOps(vault, [op]);
      }
    }
    await cursors.set(email, vault, hist.historyId);
  }

  async function pass(email, full) {
    const gmail = await gmailFor(email);
    if (!gmail) return;
    const reads = new Map(); // un même fil n'est lu qu'une fois pour tous les salons
    const readThread = (id) => {
      let read = reads.get(id);
      if (!read) {
        read = gmail(`threads/${encodeURIComponent(id)}?${THREAD_QS}`).then(
          (thread) => {
            const fields = threadFields(thread);
            return fields.eac_label_ids.includes('"INBOX"') ? fields : null;
          },
          (err) => {
            if (err?.status === 404) return null;
            throw err;
          },
        );
        reads.set(id, read);
      }
      return read;
    };
    for (const vault of await listVaults(email)) {
      if (await vaultProtected(vault)) await updateVault(gmail, email, vault, full, readThread);
    }
  }

  /** Une passe à la fois par adresse ; une demande reçue pendant une passe en relance une seule. */
  async function update(email, { full = false } = {}) {
    if (running.has(email)) {
      running.set(email, { full: full || Boolean(running.get(email)?.full) });
      return;
    }
    if ((pausedUntil.get(email) ?? 0) > Date.now()) return;
    let next = { full };
    try {
      while (next) {
        running.set(email, null);
        await pass(email, next.full);
        next = running.get(email);
      }
    } catch (err) {
      // Curseur resté en place : la passe suivante reprend, les fils déjà publiés sont sautés.
      if (err?.status === 429 || err?.status === 403) pausedUntil.set(email, Date.now() + QUOTA_PAUSE_MS);
      console.warn(`[mail-mirror] passe interrompue (${err?.message ?? err})`);
    } finally {
      running.delete(email);
    }
  }

  return { update };
}
