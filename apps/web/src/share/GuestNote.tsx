import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import dynamic from "next/dynamic";
import * as Y from "yjs";
import { HocuspocusProvider } from "@hocuspocus/provider";
import { Button, Input } from "@supernote/ui";
import { Spinner } from "@heroui/react";
import { COLLAB_FRAGMENT, SupernoteEditor, yFragmentToMarkdown } from "@supernote/editor";
import type { CanvasDocument } from "@supernote/canvas";
import { NoteViewSwitch, type NoteViewMode } from "@/components/notes/NoteViewSwitch";
import { collabUrl, colorFor, sanitizePeerAwareness } from "@/lib/share/collab";
import { createCanvasCollab, hasVisibleElements, mergeElements, type CanvasCollab } from "@/lib/share/canvasCollab";
import { fetchBlobUrl, fetchCanvas, fetchMeta, type Access } from "./guest-api";

const canvasModule = () => import("@supernote/canvas");
const SupernoteCanvas = dynamic(() => canvasModule().then((m) => ({ default: m.SupernoteCanvas })), {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center">
      <Spinner aria-label="Chargement du canvas" />
    </div>
  ),
});

const NAME_KEY = "supernote.share.guestName";

function readName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
}

function Unavailable() {
  return (
    <div className="rounded-md border border-dashed border-[var(--border-subtle)] px-3 py-2 text-sm text-[var(--text-muted)]">
      Contenu lié au coffre, non disponible
    </div>
  );
}

// Monté à chaque entrée dans l'onglet : la scène part de l'état partagé du moment, jamais d'un état figé au chargement.
function GuestCanvas({
  snapshot,
  collab,
  readOnly,
}: {
  snapshot: CanvasDocument | null;
  collab: CanvasCollab;
  readOnly: boolean;
}) {
  const initial = useMemo<CanvasDocument>(
    () => ({
      nodes: snapshot?.nodes ?? [],
      edges: snapshot?.edges ?? [],
      excalidrawElements: mergeElements(snapshot?.excalidrawElements ?? [], collab.getElements()).elements,
    }),
    // SupernoteCanvas ne lit initialData qu'au montage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  return <SupernoteCanvas initialData={initial} readOnly={readOnly} fitToContent collaboration={collab} />;
}

const isExternalUrl = (url: string) => /^(https?:|blob:|data:)/i.test(url);
const blobUrlByPath = new Map<string, string>();

export function GuestNote({
  slug,
  title,
  access,
  onLost,
}: {
  slug: string;
  title: string;
  access: Access;
  onLost: () => void;
}) {
  const writable = access.mode === "write";
  const [name, setName] = useState(readName);
  const [joined, setJoined] = useState(!writable || !!readName());
  const [synced, setSynced] = useState(false);
  // Instantané publié par le propriétaire : seule source tant que la scène Yjs n'a pas été amorcée.
  const [snapshot, setSnapshot] = useState<CanvasDocument | null>(null);
  const [view, setView] = useState<NoteViewMode>("note");
  const [canvasCollab, setCanvasCollab] = useState<CanvasCollab | null>(null);
  const [hasCanvasContent, setHasCanvasContent] = useState(false);
  const autoCanvasRef = useRef(false);
  const userName = writable ? name.trim() : "Lecteur";

  useEffect(() => {
    let alive = true;
    void fetchCanvas(slug, access.accessToken)
      .then(async (json) => {
        if (!json) return;
        const doc = (await canvasModule()).parseCanvas(json);
        if (alive) setSnapshot(doc);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [slug, access.accessToken]);

  const session = useMemo(() => {
    if (!joined) return null;
    const doc = new Y.Doc();
    const provider = new HocuspocusProvider({
      url: collabUrl(),
      name: access.resourceId,
      document: doc,
      token: access.accessToken,
      // Un lecteur ne publie rien : sans ce battement, le serveur le coupe et il se reconnecte en boucle.
      forceSyncInterval: 20000,
      onSynced: () => setSynced(true),
      // Une panne serveur transitoire ("unavailable") n'est pas un refus définitif.
      onAuthenticationFailed: ({ reason }) => {
        if (reason !== "unavailable") onLost();
      },
      // Une coupure peut ne pas relancer l'authentification : on revérifie le lien ; réseau/5xx ignoré, le provider se reconnecte seul.
      onDisconnect: () => {
        void fetchMeta(slug)
          .then((meta) => {
            if (typeof meta === "string") onLost();
          })
          .catch(() => {});
      },
    });
    // Un lecteur ne diffuse jamais son curseur.
    if (!writable) provider.awareness?.setLocalState(null);
    // Avant le montage de l'éditeur : les écouteurs lib0 passent dans l'ordre d'inscription, le plugin de curseur lit l'état après nous.
    const unsanitize = provider.awareness ? sanitizePeerAwareness(provider.awareness) : () => {};
    return { doc, provider, unsanitize };
  }, [joined, slug, access.resourceId, access.accessToken, onLost, writable]);

  useEffect(
    () => () => {
      session?.unsanitize();
      session?.provider.destroy();
      session?.doc.destroy();
    },
    [session],
  );

  useEffect(() => {
    if (!session || !synced) return undefined;
    const user = writable ? { name: userName, color: colorFor(userName) } : null;
    const c = createCanvasCollab(session.doc, session.provider.awareness ?? null, user);
    setCanvasCollab(c);
    return () => {
      c.destroy();
      setCanvasCollab(null);
    };
  }, [session, synced, writable, userName]);

  useEffect(() => {
    if (!session || !canvasCollab) return undefined;
    const isVisible = () =>
      hasVisibleElements(mergeElements(snapshot?.excalidrawElements ?? [], canvasCollab.getElements()).elements) ||
      (snapshot?.nodes.length ?? 0) > 0;
    const visible = isVisible();
    setHasCanvasContent(visible);
    // Une seule fois : ensuite, l'invité choisit son onglet.
    if (visible && !autoCanvasRef.current && !yFragmentToMarkdown(session.doc.getXmlFragment(COLLAB_FRAGMENT)).trim()) {
      autoCanvasRef.current = true;
      setView("canvas");
    }
    return canvasCollab.onRemoteChange(() => setHasCanvasContent(isVisible()));
  }, [session, canvasCollab, snapshot]);

  const files = useMemo(
    () => ({
      upload: () => Promise.reject(new Error("L'ajout d'images est réservé au propriétaire.")),
      resolveUrl: async (path: string) => {
        if (!path || isExternalUrl(path)) return path;
        const cached = blobUrlByPath.get(path);
        if (cached) return cached;
        try {
          const url = await fetchBlobUrl(slug, access.accessToken, path);
          blobUrlByPath.set(path, url);
          return url;
        } catch {
          // Le chemin de coffre brut résoudrait vers share.html (fallback SPA) : mieux vaut une image cassée qu'un <img src> en HTML.
          return "";
        }
      },
    }),
    [slug, access.accessToken],
  );

  if (!joined) {
    return (
      <form
        className="m-auto flex w-full max-w-sm flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          try {
            localStorage.setItem(NAME_KEY, name.trim());
          } catch {
            /* le nom sera redemandé */
          }
          setJoined(true);
        }}
      >
        <h1 className="break-words text-lg font-semibold">{title || "Note partagée"}</h1>
        <label htmlFor="guest-name" className="text-sm text-[var(--text-secondary)]">
          Ton nom
        </label>
        <Input id="guest-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
        <Button type="submit" variant="primary" isDisabled={!name.trim()}>
          Rejoindre
        </Button>
      </form>
    );
  }

  if (!session || !synced) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Spinner />
      </div>
    );
  }

  // Les liens internes (mention, wikilink) mèneraient vers l'app du propriétaire.
  const blockInternalLinks = (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest('a[href^="/"]')) e.preventDefault();
  };

  // Un rédacteur peut commencer un canvas vide ; un lecteur n'a rien à voir tant qu'il n'y a pas de dessin.
  const showCanvas = canvasCollab !== null && (writable || hasCanvasContent);
  const canvasMode = view === "canvas" && showCanvas;
  return (
    <div
      className={canvasMode ? "fixed inset-0 z-10 flex flex-col gap-2 bg-[var(--surface-0)] p-2 md:p-4" : "flex flex-col gap-4"}
      onClickCapture={blockInternalLinks}
    >
      <div className={canvasMode ? "flex items-center gap-3 px-2" : "flex flex-col items-start gap-4"}>
        <h1
          className={
            canvasMode
              ? "min-w-0 flex-1 truncate text-lg font-semibold"
              : "break-words text-2xl font-semibold [text-wrap:balance]"
          }
        >
          {title || "Note partagée"}
        </h1>
        {showCanvas && <NoteViewSwitch mode={view} onChange={setView} />}
      </div>
      {/* Masqué plutôt que démonté : l'éditeur garde son état Yjs et son curseur. */}
      <div className={view === "canvas" ? "hidden" : undefined}>
        <SupernoteEditor
          readOnly={!writable}
          collaboration={{
            fragment: session.doc.getXmlFragment(COLLAB_FRAGMENT),
            provider: { awareness: session.provider.awareness ?? undefined },
            user: { name: userName, color: colorFor(userName) },
          }}
          renderDatabaseView={Unavailable}
          renderFormula={Unavailable}
          files={files}
        />
      </div>
      {/* Monté seulement visible : Excalidraw mesure son conteneur au montage, à 0 sous display:none. */}
      {canvasMode && canvasCollab && (
        <div className="min-h-0 flex-1 overflow-hidden rounded-lg border border-[var(--border-subtle)]">
          <GuestCanvas snapshot={snapshot} collab={canvasCollab} readOnly={!writable} />
        </div>
      )}
    </div>
  );
}
