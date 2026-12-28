/**
 * Supernote Service Worker — offline-first app shell cache.
 *
 * Strategy:
 *   - Install: pre-cache the HTML shell + critical assets
 *   - Activate: delete old caches
 *   - Fetch: cache-first for static assets, network-first for navigation
 *
 * This is a plain JS file placed in public/ so Next.js serves it at /sw.js.
 * It must NOT be transpiled by webpack (hence not in src/).
 */

const CACHE_VERSION = "supernote-v12-minimal-headers";
// Cache dédié au partage PWA (share-target) : jamais purgé à l'activation,
// son entrée "pending" survit jusqu'à ce que la route /share la consomme.
const SHARE_INBOX_CACHE = "share-inbox";

const text = (v) => (typeof v === "string" ? v : "");

// We must rebuild Responses before caching: Vite preview (and several CDNs)
// expose `Content-Encoding: gzip` to the SW even though the body has already
// been decompressed by the browser. Chrome accepts this for `fetch()` but
// rejects it for ESM `import()` with the cryptic "Failed to fetch dynamically
// imported module". We also drop other hop-by-hop / cache-validating headers
// that can confuse Chrome's module loader (no-cache forces a revalidation
// the offline page can't satisfy; vary: Origin tightens match strictness).
// Only the content-type is preserved so MIME sniffing keeps working.
async function cacheCleanResponse(cache, request, response) {
  if (!response.ok || response.status !== 200) return;
  const body = await response.arrayBuffer();
  const contentType = response.headers.get("content-type");
  const headers = contentType ? { "Content-Type": contentType } : undefined;
  await cache.put(
    request,
    new Response(body, {
      status: 200,
      statusText: "OK",
      headers,
    }),
  );
}

// `self.__WB_MANIFEST` is replaced at build time by vite-plugin-pwa with the
// list of every hashed asset Vite emitted (JS chunks, CSS, fonts, wasm, …).
// In dev the property is undefined — we register no SW in dev anyway, but
// guard against it so this file stays valid JavaScript when served raw.
const PRECACHE_ENTRIES = self.__WB_MANIFEST || [];
const PRECACHE_URLS = (() => {
  const urls = new Set(["/", "/manifest.json"]);
  for (const entry of PRECACHE_ENTRIES) {
    urls.add(typeof entry === "string" ? entry : entry.url);
  }
  return Array.from(urls);
})();

// ── Install ───────────────────────────────────────────────────────────────────

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_VERSION);
      // Fetch + cache each entry through `cacheCleanResponse` so the stored
      // body has no stale `content-encoding` header. `cache.add()` would reuse
      // the raw Response and break ESM `import()` later.
      await Promise.allSettled(
        PRECACHE_URLS.map(async (url) => {
          const request = new Request(url, { cache: "reload" });
          const response = await fetch(request);
          await cacheCleanResponse(cache, request, response);
        }),
      );
      await self.skipWaiting();
    })(),
  );
});

// ── Activate ──────────────────────────────────────────────────────────────────

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_VERSION && key !== SHARE_INBOX_CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

// ── Fetch ─────────────────────────────────────────────────────────────────────

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Cible du Web Share Target API : range le FormData en Cache Storage et
  // redirige vers /share, qui crée la note Inbox (pas de fenêtre ouverte par
  // l'OS avant la réponse, donc pas d'autre moyen de faire traverser les
  // fichiers/texte partagés jusqu'à la page).
  if (request.method === "POST" && url.pathname === "/share-target") {
    event.respondWith(
      (async () => {
        const form = await request.formData();
        const files = [];
        for (const file of form.getAll("files")) {
          if (!(file instanceof File) || !file.type.startsWith("image/")) continue;
          const bytes = new Uint8Array(await file.arrayBuffer());
          let bin = "";
          for (const b of bytes) bin += String.fromCharCode(b);
          files.push({ name: file.name, type: file.type, dataUrl: `data:${file.type};base64,${btoa(bin)}` });
        }
        const shared = { title: text(form.get("title")), text: text(form.get("text")), url: text(form.get("url")), files };
        const cache = await caches.open(SHARE_INBOX_CACHE);
        await cache.put("/share-target/pending", new Response(JSON.stringify(shared), { headers: { "Content-Type": "application/json" } }));
        // "partage" et non "share" : /share sert share.html (page invitée du
        // partage par lien), pas la route SPA.
        return Response.redirect("/partage?pending=1", 303);
      })(),
    );
    return;
  }

  // Only handle same-origin requests
  if (url.origin !== self.location.origin) return;

  // /admin : jamais en cache (liste des espaces) et prompt Basic Auth natif.
  if (url.pathname.startsWith("/api/") || url.pathname === "/admin" || url.pathname.startsWith("/s/")) return;
  // Retour de connexion Numérisk : l'adresse porte un code à usage unique.
  if (url.pathname === "/numerisk/callback") return;
  // Defense-in-depth: never touch Vite dev server modules. If a stale install
  // ever races with `pnpm dev` on the same origin, we must not cache or serve
  // these — they only exist while the dev server is running.
  if (
    url.pathname.startsWith("/@vite/") ||
    url.pathname.startsWith("/@react-refresh") ||
    url.pathname.startsWith("/@id/") ||
    url.pathname.startsWith("/@fs/") ||
    url.pathname.startsWith("/src/") ||
    url.pathname.startsWith("/node_modules/.vite/")
  ) {
    return;
  }

  // Static assets: cache-first
  // `/assets/` is where Vite emits hashed JS/CSS bundles in prod builds —
  // without this, an installed PWA loads the cached HTML shell offline but
  // can't fetch its own bundles, ending up on a blank page.
  if (
    url.pathname.startsWith("/assets/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname.startsWith("/wasm/") ||
    url.pathname.endsWith(".js") ||
    url.pathname.endsWith(".css") ||
    url.pathname.endsWith(".png") ||
    url.pathname.endsWith(".svg") ||
    url.pathname.endsWith(".ico") ||
    url.pathname.endsWith(".woff2")
  ) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then(async (response) => {
          const clone = response.clone();
          const cache = await caches.open(CACHE_VERSION);
          cacheCleanResponse(cache, request, clone);
          return response;
        });
      }),
    );
    return;
  }

  // Navigation requests: network-first, fallback to cached shell
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then(async (response) => {
          const clone = response.clone();
          const cache = await caches.open(CACHE_VERSION);
          cacheCleanResponse(cache, request, clone);
          return response;
        })
        .catch(() => caches.match("/").then((cached) => cached ?? Response.error())),
    );
    return;
  }

  // Everything else: network with cache fallback
  event.respondWith(
    fetch(request).catch(() => caches.match(request).then((cached) => cached ?? Response.error())),
  );
});

// ── Periodic Background Sync ────────────────────────────────────────────────
//
// Chromium-only feature (Chrome / Edge / Brave on installed PWAs). The browser
// wakes the SW at OS-chosen intervals — minimum 12 hours per the spec, in
// practice 12h–24h on desktop Chrome. We CAN'T request a 1-minute tick: the
// browser throttles aggressively to protect battery.
//
// When the periodicsync event fires we look for an open client and ask it to
// drive an engine tick + catch-up. If no client is open, we fall back to a
// notification inviting the user to open the app, which on click reopens the
// PWA — the boot-time catch-up then handles missed runs.

const PERIODIC_SYNC_TAG = "supernote-automation-tick";

self.addEventListener("periodicsync", (event) => {
  if (event.tag !== PERIODIC_SYNC_TAG) return;
  event.waitUntil(handlePeriodicSync());
});

async function handlePeriodicSync() {
  const clientsList = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });

  if (clientsList.length > 0) {
    // A tab is open — even backgrounded. Ask it to nudge the vault worker.
    for (const client of clientsList) {
      client.postMessage({ type: "AUTOMATION_PERIODIC_TICK" });
    }
    return;
  }

  // No open client — show a low-priority notification that, on click, opens
  // the PWA so the boot catch-up flow runs.
  try {
    await self.registration.showNotification("Supernote", {
      body: "Routines à exécuter — ouvrir l'app pour rattraper.",
      tag: "supernote-routines-pending",
      silent: true,
      requireInteraction: false,
      data: { reason: "periodic-sync" },
    });
  } catch (err) {
    // Notification permission not granted — nothing more we can do.
    console.warn("[sw] showNotification refused", err);
  }
}

// ── Web Push ──────────────────────────────────────────────────────────────────

// Revérifiés ici : le SW ouvre des fenêtres avec ces valeurs.
function internalPath(url) {
  try {
    const u = new URL(url, self.location.origin);
    return u.origin === self.location.origin ? u.pathname + u.search + u.hash : "/";
  } catch {
    return "/";
  }
}

function httpsUrl(url) {
  try {
    return new URL(url).protocol === "https:" ? url : "";
  } catch {
    return "";
  }
}

async function relayToVisibleWindow(payload) {
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const visible = windows.find((c) => c.visibilityState === "visible");
  if (visible) visible.postMessage({ type: "PUSH_RECEIVED", payload });
}

// Base dédiée au pont page → SW (jeton Gmail, historyId, badge) : jamais la
// base des handles de coffre, pour ne pas faire évoluer sa version.
function kv(mode, fn) {
  return new Promise((resolve) => {
    const open = indexedDB.open("supernote-sw", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("kv");
    open.onerror = () => resolve(undefined);
    open.onsuccess = () => {
      const db = open.result;
      const req = fn(db.transaction("kv", mode).objectStore("kv"));
      req.onsuccess = () => {
        resolve(req.result);
        db.close();
      };
      req.onerror = () => {
        resolve(undefined);
        db.close();
      };
    };
  });
}
const kvGet = (key) => kv("readonly", (s) => s.get(key));
const kvSet = (key, value) => kv("readwrite", (s) => s.put(value, key));

async function gmailToken() {
  const t = await kvGet("gmailToken");
  return t && typeof t.token === "string" && t.expiresAt > Date.now() + 60_000 ? t.token : "";
}

async function gmail(token, path, init = {}) {
  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
  });
  if (!res.ok) throw new Error(`gmail ${res.status}`);
  return res.status === 204 ? null : res.json();
}

async function setBadge(n) {
  await kvSet("badgeCount", n);
  if ("setAppBadge" in self.navigator) await (n > 0 ? self.navigator.setAppBadge(n) : self.navigator.clearAppBadge()).catch(() => undefined);
}

const senderName = (from) => (from.match(/^\s*"?([^"<]+?)"?\s*</)?.[1] ?? from).trim();

const BADGE_ICON = "/icons/badge-96.png";
const later = (ms, title) => ({ action: `later:${ms}`, title });

// Android n'affiche que 2 actions.
function actionsFor(category, joinUrl) {
  if (category === "reminder" || category === "habit") return [{ action: "done", title: "Fait" }, later(3_600_000, "Dans 1 h")];
  if (category === "event") return [...(joinUrl ? [{ action: "join", title: "Rejoindre" }] : []), later(300_000, "Dans 5 min")];
  if (category === "followup" || category === "snooze") return [later(10_800_000, "Dans 3 h")];
  if (category === "mail") return [{ action: "archive", title: "Archiver" }, later(10_800_000, "Dans 3 h")];
  return [];
}

// « later:habit:<id> » revient avec les actions de l'habitude.
function categoryOf(tag) {
  const parts = tag.split(":");
  return (parts[0] === "later" ? parts[1] : parts[0]) ?? "";
}

async function serverPost(path, body) {
  const sub = await self.registration.pushManager.getSubscription();
  if (!sub) throw new Error("no subscription");
  const res = await fetch(`${text(await kvGet("pushServer"))}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ endpoint: sub.endpoint, ...body }),
  });
  if (!res.ok) throw new Error(`${path} ${res.status}`);
  return res.json().catch(() => ({}));
}

const threadUrl = (threadId) => `/mail?thread=${encodeURIComponent(threadId)}`;

async function notifyMail(items, badge, close = [], silent = false) {
  await setBadge(badge);
  for (const threadId of close) {
    (await self.registration.getNotifications({ tag: `mail:${threadId}` })).forEach((n) => n.close());
  }
  const seen = new Set((await kvGet("mailSeen")) || []);
  // Un mail déjà montré ne revient jamais, même balayé : chaque push porte l'état entier.
  const fresh = items.filter((i) => !i.messageId || !seen.has(i.messageId));
  if (fresh.length === 0) {
    // Rien de neuf, mais Chrome et Safari exigent une notification par push.
    await self.registration.showNotification("Supernote", { tag: "mail-sync", silent: true });
    (await self.registration.getNotifications({ tag: "mail-sync" })).forEach((n) => n.close());
    return;
  }
  for (const [index, item] of fresh.entries()) {
    // Une seule vibration par push, même au retour du réseau avec plusieurs mails.
    const quiet = silent || index > 0;
    await self.registration.showNotification(item.from || "Nouveau mail", {
      body: item.subject,
      tag: `mail:${item.threadId}`,
      renotify: !quiet,
      silent: quiet,
      ...(quiet || item.cls !== "person" ? {} : { vibrate: [80, 40, 80] }),
      icon: "/icons/icon-192.png",
      badge: BADGE_ICON,
      data: { kind: "mail", url: threadUrl(item.threadId), threadId: item.threadId },
      actions: actionsFor("mail", ""),
    });
  }
  const ids = fresh.map((i) => i.messageId).filter(Boolean);
  if (ids.length) await kvSet("mailSeen", [...seen, ...ids].slice(-200));
}

function genericMail(silent = false) {
  return self.registration.showNotification("Du nouveau dans ta boîte", {
    tag: "mail-new",
    silent,
    icon: "/icons/icon-192.png",
    data: { url: "/mail", kind: "mail" },
  });
}

async function showMail(data) {
  // Le serveur a lu Gmail avec son refresh token : rien à redemander.
  if (Array.isArray(data.items)) {
    // Garde le repli par jeton amorcé si le serveur perd un jour son refresh token.
    if (text(data.historyId)) await kvSet("mailHistoryId", text(data.historyId));
    // `recent` porte l'état entier (rattrapage hors réseau) ; `items` seul vient d'un serveur d'avant la refonte.
    const items = (Array.isArray(data.recent) ? data.recent : data.items).map((i) => ({
      from: text(i?.from), subject: text(i?.subject), threadId: text(i?.threadId), messageId: text(i?.messageId), cls: text(i?.cls),
    }));
    const close = Array.isArray(data.close) ? data.close.map(text).filter(Boolean) : [];
    return notifyMail(items, Number.isFinite(data.badge) ? data.badge : 0, close, data.silent === true);
  }
  const token = await gmailToken();
  if (!token) {
    await setBadge(((await kvGet("badgeCount")) || 0) + 1);
    return genericMail(data.silent === true);
  }
  try {
    const since = (await kvGet("mailHistoryId")) || text(data.historyId);
    const hist = await gmail(token, `history?startHistoryId=${encodeURIComponent(since)}&historyTypes=messageAdded&labelId=INBOX`);
    const added = (hist?.history ?? [])
      .flatMap((h) => h.messagesAdded ?? [])
      .map((m) => m.message)
      .filter((m) => m?.labelIds?.includes("INBOX"))
      .slice(0, 5);
    if (hist?.historyId) await kvSet("mailHistoryId", String(hist.historyId));
    const inbox = await gmail(token, "labels/INBOX");
    const metas = await Promise.all(
      added.map((m) => gmail(token, `messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`)),
    );
    const header = (m, name) => m.payload?.headers?.find((h) => h.name === name)?.value ?? "";
    return notifyMail(
      metas.map((m) => ({ from: senderName(header(m, "From")), subject: header(m, "Subject"), threadId: m.threadId, messageId: m.id })),
      inbox?.threadsUnread ?? inbox?.messagesUnread ?? 0,
      [],
      data.silent === true,
    );
  } catch {
    return genericMail(data.silent === true);
  }
}

self.addEventListener("push", (event) => {
  let data = {};
  try {
    const parsed = event.data ? event.data.json() : null;
    if (parsed && typeof parsed === "object") data = parsed;
  } catch {
    /* charge illisible : notification générique */
  }
  const payload = {
    title: text(data.title) || "Supernote",
    body: text(data.body),
    url: internalPath(text(data.url) || "/"),
    tag: text(data.tag),
    joinUrl: httpsUrl(text(data.joinUrl)),
  };
  event.waitUntil(
    (async () => {
      await relayToVisibleWindow(payload);
      if (data.kind === "mail") {
        await showMail(data);
        return;
      }
      // Toujours afficher : Safari révoque la permission d'un site qui reçoit un push sans notification.
      const category = categoryOf(payload.tag);
      const silent = data.silent === true;
      const threadId = category === "mail" ? payload.tag.split(":").pop() : "";
      await self.registration.showNotification(payload.title, {
        body: payload.body,
        tag: payload.tag || undefined,
        // Même tag qu'un rappel encore affiché : sans renotify, le remplacement serait muet.
        renotify: Boolean(payload.tag) && !silent,
        silent,
        icon: "/icons/icon-192.png",
        badge: BADGE_ICON,
        ...(Number.isFinite(data.at) ? { timestamp: data.at } : {}),
        data: { url: payload.url, joinUrl: payload.joinUrl, ...(threadId ? { kind: "mail", threadId } : {}) },
        actions: actionsFor(category, payload.joinUrl),
      });
    })(),
  );
});

// La fenêtre qui tient la base : les autres n'affichent que « déjà ouvert ».
function dbHolder(windows) {
  return new Promise((resolve) => {
    setTimeout(resolve, 500);
    for (const client of windows) {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => resolve(client);
      client.postMessage({ type: "HOLDS_DB?" }, [port2]);
    }
  });
}

self.addEventListener("notificationclick", (event) => {
  const data = event.notification.data ?? {};
  event.notification.close();
  if (event.action.startsWith("later:")) {
    const tag = event.notification.tag;
    const url = internalPath(text(data.url) || "/");
    event.waitUntil(
      serverPost("/api/push/later", {
        key: tag.startsWith("later:") ? tag.slice("later:".length) : tag,
        title: event.notification.title,
        body: event.notification.body,
        url,
        joinUrl: httpsUrl(text(data.joinUrl)),
        delayMs: Number(event.action.slice("later:".length)),
      }).catch(() => self.clients.openWindow(url)),
    );
    return;
  }
  // « read » reste compris pour les notifications affichées avant la refonte.
  if ((event.action === "archive" || event.action === "read") && data.kind === "mail" && data.threadId) {
    const label = event.action === "archive" ? "INBOX" : "UNREAD";
    event.waitUntil(
      (async () => {
        if (event.action === "archive") {
          try {
            const done = await serverPost("/api/push/archive", { threadId: data.threadId });
            await setBadge(Number.isFinite(done.badge) ? done.badge : 0);
            return;
          } catch {
            /* repli : jeton du SW, puis la page */
          }
        }
        const token = await gmailToken();
        if (token) {
          try {
            await gmail(token, `threads/${encodeURIComponent(data.threadId)}/modify`, {
              method: "POST",
              body: JSON.stringify({ removeLabelIds: [label] }),
            });
            const inbox = await gmail(token, "labels/INBOX");
            await setBadge(inbox?.threadsUnread ?? 0);
            return;
          } catch {
            /* repli : la page exécute via l'outbox */
          }
        }
        await self.clients.openWindow(`/mail?thread=${encodeURIComponent(data.threadId)}&action=${event.action}`);
      })(),
    );
    return;
  }
  if (event.action === "join") {
    const joinUrl = httpsUrl(text(data.joinUrl));
    if (joinUrl) event.waitUntil(self.clients.openWindow(joinUrl));
    return;
  }
  // periodic-sync : ramener l'app sans changer de page.
  const path = data.reason === "periodic-sync" ? null : internalPath(text(data.url) || "/");
  // « Fait » suit le clic normal : la page applique le check-in en lisant ?done=1.
  const target = path && event.action === "done" && path.includes("?") ? `${path}&done=1` : path;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const existing =
        (await dbHolder(windows)) ?? windows.find((c) => c.url.startsWith(self.location.origin));
      if (!existing) return self.clients.openWindow(target ?? "/");
      await existing.focus();
      if (target) await existing.navigate(target).catch(() => self.clients.openWindow(target));
    })(),
  );
});

// Allow the client to query whether periodic sync is registered, so the UI
// can show an enablement toggle without re-registering on every navigation.
self.addEventListener("message", (event) => {
  if (event.data?.type === "PING_PERIODIC_SYNC") {
    event.ports[0]?.postMessage({ ok: true });
  }
});
