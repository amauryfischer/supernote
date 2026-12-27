/**
 * Vite config for the Supernote PWA.
 *
 * Replaces the previous Next.js setup. Highlights:
 *  - React 19 plugin for JSX + Fast Refresh
 *  - Tailwind v4 via the official Vite plugin (no PostCSS step)
 *  - tsconfig path aliases (`@/*`) resolved natively
 *  - Web Worker support is built-in: `new Worker(new URL(...), {type:"module"})`
 *  - SQLite engine = `@sqlite.org/sqlite-wasm` (official build, FTS5 included,
 *    OPFS SAH pool VFS). The `.wasm` binary ships inside the npm package and
 *    is loaded by the worker through the ES module entry — no manual asset
 *    copy needed.
 *  - `next/*` and `next-intl` are aliased to in-repo shims so the existing
 *    `app/**` page files compile unchanged.
 */
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tsconfigPaths from "vite-tsconfig-paths";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Hydrate process.env from `.env` / `.env.local` so the SERVER-SIDE plugin
// below (the online-sync dev backend, which gates on `process.env.DATABASE_URL`)
// picks up the database URL during `pnpm dev`. Vite normally only exposes
// `VITE_`-prefixed vars to the client and never mutates process.env — the
// empty prefix loads every key. Set `DATABASE_URL=file:./sync-dev.db` in
// `apps/web/.env.local` to exercise realtime cloud sync locally.
Object.assign(
  process.env,
  loadEnv(process.env.NODE_ENV || "development", process.cwd(), ""),
);
const SHIMS = path.resolve(__dirname, "src/lib/next-shims");

/**
 * Dev-only middleware that mounts the realtime online-sync backend
 * (`/api/sync/*`) on the Vite dev server when `DATABASE_URL` is set, so the
 * feature is exercisable end-to-end with `pnpm dev` — mirroring what
 * `server.mjs` does in production.
 */
function onlineSyncDevServer() {
  return {
    name: "supernote-online-sync-dev",
    async configureServer(server: { middlewares: { use: (fn: (req: unknown, res: unknown, next: () => void) => void) => void } }) {
      if (!process.env.DATABASE_URL) return;
      try {
        const { createSyncBackend } = await import("./sync-backend.mjs");
        const backend = await createSyncBackend();
        if (!backend.enabled) return;
        server.middlewares.use((req, res, next) => {
          void Promise.resolve(backend.handle(req as never, res as never))
            .then((handled: boolean) => {
              if (!handled) next();
            })
            .catch(() => next());
        });
        // eslint-disable-next-line no-console
        console.log("[vite] online sync dev backend mounted at /api/sync/* (+ /admin)");
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error("[vite] online sync dev backend failed to load", err);
      }
    },
  };
}

/**
 * Dev-only middleware mounting the public note-sharing backend
 * (`/api/share/*` + `/s/*`) when `DATABASE_URL` is set — mirrors
 * `onlineSyncDevServer` above and what `server.mjs` does in production.
 */
function shareDevServer() {
  return {
    name: "supernote-share-dev",
    async configureServer(server: {
      middlewares: { use: (fn: (req: unknown, res: unknown, next: () => void) => void) => void };
      httpServer: import("node:http").Server | null;
    }) {
      if (!process.env.DATABASE_URL) return;
      try {
        const { createShareBackend } = await import("./share-backend.mjs");
        const backend = await createShareBackend();
        if (!backend.enabled) return;
        // Le serveur HMR de Vite partage ce `upgrade` : ne toucher qu'à /collab.
        server.httpServer?.on("upgrade", (req, socket, head) => {
          if (req.url?.split("?")[0] === "/collab") backend.handleUpgrade?.(req, socket, head);
        });
        server.middlewares.use((req, res, next) => {
          const url = (req as { url?: string }).url ?? "";
          if (!url.startsWith("/api/share/") && !url.startsWith("/s/")) return next();
          void Promise.resolve(backend.handle(req as never, res as never))
            .then((handled) => {
              if (handled) return;
              const r = req as { url?: string };
              if (r.url?.startsWith("/s/")) r.url = "/share.html";
              next();
            })
            .catch(() => next());
        });
        // eslint-disable-next-line no-console
        console.log("[vite] note sharing dev backend mounted at /api/share/* + /s/*");
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error("[vite] note sharing dev backend failed to load", err);
      }
    },
  };
}

/** Dev-only : même handler `/api/unfurl` que `server.mjs`, sans proxy. */
function unfurlDevServer() {
  return {
    name: "supernote-unfurl-dev",
    configureServer(server: { middlewares: { use: (fn: (req: unknown, res: unknown, next: () => void) => void) => void } }) {
      server.middlewares.use((req, res, next) => {
        if (!((req as { url?: string }).url ?? "").startsWith("/api/unfurl")) return next();
        void import("./unfurl.mjs")
          .then(({ handleUnfurl }) => handleUnfurl(req as never, res as never))
          .then((handled) => {
            if (!handled) next();
          })
          .catch(() => next());
      });
    },
  };
}

/** Dev-only : même relais `/api/numerisk/` que `server.mjs`. */
function numeriskDevServer() {
  return {
    name: "supernote-numerisk-dev",
    configureServer(server: { middlewares: { use: (fn: (req: unknown, res: unknown, next: () => void) => void) => void } }) {
      const backend = import("./numerisk-backend.mjs").then(({ createNumeriskBackend }) => createNumeriskBackend());
      server.middlewares.use((req, res, next) => {
        if (!((req as { url?: string }).url ?? "").startsWith("/api/numerisk/")) return next();
        void backend.then((b) => b.handle(req as never, res as never)).catch(() => next());
      });
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tsconfigPaths(),
    tailwindcss(),
    onlineSyncDevServer(),
    shareDevServer(),
    unfurlDevServer(),
    numeriskDevServer(),
    VitePWA({
      registerType: "prompt",
      injectRegister: false,
      strategies: "injectManifest",
      srcDir: "public",
      filename: "sw.js",
      manifest: false,
      injectManifest: {
        // Precache every hashed bundle, font, image and wasm produced by the
        // build. The hand-written SW reads `self.__WB_MANIFEST` and adds the
        // listed URLs to its install-time cache, so the PWA boots fully
        // offline on first launch — no warm-up navigation required.
        globPatterns: ["**/*.{js,css,html,png,svg,ico,webp,woff2,wasm,json}"],
        // The ~1500 lazy per-glyph icon chunks live under `picon/`; precaching
        // them would balloon the install manifest. They load on demand and the
        // browser HTTP cache keeps them warm after first use.
        globIgnores: ["**/picon/**"],
        maximumFileSizeToCacheInBytes: 12 * 1024 * 1024,
      },
      devOptions: { enabled: false },
    }),
  ],
  resolve: {
    // Prosemirror packages register classes at module load (Selection.jsonID,
    // Plugin keys, schema nodes). Loading two copies — one via BlockNote, one
    // via prosemirror-tables — triggers `RangeError: Duplicate use of
    // selection JSON ID cell`. Dedupe forces a single instance per package
    // even if multiple transitive resolvers would otherwise produce two
    // pre-bundled chunks.
    dedupe: [
      "prosemirror-state",
      "prosemirror-model",
      "prosemirror-view",
      "prosemirror-transform",
      "prosemirror-tables",
      "prosemirror-commands",
      "prosemirror-keymap",
      "prosemirror-history",
      "prosemirror-schema-list",
      "prosemirror-inputrules",
      "prosemirror-dropcursor",
      "prosemirror-gapcursor",
      "yjs",
      "y-prosemirror",
      "y-protocols",
      "lib0",
      "react",
      "react-dom",
    ],
    alias: {
      // ── Node built-ins → no-op browser shims ─────────────────────────────
      // The previous Next.js webpack config provided `false` fallbacks for
      // these because some `@supernote/*` packages (their pre-built dist/)
      // import `node:fs`, `node:path`, etc. through their barrel. Those
      // code paths only execute in Electron's main process — the renderer
      // never calls them. We map every `node:*` specifier to a tiny module
      // that exports `Proxy`-backed no-ops so Rollup doesn't choke at
      // bundle time.
      "node:path": path.resolve(SHIMS, "node-builtins.ts"),
      "node:fs": path.resolve(SHIMS, "node-builtins.ts"),
      "node:fs/promises": path.resolve(SHIMS, "node-builtins.ts"),
      "node:os": path.resolve(SHIMS, "node-builtins.ts"),
      "node:crypto": path.resolve(SHIMS, "node-builtins.ts"),
      "node:url": path.resolve(SHIMS, "node-builtins.ts"),
      "node:child_process": path.resolve(SHIMS, "node-builtins.ts"),
      "node:vm": path.resolve(SHIMS, "node-builtins.ts"),
      "node:stream": path.resolve(SHIMS, "node-builtins.ts"),
      "node:zlib": path.resolve(SHIMS, "node-builtins.ts"),
      "node:util": path.resolve(SHIMS, "node-builtins.ts"),
      "node:buffer": path.resolve(SHIMS, "node-builtins.ts"),
      "node:assert": path.resolve(SHIMS, "node-builtins.ts"),
      "node:events": path.resolve(SHIMS, "node-events.ts"),
      "node:net": path.resolve(SHIMS, "node-builtins.ts"),
      "node:tls": path.resolve(SHIMS, "node-builtins.ts"),
      "node:http": path.resolve(SHIMS, "node-builtins.ts"),
      "node:https": path.resolve(SHIMS, "node-builtins.ts"),
      "node:dns": path.resolve(SHIMS, "node-builtins.ts"),
      "@": path.resolve(__dirname, "src"),
      // ── Next.js shim layer ─────────────────────────────────────────────
      // The ~45 page files under `app/**` and the components under
      // `components/**` import from `next/navigation`, `next/link`,
      // `next/dynamic`, `next/image`, and `next-intl`. Aliasing each to a
      // local shim that maps the API onto react-router-dom (or a tiny
      // i18n context) lets us migrate without touching every file.
      "next/link": path.resolve(SHIMS, "link.tsx"),
      "next/navigation": path.resolve(SHIMS, "navigation.ts"),
      "next/dynamic": path.resolve(SHIMS, "dynamic.tsx"),
      "next/image": path.resolve(SHIMS, "image.tsx"),
      "next-intl": path.resolve(SHIMS, "intl.tsx"),
    },
  },
  server: {
    port: 3100,
    host: true,
    strictPort: false,
    // Les backends de dev (synchro, partage) écrivent leur SQLite dans
    // `apps/web/` : sans ça, chaque écriture du WAL rechargeait la page en
    // pleine frappe, toutes les ~60 s.
    watch: {
      ignored: ["**/*.db", "**/*.db-wal", "**/*.db-shm"],
    },
    fs: {
      // Workspaces — allow reading sibling packages.
      allow: [path.resolve(__dirname, "../../")],
    },
    // Yahoo Finance's chart endpoint serves quote data without
    // `Access-Control-Allow-Origin`, which makes browser fetches from a
    // non-Yahoo origin fail. In dev we proxy `/_yahoo/*` through Vite so
    // the dev origin sees a same-origin response. The production PWA falls
    // back to `corsproxy.io` (see `lib/finance/price-fetch.ts`).
    proxy: {
      "/_yahoo": {
        target: "https://query1.finance.yahoo.com",
        changeOrigin: true,
        secure: true,
        rewrite: (p) => p.replace(/^\/_yahoo/, ""),
        headers: {
          "User-Agent":
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
        },
      },
      "/_stooq": {
        target: "https://stooq.com",
        changeOrigin: true,
        secure: true,
        rewrite: (p) => p.replace(/^\/_stooq/, ""),
      },
    },
  },
  preview: {
    port: 3100,
  },
  build: {
    target: "esnext",
    // Production sourcemaps désactivées par défaut : elles pèsent 25+ MB
    // (SupernoteEditor.js.map ≈ 11 MB à lui seul) et Rollup les garde en
    // mémoire pendant `rendering chunks` → OOM sur le container de build
    // Scalingo (heap plafonné ~2.5 GB). N'affecte pas le dev server (maps
    // toujours actives en dev). Réactivables ponctuellement avec
    // `VITE_SOURCEMAP=true` pour débugger un bundle de prod.
    sourcemap: process.env["VITE_SOURCEMAP"] === "true",
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("./index.html", import.meta.url)),
        share: fileURLToPath(new URL("./share.html", import.meta.url)),
      },
      // Plafonne le nombre de fichiers que Rollup transforme/écrit en
      // parallèle (défaut 20). Sur un gros bundle, chaque opération garde son
      // AST + source en mémoire ; 20 en parallèle fait exploser le pic et
      // déclenche l'OOM sur le container de build Scalingo. 4 suffit à garder
      // un débit correct (~+10s) tout en divisant le pic mémoire.
      maxParallelFileOps: 4,
      output: {
        // Split heavy libs so the shell paint doesn't drag them in.
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          // @phosphor-icons is deliberately NOT grouped into one chunk. The
          // folder icon picker pulls the full ~1500-glyph set on demand via
          // import.meta.glob (folderIcons.ts); letting Rollup split those
          // dynamic imports emits one tiny lazy `picon/` chunk per glyph, so
          // only the few dozen icons the shell actually imports stay eager.
          // Forcing the package into a single chunk (the old object form)
          // dragged every glyph into that preloaded chunk (~1 MB gzip).
          if (
            /\/node_modules\/(react|react-dom|react-router-dom)\//.test(id)
          ) {
            return "react";
          }
          // clsx/use-sync-external-store sont des deps de recharts ET du
          // shell eager (cn() partout, hooks de store). Sans ce routage,
          // Rollup les colocalise dans le chunk recharts (416 Ko) puisque
          // c'est l'un des chunks qui les importe — et l'entrée le précharge
          // alors en entier pour quelques symboles utilitaires.
          if (
            id.includes("/node_modules/use-sync-external-store/") ||
            id.includes("/node_modules/clsx/")
          ) {
            return "react";
          }
          if (id.includes("@tanstack/react-query")) return "react-query";
          if (id.includes("/node_modules/recharts/")) return "recharts";
          if (id.includes("@xyflow/react")) return "xyflow";
          return undefined;
        },
        // Park the lazy per-glyph icon chunks under `picon/` so they can be
        // excluded from the PWA precache (see VitePWA injectManifest below) —
        // ~1500 tiny files would otherwise bloat the install manifest.
        chunkFileNames(chunkInfo) {
          const facade = chunkInfo.facadeModuleId ?? "";
          if (
            facade.includes("@phosphor-icons/react/dist/csr/") ||
            facade.includes("@phosphor-icons/react/dist/defs/")
          ) {
            return "assets/picon/[name]-[hash].js";
          }
          return "assets/[name]-[hash].js";
        },
      },
    },
  },
  // The vault Web Worker must build as ESM (it uses dynamic imports +
  // top-level await for sqlite-wasm init). Vite's default is "iife" which
  // would break the `import` syntax inside it.
  worker: {
    format: "es",
  },
  optimizeDeps: {
    // Pre-bundle the heaviest deps so cold dev start stays snappy.
    include: [
      "react",
      "react-dom",
      "react-dom/client",
      "react-router-dom",
      "@tanstack/react-query",
      "@trpc/client",
      "@trpc/react-query",
      // Pre-bundle Prosemirror as one optimizer entry so every consumer
      // (BlockNote, prosemirror-tables, custom blocks) resolves to the same
      // pre-bundled chunk. Without this, table support pulls a second copy
      // and re-registers "cell" → RangeError.
      "prosemirror-state",
      "prosemirror-model",
      "prosemirror-view",
      "prosemirror-transform",
      "prosemirror-tables",
    ],
    // sqlite-wasm ships a self-contained ES module with the .wasm binary as a
    // sibling asset. Pre-bundling rewrites the wasm URL and breaks runtime
    // loading — exclude it so Vite serves the package as-is.
    exclude: ["@sqlite.org/sqlite-wasm"],
  },
  define: {
    // Compatibility shim: some libs (and our own code) historically read
    // `process.env.NODE_ENV`. Vite exposes this via `import.meta.env.MODE`,
    // but we keep the legacy form working.
    "process.env.NODE_ENV": JSON.stringify(process.env["NODE_ENV"] ?? "development"),
  },
});
