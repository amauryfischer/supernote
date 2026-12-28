"use client";

import { AppShell } from "@/components/shell";
import {
  EmptyEditor,
  FileTree,
  NoteCanvasView,
  StackedColumns,
  NoteList,
} from "@/components/notes";
import {
  useNote,
  useNoteList,
  useFolderTree,
  useCreateNote,
  useCreateFolder,
  useDeleteFolder,
  useArchiveNote,
  useArchiveFolder,
  useDeleteNote,
  useRenameFolder,
  useRenameNote,
  useMoveNote,
  useTogglePin,
  isNotePinned,
  NOTE_DUPLICATE_EVENT,
  NOTE_OUTLINE_EVENT,
} from "@/components/notes/hooks";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { DeleteNoteModal } from "@/components/notes/DeleteNoteModal";
import { AttachmentRouter } from "@/components/attachments/AttachmentRouter";
import { useConfirm, usePrompt } from "@/hooks/usePrompt";
import {
  ArrowsInSimple,
  ArrowsOutSimple,
  CalendarBlank,
  CaretDoubleRight,
  EnvelopeSimple,
  FolderSimple,
  ListBullets,
} from "@phosphor-icons/react";
import { folderAccentVars, folderColorFromTree, folderDomainVars } from "@/lib/folderAccent";
import {
  useMobileFab,
  useMobileHeaderActions,
  useMobileTitle,
  useShellChrome,
  type MobileHeaderAction,
} from "@/components/shell/shell-chrome-context";
import { useShortcuts } from "@/lib/keyboard";
import { useIsMobile } from "@/hooks/useIsMobile";
import { forgetRecentNote, getPreviousNoteId, trackNoteOpen } from "@/lib/recent-notes";
import { ArrowUUpLeft, Article, Copy, ListDashes, Plus, PushPin, ShareNetwork, SquareSplitHorizontal } from "@phosphor-icons/react";
import { NOTE_SHARE_EVENT } from "@/lib/share/collab";
import { useShareEnabled } from "@/lib/share/shareApi";
import { useCreateDraft } from "@/components/notes/useCreateDraft";
import { useGmailConnected } from "@/hooks/useGmailConnected";
import { Button, useToast } from "@supernote/ui";
import { noteDeletionNotice, useDeleteFailure, useOfferUndo } from "@/components/trash/useTrash";
import { trpcVanillaClient } from "@/lib/trpc/client";
import { NoteViewSwitch, type NoteViewMode } from "@/components/notes/NoteViewSwitch";
import type { Note } from "@/components/notes";
import { entityHref } from "@/lib/unified-search";
import Link from "next/link";

function parseViewMode(raw: string | null): NoteViewMode {
  return raw === "canvas" ? "canvas" : "note";
}

/**
 * localStorage key remembering the last folder the user explicitly browsed.
 * Used as a fallback for the [id] page's initial selection when the URL
 * lacks `?folder=` — without it, deep-linking to a note (or arriving from
 * an older link) would snap the FileTree back to "Inbox".
 */
const LAST_FOLDER_STORAGE_KEY = "supernote.notes.lastFolder";

// ── Layout-state storage keys ────────────────────────────────────────────────
//
// Three persisted toggles drive the editor pane's available width:
//   - focusMode: hides BOTH FileTree + NoteList in one click (set by the
//     editor header's ArrowsOutSimple button, also auto-on for canvas view).
//   - fileTreeCollapsed / noteListCollapsed: independent column collapses
//     with a thin restore strip.
const FOCUS_MODE_STORAGE_KEY = "supernote.notes.focusMode";
const FILETREE_COLLAPSED_STORAGE_KEY = "supernote.notes.fileTreeCollapsed";
const NOTELIST_COLLAPSED_STORAGE_KEY = "supernote.notes.noteListCollapsed";

function readBoolFlag(key: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeBoolFlag(key: string, value: boolean) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, value ? "1" : "0");
  } catch {
    /* quota / disabled storage — best-effort */
  }
}

function readLastFolder(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(LAST_FOLDER_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeLastFolder(folder: string | null) {
  if (typeof window === "undefined" || !folder) return;
  try {
    window.localStorage.setItem(LAST_FOLDER_STORAGE_KEY, folder);
  } catch {
    /* quota / disabled storage — best-effort */
  }
}

/**
 * Une personne, une organisation ou une todo ouverte par `/notes/:id` part vers sa page.
 * Décidé avant de monter `NoteDetailContent` : l'éditeur autosauverait un titre et un corps sur ces entités.
 */
function NoteRouteGate() {
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const { note, typeId } = useNote(id);
  // `note` peut être la précédente (placeholderData) le temps du chargement.
  const href = typeId && note?.id === id ? entityHref(id, typeId) : null;
  const target = href && !href.startsWith("/notes/") ? href : null;
  useEffect(() => {
    if (target) router.replace(target);
  }, [target, router]);
  return target ? <NoteDetailSkeleton /> : <NoteDetailContent />;
}

function NoteDetailContent() {
  const router = useRouter();
  const { toast } = useToast();
  const offerUndo = useOfferUndo();
  const deleteFailed = useDeleteFailure();
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const folderParam = searchParams.get("folder");
  const viewParam = parseViewMode(searchParams.get("view"));

  const { note, isLoading: noteLoading, isError: noteError } = useNote(params.id);

  // `note` peut être la note précédente (placeholderData) le temps du chargement.
  useEffect(() => {
    if (note?.id !== params.id) return;
    trackNoteOpen({ id: note.id, title: note.title || "Sans titre", folder: note.folderPath });
  }, [params.id, note?.id, note?.title, note?.folderPath]);
  useEffect(() => {
    if (noteError) forgetRecentNote(params.id);
  }, [noteError, params.id]);

  // Initial folder selection priority:
  //   1. `?folder=` query param  (set by /notes when navigating in)
  //   2. `supernote.notes.lastFolder` from localStorage (last folder the
  //      user actively browsed) — covers deep-links and refreshes.
  //   3. "Inbox" as a final fallback.
  // Note: `note?.folderPath` is intentionally NOT used as the initial value
  // because `note` is null on first render; instead, a useEffect below
  // promotes it once it loads.
  const [selectedFolder, setSelectedFolder] = useState<string | null>(
    () => folderParam ?? readLastFolder() ?? "Inbox",
  );
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  // View mode state mirrors the URL so deep-links honor `?view=canvas`. We
  // keep it in state (not just derived) so toggling is instant — pushing
  // to the router and waiting for it to round-trip would cause a flicker.
  const [viewMode, setViewMode] = useState<NoteViewMode>(viewParam);

  // Re-sync state when the URL changes from the outside (back/forward).
  // Without this, hitting Back after toggling would update the URL but
  // leave the view stuck on the previous mode.
  useEffect(() => {
    setViewMode(viewParam);
  }, [viewParam]);

  // ── Layout toggles ────────────────────────────────────────────────────────
  // `focusMode` hides both side columns (FileTree + NoteList) so the editor
  // / canvas can use the full pane width. The user's preference is persisted;
  // entering canvas view temporarily *forces* focus mode on (the canvas needs
  // every available pixel) and restores the user's prior choice on exit.
  const [focusMode, setFocusMode] = useState<boolean>(() => readBoolFlag(FOCUS_MODE_STORAGE_KEY));
  // Snapshot of `focusMode` taken when entering canvas view, so switching
  // back to Note view can restore exactly what the user had before. We use
  // a ref (not state) because the value must be captured synchronously
  // alongside the view-mode change without triggering an extra re-render.
  const preCanvasFocusModeRef = useRef<boolean | null>(null);

  // Independent column collapses — used when the user wants to hide ONE
  // side (e.g. keep the FileTree but ditch the NoteList). Focus mode
  // overrides both (everything hides) without clearing them, so toggling
  // focus off brings the user back to whatever individual state they had.
  const [fileTreeCollapsed, setFileTreeCollapsed] = useState<boolean>(() =>
    readBoolFlag(FILETREE_COLLAPSED_STORAGE_KEY),
  );
  const [noteListCollapsed, setNoteListCollapsed] = useState<boolean>(() =>
    readBoolFlag(NOTELIST_COLLAPSED_STORAGE_KEY),
  );

  // Persist on every change. Cheap; localStorage writes are sub-millisecond.
  useEffect(() => {
    writeBoolFlag(FOCUS_MODE_STORAGE_KEY, focusMode);
  }, [focusMode]);
  useEffect(() => {
    writeBoolFlag(FILETREE_COLLAPSED_STORAGE_KEY, fileTreeCollapsed);
  }, [fileTreeCollapsed]);
  useEffect(() => {
    writeBoolFlag(NOTELIST_COLLAPSED_STORAGE_KEY, noteListCollapsed);
  }, [noteListCollapsed]);

  const handleToggleFocusMode = useCallback(() => {
    setFocusMode((prev) => !prev);
    // User explicitly toggled while in canvas view → drop the saved
    // pre-canvas value so it doesn't override their choice on exit.
    preCanvasFocusModeRef.current = null;
  }, []);

  const handleToggleFileTreeCollapsed = useCallback(() => {
    setFileTreeCollapsed((prev) => !prev);
  }, []);

  const handleToggleNoteListCollapsed = useCallback(() => {
    setNoteListCollapsed((prev) => !prev);
  }, []);

  // Once the note loads, promote its folderPath to the selected folder if
  // the URL didn't carry a `?folder=` hint. Fixes the flicker where the
  // FileTree briefly snapped back to Inbox before the note's metadata
  // arrived.
  useEffect(() => {
    if (note?.folderPath && !folderParam) {
      setSelectedFolder(note.folderPath);
    }
  }, [note?.folderPath, folderParam]);

  // Persist the active folder so a subsequent deep-link (or hard refresh)
  // lands on the same place even if the URL drops `?folder=`.
  useEffect(() => {
    writeLastFolder(selectedFolder);
  }, [selectedFolder]);

  const handleSetViewMode = useCallback(
    (next: NoteViewMode) => {
      if (next === viewMode) return;
      // Auto-focus when entering canvas view: snapshot the user's current
      // focus-mode preference so we can restore it when they switch back.
      // We only snapshot on the entering edge (note → canvas); switching
      // canvas → canvas is a no-op above and never reaches here.
      if (next === "canvas") {
        if (preCanvasFocusModeRef.current === null) {
          preCanvasFocusModeRef.current = focusMode;
        }
        if (!focusMode) setFocusMode(true);
      } else {
        // Leaving canvas view → restore the snapshot if we took one.
        if (preCanvasFocusModeRef.current !== null) {
          setFocusMode(preCanvasFocusModeRef.current);
          preCanvasFocusModeRef.current = null;
        }
      }
      setViewMode(next);
      // Build the next URL preserving any existing query params (esp. folder).
      const sp = new URLSearchParams(searchParams.toString());
      if (next === "note") sp.delete("view");
      else sp.set("view", next);
      const qs = sp.toString();
      router.replace(`/notes/${params.id}${qs ? `?${qs}` : ""}`, {
        scroll: false,
      });
    },
    [viewMode, focusMode, searchParams, router, params.id],
  );

  // Honour the URL's `?view=canvas` even when arrived at via deep-link or
  // back/forward — the handler above only fires on user-initiated toggles.
  // We mirror the same snapshot/restore behaviour so the user's focus-mode
  // preference is preserved across canvas round-trips.
  useEffect(() => {
    if (viewParam === "canvas") {
      if (preCanvasFocusModeRef.current === null) {
        preCanvasFocusModeRef.current = focusMode;
      }
      if (!focusMode) setFocusMode(true);
    } else {
      if (preCanvasFocusModeRef.current !== null) {
        setFocusMode(preCanvasFocusModeRef.current);
        preCanvasFocusModeRef.current = null;
      }
    }
    // Intentionally NOT depending on `focusMode` — this effect must only
    // react to URL transitions, not to the user toggling focus by hand
    // (which would create a snapshot/restore loop).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewParam]);

  const { notes, isLoading, isError, errorMessage, isFallback } = useNoteList(selectedFolder);
  // Full unfiltered list — feeds the FileTree's per-folder note counts.
  // Shares the underlying tRPC cache with the filtered call above, so no
  // extra request is fired.
  const { notes: allNotes } = useNoteList(null);
  const { folders, isLoading: foldersLoading } = useFolderTree();
  const { createNote } = useCreateNote();
  const { createFolder } = useCreateFolder();
  const { renameFolder } = useRenameFolder();
  const { deleteFolder } = useDeleteFolder();
  const { deleteNote, isPending: isDeleting } = useDeleteNote();
  const { renameNote } = useRenameNote();
  const { setArchived } = useArchiveNote();
  const { archiveFolder } = useArchiveFolder();
  const { moveNote } = useMoveNote();
  const prompt = usePrompt();
  const confirm = useConfirm();

  const handleSelectFolder = useCallback((path: string) => {
    setSelectedFolder(path);
    // Auto-open the most recently updated note inside this folder (or its
    // descendants). Saves a click — and matches the user's mental model
    // that the folder *is* its top note. Fall back to the bare folder URL
    // when the folder is empty so they land on the empty-state.
    const inFolder = allNotes.filter(
      (n) => n.folderPath === path || n.folderPath.startsWith(`${path}/`),
    );
    if (inFolder.length === 0) {
      router.push(`/notes?folder=${encodeURIComponent(path)}`);
      return;
    }
    const mostRecent = inFolder.reduce((acc, n) =>
      n.updatedAt > acc.updatedAt ? n : acc,
    );
    router.push(`/notes/${mostRecent.id}?folder=${encodeURIComponent(path)}`);
  }, [allNotes, router]);

  const handleNewNote = useCallback(async (parentPath?: string | null) => {
    const safeParent = typeof parentPath === "string" ? parentPath : null;
    const folder = safeParent ?? selectedFolder ?? "Inbox";
    console.info("[handleNewNote] start", { folder, parentPath });
    try {
      const id = await createNote({ folder, title: "Nouvelle note" });
      console.info("[handleNewNote] got id", id);
      if (!id) {
        console.warn("[handleNewNote] createNote resolved with empty id, aborting navigation");
        return;
      }
      setSelectedFolder(folder);
      router.push(`/notes/${id}?folder=${encodeURIComponent(folder)}`);
    } catch (err) {
      console.error("[handleNewNote] createNote failed", err);
    }
  }, [selectedFolder, createNote, router]);

  const handleNewFolder = useCallback(async (parentPath?: string | null) => {
    const safeParent = typeof parentPath === "string" ? parentPath : null;
    const raw = await prompt("Nom du dossier ?", { placeholder: "Mon dossier" });
    const name = raw?.trim();
    if (!name) return;
    // Sanitize: no leading/trailing slashes, no ".." segments.
    const cleaned = name.replace(/^\/+|\/+$/g, "").replace(/\.\./g, "");
    if (!cleaned) return;
    // Header "+" → null → root. Per-folder "+" → folder.path → nest.
    const fullPath = safeParent ? `${safeParent}/${cleaned}` : cleaned;
    await createFolder(fullPath);
    setSelectedFolder(fullPath);
    router.push(`/notes?folder=${encodeURIComponent(fullPath)}`);
  }, [createFolder, router, prompt]);

  const handleRenameFolder = useCallback(async (oldPath: string) => {
    const currentName = oldPath.split("/").pop() ?? oldPath;
    const raw = await prompt(`Renommer "${currentName}"`, {
      defaultValue: currentName,
      placeholder: "Nouveau nom",
      confirmLabel: "Renommer",
    });
    const name = raw?.trim().replace(/^\/+|\/+$/g, "").replace(/\.\./g, "");
    if (!name || name === currentName) return;
    const parts = oldPath.split("/");
    parts[parts.length - 1] = name;
    const newPath = parts.join("/");
    try {
      await renameFolder(oldPath, newPath);
      // Mirror the selection update from /notes/page.tsx so the user
      // doesn't get bumped to Inbox if the folder they were viewing got
      // renamed under them.
      if (selectedFolder === oldPath || selectedFolder?.startsWith(`${oldPath}/`)) {
        setSelectedFolder(newPath + (selectedFolder!.slice(oldPath.length)));
      }
    } catch (err) {
      console.error("[handleRenameFolder] failed", err);
    }
  }, [prompt, renameFolder, selectedFolder]);

  const handleRenameFolderInline = useCallback(async (oldPath: string, newName: string) => {
    const parts = oldPath.split("/");
    parts[parts.length - 1] = newName;
    const newPath = parts.join("/");
    await renameFolder(oldPath, newPath);
    if (selectedFolder === oldPath || selectedFolder?.startsWith(`${oldPath}/`)) {
      setSelectedFolder(newPath + (selectedFolder!.slice(oldPath.length)));
    }
  }, [renameFolder, selectedFolder]);

  const handleArchiveNote = useCallback(async (id: string, archived: boolean): Promise<void> => {
    await setArchived(id, archived);
  }, [setArchived]);

  const handleArchiveFolder = useCallback(async (path: string): Promise<{ archivedCount: number }> => {
    const ok = await confirm({
      title: `Archiver "${path}" ?`,
      description:
        "Toutes les notes du dossier (et de ses sous-dossiers) seront déplacées dans les archives. Le dossier disparaîtra de l'arborescence — vous pourrez le recréer ou retrouver les notes via l'icône « Notes archivées » en tête du coffre.",
      confirmLabel: "Archiver",
    });
    if (!ok) return { archivedCount: 0 };
    return await archiveFolder(path);
  }, [archiveFolder, confirm]);

  const handleMoveNote = useCallback(async (noteId: string, folderPath: string): Promise<void> => {
    // Le worker refuse désormais un chemin déjà occupé (au lieu d'écraser) :
    // sans ce catch, l'échec restait muet ici alors que /notes l'affiche.
    try {
      await moveNote(noteId, folderPath);
    } catch (err) {
      toast({
        title: "Impossible de déplacer la note",
        description: err instanceof Error ? err.message : String(err),
        variant: "danger",
      });
    }
  }, [moveNote, toast]);

  const handleRenameNote = useCallback(async (id: string, newTitle: string): Promise<void> => {
    await renameNote(id, newTitle);
  }, [renameNote]);

  const handleDeleteFolder = useCallback(async (path: string) => {
    const ok = await confirm({
      title: `Supprimer "${path}" ?`,
      description:
        "Ses notes, ses sous-dossiers et leurs fichiers partent dans la corbeille du coffre, où vous pourrez les restaurer pendant 30 jours. Un fichier que Supernote ne sait pas ouvrir (vidéo, zip…) reste à sa place.",
      confirmLabel: "Supprimer",
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteFolder(path);
      // If we were editing a note inside the deleted folder, the note no
      // longer exists — bounce back to the notes index. The folder we land
      // on is Inbox by default.
      const editingDeletedNote = note?.folderPath === path
        || (note?.folderPath?.startsWith(`${path}/`) ?? false);
      if (editingDeletedNote || selectedFolder === path || selectedFolder?.startsWith(`${path}/`)) {
        router.push("/notes");
      }
    } catch (err) {
      console.error("[handleDeleteFolder] failed", err);
      deleteFailed("Impossible de supprimer le dossier", err, () =>
        trpcVanillaClient.vault.folders.delete.mutate({ path, moveToTrash: false }),
      );
    }
  }, [confirm, deleteFolder, note, router, selectedFolder, deleteFailed]);

  const handleSelectNote = useCallback((id: string) => {
    // Prefer the note's own folderPath when available (it might differ
    // from `selectedFolder` if the user clicked a result from a search /
    // unfiltered list), but fall back to the active selection so the
    // FileTree doesn't flicker to Inbox while metadata loads.
    const target = notes.find((n) => n.id === id);
    const folder = target?.folderPath ?? selectedFolder ?? "Inbox";
    router.push(`/notes/${id}?folder=${encodeURIComponent(folder)}`);
  }, [notes, router, selectedFolder]);

  const handleDeleteRequest = useCallback((id: string) => {
    setDeleteTarget(id);
  }, []);

  const handleDeleteConfirm = useCallback(async () => {
    if (!deleteTarget) return;
    try {
      await deleteNote(deleteTarget);
    } catch (err) {
      deleteFailed("Impossible de supprimer la note", err, () =>
        trpcVanillaClient.entities.delete.mutate({ id: deleteTarget, moveToTrash: false }),
      );
      return;
    }
    void offerUndo([deleteTarget], "Note supprimée");
    forgetRecentNote(deleteTarget);
    setDeleteTarget(null);
    // Deleting a note OTHER than the one being edited (via the list's
    // context menu) shouldn't navigate — the open note still exists.
    if (deleteTarget !== params.id) return;
    // The open note is gone: hand the user the next note in the current
    // folder's list (or the previous one when the last entry was deleted)
    // instead of bouncing them to the bare /notes index. Falls back to the
    // folder's empty-state when nothing remains.
    const folderQs = selectedFolder
      ? `?folder=${encodeURIComponent(selectedFolder)}`
      : "";
    const remaining = notes.filter((n) => n.id !== deleteTarget);
    if (remaining.length === 0) {
      router.push(`/notes${folderQs}`);
      return;
    }
    const deletedIdx = notes.findIndex((n) => n.id === deleteTarget);
    const next =
      remaining[Math.min(Math.max(deletedIdx, 0), remaining.length - 1)];
    if (!next) {
      router.push(`/notes${folderQs}`);
      return;
    }
    router.push(`/notes/${next.id}${folderQs}`);
  }, [deleteTarget, deleteNote, router, params.id, notes, selectedFolder]);

  // Ctrl/Cmd+N → nouvelle note dans le dossier actif. En onglet de
  // navigateur, Chrome verrouille Ctrl+N (ouvre une fenêtre) ; on
  // enregistre Ctrl+Alt+N en parallèle, jamais interceptée. Scope "global"
  // pour que ça marche aussi quand le focus est dans l'éditeur.
  useShortcuts([
    {
      id: "notes.detail.create",
      keys: "mod+n",
      scope: "global",
      description: "Nouvelle note",
      handler: () => {
        void handleNewNote(null);
        return true;
      },
    },
    {
      id: "notes.detail.create-alt",
      keys: "mod+alt+n",
      scope: "global",
      description: "Nouvelle note (alternative onglet navigateur)",
      handler: () => {
        void handleNewNote(null);
        return true;
      },
    },
  ]);

  const folderName = selectedFolder
    ? selectedFolder.split("/").pop() ?? selectedFolder
    : null;

  const editorAccentColor = folderColorFromTree(selectedFolder, foldersLoading ? [] : folders);
  const editorAccentStyle = folderAccentVars(editorAccentColor) ?? {};
  const domainStyle = folderDomainVars(note?.folderPath ?? selectedFolder, foldersLoading ? [] : folders);

  // Publish the folder accent override to the shell so the sidebar / topbar /
  // right panel inherit the tint while the user is in this folder. Cleared
  // on unmount so /tags, /todos, etc. fall back to the default accent.
  const { setAccentOverride } = useShellChrome();
  useEffect(() => {
    const vars = folderAccentVars(editorAccentColor);
    setAccentOverride(vars ? (vars as unknown as Record<string, string>) : null);
    return () => setAccentOverride(null);
  }, [editorAccentColor, setAccentOverride]);

  // Effective visibility — focus mode short-circuits both individual collapse
  // toggles. Computing this once keeps the JSX flat and the rules in one place.
  // Mobile collapses BOTH side columns unconditionally — the user navigates
  // to /notes (folder tree) or /notes?folder=X (note list) to switch context.
  const isMobile = useIsMobile();
  const showFileTree = !isMobile && !focusMode && !fileTreeCollapsed;
  const showNoteList = !isMobile && !focusMode && !noteListCollapsed;
  const showCollapsedFileTree = !isMobile && !focusMode && fileTreeCollapsed;
  const showCollapsedNoteList = !isMobile && !focusMode && noteListCollapsed;

  // ── Emailer cette note (mobile) ───────────────────────────────────────────
  const { createDraft } = useCreateDraft();
  const gmailConnected = useGmailConnected();

  const handleEmailNote = useCallback(async () => {
    if (!note) return;
    const subject =
      typeof note.fields?.["title"] === "string" && note.fields["title"]
        ? (note.fields["title"] as string)
        : typeof note.fields?.["name"] === "string" && note.fields["name"]
          ? (note.fields["name"] as string)
          : "Sans titre";
    try {
      const { url } = await createDraft({ subject, body: note.body ?? "" });
      if (typeof window !== "undefined") window.open(url, "_blank", "noopener");
      toast({ title: "Brouillon Gmail créé", description: "Relisez et envoyez depuis Gmail." });
    } catch (err) {
      toast({ title: "Échec du brouillon", description: err instanceof Error ? err.message : String(err), variant: "danger" });
    }
  }, [createDraft, toast, note]);

  // Mobile chrome — title comes from the note, header actions expose the
  // canvas/note view toggle as a single icon button so the user can flip
  // without hunting for the desktop ViewToggle widget.
  const mobileTitle = note?.fields?.["title"] && typeof note.fields["title"] === "string"
    ? (note.fields["title"] as string)
    : note?.fields?.["name"] && typeof note.fields["name"] === "string"
      ? (note.fields["name"] as string)
      : "Note";
  useMobileTitle(isMobile ? mobileTitle : null, isMobile && folderName ? folderName : null);
  const shareEnabled = useShareEnabled();
  // Un balayage depuis le bord gauche se battrait avec le geste retour système.
  const previousNoteId = isMobile ? getPreviousNoteId(params.id) : null;
  const { togglePin } = useTogglePin();
  const mobileActions: MobileHeaderAction[] = isMobile
    ? [
        // En tête : la barre du haut n'affiche que la première action, le reste part dans ⋮.
        {
          id: "view-toggle",
          icon: viewMode === "note" ? SquareSplitHorizontal : Article,
          label: viewMode === "note" ? "Vue canvas" : "Vue note",
          onPress: () => handleSetViewMode(viewMode === "note" ? "canvas" : "note"),
        },
        ...(previousNoteId
          ? [
              {
                id: "previous-note",
                icon: ArrowUUpLeft,
                label: "Note précédente",
                onPress: () => router.push(`/notes/${previousNoteId}`),
              } satisfies MobileHeaderAction,
            ]
          : []),
        ...(gmailConnected && note
          ? [
              {
                id: "email-note",
                icon: EnvelopeSimple,
                label: "Emailer",
                onPress: () => void handleEmailNote(),
              } satisfies MobileHeaderAction,
            ]
          : []),
        ...(shareEnabled && note && viewMode === "note"
          ? [
              {
                id: "share-note",
                icon: ShareNetwork,
                label: "Partager",
                onPress: () => window.dispatchEvent(new CustomEvent(NOTE_SHARE_EVENT, { detail: { noteId: params.id } })),
              } satisfies MobileHeaderAction,
            ]
          : []),
        ...(note
          ? [
              {
                id: "pin-note",
                icon: PushPin,
                label: isNotePinned(note) ? "Désépingler" : "Épingler",
                onPress: () => void togglePin(note.id, !isNotePinned(note)),
              } satisfies MobileHeaderAction,
            ]
          : []),
        ...(note && viewMode === "note"
          ? [
              {
                id: "outline-note",
                icon: ListDashes,
                label: "Plan de la note",
                onPress: () => window.dispatchEvent(new CustomEvent(NOTE_OUTLINE_EVENT, { detail: { noteId: params.id } })),
              } satisfies MobileHeaderAction,
              {
                id: "duplicate-note",
                icon: Copy,
                label: "Dupliquer",
                onPress: () => window.dispatchEvent(new CustomEvent(NOTE_DUPLICATE_EVENT, { detail: { noteId: params.id } })),
              } satisfies MobileHeaderAction,
            ]
          : []),
      ]
    : [];
  useMobileHeaderActions(mobileActions);
  // Mobile FAB — quick "new note" in the current folder, mirroring the
  // desktop topbar "Nouveau" so the create verb is one tap away from a note.
  useMobileFab(
    isMobile
      // Promesse renvoyée : le FAB affiche son état d'attente le temps de la
      // création plutôt que de rester inerte sous le doigt.
      ? { icon: Plus, label: "Nouvelle note", onPress: () => handleNewNote(null) }
      : null,
  );

  // Column widths drive the collapse ANIMATION (width transition on the
  // `.sn-anim-col` wrappers) — the conditional render inside each wrapper
  // still decides between the full component and the thin restore strip.
  // Desktop-only: on mobile both columns are unconditionally hidden (width
  // 0, nothing rendered inside), matching the previous behaviour.
  const fileTreeColWidth = showFileTree ? 280 : showCollapsedFileTree ? 24 : 0;
  const noteListColWidth = showNoteList ? 320 : showCollapsedNoteList ? 24 : 0;

  return (
    <div className="flex h-full overflow-hidden">
      <div className="sn-anim-col sn-no-print" style={{ width: fileTreeColWidth }}>
        {showFileTree ? (
          <FileTree
            folders={foldersLoading ? [] : folders}
            selectedFolder={selectedFolder}
            onSelectFolder={handleSelectFolder}
            onNewFolder={handleNewFolder}
            onNewNote={handleNewNote}
            onRenameFolder={handleRenameFolder}
            onRenameFolderInline={handleRenameFolderInline}
            onDeleteFolder={handleDeleteFolder}
            onArchiveFolder={handleArchiveFolder}
            notes={allNotes.filter((n) => !n.archivedAt)}
            selectedNoteId={params.id}
            onSelectNote={handleSelectNote}
            onRenameNote={handleRenameNote}
            onDeleteNote={handleDeleteRequest}
            onArchiveNote={handleArchiveNote}
            onCollapse={handleToggleFileTreeCollapsed}
            onDropNote={handleMoveNote}
          />
        ) : showCollapsedFileTree ? (
          // Restore strip — only shown when the user collapsed THIS column
          // individually. In focus mode we hide the entire row so the canvas
          // gets the full width without any visual debris.
          <CollapsedColumnStrip
            label="Vault"
            icon={<FolderSimple size={14} />}
            onExpand={handleToggleFileTreeCollapsed}
          />
        ) : null}
      </div>

      <div className="sn-anim-col sn-no-print" style={{ width: noteListColWidth }}>
        {showNoteList ? (
          <NoteList
            notes={notes}
            allNotes={allNotes}
            selectedNoteId={params.id}
            folderName={folderName}
            selectedFolder={selectedFolder}
            onSelectNote={handleSelectNote}
            isLoading={isLoading}
            isError={isError}
            errorMessage={errorMessage}
            isFallback={isFallback}
            onNewNote={handleNewNote}
            onDeleteNote={handleDeleteRequest}
            onRenameNote={handleRenameNote}
            onArchiveNote={handleArchiveNote}
            onRenameFolderInline={handleRenameFolderInline}
            onCollapse={handleToggleNoteListCollapsed}
            onDragNote={() => {}}
          />
        ) : showCollapsedNoteList ? (
          <CollapsedColumnStrip
            label="Notes"
            icon={<ListBullets size={14} />}
            onExpand={handleToggleNoteListCollapsed}
          />
        ) : null}
      </div>

      <div
        className="flex flex-1 flex-col overflow-hidden"
        style={{ backgroundColor: "var(--surface-0)", ...editorAccentStyle, ...domainStyle }}
      >
        {noteLoading ? (
          <NoteLoadingSkeleton />
        ) : note ? (
          <>
            {/* Desktop ViewToggle — hidden on mobile because the same toggle
                is exposed as a single icon in the mobile top bar (header
                action published via `useMobileHeaderActions`). */}
            {!isMobile && (
              <div className="sn-no-print">
                <ViewToggle
                  mode={viewMode}
                  onChange={handleSetViewMode}
                  focusMode={focusMode}
                  onToggleFocusMode={handleToggleFocusMode}
                >
                  <NoteOrigins note={note} />
                </ViewToggle>
              </div>
            )}
            {isMobile && <NoteOrigins note={note} className="sn-no-print shrink-0 px-4 pt-2" />}
            {/* Keyed on note id + view mode so switching note OR note↔canvas
                plays a quick fade/slide-in instead of snapping. The key also
                matches what already forces a remount (new note = new editor
                instance), so the animation simply dresses an existing cost. */}
            <div
              key={`${note.id}:${viewMode}`}
              className="sn-view-enter flex min-h-0 flex-1 flex-col overflow-hidden"
            >
              {typeof note.fields?.["attachmentFile"] === "string" ? (
                <AttachmentRouter note={note} />
              ) : viewMode === "note" ? (
                // StackedColumns gère la nav empilée des [[wikilinks]] ; sans
                // colonne empilée, le rendu est identique à l'éditeur seul.
                // (Le mode focus masque les colonnes latérales mais ne grise
                // plus le contenu hors caret — atténuation typewriter retirée.)
                <StackedColumns primaryNote={note} />
              ) : (
                <NoteCanvasView note={note} />
              )}
            </div>
          </>
        ) : (
          <EmptyEditor onNewNote={handleNewNote} />
        )}
      </div>

      {deleteTarget && (
        <DeleteNoteModal
          isOpen
          isPending={isDeleting}
          notice={noteDeletionNotice(notes.find((n) => n.id === deleteTarget)?.folderPath ?? "")}
          onConfirm={handleDeleteConfirm}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </div>
  );
}

interface CollapsedColumnStripProps {
  label: string;
  icon: React.ReactNode;
  onExpand: () => void;
}

/**
 * Thin vertical bar shown in place of a fully-collapsed column. Clicking
 * anywhere on it (or the chevron) re-expands the column. Width matches the
 * Sidebar's collapsed strip elsewhere in the app so the layout stays tidy.
 */
function CollapsedColumnStrip({ label, icon, onExpand }: CollapsedColumnStripProps) {
  return (
    <Button
      variant="ghost"
      onPress={onExpand}
      aria-label={`Afficher ${label}`}
      className="flex h-full flex-col items-center justify-start gap-2 border-r py-3 transition-colors hover:bg-[var(--surface-2)] rounded-none"
      style={{
        width: 24,
        minWidth: 24,
        borderColor: "var(--border-subtle)",
        backgroundColor: "var(--surface-1)",
        color: "var(--text-muted)",
        padding: 0,
      }}
    >
      <CaretDoubleRight size={12} />
      {icon}
      <span
        className="select-none text-[11px] font-semibold"
        style={{
          writingMode: "vertical-rl",
          transform: "rotate(180deg)",
        }}
      >
        {label}
      </span>
    </Button>
  );
}

// Note: params come from react-router's `useParams()` inside
// NoteDetailContent — no Next-style `params: Promise<...>` prop is needed.
export default function NoteDetailPage() {
  return (
    <AppShell>
      <Suspense fallback={<NoteDetailSkeleton />}>
        <NoteRouteGate />
      </Suspense>
    </AppShell>
  );
}

interface ViewToggleProps {
  mode: NoteViewMode;
  onChange: (mode: NoteViewMode) => void;
  focusMode: boolean;
  onToggleFocusMode: () => void;
  children?: React.ReactNode;
}

/**
 * Segmented control switching between the markdown ("Note") and canvas
 * ("Canvas") views of the same note. Sits in the editor pane just above
 * the active view so it stays put when the user toggles back and forth.
 *
 * The Focus button (next to the segmented control) hides both side
 * columns so the active view fills the available width — essential for
 * the Canvas view, but also handy for distraction-free editing.
 */
function ViewToggle({ mode, onChange, focusMode, onToggleFocusMode, children }: ViewToggleProps) {
  return (
    <div
      className="flex shrink-0 items-center justify-between gap-1 px-10 pt-4"
      style={{ backgroundColor: "var(--surface-0)" }}
    >
      <div className="flex min-w-0 items-center gap-2">
        <NoteViewSwitch mode={mode} onChange={onChange} />
        {children}
      </div>
      <Button
        variant="outline"
        size="sm"
        onPress={onToggleFocusMode}
        aria-label={focusMode ? "Quitter le mode focus" : "Mode focus"}
        className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs transition-colors hover:bg-[var(--surface-2)]"
        style={{
          color: focusMode ? "var(--accent)" : "var(--text-muted)",
          border: "1px solid var(--border-subtle)",
          backgroundColor: focusMode ? "var(--accent-subtle)" : "transparent",
          minWidth: 0,
          height: "auto",
        }}
      >
        {focusMode ? <ArrowsInSimple size={13} /> : <ArrowsOutSimple size={13} />}
        <span>{focusMode ? "Quitter focus" : "Focus"}</span>
      </Button>
    </div>
  );
}

/** Pastilles vers l'événement et le mail d'où vient la note. */
function NoteOrigins({ note, className = "" }: { note: Note; className?: string }) {
  const field = (key: string): string => {
    const v = note.fields?.[key];
    return typeof v === "string" ? v : "";
  };
  const eventId = field("gcalEventId");
  const threadId = field("mailThreadId");
  if (!eventId && !threadId) return null;
  const at = Date.parse(field("eventStart"));
  const origins = [
    ...(eventId
      ? [{ href: `/agenda?event=${encodeURIComponent(eventId)}${Number.isNaN(at) ? "" : `&at=${at}`}`, label: "Voir l'événement", Icon: CalendarBlank }]
      : []),
    ...(threadId ? [{ href: `/mail?thread=${encodeURIComponent(threadId)}`, label: "Ouvrir le mail", Icon: EnvelopeSimple }] : []),
  ];
  return (
    <div className={`flex flex-wrap items-center gap-1.5 ${className}`}>
      {origins.map(({ href, label, Icon }) => (
        <Link
          key={href}
          href={href}
          className="sn-motion-colors inline-flex min-h-8 items-center gap-1.5 rounded-full bg-[var(--surface-2)] px-3 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-3)]"
        >
          <Icon size={14} aria-hidden />
          {label}
        </Link>
      ))}
    </div>
  );
}

function NoteLoadingSkeleton() {
  return (
    <div className="flex h-full flex-col overflow-hidden px-10 py-6">
      <div className="space-y-4">
        <div className="sn-shimmer h-8 w-3/4 rounded" style={{ backgroundColor: "var(--surface-2)" }} />
        <div className="sn-shimmer h-4 w-1/2 rounded" style={{ backgroundColor: "var(--surface-2)" }} />
        <div className="mt-8 space-y-3">
          {[100, 85, 90, 70].map((w, i) => (
            <div
              key={i}
              className="sn-shimmer h-4 rounded"
              style={{ width: `${w}%`, backgroundColor: "var(--surface-2)" }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function NoteDetailSkeleton() {
  return (
    <div className="flex h-full overflow-hidden">
      <div
        className="border-r"
        style={{
          width: 280,
          minWidth: 280,
          backgroundColor: "var(--surface-1)",
          borderColor: "var(--border-subtle)",
        }}
      />
      <div
        className="border-r"
        style={{
          width: 320,
          minWidth: 320,
          backgroundColor: "var(--surface-0)",
          borderColor: "var(--border-subtle)",
        }}
      />
      <div className="flex-1" style={{ backgroundColor: "var(--surface-0)" }} />
    </div>
  );
}
