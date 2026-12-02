"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Spinner } from "@heroui/react";
import dynamic from "next/dynamic";
import { CaretRight, Calendar, Tag, FloppyDisk, Microphone, Sparkle, X, CheckCircle, WarningCircle, Presentation, FilePdf, Stop, CodeSimple, ShareNetwork, MapTrifold, MagnifyingGlass, SlidersHorizontal, FolderSimple, LinkSimple } from "@phosphor-icons/react";
import Link from "next/link";
import { Fragment } from "react";
import { TagSelector } from "@/components/tags/TagSelector";
import { formatRelativeDate, type Note } from "./fixtures";
import { useFolderTree, useUpdateNote } from "./hooks";
import { folderDomainVars } from "@/lib/folderAccent";
import type { SupernoteEditorProps, LinkTitleResolver, EntityRef, StreamingInsertHandle, SupernoteEditorApi } from "@supernote/editor";
import { createOllamaClient } from "@supernote/ai/ollama";
import type { AIActionId } from "@supernote/ai/actions";
import { trpc, trpcVanillaClient } from "@/lib/trpc/client";
import {
  isAutoTitleEnabled,
  isDefaultTitle,
  useAutoTitle,
  resolveModel,
  readOllamaHost,
  probeOllama,
} from "@/hooks/useAutoTitle";
import { PromptModal } from "@/components/shell/PromptModal";
import { isAutoTagEnabled, useAutoTag } from "@/hooks/useAutoTag";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useRegisterOpenNote } from "@/lib/ai/openNotes";
import { useKeyboardOpen } from "@/hooks/useKeyboardOpen";
import { useLongPress } from "@/hooks/useLongPress";
import { breadcrumb } from "@/lib/diagnostics/freeze-watchdog";
import { AssociatedTodos } from "@/components/todos/AssociatedTodos";
import { renderInlineDatabase } from "./InlineDatabaseRenderer";
import { renderNoteFormula, NoteFormulaModalHost } from "./NoteFormulaBridge";
import { renderNotePortal } from "./NotePortal";
import { renderDoodle } from "./DoodleRenderer";
import { renderGoogleSheet } from "./GoogleSheetView";
import { renderGmailMessage } from "./GmailMessageView";
import { GmailPickerModal } from "./GmailPickerModal";
import { useCreateDraft } from "./useCreateDraft";
import { renderSubpageCard } from "./SubpageCard";
import { SubpageCrumbs } from "./SubpageCrumbs";
import { takeTypeAhead, useCreateSubpage } from "./useSubpages";
import { parentIdOf } from "@/lib/subpages";
import { useGmailConnected } from "@/hooks/useGmailConnected";
import { Button, useToast } from "@supernote/ui";
import { EnvelopeSimple } from "@phosphor-icons/react";
import { ShortcutsCheatSheet } from "./ShortcutsCheatSheet";
import { AmbianceSelector, ambianceClass, asAmbiance, asTypo, type NoteAmbiance, type NoteTypo } from "./AmbianceSelector";
import { CoverBackdrop, CoverButton, asCover } from "./NoteCover";
import { HtmlNoteView } from "./HtmlNoteView";
import { createVaultFileAdapter } from "@/lib/vault-file-adapter";
import { NoteIcon, IconButton, asIcon } from "./NoteIcon";
import { AiMarginsPanel } from "./AiMarginsPanel";
import { NoteMinimap, useMinimapPref } from "./NoteMinimap";
import { useTagColors } from "./useTagColors";
import { NO_FIND, NoteFind, useNoteFind, type FindState } from "./NoteFind";
import {
  OutlineMetaButton,
  OutlineStickyBar,
  OutlineSurface,
  ReadingWidthButton,
  formatWordStats,
  useHeadingDeepLink,
  useDeepLinkHeading,
  useNoteOutline,
  useReadingGutter,
  useReadingWidthPref,
} from "./NoteOutline";
import { Backlinks } from "./BacklinksPanel";
import { useAiMarginsChrome, useMobileTitleHidden } from "@/components/shell/shell-chrome-context";
import {
  bestBlockMatchIndex,
  isAiMarginsEnabled,
  analysisUnits,
  normalizeEol,
  parseAiMarginsOverride,
  splitBlocks,
  type NoteBlock,
} from "@/lib/ai/blockComments";
import { blockSnippet, useAiMargins } from "@/hooks/useAiMargins";
import { isAiRuntimeAllowed } from "@/lib/ai/ai-runtime";
import { PresentationMode } from "./PresentationMode";
import { ContextMenu, Separator, useContextMenu, Tooltip, type ContextMenuItemDef } from "@supernote/ui";
import { useVoiceDictation } from "@/hooks/useVoiceDictation";
import { MoveNoteModal } from "./MoveNoteModal";
import { NOTE_DUPLICATE_EVENT, NOTE_OUTLINE_EVENT, useDuplicateNote, useFolderPaths, useMoveNote, useRenameFolder } from "./hooks";
import { useRouter } from "next/navigation";
import { useSettings } from "@/components/settings/SettingsContext";
import { useDateFormat } from "@/lib/dateFormat";
import { useEditorBindings } from "@/lib/editor-shortcuts/useEditorBindings";
import { markdownToYUpdate, yFragmentToMarkdown } from "@supernote/editor";
import { ShareDialog } from "@/components/share/ShareDialog";
import type * as Y from "yjs";
import { NOTE_SHARE_EVENT, colorFor } from "@/lib/share/collab";
import { CANVAS_MAP, mapElements } from "@/lib/share/canvasCollab";
import { foldSharedCanvas } from "@/lib/share/canvasFold";
import { publishNoteImages } from "@/lib/share/noteImages";
import {
  createShareResource,
  deleteShareResource,
  publishShareCanvas,
  renameShareResource,
  seedShareDoc,
  useShareEnabled,
} from "@/lib/share/shareApi";
import { collabDbName, useNoteCollab } from "./useNoteCollab";

// Dynamic import to avoid SSR issues — BlockNote uses browser-only APIs
const SupernoteEditor = dynamic<SupernoteEditorProps>(
  () => import("@supernote/editor").then((m) => ({ default: m.SupernoteEditor })),
  { ssr: false, loading: () => <EditorSkeleton /> },
);

/** Titre d'une URL collée ; `null` sans point d'accès, hors ligne ou en erreur (le lien garde l'URL). */
const resolveLinkTitle: LinkTitleResolver = async (url) => {
  try {
    const res = await fetch(`/api/unfurl?url=${encodeURIComponent(url)}`);
    const body: unknown = res.ok ? await res.json() : null;
    return typeof body === "object" && body !== null && "title" in body && typeof body.title === "string" ? body.title : null;
  } catch {
    return null;
  }
};

// ── Entity helpers ─────────────────────────────────────────────────────────────

/** Derive a human-readable display name from an entity summary */
function entityDisplayName(entity: { fields: Record<string, unknown>; filePath: string }): string {
  const name = entity.fields["name"] ?? entity.fields["titre"] ?? entity.fields["title"];
  if (typeof name === "string" && name.length > 0) return name;
  // Fall back to filename without extension
  return entity.filePath.split("/").pop()?.replace(/\.[^.]+$/, "") ?? entity.filePath;
}

interface NoteEditorProps {
  note: Note;
  /** Typewriter focus — dim every block except the one holding the caret.
   *  Wired by the page to its focus mode. */
  dimBlocks?: boolean;
}

type SaveStatus = "idle" | "saving" | "saved" | "error";

/** Préférence globale : rangée métadonnées dépliée ou repliée (repliée par défaut). */
const META_BAR_STORAGE_KEY = "supernote.notes.metaBarOpen";
/**
 * Largeur de note en-dessous de laquelle la marge IA passe en tiroir : 260 px
 * de marge + ~8 px de gouttière + 80 px de padding laissent tout juste une
 * colonne de texte lisible.
 */
const MARGIN_COLUMN_MIN_WIDTH = 880;
/**
 * Bande d'hystérésis : la colonne montée rétrécit l'éditeur, ce qui peut faire
 * apparaître la barre de défilement du conteneur observé — `contentRect.width`
 * perd alors ses ~15 px et repasse sous le seuil, la colonne se démonte, la
 * barre disparaît… en boucle (`ResizeObserver loop completed with undelivered
 * notifications`). On monte à 880 mais on ne redescend qu'à 840.
 */
const MARGIN_COLUMN_DROP_WIDTH = 840;
/** Un rendu de NoteEditor coûte ~140 ms : les marges IA ne sont prévenues qu'à la pause de frappe. */
const MARGINS_TICK_MS = 400;

/**
 * Espacement des re-sondes Ollama. Sans réessai, un hoquet réseau d'une seconde
 * éteignait les affordances IA jusqu'au changement de note ou au retour d'onglet.
 */
const OLLAMA_PROBE_BACKOFF_MS = [2_000, 5_000, 15_000, 60_000];
/** Échecs consécutifs tolérés avant d'éteindre les affordances IA déjà allumées. */
const OLLAMA_PROBE_GRACE = 2;

// ── « Reprendre où j'en étais » ───────────────────────────────────────────────
//
// Position de lecture par note (bloc du caret + scrollTop du conteneur),
// persistée en localStorage sous `supernote.notes.lastPos.<noteId>` avec un
// debounce, et restaurée au retour sur la note (scroll avant peinture, caret
// + flash d'atterrissage une fois l'éditeur prêt).

const LAST_POS_PREFIX = "supernote.notes.lastPos.";
const LAST_POS_DEBOUNCE_MS = 500;
/** Cap LRU : au-delà, les entrées les plus anciennes sont purgées. */
const LAST_POS_MAX_ENTRIES = 50;
/** Débordement minimal (px) sous lequel la note tient dans un écran → rien à reprendre. */
const LAST_POS_MIN_OVERFLOW_PX = 64;
/** Frames de retry avant d'abandonner la restauration (contenu pas encore peint). */
const LAST_POS_MAX_RETRY_FRAMES = 30;

interface LastEditPos {
  /** Bloc top-level qui contenait le caret (null si jamais entré dans le corps). */
  blockId: string | null;
  scrollTop: number;
  /** Timestamp d'écriture — sert au tri LRU de pruneLastPosEntries. */
  at: number;
}

function readLastPos(noteId: string): LastEditPos | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(LAST_POS_PREFIX + noteId);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const p = parsed as Record<string, unknown>;
    const scrollTop =
      typeof p["scrollTop"] === "number" && Number.isFinite(p["scrollTop"]) && p["scrollTop"] > 0
        ? p["scrollTop"]
        : 0;
    const blockId =
      typeof p["blockId"] === "string" && p["blockId"].length > 0 ? p["blockId"] : null;
    if (blockId === null && scrollTop === 0) return null;
    return { blockId, scrollTop, at: typeof p["at"] === "number" ? p["at"] : 0 };
  } catch {
    return null; // stockage indisponible ou entrée corrompue
  }
}

function writeLastPos(noteId: string, pos: { blockId: string | null; scrollTop: number }): void {
  try {
    window.localStorage.setItem(
      LAST_POS_PREFIX + noteId,
      JSON.stringify({ ...pos, at: Date.now() } satisfies LastEditPos),
    );
  } catch {
    // stockage indisponible (navigation privée / quota) — position non persistée
  }
}

/** LRU simple : garde les LAST_POS_MAX_ENTRIES entrées les plus récentes. */
function pruneLastPosEntries(): void {
  try {
    const entries: Array<{ key: string; at: number }> = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (!key || !key.startsWith(LAST_POS_PREFIX)) continue;
      let at = 0;
      try {
        const raw = window.localStorage.getItem(key);
        if (raw) {
          const parsed: unknown = JSON.parse(raw);
          const candidate = (parsed as Record<string, unknown> | null)?.["at"];
          if (typeof candidate === "number") at = candidate;
        }
      } catch {
        // entrée corrompue → at=0, évincée en premier
      }
      entries.push({ key, at });
    }
    if (entries.length <= LAST_POS_MAX_ENTRIES) return;
    entries.sort((a, b) => a.at - b.at);
    for (const e of entries.slice(0, entries.length - LAST_POS_MAX_ENTRIES)) {
      window.localStorage.removeItem(e.key);
    }
  } catch {
    // stockage indisponible — rien à purger
  }
}

// useLayoutEffect côté client (restauration du scroll AVANT la peinture),
// useEffect côté serveur — évite le warning React en rendu SSR.
const useIsomorphicLayoutEffect =
  typeof window === "undefined" ? useEffect : useLayoutEffect;

const DEBOUNCE_MS = 1000;
// Hors composant : survit au remontage éventuel de NoteEditor pendant la navigation vers la sous-page.
let pendingTitleFocus: string | null = null;
const AUTO_TITLE_DEBOUNCE_MS = 2000;
const AUTO_TITLE_MIN_CHARS = 30;
const AUTO_TAG_DEBOUNCE_MS = 5000;
const AUTO_TAG_MIN_CHARS = 30;

// BlockNote gère le dépôt dans la zone éditable ; ailleurs, le navigateur ouvrirait le fichier.
function preventFileOpen(e: React.DragEvent<HTMLDivElement>) {
  e.preventDefault();
}

function readShare(fields: Record<string, unknown> | undefined): { id: string; key: string } | null {
  const id = typeof fields?.["shareId"] === "string" ? fields["shareId"] : "";
  const key = typeof fields?.["shareKey"] === "string" ? fields["shareKey"] : "";
  return id && key ? { id, key } : null;
}

export function NoteEditor({ note, dimBlocks = false }: NoteEditorProps) {
  useRegisterOpenNote(note.id); // le tri auto de l'inbox ne déplace pas une note ouverte
  // Mobile focus mode: drop the editor's formatting toolbar while the keyboard
  // is up so only the note content remains (the shell chrome is hidden by
  // MobileShell on the same signal).
  const isMobile = useIsMobile();
  const keyboardOpen = useKeyboardOpen();
  const hideToolbarForKeyboard = isMobile && keyboardOpen;
  const [heroCollapsed, setHeroCollapsed] = useState(false);
  useMobileTitleHidden(isMobile && !heroCollapsed && !hideToolbarForKeyboard);
  const [title, setTitle] = useState(note.title);
  // Couverture posée → sert de fond au bloc titre (cf. CoverBackdrop). Repliée
  // pendant l'édition clavier mobile (focus = espace maximal).
  const [tags, setTags] = useState<string[]>(note.tags);
  const [ambiance, setAmbiance] = useState<NoteAmbiance>(() => asAmbiance(note.fields?.["ambiance"]));
  const [typo, setTypo] = useState<NoteTypo>(() => asTypo(note.fields?.["typo"]));
  const [cover, setCover] = useState<string | null>(() => asCover(note.fields?.["cover"]));
  const coverActive = Boolean(cover) && !hideToolbarForKeyboard;
  const [icon, setIcon] = useState<string | null>(() => asIcon(note.fields?.["icon"]));
  const [share, setShare] = useState(() => readShare(note.fields));
  const shareRef = useRef(share);
  shareRef.current = share;
  const [shareOpen, setShareOpen] = useState(false);
  const shareEnabled = useShareEnabled();
  // Mode HTML : le corps reste du markdown, seul l'affichage change (l'artefact
  // occupe tout le cadre au lieu de vivre dans un bloc au fil du texte).
  const [htmlMode, setHtmlMode] = useState(() => note.fields?.["mode"] === "html");
  // Rangée métadonnées (date, tags, ambiance, actions) repliée par défaut —
  // dépliable via le handle discret sous le hero. Préférence globale, pas par note.
  const [metaOpen, setMetaOpen] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    try {
      return window.localStorage.getItem(META_BAR_STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  });
  const toggleMetaBar = useCallback(() => {
    setMetaOpen((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(META_BAR_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // stockage indisponible (navigation privée) — préférence non persistée
      }
      return next;
    });
  }, []);

  const handleCoverChange = useCallback(
    (next: string | null): void => {
      const prev = cover;
      setCover(next);
      // Avant : fire-and-forget → un échec de persistance laissait l'UI afficher
      // la nouvelle couverture (illusion de save), annulée au prochain chargement.
      void trpcVanillaClient.entities.update
        .mutate({ id: note.id, fields: { cover: next ?? "" } })
        .catch((err) => {
          console.error("[NoteEditor] cover save failed", err);
          setCover(prev);
          setToastMsg("Échec de l'enregistrement de la couverture");
        });
    },
    [note.id, cover],
  );
  const handleIconChange = useCallback(
    (next: string | null): void => {
      const prev = icon;
      setIcon(next);
      void trpcVanillaClient.entities.update
        .mutate({ id: note.id, fields: { icon: next ?? "" } })
        .catch((err) => {
          console.error("[NoteEditor] icon save failed", err);
          setIcon(prev);
          setToastMsg("Échec de l'enregistrement de l'icône");
        });
    },
    [note.id, icon],
  );
  // Marges IA : réglage global (localStorage, défaut on) que `fields.aiMargins`
  // surcharge par note — absent = la note hérite, true/false = choix explicite.
  const [marginsOverride, setMarginsOverride] = useState<boolean | null>(() =>
    parseAiMarginsOverride(note.fields?.["aiMargins"]),
  );
  const [marginsGlobal, setMarginsGlobal] = useState<boolean>(() => isAiMarginsEnabled());
  // Le garde mobile porte sur la valeur EFFECTIVE, pas sur la lecture du
  // réglage : une note dont `fields.aiMargins` vaut `true` doit rester éteinte
  // au doigt, alors que l'interrupteur des réglages, lui, doit continuer à dire
  // la vérité sur la préférence enregistrée.
  // `isMobile` en plus du garde : matchMedia y est écouté, donc un
  // redimensionnement sous 768 px éteint réellement au lieu d'attendre un
  // rendu déclenché par autre chose.
  // `isAiRuntimeAllowed()` interroge matchMedia : mémoïsé, sinon il repart à
  // chaque rendu de ce composant.
  const aiRuntimeAllowed = useMemo(() => !isMobile && isAiRuntimeAllowed(), [isMobile]);
  const aiMargins = aiRuntimeAllowed && (marginsOverride ?? marginsGlobal);
  const [minimapOn, toggleMinimap] = useMinimapPref();
  const noteRootRef = useRef<HTMLDivElement>(null);
  const find = useNoteFind(noteRootRef);
  const [findState, setFindState] = useState<FindState>(NO_FIND);
  // `?heading=` (lien vers un titre) prime sur « Reprendre où j'en étais ».
  const deepLinkHeading = useDeepLinkHeading(note.id);
  const [bodyVersion, setBodyVersion] = useState(0);
  const [presenting, setPresenting] = useState(false);
  // Surlignage du bloc correspondant au commentaire IA survolé (overlay hors
  // subtree ProseMirror — jamais de mutation d'attribut dans l'éditeur).
  const editorColRef = useRef<HTMLDivElement>(null);
  const [blockHighlight, setBlockHighlight] = useState<{ top: number; height: number } | null>(null);
  // Texte du bloc contenant le caret → le panneau surligne le commentaire lié.
  const [activeBlockText, setActiveBlockText] = useState<string | null>(null);
  // Corps appliqué localement (correction IA) — sert d'initialMarkdown au
  // remount pour refléter le fix immédiatement, avant le round-trip de save.
  const [pendingBody, setPendingBody] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [titleAiBadge, setTitleAiBadge] = useState(false);
  const [tagsAiBadge, setTagsAiBadge] = useState(false);
  const [isSuggesting, setIsSuggesting] = useState(false);
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  // Move-to-folder: opened from the breadcrumb's right-click menu.
  const [moveModalOpen, setMoveModalOpen] = useState(false);
  // Cheat-sheet des raccourcis éditeur — ouverte via `?` hors d'un champ éditable.
  const [cheatOpen, setCheatOpen] = useState(false);
  // Bumped when the note's body changes externally (e.g. another tab or the
  // /todos page rewriting a checkbox state). Used as part of the editor's
  // `key` so the BlockNote instance fully remounts with the new content —
  // BlockNote's `initialContent` is captured once at mount and never
  // reactively syncs to subsequent prop changes.
  const [externalBodyVersion, setExternalBodyVersion] = useState(0);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoTitleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoTagTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bodyRef = useRef<string>(note.body);
  const publishedImagesRef = useRef(new Set<string>());
  const imagesTimerRef = useRef<number | undefined>(undefined);
  const marginsTickRef = useRef<number | undefined>(undefined);
  const purgeShareRef = useRef<string | null>(null);
  const canvasMapRef = useRef<Y.Map<unknown> | null>(null);
  // Note réellement affichée, lisible depuis une closure survivante (le toast
  // « Annuler » vit dans un portail et peut être cliqué après un changement de
  // note, alors que sa closure, elle, a figé l'ancienne).
  const noteIdRef = useRef<string>(note.id);
  noteIdRef.current = note.id;
  const titleRef = useRef<string>(note.title);
  const tagsRef = useRef<string[]>(note.tags);
  // Last body string we successfully sent to the server. The
  // external-change useEffect below uses it to silence its own save echo:
  // without this, typing during a save round-trip would race the refetched
  // body and force a BlockNote remount that drops the in-flight keystrokes.
  const lastSavedBodyRef = useRef<string | null>(note.body);
  const editorInsertRef = useRef<((md: string) => void) | null>(null);
  // Factory exposed by SupernoteEditor to insert AI answers token by token.
  const editorStreamRef = useRef<(() => StreamingInsertHandle) | null>(null);
  const editorContainerRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const c = editorContainerRef.current;
    if (!isMobile || !c) {
      setHeroCollapsed(false);
      return undefined;
    }
    const onScroll = () => {
      // Hystérésis (replié passé 48 px, rouvert tout en haut) ; une note trop courte ne se replie pas,
      // sinon le scroller agrandi ramènerait scrollTop à 0 et l'en-tête clignoterait.
      if (c.scrollTop > 48 && c.scrollHeight - c.clientHeight > 220) setHeroCollapsed(true);
      else if (c.scrollTop <= 0) setHeroCollapsed(false);
    };
    c.addEventListener("scroll", onScroll, { passive: true });
    return () => c.removeEventListener("scroll", onScroll);
  }, [isMobile]);
  // Dictée vocale : on ouvre un handle d'insertion en flux au démarrage, on y
  // appose chaque segment FINAL (l'interim n'est jamais inséré), puis on
  // finalise (end) ou on annule (cancel si rien n'a été dicté) à l'arrêt.
  const voiceHandleRef = useRef<StreamingInsertHandle | null>(null);
  const voiceReceivedRef = useRef(false);

  // Bloc embed Gmail (Phase 2) : le bloc appelle `pickEmail()` qui ouvre une
  // modal EmailPicker ; on résout la promesse avec le threadId choisi (ou null
  // si annulé) via un ref-resolver.
  const [gmailPickerOpen, setGmailPickerOpen] = useState(false);
  const gmailResolveRef = useRef<((id: string | null) => void) | null>(null);
  const pickEmail = useCallback(
    () =>
      new Promise<string | null>((resolve) => {
        // Si un picker précédent est resté en attente (cas multi-blocs), on le
        // clôt proprement (null) avant d'écraser le resolver — évite une
        // promesse suspendue à jamais.
        gmailResolveRef.current?.(null);
        gmailResolveRef.current = resolve;
        setGmailPickerOpen(true);
      }),
    [],
  );
  const handleGmailSelect = useCallback((id: string) => {
    setGmailPickerOpen(false);
    gmailResolveRef.current?.(id);
    gmailResolveRef.current = null;
  }, []);
  const handleGmailCancel = useCallback(() => {
    setGmailPickerOpen(false);
    gmailResolveRef.current?.(null);
    gmailResolveRef.current = null;
  }, []);
  const gmailEmbed = useMemo(() => ({ render: renderGmailMessage, pickEmail }), [pickEmail]);

  // ── Emailer cette note ─────────────────────────────────────────────────────
  const { createDraft } = useCreateDraft();
  const { toast, dismiss } = useToast();
  // Les toasts « Correction appliquée » encore ouverts. Ils vivent dans le
  // ToastProvider, au-dessus du routeur : changer de note démonte cet éditeur
  // sans les fermer, et leur « Annuler » écrirait alors le corps figé de
  // l'instance morte par-dessus le texte tapé depuis. On les rejette au
  // démontage — les gardes de la closure, elles, sont des refs d'instance et
  // laissent tout passer une fois l'instance morte.
  const fixToastIdsRef = useRef<Set<string>>(new Set());
  useEffect(
    () => () => {
      for (const id of fixToastIdsRef.current) dismiss(id);
      fixToastIdsRef.current.clear();
    },
    [dismiss],
  );
  const gmailConnected = useGmailConnected();
  const [emailing, setEmailing] = useState(false);

  const handleEmailNote = useCallback(async () => {
    setEmailing(true);
    try {
      const { url } = await createDraft({
        subject: title || "Sans titre",
        body: bodyRef.current,
      });
      if (typeof window !== "undefined") window.open(url, "_blank", "noopener");
      toast({ title: "Brouillon Gmail créé", description: "Relisez et envoyez depuis Gmail." });
    } catch (err) {
      toast({ title: "Échec du brouillon", description: err instanceof Error ? err.message : String(err), variant: "danger" });
    } finally {
      setEmailing(false);
    }
  }, [createDraft, toast, title]);

  // Mirror saveStatus into a ref so the external-body guard below can read
  // the latest status without re-running the effect on every status flip
  // (which would otherwise re-evaluate the remount decision the moment a
  // save transitions back to "idle", potentially racing a stale refetch).
  const saveStatusRef = useRef<SaveStatus>("idle");

  const { updateNote } = useUpdateNote();
  const { suggest: suggestTitle, isAvailable: ollamaAvailable } = useAutoTitle();
  const { suggest: suggestTags } = useAutoTag();
  // `useAutoTitle` ne sonde qu'au montage, et NoteEditor ne remonte pas d'une
  // note à l'autre : démarrer Ollama après coup laisserait les affordances IA
  // éteintes jusqu'à un rechargement complet. On resonde au changement de note
  // et au retour sur l'onglet.
  const [ollamaProbe, setOllamaProbe] = useState<boolean | null>(null);
  useEffect(() => {
    // Sur mobile on ne sonde même pas : aucun traitement IA n'y tournera, et
    // `readOllamaHost()` étant configurable, un poste fixe joignable sur le LAN
    // ferait autrement apparaître les affordances IA sur le téléphone.
    if (!aiRuntimeAllowed) {
      setOllamaProbe(false);
      return undefined;
    }
    let cancelled = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const retry = (): void => {
      const delay = OLLAMA_PROBE_BACKOFF_MS[Math.min(attempt, OLLAMA_PROBE_BACKOFF_MS.length - 1)]!;
      attempt++;
      timer = setTimeout(probe, delay);
    };
    const probe = (): void => {
      if (cancelled) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        retry();
        return;
      }
      void probeOllama().then((r) => {
        if (cancelled) return;
        if (r.status === "ok") {
          attempt = 0;
          setOllamaProbe(true);
          return;
        }
        // Un seul échec ne suffit pas à démonter la colonne et le ✦ : tant
        // qu'Ollama a déjà répondu une fois, on garde l'affichage et on
        // réessaie. Une vraie panne se signale d'elle-même par le statut
        // « Analyse interrompue » du panneau.
        setOllamaProbe((prev) => (prev === true && attempt < OLLAMA_PROBE_GRACE ? true : false));
        retry();
      });
    };
    probe();
    const onVisibility = (): void => {
      if (document.visibilityState !== "visible") return;
      attempt = 0;
      if (timer) clearTimeout(timer);
      probe();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [note.id, aiRuntimeAllowed]);
  const ollamaReady = aiRuntimeAllowed && (ollamaProbe ?? ollamaAvailable);
  // Défini ici et pas plus bas : la frappe et l'écoute du caret s'y gatent, or
  // les deux vivent au-dessus du rendu du panneau.
  const marginsOn = aiMargins && ollamaReady;
  // Notes-derived todos are now pure projections of the markdown — see
  // `extractChecklists` + `inlineMetadata`. No sync hook, no entity
  // duplication, no debounced "reconcile" pass to fight against the body
  // autosave. AssociatedTodos reads `note.body` directly.
  // Existing-tag vocabulary for AI auto-tagging. The Ollama suggester is
  // *constrained* to this list (no new tags invented) — see useAutoTag.ts.
  // Refetched lazily; we read the latest value via a ref inside scheduleAutoTag
  // so we don't have to re-create the callback on every tag mutation.
  const existingTagsQuery = trpc.tags.list.useQuery({});
  const existingTagPaths = useMemo<string[]>(
    () =>
      ((existingTagsQuery.data as Array<{ path: string }> | undefined) ?? [])
        .map((t) => t.path)
        .filter((p): p is string => typeof p === "string" && p.length > 0),
    [existingTagsQuery.data],
  );
  const existingTagPathsRef = useRef<string[]>([]);
  useEffect(() => {
    existingTagPathsRef.current = existingTagPaths;
  }, [existingTagPaths]);
  const utilsForTags = trpc.useUtils();
  const tagsUpdateMutation = trpc.entities.update.useMutation({
    onSuccess: () => {
      void utilsForTags.entities.get.invalidate({ id: note.id });
      void utilsForTags.entities.list.invalidate({ typeId: "note" });
      void utilsForTags.tags.list.invalidate();
    },
  });

  // User-chosen calendar pattern from Settings → Général → Format de date.
  // Used to format the "Modifié …" footer below; the relative branch
  // (Aujourd'hui / Hier / Il y a N jours) ignores it by design.
  const { settings } = useSettings();
  const dateFormatPref = settings.general.dateFormat;
  const { getBindings, bindingsKey } = useEditorBindings();

  // ── AI inline actions wiring ───────────────────────────────────────────────
  const aiModel = settings.ia.ollamaModel;
  // Sans defaultModel, le client choisit seul dans PREFERRED_MODELS (llama3.2 en tête) et ignore les réglages.
  const aiClient = useMemo(() => createOllamaClient({ defaultModel: aiModel }), [aiModel]);
  const aiPromptResolver = useCallback(
    async (id: AIActionId) => {
      const res = await trpcVanillaClient.ai.getPrompt.query({ actionId: id });
      return res.prompt;
    },
    [],
  );
  const onAIError = useCallback(
    (err: { code: string; message: string }) => {
      showToast(
        err.code === "ollama_chat_failed"
          ? "Ollama indisponible. Lancer `ollama serve`."
          : err.message,
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const onAIWarning = useCallback((msg: string) => {
    showToast(msg);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Move-to-folder wiring ──────────────────────────────────────────────────
  const router = useRouter();
  const ctxMenu = useContextMenu();
  const tagColors = useTagColors(editorContainerRef);
  const folderPaths = useFolderPaths();
  // Le nom de fichier final est résolu par le worker : un `filePath` explicite
  // est refusé si la destination est occupée, y compris par un `.md` orphelin
  // que le cache client ne voit pas.
  const { moveNote } = useMoveNote();

  // Inline rename of any breadcrumb segment. Reuses the same vault.folders.rename
  // mutation as the FileTree — the worker cascades the rename to every nested
  // .md file, so the open note's filePath updates automatically.
  const { renameFolder } = useRenameFolder();
  const handleRenameBreadcrumbFolder = useCallback(
    async (oldFullPath: string, newName: string) => {
      const cleaned = newName.trim().replace(/^\/+|\/+$/g, "").replace(/\.\./g, "");
      if (!cleaned) return;
      const parts = oldFullPath.split("/");
      parts[parts.length - 1] = cleaned;
      const newFullPath = parts.join("/");
      if (newFullPath === oldFullPath) return;
      try {
        await renameFolder(oldFullPath, newFullPath);
        // Sync the URL so `?folder=…` no longer points at a defunct path.
        // The note itself is already at its new filePath thanks to the worker
        // cascade — query invalidations refresh the editor view.
        if (
          note.folderPath === oldFullPath ||
          note.folderPath.startsWith(`${oldFullPath}/`)
        ) {
          const nextFolder =
            newFullPath + note.folderPath.slice(oldFullPath.length);
          router.replace(
            `/notes/${note.id}?folder=${encodeURIComponent(nextFolder)}`,
          );
        }
      } catch (err) {
        console.error("[NoteEditor.handleRenameBreadcrumbFolder] failed", err);
      }
    },
    [note.id, note.folderPath, renameFolder, router],
  );
  const handleConfirmMove = useCallback(
    async (nextFolder: string) => {
      setMoveModalOpen(false);
      if (nextFolder === note.folderPath) return;
      const previousName = note.filePath?.split("/").pop() ?? null;
      try {
        const result = await moveNote(note.id, nextFolder);
        void utilsForTags.vault.folders.list.invalidate();
        const finalName = result?.filePath.split("/").pop() ?? null;
        // Le worker suffixe en cas de collision : le taire ferait chercher une
        // note sous un nom qu'elle n'a plus.
        showToast(
          finalName && previousName && finalName !== previousName
            ? `Note déplacée dans ${nextFolder} et renommée « ${finalName} »`
            : `Note déplacée dans ${nextFolder}`,
        );
        // Sync the URL so the FileTree highlight follows the note. We replace
        // (not push) — the user's history stack stays meaningful.
        router.replace(`/notes/${note.id}?folder=${encodeURIComponent(nextFolder)}`);
      } catch (err) {
        showToast(
          `Erreur lors du déplacement : ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
    [note.id, note.filePath, note.folderPath, moveNote, utilsForTags, router],
  );
  // La copie part de l'état affiché (titre, corps, tags en cours de frappe),
  // pas de la dernière sauvegarde débouncée.
  const { duplicateNote } = useDuplicateNote();
  const handleDuplicate = useCallback(async () => {
    try {
      const id = await duplicateNote(note.id, {
        title: titleRef.current,
        body: bodyRef.current,
        tags: tagsRef.current,
      });
      router.push(`/notes/${id}?folder=${encodeURIComponent(note.folderPath)}`);
    } catch {
      showToast("Impossible de dupliquer la note");
    }
  }, [duplicateNote, note.id, note.folderPath, router]);
  useEffect(() => {
    const onDuplicate = (e: Event) => {
      if ((e as CustomEvent<{ noteId: string }>).detail?.noteId === note.id) void handleDuplicate();
    };
    window.addEventListener(NOTE_DUPLICATE_EVENT, onDuplicate);
    return () => window.removeEventListener(NOTE_DUPLICATE_EVENT, onDuplicate);
  }, [note.id, handleDuplicate]);
  // Une seule liste d'actions pour les deux chemins d'ouverture (clic droit et
  // appui long) : deux listes divergeraient dès la première action ajoutée.
  const breadcrumbMenuItems = useCallback(
    (): ContextMenuItemDef[] => [
      {
        key: "move",
        label: "Déplacer dans un autre dossier…",
        onPress: () => setMoveModalOpen(true),
      },
      {
        key: "duplicate",
        label: "Dupliquer la note",
        onPress: () => void handleDuplicate(),
      },
    ],
    [handleDuplicate],
  );
  const openBreadcrumbContextMenu = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      ctxMenu.open(e, breadcrumbMenuItems());
    },
    [ctxMenu, breadcrumbMenuItems],
  );
  const openBreadcrumbTouchMenu = useCallback(
    (x: number, y: number) => {
      ctxMenu.openAt(x, y, breadcrumbMenuItems());
    },
    [ctxMenu, breadcrumbMenuItems],
  );

  // Reset state when switching to a different note. We key on `note.id` only
  // so a tRPC re-fetch of the *same* note (after auto-save) doesn't wipe the
  // AI badges or clobber the unsaved local title/body the user is mid-edit.
  useEffect(() => {
    titleRef.current = note.title;
    bodyRef.current = note.body;
    tagsRef.current = note.tags;
    lastSavedBodyRef.current = note.body;
    setTitle(note.title);
    setTags(note.tags);
    setTitleAiBadge(false);
    setTagsAiBadge(false);
    setPendingBody(null);
    // Réglages visuels par note (persistés dans `fields`) : les useState
    // initializers ne tournent qu'au mount, or l'éditeur ne remonte PAS quand
    // on passe d'une note à l'autre. Sans ce re-sync, le thème/couverture de la
    // note précédente reste affiché → effet « non enregistré » alors que la
    // valeur est bien sur disque. On relit donc depuis note.fields à chaque
    // changement de note.id.
    setAmbiance(asAmbiance(note.fields?.["ambiance"]));
    setTypo(asTypo(note.fields?.["typo"]));
    setCover(asCover(note.fields?.["cover"]));
    setIcon(asIcon(note.fields?.["icon"]));
    setShare(readShare(note.fields));
    publishedImagesRef.current = new Set();
    window.clearTimeout(imagesTimerRef.current);
    setMarginsOverride(parseAiMarginsOverride(note.fields?.["aiMargins"]));
    // Relire le réglage global ici évite un remount après un aller-retour
    // dans les réglages IA.
    setMarginsGlobal(isAiMarginsEnabled());
    setHtmlMode(note.fields?.["mode"] === "html");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id]);

  // Detect *external* body rewrites — e.g. /todos toggling a `- [ ]` to
  // `- [x]` in this note. We compare the latest fetched body against what
  // the editor's onChange last reported via `bodyRef.current`. If they
  // diverge it means someone outside the editor mutated the body, and we
  // bump `externalBodyVersion` to force BlockNote to remount with the new
  // content (BlockNote's `initialContent` is read only at mount).
  useEffect(() => {
    // En co-édition, Yjs fait foi. Lu par ref : relancer l'effet à l'arrêt du partage comparerait un note.body pas encore refetché.
    if (shareRef.current) return;
    // While the user is mid-edit (debounce armed OR a save in flight) any
    // "external" body must be stale by definition — the worker can't have a
    // newer copy than what's already in `bodyRef`. Skipping the remount here
    // is what prevents the keystrokes-jumping-back symptom: without this
    // guard, a tag-update (or any concurrent invalidation of `entities.get`)
    // refetched the note with the previously-saved body, which differed from
    // what the user had just typed, and we forced BlockNote to remount with
    // that stale content — losing every in-flight keystroke.
    if (debounceRef.current !== null) return;
    if (saveStatusRef.current === "saving") return;
    // Echo of our own save — the user may have kept typing meanwhile, so
    // bodyRef can legitimately diverge from note.body. Don't remount.
    if (note.body === lastSavedBodyRef.current) return;
    // Tolerate trivial round-trip diffs (trailing newline / whitespace) that
    // SQLite/markdown serialization layers can introduce. Remounting on
    // those would still drop the cursor for no semantic reason.
    if (note.body.trimEnd() === (lastSavedBodyRef.current ?? "").trimEnd()) {
      lastSavedBodyRef.current = note.body;
      return;
    }
    if (note.body !== bodyRef.current) {
      bodyRef.current = note.body;
      setPendingBody(null); // un vrai changement externe prime sur un fix local
      setExternalBodyVersion((v) => v + 1);
    }
  }, [note.body]);

  useEffect(() => {
    saveStatusRef.current = saveStatus;
  }, [saveStatus]);

  // `?` key → cheat-sheet des raccourcis éditeur (hors champ éditable).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "?") return;
      const el = document.activeElement;
      if (!el) return;
      const tag = el.tagName.toLowerCase();
      if (
        tag === "input" ||
        tag === "textarea" ||
        (el as HTMLElement).getAttribute("contenteditable") === "true"
      )
        return;
      e.preventDefault();
      setCheatOpen(true);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  // Cleanup timers on unmount + flush any pending body save so navigating
  // away from the note doesn't drop the latest keystrokes on the floor.
  useEffect(() => {
    return () => {
      if (autoTitleTimer.current) clearTimeout(autoTitleTimer.current);
      if (autoTagTimer.current) clearTimeout(autoTagTimer.current);
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
        void updateNote(note.id, titleRef.current, bodyRef.current);
      }
    };
  }, [updateNote, note.id]);

  // Flush a pending debounced save the moment the tab is hidden or the page
  // is being torn down (refresh, close, PWA switch). Without this, up to
  // DEBOUNCE_MS of typing silently dies with the tab.
  useEffect(() => {
    const flush = () => {
      if (debounceRef.current === null) return;
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
      lastSavedBodyRef.current = bodyRef.current;
      void updateNote(note.id, titleRef.current, bodyRef.current);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", flush);
    };
  }, [note.id, updateNote]);

  // ── « Reprendre où j'en étais » ─────────────────────────────────────────────
  // Suivi : bloc du caret (onActiveBlockChange) + scrollTop du conteneur,
  // persistés débouncés. Restauration : scroll immédiat avant peinture, puis
  // caret + flash une fois l'éditeur prêt (restoreLastPos, appelé depuis
  // onEditorReady). Garde-fous : note < 1 écran → rien ; bloc disparu →
  // scroll seul ; l'utilisateur a repris la main → on ne vole rien.
  const editorApiRef = useRef<SupernoteEditorApi | null>(null);
  const activeBlockIdRef = useRef<string | null>(null);
  const pendingRestoreRef = useRef<LastEditPos | null>(null);
  const lastPosRestoredRef = useRef(false);
  const lastPosTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Métriques du conteneur capturées AU MOMENT de l'événement (scroll/caret).
  // Indispensable au flush du switch de note : quand le cleanup tourne, le DOM
  // affiche déjà la note suivante et une lecture live donnerait son scroll.
  const lastPosSnapRef = useRef<{
    scrollTop: number;
    scrollHeight: number;
    clientHeight: number;
  } | null>(null);
  // L'utilisateur a repris la main pendant le chargement → restauration annulée.
  const userTookOverRef = useRef(false);
  const userScrolledRef = useRef(false);
  // isMobile lu via ref au moment de la restauration (le hook se réconcilie
  // après le premier paint) — pas de focus programmatique sur mobile, le
  // clavier virtuel surgirait.
  const isMobileRef = useRef(isMobile);
  isMobileRef.current = isMobile;

  const snapshotEditorContainer = useCallback(() => {
    const c = editorContainerRef.current;
    if (!c) return;
    lastPosSnapRef.current = {
      scrollTop: c.scrollTop,
      scrollHeight: c.scrollHeight,
      clientHeight: c.clientHeight,
    };
  }, []);

  const saveLastPosNow = useCallback(() => {
    const snap = lastPosSnapRef.current;
    if (!snap) return;
    // Note plus courte qu'un écran : rien d'utile à reprendre — on n'écrit
    // rien (le garde-fou de restauration couvre les entrées héritées d'une
    // version plus longue de la note).
    if (snap.scrollHeight <= snap.clientHeight + LAST_POS_MIN_OVERFLOW_PX) return;
    writeLastPos(note.id, {
      blockId: activeBlockIdRef.current,
      scrollTop: snap.scrollTop,
    });
  }, [note.id]);

  const scheduleLastPosSave = useCallback(() => {
    // Pas de save tant que la restauration n'a pas abouti : le scroll
    // programmatique de la restauration écraserait la position stockée.
    if (!lastPosRestoredRef.current) return;
    snapshotEditorContainer();
    if (lastPosTimerRef.current) clearTimeout(lastPosTimerRef.current);
    lastPosTimerRef.current = setTimeout(() => {
      lastPosTimerRef.current = null;
      saveLastPosNow();
    }, LAST_POS_DEBOUNCE_MS);
  }, [snapshotEditorContainer, saveLastPosNow]);

  const flushLastPos = useCallback(() => {
    if (lastPosTimerRef.current === null) return; // rien en attente
    clearTimeout(lastPosTimerRef.current);
    lastPosTimerRef.current = null;
    saveLastPosNow();
  }, [saveLastPosNow]);

  const handleActiveBlockChange = useCallback(
    (blockId: string | null) => {
      // null = sélection sortie de l'éditeur (clic titre, panneau…) — on garde
      // le dernier bloc connu : c'est lui qu'on veut retrouver au retour.
      if (!blockId) return;
      activeBlockIdRef.current = blockId;
      scheduleLastPosSave();
    },
    [scheduleLastPosSave],
  );

  // Reset par note + lecture de la position stockée + restauration immédiate
  // du scroll (avant peinture — sera clampée si le contenu n'est pas encore
  // monté, la passe post-éditeur ci-dessous ré-applique). Le cleanup flushe la
  // position de la note quittée (closure liée à l'ancien note.id, snapshot
  // capturé avant le swap du DOM).
  useIsomorphicLayoutEffect(() => {
    activeBlockIdRef.current = null;
    lastPosSnapRef.current = null;
    lastPosRestoredRef.current = false;
    userTookOverRef.current = false;
    userScrolledRef.current = false;
    const pos = deepLinkHeading ? null : readLastPos(note.id);
    pendingRestoreRef.current = pos;
    if (!pos) {
      lastPosRestoredRef.current = true; // rien à restaurer → saves autorisés
      return flushLastPos;
    }
    // Le blockId stocké doit survivre aux saves intermédiaires (scroll sans
    // nouvelle sélection) — on le ré-ancre dès maintenant.
    activeBlockIdRef.current = pos.blockId;
    const container = editorContainerRef.current;
    if (container && pos.scrollTop > 0) container.scrollTop = pos.scrollTop;
    return flushLastPos;
    // flushLastPos suit note.id (via saveLastPosNow) — même cycle de vie.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id]);

  // LRU : purge des entrées les plus anciennes au-delà du cap. Une passe par
  // note ouverte suffit — inutile de scanner à chaque write débouncé.
  useEffect(() => {
    pruneLastPosEntries();
  }, [note.id]);

  // Détection « l'utilisateur a repris la main » pendant le chargement :
  // clic/frappe n'importe où → on ne vole ni le focus ni le scroll ;
  // geste de scroll dans le conteneur → idem.
  useEffect(() => {
    const onUserInput = () => {
      userTookOverRef.current = true;
    };
    document.addEventListener("pointerdown", onUserInput, true);
    document.addEventListener("keydown", onUserInput, true);
    const container = editorContainerRef.current;
    const onUserScroll = () => {
      userScrolledRef.current = true;
    };
    container?.addEventListener("wheel", onUserScroll, { passive: true });
    container?.addEventListener("touchmove", onUserScroll, { passive: true });
    return () => {
      document.removeEventListener("pointerdown", onUserInput, true);
      document.removeEventListener("keydown", onUserInput, true);
      container?.removeEventListener("wheel", onUserScroll);
      container?.removeEventListener("touchmove", onUserScroll);
    };
  }, []);

  // Sauvegarde débouncée au scroll du conteneur de l'éditeur (même conteneur
  // sur mobile — le div overflow-y-auto est rendu par ce composant dans les
  // deux shells).
  useEffect(() => {
    const container = editorContainerRef.current;
    if (!container) return;
    const onScroll = () => scheduleLastPosSave();
    container.addEventListener("scroll", onScroll, { passive: true });
    return () => container.removeEventListener("scroll", onScroll);
  }, [scheduleLastPosSave]);

  // Flush si l'onglet se cache / se ferme — sinon les ~500 ms de scroll
  // précédant la fermeture partent avec l'onglet.
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") flushLastPos();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", flushLastPos);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", flushLastPos);
    };
  }, [flushLastPos]);

  // Passe de restauration post-éditeur, appelée depuis onEditorReady. Retry en
  // rAF le temps que BlockNote peigne le document : tant que le contenu n'est
  // pas monté, scrollHeight est celui du skeleton et le scroll serait clampé.
  // Une note qui ne déborde jamais (< ~1 écran) épuise les retries → no-op.
  const restoreLastPos = useCallback(() => {
    const pos = pendingRestoreRef.current;
    if (!pos || lastPosRestoredRef.current) return;
    let attempts = 0;
    const finish = () => {
      if (pendingRestoreRef.current === pos) pendingRestoreRef.current = null;
      lastPosRestoredRef.current = true;
    };
    const tryRestore = () => {
      // Note switchée entre-temps (le layout effect a remplacé la position).
      if (pendingRestoreRef.current !== pos) return;
      // L'utilisateur a repris la main — on ne se bat pas avec lui.
      if (userScrolledRef.current || userTookOverRef.current) {
        finish();
        return;
      }
      const container = editorContainerRef.current;
      if (!container) {
        finish();
        return;
      }
      const scrollable =
        container.scrollHeight > container.clientHeight + LAST_POS_MIN_OVERFLOW_PX;
      if (!scrollable) {
        attempts += 1;
        if (attempts < LAST_POS_MAX_RETRY_FRAMES) {
          requestAnimationFrame(tryRestore);
          return;
        }
        finish(); // note réellement courte → ne rien faire
        return;
      }
      if (pos.scrollTop > 0) container.scrollTop = pos.scrollTop;
      // Caret + flash : desktop seulement, et seulement si aucun champ n'a
      // déjà le focus. blockId disparu → restoreCaret renvoie false et on
      // reste sur le fallback scroll seul.
      const activeEl = document.activeElement;
      const focusBusy =
        activeEl instanceof HTMLElement &&
        (activeEl.tagName === "INPUT" ||
          activeEl.tagName === "TEXTAREA" ||
          activeEl.isContentEditable);
      if (pos.blockId && !isMobileRef.current && !focusBusy) {
        editorApiRef.current?.restoreCaret(pos.blockId);
      }
      finish();
    };
    requestAnimationFrame(tryRestore);
  }, []);
  // ────────────────────────────────────────────────────────────────────────────

  // tRPC utils for entity resolvers (imperatively fetched, not subscribed)
  const utils = trpc.useUtils();

  const resolvers = useMemo(
    () => ({
      searchEntities: async (query: string, typeId?: string): Promise<EntityRef[]> => {
        try {
          const res = await utils.entities.search.fetch({ query, typeId, limit: 8 });
          return res.items.map((e) => ({
            id: e.id,
            name: entityDisplayName(e),
            type: e.typeId,
          }));
        } catch {
          // Mode degrade: return empty list instead of crashing
          return [];
        }
      },
      createEntity: async (typeId: string, name: string): Promise<EntityRef> => {
        const e = await trpcVanillaClient.entities.create.mutate({
          typeId,
          fields: { name },
        });
        return { id: e.id, name: entityDisplayName(e), type: e.typeId };
      },
      getEntity: async (id: string): Promise<EntityRef | null> => {
        try {
          const e = await utils.entities.get.fetch({ id });
          return { id: e.id, name: entityDisplayName(e), type: e.typeId };
        } catch {
          return null;
        }
      },
      // Hover-preview d'un [[wikilink]] : résout le nom → entité, puis lit
      // le body complet pour en tirer un extrait plein-texte (la recherche
      // ne renvoie que des résumés sans body).
      previewEntity: async (name: string) => {
        try {
          const res = await utils.entities.search.fetch({ query: name, limit: 1 });
          const hit = res.items[0];
          if (!hit) return null;
          const full = await utils.entities.get.fetch({ id: hit.id });
          const body = typeof (full as { body?: unknown }).body === "string"
            ? ((full as { body: string }).body)
            : "";
          const excerpt = body
            .replace(/[#>*`~_\[\]|-]/g, " ")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 280);
          return { title: entityDisplayName(full), excerpt };
        } catch {
          return null;
        }
      },
    }),
    [utils]
  );

  function showToast(msg: string, durationMs = 3000) {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), durationMs);
  }

  const triggerAutoSave = useCallback(
    (markdown: string, updatedTitle: string) => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      setSaveStatus("saving");
      debounceRef.current = setTimeout(async () => {
        // Clear the debounce ref so the external-body guard knows no save
        // is currently armed. We're committed to this run from here on.
        debounceRef.current = null;
        // Optimistically mark this body as "ours" BEFORE awaiting the
        // mutation. The vault tRPC link runs in a Web Worker — the refetch
        // triggered by `entities.get.invalidate` inside `useUpdateNote.onSuccess`
        // can land in the same microtask burst as the resolved mutation, so
        // setting the ref *after* the await loses the race and forces a
        // BlockNote remount that eats keystrokes.
        lastSavedBodyRef.current = markdown;
        try {
          await updateNote(note.id, updatedTitle, markdown);
          setSaveStatus("saved");
          document.dispatchEvent(
            new CustomEvent("supernote:ui-sound", { detail: { kind: "save" } }),
          );
          setTimeout(() => setSaveStatus("idle"), 2000);
        } catch {
          // Persistent — an unsaved-note error must stay visible until the
          // next save attempt clears it, not vanish after 3s while the user
          // is looking elsewhere.
          setSaveStatus("error");
        }
      }, DEBOUNCE_MS);
    },
    [note.id, updateNote],
  );

  /**
   * Run an AI title suggestion now (regardless of the auto-toggle).
   * Updates UI + persists. No-op if Ollama is unavailable or returns nothing.
   */
  const runSuggestTitle = useCallback(async () => {
    if (!ollamaReady) {
      showToast("Ollama indisponible — démarrez 'OLLAMA_ORIGINS=* ollama serve'");
      return;
    }
    if (bodyRef.current.trim().length < AUTO_TITLE_MIN_CHARS) {
      showToast("Trop court — écrivez au moins quelques phrases");
      return;
    }
    setIsSuggesting(true);
    try {
      // Manual trigger ignores the "is default" check — user explicitly asked.
      const suggested = await suggestTitle(bodyRef.current, "");
      if (!suggested) {
        showToast("Aucune suggestion (modèle non installé ?)");
        return;
      }
      titleRef.current = suggested;
      setTitle(suggested);
      setTitleAiBadge(true);
      triggerAutoSave(bodyRef.current, suggested);
    } finally {
      setIsSuggesting(false);
    }
  }, [ollamaReady, suggestTitle, triggerAutoSave]);

  /**
   * Auto-title scheduler — fires 2s after typing stops, only if the toggle
   * is on, Ollama is reachable, body is long enough, and the title still
   * looks like a placeholder. Silent on every failure.
   */
  const scheduleAutoTitle = useCallback(
    (markdown: string) => {
      if (!ollamaReady) return;
      if (!isAutoTitleEnabled()) return;
      if (markdown.trim().length < AUTO_TITLE_MIN_CHARS) return;
      if (!isDefaultTitle(titleRef.current)) return;

      if (autoTitleTimer.current) clearTimeout(autoTitleTimer.current);
      autoTitleTimer.current = setTimeout(async () => {
        if (!isDefaultTitle(titleRef.current)) return;
        const suggested = await suggestTitle(markdown, titleRef.current);
        if (!suggested) return;
        if (!isDefaultTitle(titleRef.current)) return;
        titleRef.current = suggested;
        setTitle(suggested);
        setTitleAiBadge(true);
        triggerAutoSave(bodyRef.current, suggested);
      }, AUTO_TITLE_DEBOUNCE_MS);
    },
    [ollamaReady, suggestTitle, triggerAutoSave],
  );

  /**
   * Auto-tag scheduler — fires 5s after typing stops, only if the toggle
   * is on, Ollama is reachable, body is long enough, and the note has no
   * tags yet (we don't override user-curated tags). Silent on every failure.
   */
  const scheduleAutoTag = useCallback(
    (markdown: string) => {
      if (!ollamaReady) return;
      if (!isAutoTagEnabled()) return;
      if (markdown.trim().length < AUTO_TAG_MIN_CHARS) return;
      if (tagsRef.current.length > 0) return;
      // Bonus: skip auto-tagging entirely when the user has no tag vocabulary.
      // The constrained-LLM prompt has nothing to pick from, so don't bother
      // probing or warming the network. The hook also no-ops in this case.
      if (existingTagPathsRef.current.length === 0) {
        if (typeof console !== "undefined") {
          console.info("[autoTag] no tags configured, skipping");
        }
        return;
      }

      if (autoTagTimer.current) clearTimeout(autoTagTimer.current);
      autoTagTimer.current = setTimeout(async () => {
        if (tagsRef.current.length > 0) return;
        const vocab = existingTagPathsRef.current;
        if (vocab.length === 0) return; // re-check post-debounce
        const suggested = await suggestTags(
          markdown,
          vocab,
          note.folderPath,
          tagsRef.current,
        );
        if (!suggested || suggested.length === 0) return;
        if (tagsRef.current.length > 0) return; // user added tags meanwhile
        tagsRef.current = suggested;
        setTags(suggested);
        setTagsAiBadge(true);
        try {
          await tagsUpdateMutation.mutateAsync({ id: note.id, tags: suggested });
          showToast(`Tags suggérés par Ollama: ${suggested.join(", ")}`);
        } catch {
          /* fail silent — keep local UI even if persist failed */
        }
      }, AUTO_TAG_DEBOUNCE_MS);
    },
    [ollamaReady, suggestTags, tagsUpdateMutation, note.id, note.folderPath],
  );

  // ── Pièces jointes (collage, dépôt, menu /) ───────────────────────────────
  //
  // BlockNote gère lui-même le collage et le dépôt de fichiers dès qu'un
  // `uploadFile` est fourni : il insère le bloc image et met à jour son url
  // avec ce que l'adaptateur retourne. On écrit dans
  // `<dossier de la note>/_attachments/` et on ne garde que le chemin dans le
  // markdown ; `resolveUrl` le retraduit en blob: au rendu (aucun fichier du
  // coffre n'est servi sur une URL).
  const noteDirRef = useRef<string>("");
  noteDirRef.current = note.filePath
    ? note.filePath.split("/").slice(0, -1).join("/")
    : note.folderPath || "";
  const fileAdapter = useMemo(
    () => createVaultFileAdapter(() => noteDirRef.current),
    [],
  );

  const handleEditorChange = useCallback(
    (markdown: string) => {
      breadcrumb("edit:note");
      bodyRef.current = markdown;
      triggerAutoSave(markdown, title);
      scheduleAutoTitle(markdown);
      scheduleAutoTag(markdown);
      if (marginsOn) {
        window.clearTimeout(marginsTickRef.current);
        marginsTickRef.current = window.setTimeout(() => setBodyVersion((v) => v + 1), MARGINS_TICK_MS);
      }
      if (share) {
        window.clearTimeout(imagesTimerRef.current);
        imagesTimerRef.current = window.setTimeout(() => {
          void publishNoteImages({ resourceId: share.id, ownerKey: share.key }, markdown, fileAdapter.resolveUrl, publishedImagesRef.current).catch(() => {});
        }, 2000);
      }
    },
    [share, triggerAutoSave, title, scheduleAutoTitle, scheduleAutoTag, marginsOn, fileAdapter],
  );

  // Mode HTML : autosave seule — laisser l'auto-titre ou l'auto-tag lire du
  // markup produirait « <!DOCTYPE html> » comme titre de note.
  const handleHtmlBodyChange = useCallback(
    (markdown: string) => {
      breadcrumb("edit:note");
      bodyRef.current = markdown;
      triggerAutoSave(markdown, title);
    },
    [triggerAutoSave, title],
  );

  const handleTitleChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      const next = e.target.value.replace(/\s*\n\s*/g, " ");
      titleRef.current = next;
      setTitle(next);
      // Live-sync the title into the notes list cache so the middle column
      // follows each keystroke instead of waiting for the debounced save +
      // refetch round-trip. Order/updatedAt left untouched — resorting the
      // list under the user's cursor mid-typing would be jarring.
      utilsForTags.entities.list.setData(
        { typeId: "note", limit: 500, offset: 0 },
        (old) =>
          old
            ? {
                ...old,
                items: old.items.map((it) =>
                  it.id === note.id
                    ? { ...it, fields: { ...it.fields, title: next } }
                    : it,
                ),
              }
            : old,
      );
      // User is editing the title — drop the AI badge.
      if (titleAiBadge) setTitleAiBadge(false);
      // Cancel any pending auto-title since the user just took control.
      if (autoTitleTimer.current) clearTimeout(autoTitleTimer.current);
      triggerAutoSave(bodyRef.current, next);
    },
    [triggerAutoSave, titleAiBadge, utilsForTags, note.id],
  );

  const handleManualSave = useCallback(
    async (md: string): Promise<boolean> => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      setSaveStatus("saving");
      lastSavedBodyRef.current = md;
      try {
        await updateNote(note.id, title, md);
        setSaveStatus("saved");
        setTimeout(() => setSaveStatus("idle"), 2000);
        return true;
      } catch {
        // Persistent until the next save attempt — see triggerAutoSave.
        setSaveStatus("error");
        return false;
      }
    },
    [note.id, title, updateNote],
  );

  const handleShareGone = useCallback(() => {
    const gone = shareRef.current;
    if (!gone) return;
    purgeShareRef.current = gone.id;
    // Le cache tRPC n'est pas encore rafraîchi : l'éditeur normal repart du contenu courant.
    setPendingBody(bodyRef.current);
    // La copie locale Yjs va être effacée : le .md doit porter le dernier état.
    if (bodyRef.current !== lastSavedBodyRef.current || saveStatusRef.current === "error") {
      triggerAutoSave(bodyRef.current, titleRef.current);
    }
    // Lu avant la purge : la scène Yjs locale porte peut-être des traits d'invités pas encore recalés.
    const map = canvasMapRef.current;
    if (map) {
      void foldSharedCanvas(note.id, mapElements(map)).catch((err) =>
        console.error("[NoteEditor] shared canvas fold failed", err),
      );
    }
    setShare(null);
    // Un échec laisse une clé morte : le prochain `gone` la réessaie.
    void trpcVanillaClient.entities.update
      .mutate({ id: note.id, fields: { shareId: "", shareKey: "" } })
      .then(() => utilsForTags.entities.get.invalidate({ id: note.id }))
      .catch((err) => console.error("[NoteEditor] share key cleanup failed", err));
  }, [note.id, utilsForTags, triggerAutoSave]);

  const ownerName = settings.gmail.connectedEmail.split("@")[0] || "Propriétaire";
  const collab = useNoteCollab(share, { name: ownerName, color: colorFor(ownerName) }, handleShareGone);
  const ownedShare = useMemo(() => (share ? { resourceId: share.id, ownerKey: share.key } : null), [share]);

  // Monté sur un fragment déjà synchronisé, l'éditeur n'émet aucun onChange : sans ceci, un .md en retard sur Yjs serait réécrit tel quel à l'arrêt du partage.
  useEffect(() => {
    const fragment = collab.collaboration?.fragment;
    // Un document amorcé a toujours au moins un bloc : vide, il écraserait le corps.
    if (!fragment || fragment.length === 0) return;
    const md = yFragmentToMarkdown(fragment);
    if (normalizeEol(md).trimEnd() !== normalizeEol(bodyRef.current).trimEnd()) handleEditorChange(md);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collab.collaboration]);

  // Aucun canvas n'est monté en vue note : les traits des invités ne rejoignent fields.canvas que par ici.
  useEffect(() => {
    const map = collab.doc?.getMap<unknown>(CANVAS_MAP);
    if (!map || !share) return undefined;
    canvasMapRef.current = map;
    const fold = () => foldSharedCanvas(note.id, mapElements(map), map);
    // L'instantané sert les invités d'un partage dont la scène Yjs n'a pas encore été amorcée.
    void fold()
      .then((canvas) => (canvas ? publishShareCanvas({ resourceId: share.id, ownerKey: share.key }, canvas) : undefined))
      .catch(() => {});
    let timer = 0;
    const onMap = (ev: Y.YMapEvent<unknown>) => {
      if (ev.transaction.local) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = 0;
        void fold().catch((err) => console.error("[NoteEditor] shared canvas fold failed", err));
      }, 1000);
    };
    map.observe(onMap);
    return () => {
      map.unobserve(onMap);
      canvasMapRef.current = null;
      if (timer) {
        window.clearTimeout(timer);
        void foldSharedCanvas(note.id, mapElements(map)).catch(() => {});
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collab.doc, share?.id, share?.key, note.id]);

  useEffect(() => {
    if (!shareEnabled) return undefined;
    // Plusieurs NoteEditor peuvent être montés (colonnes empilées) : seul le bon s'ouvre.
    const open = (e: Event) => {
      if ((e as CustomEvent<{ noteId: string }>).detail?.noteId === note.id) setShareOpen(true);
    };
    window.addEventListener(NOTE_SHARE_EVENT, open);
    return () => window.removeEventListener(NOTE_SHARE_EVENT, open);
  }, [note.id, shareEnabled]);

  // Après la destruction du provider et de la persistance (cleanups du même commit), jamais avant.
  useEffect(() => {
    const id = purgeShareRef.current;
    if (share || !id) return;
    purgeShareRef.current = null;
    indexedDB.deleteDatabase(collabDbName(id));
  }, [share]);

  useEffect(() => {
    if (!share) return undefined;
    const timer = window.setTimeout(() => {
      void renameShareResource({ resourceId: share.id, ownerKey: share.key }, title).catch(() => {});
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [share, title]);

  const startShare = async () => {
    publishedImagesRef.current = new Set();
    // Avant toute création : un markdown inconvertible ne laisse pas de ressource orpheline.
    const seed = markdownToYUpdate(bodyRef.current);
    const owned = await createShareResource("note", title);
    try {
      await seedShareDoc(owned, seed);
      await trpcVanillaClient.entities.update.mutate({
        id: note.id,
        fields: { shareId: owned.resourceId, shareKey: owned.ownerKey },
      });
    } catch (err) {
      void deleteShareResource(owned).catch(() => {});
      throw err;
    }
    await publishNoteImages(owned, bodyRef.current, fileAdapter.resolveUrl, publishedImagesRef.current).catch(() => {});
    void utilsForTags.entities.get.invalidate({ id: note.id });
    setShare({ id: owned.resourceId, key: owned.ownerKey });
    return owned;
  };

  const stopShare = async () => {
    if (!share) return;
    if (!collab.isSynced()) {
      throw new Error("Partage injoignable : impossible d'arrêter sans récupérer les modifications des invités.");
    }
    if (!(await handleManualSave(bodyRef.current))) {
      throw new Error("La note n'a pas pu être enregistrée : le partage reste actif.");
    }
    const map = canvasMapRef.current;
    if (map) await foldSharedCanvas(note.id, mapElements(map));
    await deleteShareResource({ resourceId: share.id, ownerKey: share.key });
    handleShareGone();
    setShareOpen(false);
  };

  const insertMarkdown = useCallback((md: string) => {
    if (editorInsertRef.current) {
      editorInsertRef.current(md);
    } else {
      // Fallback: append to body
      const updated = bodyRef.current + "\n\n" + md;
      bodyRef.current = updated;
      triggerAutoSave(updated, title);
    }
  }, [triggerAutoSave, title]);

  // ── Dictée vocale (Web Speech API) ──────────────────────────────────────────
  //
  // Le hook émet chaque segment FINAL une seule fois via `onFinalSegment` ; on
  // l'appose au handle d'insertion en flux ouvert au démarrage (même mécanique
  // que « Demander à l'IA », qui écrit dans un unique bloc live au caret puis le
  // re-parse en markdown à la clôture — d'où l'ordre préservé, sans le bug de
  // blocs inversés qu'aurait un insertBlocks « after » répété). L'interim n'est
  // jamais inséré : il n'est qu'affiché dans la chip flottante. `onEnd` (arrêt
  // volontaire, erreur fatale, silence non relançable) finalise l'insertion.
  const voice = useVoiceDictation({
    lang: "fr-FR",
    onFinalSegment: (text) => {
      const handle = voiceHandleRef.current;
      const trimmed = text.trim();
      if (!handle || !trimmed) return;
      // Espace de liaison entre segments — buffer accumulé dans un seul bloc.
      handle.append((voiceReceivedRef.current ? " " : "") + trimmed);
      voiceReceivedRef.current = true;
    },
    onEnd: () => {
      const handle = voiceHandleRef.current;
      voiceHandleRef.current = null;
      if (!handle) return;
      // Rien dicté → on retire le bloc vide ; sinon on re-parse le markdown.
      if (voiceReceivedRef.current) handle.end();
      else handle.cancel();
    },
    onError: (error) => {
      if (error === "not-allowed" || error === "service-not-allowed") {
        showToast("Micro refusé — autorisez l'accès au microphone dans le navigateur");
      } else if (error === "audio-capture") {
        showToast("Aucun microphone détecté");
      }
      // no-speech / aborted / network : transitoires → silencieux.
    },
  });

  const handleToggleVoice = useCallback(() => {
    if (voice.listening) {
      voice.stop(); // `onEnd` finalisera le handle
      return;
    }
    const begin = editorStreamRef.current;
    if (!begin) {
      showToast("Éditeur pas encore prêt");
      return;
    }
    voiceReceivedRef.current = false;
    try {
      voiceHandleRef.current = begin();
    } catch {
      // Position de caret indisponible (éditeur jamais focalisé) — on renonce
      // proprement plutôt que de laisser remonter l'exception.
      showToast("Placez le curseur dans la note avant de dicter");
      return;
    }
    voice.start();
    // showToast est une fonction locale recréée à chaque render (cf. autres
    // handlers du fichier) — volontairement hors deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voice.listening, voice.start, voice.stop]);

  // Survol d'un commentaire IA → retrouve le bloc dans l'éditeur (matching
  // texte), le centre et positionne un overlay de surlignage. Lecture DOM
  // seule + overlay sibling : aucune mutation du subtree observé par PM.
  const handleHoverBlock = useCallback((blockText: string | null) => {
    if (!blockText) { setBlockHighlight(null); return; }
    const col = editorColRef.current;
    if (!col) return;
    const els = Array.from(col.querySelectorAll<HTMLElement>(".bn-block-content"));
    if (els.length === 0) return;
    const idx = bestBlockMatchIndex(blockText, els.map((e) => e.textContent ?? ""));
    if (idx < 0) { setBlockHighlight(null); return; }
    const el = els[idx]!;
    const colRect = col.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    setBlockHighlight({ top: elRect.top - colRect.top, height: elRect.height });
    el.scrollIntoView({ behavior: "smooth", block: "center" });
  }, []);

  // Suit le bloc actif (caret) pour surligner son commentaire dans la marge.
  // Lecture DOM seule (selectionchange) — aucune mutation du subtree PM.
  useEffect(() => {
    if (!marginsOn) { setActiveBlockText(null); return undefined; }
    let timer: number | undefined;
    const read = () => {
      const col = editorColRef.current;
      const sel = document.getSelection();
      const node = sel?.anchorNode;
      if (!col || !node || !col.contains(node)) return;
      let el: Element | null = node instanceof Element ? node : node.parentElement;
      while (el && el !== col && !el.classList?.contains("bn-block-content")) {
        el = el.parentElement;
      }
      const text = el?.classList?.contains("bn-block-content") ? (el.textContent ?? "") : null;
      setActiveBlockText((prev) => (prev === text ? prev : text));
    };
    // Chaque frappe déplace le caret : lu à la pause, sinon un rendu complet par touche.
    const onSel = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(read, MARGINS_TICK_MS);
    };
    document.addEventListener("selectionchange", onSel);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("selectionchange", onSel);
    };
  }, [marginsOn]);

  // Écrit un corps venu d'ailleurs que la frappe (correction IA, annulation) :
  // remount de l'éditeur sur le nouveau contenu, puis persistance.
  const commitBody = useCallback((updated: string) => {
    bodyRef.current = updated;
    setBlockHighlight(null);
    setPendingBody(updated);
    setExternalBodyVersion((v) => v + 1); // remount BlockNote
    // BlockNote n'émet `onChange` qu'au changement de document, pas au montage :
    // sans ce tic, la carte du bloc réécrit garderait son aperçu périmé jusqu'à
    // la frappe suivante.
    setBodyVersion((v) => v + 1);
    triggerAutoSave(updated, title);
  }, [triggerAutoSave, title]);

  const rejectFix = useCallback((description: string) => {
    toast({ title: "Correction non appliquée", description, variant: "warning" });
  }, [toast]);

  /**
   * Applique une correction IA. Le bloc est retrouvé dans le corps COURANT par
   * son hash puis par sa position — viser la première occurrence du texte
   * réécrivait le mauvais bloc quand la note en contient deux identiques.
   */
  const handleApplyFix = useCallback((block: NoteBlock, newText: string) => {
    // commitBody remonte l'éditeur sur le markdown : en co-édition, Yjs l'écraserait à la frappe suivante.
    if (shareRef.current) {
      rejectFix("Note partagée : applique la correction directement dans le texte.");
      return;
    }
    const body = normalizeEol(bodyRef.current);
    // On cherche parmi les UNITÉS d'analyse, pas les blocs bruts : une carte
    // peut porter sur un groupe de lignes courtes, dont le hash et les offsets
    // n'existent que là.
    const matches = analysisUnits(body, splitBlocks(body)).filter((b) => b.hash === block.hash);
    const sameIndex = matches.find((b) => b.index === block.index);
    // Avec des jumeaux, un repli sur le premier réécrirait silencieusement
    // l'autre dès qu'une insertion a décalé les positions : on refuse.
    const target = sameIndex ?? (matches.length === 1 ? matches[0] : undefined);
    if (!target) {
      rejectFix(
        matches.length > 1
          ? "Le passage existe en double et a bougé depuis la suggestion."
          : "Le passage a changé depuis la suggestion.",
      );
      return;
    }
    const previous = body;
    const expected = body.slice(0, target.start) + newText + body.slice(target.end);
    // Le toast survit au changement de note (portail global) et aux frappes
    // suivantes : sans ces deux gardes, « Annuler » écraserait le texte tapé
    // entre-temps, ou pire, écrirait le corps de CETTE note dans une autre.
    const noteIdAtApply = noteIdRef.current;
    commitBody(expected);
    let toastId = "";
    toastId = toast({
      title: "Correction appliquée",
      description: blockSnippet(newText),
      action: {
        label: "Annuler",
        onClick: () => {
          fixToastIdsRef.current.delete(toastId);
          if (noteIdRef.current !== noteIdAtApply) {
            rejectFix("Vous avez changé de note : l'annulation a été abandonnée.");
            return;
          }
          if (normalizeEol(bodyRef.current) !== expected) {
            rejectFix("La note a changé depuis : l'annulation a été abandonnée.");
            return;
          }
          commitBody(previous);
        },
      },
      duration: 8000,
    });
    fixToastIdsRef.current.add(toastId);
  }, [commitBody, rejectFix, toast]);

  const getNoteBody = useCallback(() => bodyRef.current, []);
  // Le moteur est appelé ici et pas dans le panneau : sous 1024 px les
  // commentaires vivent dans un tiroir monté à l'ouverture, l'analyse doit
  // tourner sans lui.
  const aiMarginsEngine = useAiMargins({
    enabled: aiMargins && ollamaReady,
    noteId: note.id,
    noteTitle: title,
    getBody: getNoteBody,
    bodyVersion,
    activeBlockText,
  });

  // La marge est une colonne de 260 px : ce qui décide n'est pas le viewport
  // mais la largeur RÉELLE de la note — en colonnes empilées, ou simplement
  // avec les panneaux latéraux ouverts, une note tient dans 500 px sur un écran
  // de 1440 et l'éditeur y tomberait à 130 px.
  const [marginsWide, setMarginsWide] = useState<boolean | null>(null);
  useEffect(() => {
    const el = editorContainerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (typeof w !== "number") return;
      setMarginsWide((prev) =>
        prev === true ? w >= MARGIN_COLUMN_DROP_WIDTH : w >= MARGIN_COLUMN_MIN_WIDTH,
      );
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // `null` tant que la mesure n'est pas faite : une frame sans marge vaut mieux
  // qu'un aller-retour sous les yeux. Quand la colonne ne tient pas, ce sont
  // les mêmes cartes que le panneau droit affiche (cf. `useAiMarginsChrome`).
  const marginsColumn = marginsOn && marginsWide === true;

  // Plan de la note, lien profond, largeur de lecture (cf. NoteOutline.tsx).
  const { headings: outlineHeadings, currentId: outlineCurrentId, passedFirst } = useNoteOutline(editorColRef, editorContainerRef);
  const outlineCurrent = passedFirst ? (outlineHeadings.find((h) => h.id === outlineCurrentId) ?? null) : null;
  const [outlineOpen, setOutlineOpen] = useState(false);
  const closeOutline = useCallback(() => setOutlineOpen(false), []);
  const toggleOutline = useCallback(() => setOutlineOpen((o) => !o), []);
  useEffect(() => {
    const onOutline = (e: Event) => {
      if ((e as CustomEvent<{ noteId: string }>).detail?.noteId === note.id) setOutlineOpen(true);
    };
    window.addEventListener(NOTE_OUTLINE_EVENT, onOutline);
    return () => window.removeEventListener(NOTE_OUTLINE_EVENT, onOutline);
  }, [note.id]);
  const [fullWidth, toggleFullWidth] = useReadingWidthPref();
  // 268 = colonne Marges IA (260) + gouttière (8).
  useReadingGutter(noteRootRef, editorContainerRef, fullWidth, marginsColumn ? 268 : 0);
  const [paneRow, setPaneRow] = useState<HTMLDivElement | null>(null);
  const [paneWidth, setPaneWidth] = useState(Number.POSITIVE_INFINITY);
  useEffect(() => {
    if (!paneRow) return undefined;
    const ro = new ResizeObserver(() => setPaneWidth(paneRow.clientWidth));
    ro.observe(paneRow);
    return () => ro.disconnect();
  }, [paneRow]);
  // Sous ~600 px de texte, la colonne de 160 px coûte plus à la lecture qu'elle n'apporte : elle passe en rail.
  const minimapRail = !isMobile && paneWidth - (marginsColumn ? 268 : 0) < 760;
  useHeadingDeepLink(deepLinkHeading, editorColRef, editorContainerRef);
  const wordStats = useMemo(() => formatWordStats(note.body), [note.body]);
  const titleFieldRef = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = titleFieldRef.current;
    if (!el) return;
    const fit = () => {
      el.style.height = "0px";
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [title]);
  const createSubpage = useCreateSubpage(note);
  const subpageParentId = parentIdOf(note.fields);
  const handleOpenSubpage = useCallback(
    async (noteId: string) => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      lastSavedBodyRef.current = bodyRef.current;
      try {
        // La carte vient d'entrer dans le corps : la sauver avant de partir, sinon elle se perd.
        await updateNote(note.id, titleRef.current, bodyRef.current);
      } catch {
        takeTypeAhead();
        setSaveStatus("error");
        showToast("Échec de l'enregistrement : la sous-page n'a pas été ouverte");
        return;
      }
      pendingTitleFocus = noteId;
      router.push(`/notes/${noteId}?folder=${encodeURIComponent(note.folderPath)}`);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- showToast est recréée à chaque rendu
    [note.id, note.folderPath, updateNote, router],
  );
  useEffect(() => {
    if (pendingTitleFocus !== note.id) return;
    pendingTitleFocus = null;
    const typed = takeTypeAhead();
    titleFieldRef.current?.focus();
    titleFieldRef.current?.select();
    // insertText passe par onChange : sauvegarde et liste suivent comme une vraie frappe.
    if (typed) document.execCommand("insertText", false, typed);
  }, [note.id]);
  const { folders } = useFolderTree();
  const domainVars = useMemo(() => folderDomainVars(note.folderPath, folders), [note.folderPath, folders]);

  // Quand la colonne intégrée ne tient pas, le panneau droit prend le relais :
  // un commentaire de marge doit rester visible PENDANT qu'on écrit, ce que la
  // feuille plein écran qu'il remplace rendait impossible.
  const marginsChrome = useMemo(
    () =>
      marginsOn && !marginsColumn
        ? {
            comments: aiMarginsEngine.comments,
            status: aiMarginsEngine.status,
            nothingToAnalyze: aiMarginsEngine.nothingToAnalyze,
            onApply: handleApplyFix,
            onDismiss: aiMarginsEngine.dismiss,
          }
        : null,
    [
      marginsOn,
      marginsColumn,
      aiMarginsEngine.comments,
      aiMarginsEngine.status,
      aiMarginsEngine.nothingToAnalyze,
      aiMarginsEngine.dismiss,
      handleApplyFix,
    ],
  );
  useAiMarginsChrome(marginsChrome);

  const handleAskAi = useCallback(() => {
    setAiModalOpen(true);
  }, []);

  const handleAiSubmit = useCallback(async (userPrompt: string) => {
    const trimmed = userPrompt.trim();
    if (!trimmed) {
      setAiModalOpen(false);
      return;
    }
    setAiModalOpen(false);
    setAiLoading(true);
    try {
      const host = readOllamaHost();
      const model = await resolveModel(host);
      if (!model) {
        showToast("Ollama indisponible ou aucun modèle installé");
        return;
      }
      const contextSnippet = bodyRef.current.trim().slice(0, 1500);
      const prompt = contextSnippet
        ? `Tu es un assistant. Réponds en français.\n\nContexte de la note (titre: "${titleRef.current}"):\n${contextSnippet}\n\nQuestion ou instruction:\n${trimmed}`
        : `Tu es un assistant. Réponds en français.\n\nQuestion ou instruction:\n${trimmed}`;

      // Streaming : la réponse s'écrit mot à mot dans la note au lieu
      // d'atterrir d'un bloc à la fin. fetch direct (pas fetchWithTimeout :
      // un timeout qui aborte couperait le stream en cours) — l'AbortController
      // borne le temps TOTAL à 90s, largement au-delà d'une réponse normale.
      const canStream = !!editorStreamRef.current;
      const controller = new AbortController();
      const abortTimer = setTimeout(() => controller.abort(), 90_000);
      try {
        const res = await fetch(`${host}/api/generate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model,
            prompt,
            stream: canStream,
            options: { temperature: 0.7 },
          }),
          signal: controller.signal,
        });
        if (!res.ok) {
          showToast(`Erreur Ollama (${res.status})`);
          return;
        }
        if (!canStream || !res.body) {
          // Fallback non-stream (éditeur pas prêt) — comportement historique.
          const data = (await res.json()) as { response?: string };
          const text = (data.response ?? "").trim();
          if (!text) {
            showToast("Ollama n'a retourné aucune réponse");
            return;
          }
          insertMarkdown(text);
          return;
        }
        const handle = editorStreamRef.current!();
        setAiLoading(false); // le texte arrive — plus besoin du toast "réfléchit"
        let received = false;
        try {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let pending = "";
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            pending += decoder.decode(value, { stream: true });
            // Ollama répond en NDJSON — un objet {response, done} par ligne.
            const lines = pending.split("\n");
            pending = lines.pop() ?? "";
            for (const line of lines) {
              if (!line.trim()) continue;
              try {
                const data = JSON.parse(line) as { response?: string };
                if (data.response) {
                  handle.append(data.response);
                  received = true;
                }
              } catch {
                /* ligne partielle / bruit — ignorée */
              }
            }
          }
          if (received) {
            handle.end();
          } else {
            handle.cancel();
            showToast("Ollama n'a retourné aucune réponse");
          }
        } catch (err) {
          handle.cancel();
          throw err;
        }
      } finally {
        clearTimeout(abortTimer);
      }
    } catch (err) {
      console.warn("[askAi]", err);
      showToast("Ollama indisponible — démarrez avec OLLAMA_ORIGINS=* ollama serve");
    } finally {
      setAiLoading(false);
    }
  }, [insertMarkdown]);

  return (
    <div
      ref={noteRootRef}
      className={`flex h-full flex-col overflow-hidden ${ambianceClass(ambiance, typo)}`}
      style={domainVars}
      onDragOver={preventFileOpen}
      onDrop={preventFileOpen}
    >
      {/* Toast */}
      {(toastMsg || aiLoading) && (
        <div
          className="absolute bottom-6 left-1/2 z-20 -translate-x-1/2 rounded-lg px-4 py-2 text-sm shadow-lg"
          style={{ backgroundColor: "var(--btn-primary-bg)", color: "var(--btn-primary-fg)" }}
        >
          {aiLoading ? "L'IA réfléchit…" : toastMsg}
        </div>
      )}

      {/* Chip de dictée — affiche la transcription provisoire (interim) SANS
          l'insérer dans le doc, et porte un bouton d'arrêt (hit-target 32px) de
          sorte que la dictée reste pilotable au doigt même barre d'outils
          repliée sur mobile. Reste lisible en mobile : largeur bornée + une
          seule ligne tronquée, jamais de débordement horizontal. */}
      {voice.supported && voice.listening && (
        <div
          className="absolute left-1/2 z-30 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2 rounded-full py-2 pl-3 pr-1.5 shadow-lg"
          style={{
            bottom: "calc(5rem + env(safe-area-inset-bottom, 0px))",
            backgroundColor: "var(--surface-3)",
            border: "1px solid var(--border)",
          }}
          role="status"
          aria-live="polite"
        >
          <span
            aria-hidden="true"
            className="h-2.5 w-2.5 shrink-0 rounded-full"
            style={{
              backgroundColor: "var(--accent)",
              animation: "sn-soft-pulse 1.1s ease-in-out infinite",
            }}
          />
          <span
            className="min-w-0 flex-1 truncate text-sm"
            style={{ color: "var(--text-secondary)" }}
          >
            {voice.interim ? voice.interim : "À l'écoute… parlez"}
          </span>
          <Tooltip content="Arrêter la dictée">
            <Button
              variant="ghost"
              size="icon"
              onPress={() => voice.stop()}
              aria-label="Arrêter la dictée"
              className="h-8 w-8 min-w-8 shrink-0 rounded-full"
              style={{ color: "var(--accent)" }}
            >
              <Stop size={16} weight="fill" />
            </Button>
          </Tooltip>
        </div>
      )}

      <PromptModal
        open={aiModalOpen}
        title="Demander à l'IA"
        placeholder="Votre question ou instruction…"
        confirmLabel="Envoyer"
        onConfirm={(value) => { void handleAiSubmit(value); }}
        onCancel={() => setAiModalOpen(false)}
      />

      {/* Header — la couverture sert de FOND au bloc titre (breadcrumb + titre),
          façon Notion : « en background », pas en bandeau séparé au-dessus.
          Masqué pendant l'édition clavier mobile (cf. focus clavier). */}
      <div
        className="sn-no-print"
        style={{ display: hideToolbarForKeyboard ? "none" : undefined }}
      >
        {/* Hero : breadcrumb + titre posés SUR la couverture (si présente). Replié au défilement
            sur téléphone : la barre du haut porte déjà le titre. */}
        <div className="sn-meta-collapse" data-open={heroCollapsed ? "false" : "true"}>
        <div className="sn-meta-collapse__inner">
        <div
          className={`sn-note-hero group relative sn-note-gutter pb-4 pt-4 md:pb-5 md:pt-6${
            coverActive ? " sn-note-hero--cover flex flex-col justify-end" : ""
          }`}
        >
          {coverActive && <CoverBackdrop coverId={cover} onChange={handleCoverChange} />}
          <div className="relative z-10">
            <FolderBreadcrumb
              path={note.folderPath}
              onContextMenu={openBreadcrumbContextMenu}
              onLongPress={openBreadcrumbTouchMenu}
              onRenameFolder={handleRenameBreadcrumbFolder}
              trailing={subpageParentId ? <SubpageCrumbs parentId={subpageParentId} /> : undefined}
            />
            <div className="flex items-start gap-2">
          {icon && <NoteIcon icon={icon} onChange={handleIconChange} />}
          {/* textarea et non input : un titre long passe à la ligne au lieu d'être coupé dans une colonne étroite. */}
          <textarea
            ref={titleFieldRef}
            rows={1}
            value={title}
            onChange={handleTitleChange}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.preventDefault();
            }}
            className="sn-note-title sn-hit block w-full resize-none overflow-hidden bg-transparent text-[32px] font-bold leading-[1.08] tracking-[-0.03em] outline-none md:text-[44px]"
            style={{ color: "var(--text-primary)" }}
            placeholder="Sans titre"
            aria-label="Titre de la note"
          />
          {titleAiBadge && (
            <span
              className="mt-2.5 flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium md:mt-3"
              style={{ backgroundColor: "var(--accent-subtle)", color: "var(--accent)" }}
              title="Titre suggéré par l'IA"
            >
              <Sparkle size={10} weight="fill" /> IA
            </span>
          )}
          {ollamaReady && (
            <Tooltip content="Suggérer un titre">
              <Button
                variant="ghost"
                size="icon"
                onPress={runSuggestTitle}
                isDisabled={isSuggesting}
                className="sn-hit mt-0.5 h-8 w-8 min-w-8 shrink-0 md:mt-1"
                style={{ color: "var(--text-muted)" }}
                aria-label="Suggérer un titre"
              >
                {isSuggesting ? <Spinner size="sm" /> : <Sparkle size={15} />}
              </Button>
            </Tooltip>
          )}
          {/* Sur la ligne du titre : seule sur la sienne, l'icône coûtait 40 px de hauteur à chaque note. */}
          {shareEnabled && (
            <Tooltip content={share ? "Partagée · gérer les liens" : "Partager"}>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Partager"
                className="sn-hit mt-0.5 h-8 w-8 min-w-8 shrink-0 md:mt-1"
                style={{ color: share ? "var(--accent)" : "var(--text-muted)" }}
                onPress={() => setShareOpen(true)}
              >
                <ShareNetwork size={15} weight={share ? "fill" : "regular"} />
              </Button>
            </Tooltip>
          )}
            </div>
            <NoteVitals
              noteId={note.id}
              body={note.body}
              tags={metaOpen ? [] : tags}
              onShowBacklinks={() =>
                noteRootRef.current?.querySelector('section[aria-label="Liens entrants"]')?.scrollIntoView({ block: "start" })
              }
            />
            {collab.peers.length > 0 && (
              <div role="group" className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[var(--text-muted)]" aria-label="Personnes connectées">
                {collab.peers.map((p, i) => (
                  <span key={`${p.name}-${i}`} className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full" style={{ background: p.color }} aria-hidden />
                    {p.name}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
        </div>
        </div>

        {/* Métadonnées (date, tags, ambiance, actions) — repliées par défaut,
            dépliables via le handle discret posé sur la bordure ci-dessous. */}
        <div className="sn-meta-collapse" data-open={metaOpen ? "true" : "false"} id="note-meta-bar">
          <div className="sn-meta-collapse__inner">
            <div className="sn-note-gutter pb-4 pt-3 md:pb-6">
              <div className="flex flex-wrap items-center gap-3">
          <EditableNoteDate
            noteId={note.id}
            fallbackDate={note.updatedAt}
            customDate={
              typeof note.fields?.["noteDate"] === "string"
                ? (note.fields["noteDate"] as string)
                : null
            }
          />
          <NoteTagsInput
            noteId={note.id}
            tags={tags}
            onTagsChange={(next) => {
              tagsRef.current = next;
              setTags(next);
              if (tagsAiBadge) setTagsAiBadge(false);
              if (autoTagTimer.current) clearTimeout(autoTagTimer.current);
            }}
            aiBadge={tagsAiBadge}
          />
          <AmbianceSelector
            noteId={note.id}
            value={ambiance}
            typo={typo}
            onChange={setAmbiance}
            onTypoChange={setTypo}
          />
          {!icon && <IconButton onChange={handleIconChange} />}
          {!cover && <CoverButton onChange={handleCoverChange} />}
          <Separator orientation="vertical" className="mx-1 h-4 self-center" />
          {ollamaReady && (
            <Tooltip content="Marges IA">
            <Button
              variant="ghost"
              size="icon"
              onPress={() => {
                const next = !(marginsOverride ?? marginsGlobal);
                // Une surcharge égale au réglage global n'en est pas une : on
                // efface le champ (`""` = absent, cf. `parseAiMarginsOverride`)
                // pour que la note redevienne héritière. Sans ça, un aller-
                // retour sur ✦ la détachait définitivement du global.
                const override = next === marginsGlobal ? null : next;
                setMarginsOverride(override);
                if (next) setBodyVersion((v) => v + 1);
                void trpcVanillaClient.entities.update
                  .mutate({ id: note.id, fields: { aiMargins: override ?? "" } })
                  .then(() => {
                    // Sans invalidation, revenir sur la note sans recharger la
                    // sert depuis le cache : une note éteinte se rallumerait,
                    // panneau et file Ollama compris.
                    void utilsForTags.entities.get.invalidate({ id: note.id });
                    void utilsForTags.entities.list.invalidate({ typeId: "note" });
                  });
              }}
              className="sn-hit h-7 w-7 min-w-7"
              style={{ color: aiMargins ? "var(--accent)" : "var(--text-muted)" }}
              aria-label="Marges IA"
              aria-pressed={aiMargins}
            >
              <Sparkle size={14} weight={aiMargins ? "fill" : "regular"} />
            </Button>
            </Tooltip>
          )}
          <Tooltip content="Mode HTML">
          <Button
            variant="ghost"
            size="icon"
            onPress={() => {
              const next = !htmlMode;
              setHtmlMode(next);
              void trpcVanillaClient.entities.update.mutate({
                id: note.id,
                fields: { mode: next ? "html" : "" },
              });
            }}
            className="sn-hit h-7 w-7 min-w-7"
            style={{ color: htmlMode ? "var(--accent)" : "var(--text-muted)" }}
            aria-label="Mode HTML"
            aria-pressed={htmlMode}
          >
            <CodeSimple size={14} weight={htmlMode ? "fill" : "regular"} />
          </Button>
          </Tooltip>
          <Tooltip content="Minimap">
            <Button
              variant="ghost"
              size="icon"
              onPress={toggleMinimap}
              className="sn-hit h-7 w-7 min-w-7"
              style={{ color: minimapOn ? "var(--accent)" : "var(--text-muted)" }}
              aria-label="Minimap"
              aria-pressed={minimapOn}
            >
              <MapTrifold size={14} weight={minimapOn ? "fill" : "regular"} />
            </Button>
          </Tooltip>
          <Tooltip content="Rechercher dans la note (Ctrl+F)">
            <Button
              variant="ghost"
              size="icon"
              onPress={find.show}
              className="sn-hit h-7 w-7 min-w-7"
              style={{ color: find.open ? "var(--accent)" : "var(--text-muted)" }}
              aria-label="Rechercher dans la note"
              aria-pressed={find.open}
            >
              <MagnifyingGlass size={14} />
            </Button>
          </Tooltip>
          <OutlineMetaButton open={outlineOpen} onToggle={toggleOutline} />
          {gmailConnected && (
            <Tooltip content="Emailer cette note">
            <Button
              variant="ghost"
              size="icon"
              onPress={() => void handleEmailNote()}
              isDisabled={emailing}
              className="sn-hit h-7 w-7 min-w-7"
              style={{ color: "var(--text-muted)" }}
              aria-label="Emailer cette note"
            >
              <EnvelopeSimple size={14} />
            </Button>
            </Tooltip>
          )}
          <Tooltip content="Présenter la note">
          <Button
            variant="ghost"
            size="icon"
            onPress={() => setPresenting(true)}
            className="sn-hit h-7 w-7 min-w-7"
            style={{ color: "var(--text-muted)" }}
            aria-label="Présenter la note"
          >
            <Presentation size={14} />
          </Button>
          </Tooltip>
          <Tooltip content="Exporter en PDF">
          <Button
            variant="ghost"
            size="icon"
            onPress={() => window.print()}
            className="sn-hit h-7 w-7 min-w-7"
            style={{ color: "var(--text-muted)" }}
            aria-label="Exporter en PDF"
          >
            <FilePdf size={14} />
          </Button>
          </Tooltip>
          {/* Dictée vocale — Web Speech API du navigateur, zéro dépendance.
              Masquée si non supportée (Firefox). Le bouton pulse pendant
              l'écoute ; l'arrêt est aussi atteignable depuis la chip flottante
              (parité tactile mobile). */}
          {voice.supported && (
            <Tooltip content={voice.listening ? "Arrêter la dictée" : "Dictée vocale"}>
              <Button
                variant="ghost"
                size="icon"
                onPress={handleToggleVoice}
                className="sn-hit h-7 w-7 min-w-7"
                style={{
                  color: voice.listening ? "var(--accent)" : "var(--text-muted)",
                  animation: voice.listening
                    ? "sn-soft-pulse 1.2s ease-in-out infinite"
                    : undefined,
                }}
                aria-label={
                  voice.listening ? "Arrêter la dictée vocale" : "Démarrer la dictée vocale"
                }
                aria-pressed={voice.listening}
              >
                <Microphone size={14} weight={voice.listening ? "fill" : "regular"} />
              </Button>
            </Tooltip>
          )}
          <SaveIndicator status={saveStatus} />
              </div>
            </div>
          </div>
        </div>

      </div>

      <div ref={setPaneRow} className="relative flex min-h-0 flex-1">
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      {find.open && (
        // Dans le flux, au-dessus du texte qu'elle décale : posée par-dessus, elle masquait la barre collante
        // et la première ligne. Calée sur le bord droit du texte, hors de la colonne des Marges IA.
        <div className="sn-note-gutter flex shrink-0 justify-end py-1.5" style={{ borderBottom: "1px solid var(--border-subtle)" }}>
          <NoteFind
            scrollRef={editorContainerRef}
            focusTick={find.focusTick}
            onClose={find.hide}
            onChange={setFindState}
            className={`relative w-full max-w-none shadow-none md:w-auto${marginsColumn ? " md:mr-[268px]" : ""}`}
          />
        </div>
      )}
      <div
        ref={editorContainerRef}
        className="min-w-0 flex-1 overflow-y-auto scroll-pt-10"
        onMouseDown={(e) => {
          // Click dans la zone padding hors block : routé vers le caret.
          // Position Y détermine si on focus le premier (clic au-dessus) ou
          // le dernier block (clic en-dessous) — sinon un clic sous une
          // base ramène absurdement le curseur en haut du document.
          const target = e.target as HTMLElement;
          if (
            target.closest(".bn-block-content") ||
            target.closest(".bn-side-menu") ||
            target.closest(".bn-formatting-toolbar") ||
            target.closest("[contenteditable=\"true\"]") ||
            target.closest("a, button, input, textarea, [role=\"button\"]")
          ) {
            return;
          }
          const currentTarget = e.currentTarget;
          const editable = currentTarget.querySelector<HTMLElement>(
            "[contenteditable=\"true\"]",
          );
          if (!editable) return;
          e.preventDefault();
          editable.focus();

          const blocks = editable.querySelectorAll<HTMLElement>(".bn-block-content");
          const firstBlock = blocks[0] ?? null;
          const lastBlock = blocks[blocks.length - 1] ?? null;
          // Click below the bottom of the last block → land at the end
          // (handles "clic loin sous la table"). Otherwise top of document.
          const goToEnd =
            lastBlock != null &&
            e.clientY > lastBlock.getBoundingClientRect().bottom;
          const targetBlock = goToEnd ? lastBlock : firstBlock;

          const range = document.createRange();
          range.selectNodeContents(targetBlock ?? editable);
          range.collapse(!goToEnd);
          const selection = window.getSelection();
          selection?.removeAllRanges();
          selection?.addRange(range);
        }}
      >
        <div className="sn-note-gutter flex gap-2 py-4 md:py-6">
          <div ref={editorColRef} className="relative min-w-0 flex-1">
            {blockHighlight && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute left-0 right-0 z-10 rounded-md transition-all duration-200"
                style={{
                  top: blockHighlight.top - 4,
                  height: blockHighlight.height + 8,
                  background: "color-mix(in srgb, var(--accent) 12%, transparent)",
                  border: "1px solid color-mix(in srgb, var(--accent) 35%, transparent)",
                }}
              />
            )}
            {/* Partagée, la note s'édite toujours via Yjs : la vue HTML écrirait le .md sans passer par le document commun. */}
            {htmlMode && !share ? (
            <HtmlNoteView
              key={`${note.id}:${externalBodyVersion}:html`}
              body={pendingBody ?? note.body}
              onChange={handleHtmlBodyChange}
            />
            ) : share && collab.status !== "ready" ? (
            <p className="py-6 text-sm text-[var(--text-muted)]">
              {collab.status === "offline"
                ? "Hors ligne : la note partagée s'ouvrira à la reconnexion."
                : "Connexion au partage…"}
            </p>
            ) : (
            <SupernoteEditor
              key={share ? `${note.id}:collab:${share.id}` : `${note.id}:${externalBodyVersion}:${bindingsKey}`}
              collaboration={share ? collab.collaboration : undefined}
              foldStorageKey={note.id}
              initialMarkdown={pendingBody ?? note.body}
              onChange={handleEditorChange}
              onSave={handleManualSave}
              resolvers={resolvers}
              className="min-h-[60vh] w-full"
              onAskAi={handleAskAi}
              dimInactiveBlocks={dimBlocks}
              onEditorReady={(insert, api) => {
                editorInsertRef.current = insert;
                editorApiRef.current = api;
                // « Reprendre où j'en étais » — l'éditeur est monté, on peut
                // restaurer caret + scroll (no-op si déjà fait ou rien à faire).
                restoreLastPos();
              }}
              onActiveBlockChange={handleActiveBlockChange}
              onStreamingInsertReady={(begin) => { editorStreamRef.current = begin; }}
              renderDatabaseView={renderInlineDatabase}
              renderFormula={renderNoteFormula}
              renderEmbed={renderNotePortal}
              renderDoodle={renderDoodle}
              renderGoogleSheet={renderGoogleSheet}
              createSubpage={createSubpage}
              onOpenSubpage={(id) => void handleOpenSubpage(id)}
              renderSubpage={renderSubpageCard}
              gmailEmbed={gmailEmbed}
              aiClient={aiClient}
              aiPromptResolver={aiPromptResolver}
              noteTitle={title}
              onAIError={onAIError}
              onAIWarning={onAIWarning}
              getKeymapBindings={getBindings}
              files={fileAdapter}
              resolveLinkTitle={resolveLinkTitle}
            />
            )}
          </div>
          {marginsColumn && (
            <div
              className="w-[260px] shrink-0"
              style={{ borderLeft: "1px solid var(--border-subtle)" }}
            >
              <AiMarginsPanel
                engine={aiMarginsEngine}
                onHoverBlock={handleHoverBlock}
                onApplyFix={handleApplyFix}
                onDismiss={aiMarginsEngine.dismiss}
              />
            </div>
          )}
        </div>
        {/* Read-only summary of todos extracted from this note. Pure
            projection of the markdown body — no extra fetch, no entities. */}
        <div className="sn-note-gutter-inset">
          <AssociatedTodos noteId={note.id} body={note.body} />
        </div>
        {/* En pied de note plutôt que dans la barre méta repliée ou le panneau
            droit (masquable, accaparé par les suggestions IA) : visible sous le
            texte, sur desktop comme sur mobile. pb-16 : dégage le FAB mobile. */}
        <Backlinks entityId={note.id} className="sn-no-print sn-note-gutter pb-16 pt-4 md:pb-8" />
      </div>
      {/* Hors du conteneur de défilement : la minimap lit son texte et son premier enfant. */}
      <OutlineStickyBar
        current={find.open ? null : outlineCurrent}
        available={outlineHeadings.length > 1 && !find.open}
        open={outlineOpen}
        onToggle={toggleOutline}
        // Dans la barre plutôt qu'en flottant : la loupe et la pastille des outils chevauchaient la bordure et « Plan ».
        trailing={find.open ? null : (
          <>
            {!isMobile && <ReadingWidthButton full={fullWidth} onToggle={toggleFullWidth} />}
            <Tooltip content={metaOpen ? "Masquer les outils de la note" : "Afficher les outils de la note"}>
                <Button
                  variant="ghost"
                  size="icon"
                  onPress={() => {
                    // En-tête replié au défilement (téléphone) : les outils s'y déplieraient hors de vue.
                    if (heroCollapsed) {
                      setHeroCollapsed(false);
                      if (!metaOpen) toggleMetaBar();
                    } else toggleMetaBar();
                  }}
                  aria-expanded={metaOpen}
                  aria-controls="note-meta-bar"
                  aria-label={metaOpen ? "Masquer les outils de la note" : "Afficher les outils de la note"}
                  className="sn-hit h-8 w-8 min-w-8"
                  style={{ color: metaOpen ? "var(--text-primary)" : "var(--text-muted)" }}
                >
                  <SlidersHorizontal size={15} weight={metaOpen ? "bold" : "regular"} />
                </Button>
            </Tooltip>
            {isMobile && (
              <Button
                variant="ghost"
                size="icon"
                onPress={find.show}
                aria-label="Rechercher dans la note"
                className="sn-hit h-8 w-8 min-w-8"
                style={{ color: "var(--text-muted)" }}
              >
                <MagnifyingGlass size={16} />
              </Button>
            )}
          </>
        )}
      />
      <OutlineSurface
        open={outlineOpen}
        onClose={closeOutline}
        isMobile={isMobile}
        headings={outlineHeadings}
        currentId={outlineCurrentId}
        colRef={editorColRef}
        scrollRef={editorContainerRef}
        belowBar={outlineHeadings.length > 1}
      />
      </div>
      {minimapOn && <NoteMinimap scrollRef={editorContainerRef} overlay={isMobile} rail={minimapRail} find={findState} onTagContextMenu={tagColors.openPicker} />}
      </div>
      <NoteFormulaModalHost
        stubBase={{ id: "_note", name: "Note", plural: "Notes", fields: [], defaultPath: "", fileNamePattern: "{name}" }}
      />
      <GmailPickerModal
        isOpen={gmailPickerOpen}
        onSelect={handleGmailSelect}
        onClose={handleGmailCancel}
      />

      {presenting && (
        <PresentationMode
          markdown={bodyRef.current}
          title={title || "Sans titre"}
          onClose={() => setPresenting(false)}
        />
      )}

      {/* Couverture visible seulement à l'impression (export PDF). */}
      <div className="sn-print-cover" aria-hidden="true">
        <h1>{title || "Sans titre"}</h1>
        <p>{formatRelativeDate(note.updatedAt, dateFormatPref)}</p>
      </div>

      {/* Footer */}
      <div
        className="sn-no-print sn-note-gutter group/foot flex items-center justify-between py-3"
        style={{ borderTop: "1px solid var(--border-subtle)" }}
      >
        <span className="flex flex-wrap items-center gap-x-3 text-xs" style={{ color: "var(--text-muted)" }}>
          <span>Modifié {formatRelativeDate(note.updatedAt, dateFormatPref).toLowerCase()}</span>
          {wordStats && <span className="tabular-nums">{wordStats}</span>}
        </span>
        {/* Pas au doigt : le glisser-déposer de fichier n'y existe pas. Révélé au survol, il bruitait le pied en permanence. */}
        {!isMobile && (
          <span className="text-xs opacity-0 transition-opacity group-hover/foot:opacity-100" style={{ color: "var(--text-muted)" }}>
            Glissez un fichier audio ou image pour transcrire / OCR
          </span>
        )}
      </div>

      <MoveNoteModal
        open={moveModalOpen}
        folders={folderPaths}
        currentFolder={note.folderPath}
        onConfirm={(next) => void handleConfirmMove(next)}
        onCancel={() => setMoveModalOpen(false)}
      />
      <ShortcutsCheatSheet
        isOpen={cheatOpen}
        onClose={() => setCheatOpen(false)}
      />
      {shareEnabled && (
        <ShareDialog
          isOpen={shareOpen}
          onClose={() => setShareOpen(false)}
          kind="note"
          title={title}
          owned={ownedShare}
          onStart={startShare}
          onStop={stopShare}
          onGone={handleShareGone}
          note="La clé de gestion du partage est enregistrée dans la note : un coffre git publié en public l'expose. Tant que la note est partagée, une modification du fichier .md hors de Supernote est écrasée."
        />
      )}
      <ContextMenu state={ctxMenu.state} onClose={ctxMenu.close} />
      {tagColors.picker}
    </div>
  );
}

// ── Sub-components ────────────────────────────────────────────────────────────

const TASK_LINE = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]/gm;

function ProgressRing({ value }: { value: number }) {
  const r = 5.5;
  const c = 2 * Math.PI * r;
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden className="-rotate-90 shrink-0">
      <circle cx="7" cy="7" r={r} fill="none" strokeWidth="2" style={{ stroke: "var(--border)" }} />
      {value > 0 && (
        <circle
          cx="7"
          cy="7"
          r={r}
          fill="none"
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray={`${c * value} ${c}`}
          style={{ stroke: "var(--sn-domain-tint, var(--text-primary))" }}
        />
      )}
    </svg>
  );
}

interface NoteVitalsProps {
  noteId: string;
  body: string;
  tags: string[];
  onShowBacklinks: () => void;
}

/** Ce que la note contient et ce qui la cite, lu d'un coup d'œil sous le titre. */
function NoteVitals({ noteId, body, tags, onShowBacklinks }: NoteVitalsProps) {
  // Même clé que `Backlinks` en pied de note : une seule requête au worker.
  const { data: backlinks } = trpc.entities.getBacklinks.useQuery({ id: noteId }, { retry: false, staleTime: 0 });
  const tasks = useMemo(() => {
    let done = 0;
    let total = 0;
    for (const m of body.matchAll(TASK_LINE)) {
      total++;
      if (m[1] !== " ") done++;
    }
    return { done, total };
  }, [body]);
  const links = backlinks?.length ?? 0;
  if (tasks.total === 0 && links === 0 && tags.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px]" style={{ color: "var(--text-muted)" }}>
      {tasks.total > 0 && (
        <span className="inline-flex items-center gap-1.5">
          <ProgressRing value={tasks.done / tasks.total} />
          <span className="font-semibold tabular-nums" style={{ color: "var(--text-primary)" }}>
            {tasks.done}/{tasks.total}
          </span>
          {tasks.total > 1 ? "tâches" : "tâche"}
        </span>
      )}
      {links > 0 && (
        <Button
          variant="ghost"
          size="sm"
          onPress={onShowBacklinks}
          className="sn-hit h-auto min-w-0 gap-1.5 rounded px-1 py-0.5 text-[12.5px] font-normal hover:bg-[var(--surface-2)]"
          style={{ color: "var(--text-muted)", marginInline: "-0.25rem" }}
        >
          <LinkSimple size={13} weight="bold" aria-hidden />
          <span className="font-semibold tabular-nums" style={{ color: "var(--text-primary)" }}>
            {links}
          </span>
          {links > 1 ? "liens entrants" : "lien entrant"}
        </Button>
      )}
      {tags.length > 0 && (
        <span className="inline-flex flex-wrap items-center gap-x-2" style={{ color: "var(--sn-domain-tint, var(--text-secondary))" }}>
          {tags.map((tag) => (
            <span key={tag}>#{tag}</span>
          ))}
        </span>
      )}
    </div>
  );
}

interface SaveIndicatorProps {
  status: SaveStatus;
}

function SaveIndicator({ status }: SaveIndicatorProps) {
  // Always mounted (even idle, at opacity 0) so state changes fade/slide
  // through CSS transitions instead of popping in and out of the DOM.
  // Styling lives in globals.css under `.sn-save-indicator`.
  const label =
    status === "saving"
      ? "Sauvegarde…"
      : status === "saved"
        ? "Enregistré"
        : status === "error"
          ? "Erreur de sauvegarde"
          : "";
  return (
    <div className="sn-save-indicator" data-status={status} aria-live="polite">
      <span className="sn-save-indicator__icon">
        {status === "error" ? (
          <WarningCircle size={12} weight="bold" />
        ) : status === "saved" ? (
          <CheckCircle size={12} weight="bold" />
        ) : (
          <FloppyDisk size={11} />
        )}
      </span>
      <span className="text-[10px]">{label}</span>
    </div>
  );
}

function EditorSkeleton() {
  return (
    <div className="space-y-3 pt-2">
      {[100, 80, 90, 60].map((w, i) => (
        <div
          key={i}
          className="sn-shimmer h-4 rounded"
          style={{ width: `${w}%`, backgroundColor: "var(--surface-2)" }}
        />
      ))}
    </div>
  );
}

// ── Tag chip input ────────────────────────────────────────────────────────────
//
// Inline editable tag list for the note header. Existing tags render as
// removable chips; a "+" trigger opens the shared <TagSelector> popover so
// the user picks from the canonical hierarchical tree (rather than typing).
// Each mutation persists via `entities.update({tags})` and invalidates both
// the note-detail query and the notes list so the metadata refreshes.

// ── Folder breadcrumb ─────────────────────────────────────────────────────────
//
// Path crumbs sitting just above the title — each segment is a link back to
// /notes filtered on that subtree, so the user can jump up the hierarchy
// without leaving the keyboard.

interface FolderBreadcrumbProps {
  path: string;
  /** Right-click handler — typically opens a context menu with a
   *  "Move note to another folder…" entry. Bound on the whole nav so the
   *  user can right-click any segment OR the empty area. */
  onContextMenu?: (e: React.MouseEvent) => void;
  /** Touch equivalent of {@link onContextMenu}: opens the same menu at the
   *  finger's position after a long press. Separate prop because iOS never
   *  fires `contextmenu`, so the mouse path alone leaves the move action
   *  unreachable on a phone. */
  onLongPress?: (x: number, y: number) => void;
  /** Inline-rename callback. Receives the FULL old path (cumulative up to the
   *  edited segment) and the NEW leaf name. The parent computes the new full
   *  path and calls `vault.folders.rename`. */
  onRenameFolder?: (oldPath: string, newName: string) => Promise<void> | void;
  /** Rendu après les segments (ancêtres d'une sous-page). */
  trailing?: React.ReactNode;
}

function FolderBreadcrumb({
  path,
  onContextMenu,
  onLongPress,
  onRenameFolder,
  trailing,
}: FolderBreadcrumbProps) {
  const segments = path.split("/").filter((s) => s.length > 0);
  // editingIndex must always be declared (hook order); guard the early-return
  // on segments below it.
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const longPressHandlers = useLongPress(onLongPress);
  if (segments.length === 0 && !trailing) return null;
  const crumbs = segments.map((label, i) => ({
    label,
    cumulativePath: segments.slice(0, i + 1).join("/"),
    href: `/notes?folder=${encodeURIComponent(segments.slice(0, i + 1).join("/"))}`,
    isLast: i === segments.length - 1,
  }));

  const beginEdit = (i: number) => {
    if (!onRenameFolder) return;
    setEditingIndex(i);
  };
  const commit = async (i: number, value: string) => {
    setEditingIndex(null);
    const trimmed = value.trim().replace(/^\/+|\/+$/g, "").replace(/\.\./g, "");
    const old = crumbs[i]?.label ?? "";
    if (!trimmed || trimmed === old || !onRenameFolder) return;
    try {
      await onRenameFolder(crumbs[i]!.cumulativePath, trimmed);
    } catch {
      /* parent surfaces the error toast — nothing more to do here */
    }
  };

  return (
    <nav
      aria-label="Dossier"
      className="mb-2 flex flex-wrap items-center gap-0.5 text-[12.5px]"
      style={{ color: "var(--text-muted)" }}
      onContextMenu={onContextMenu}
      {...longPressHandlers}
      title={
        onContextMenu
          ? "Clic droit (ou appui long) pour déplacer la note · double-clic sur un dossier pour le renommer"
          : undefined
      }
    >
      <FolderSimple size={13} weight="fill" aria-hidden className="mr-1 shrink-0" style={{ color: "var(--sn-domain)" }} />
      {crumbs.map((c, i) => (
        <Fragment key={c.href}>
          {i > 0 && (
            <CaretRight
              size={11}
              weight="bold"
              style={{ opacity: 0.4 }}
            />
          )}
          {editingIndex === i ? (
            <BreadcrumbRenameInput
              initialValue={c.label}
              onCommit={(v) => void commit(i, v)}
              onCancel={() => setEditingIndex(null)}
            />
          ) : c.isLast ? (
            // Single click on the current folder → edit (analogous to the
            // always-editable note title input above). Keeps the segment
            // visually inert until the user actually clicks it.
            <Button
              variant="ghost"
              size="sm"
              onPress={() => beginEdit(i)}
              onDoubleClick={() => beginEdit(i)}
              className="sn-hit h-auto min-w-0 cursor-text rounded bg-transparent px-1 py-0.5 capitalize hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)]"
              style={{ color: "var(--text-secondary)", fontWeight: 500 }}
              aria-label={onRenameFolder ? "Cliquer pour renommer" : c.label}
            >
              {c.label}
            </Button>
          ) : (
            // Parent segments keep navigation on single-click; double-click
            // opens the inline rename so the user can rename ancestors too.
            <Link
              href={c.href}
              onDoubleClick={(e) => {
                e.preventDefault();
                beginEdit(i);
              }}
              className="rounded px-1 py-0.5 capitalize transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)]"
              title={onRenameFolder ? "Double-clic pour renommer" : undefined}
            >
              {c.label}
            </Link>
          )}
        </Fragment>
      ))}
      {trailing}
    </nav>
  );
}

interface BreadcrumbRenameInputProps {
  initialValue: string;
  onCommit: (value: string) => void;
  onCancel: () => void;
}

function BreadcrumbRenameInput({
  initialValue,
  onCommit,
  onCancel,
}: BreadcrumbRenameInputProps) {
  const [value, setValue] = useState(initialValue);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  return (
    <input
      ref={ref}
      type="text"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          onCommit(value);
        } else if (e.key === "Escape") {
          e.preventDefault();
          onCancel();
        }
      }}
      onBlur={() => onCommit(value)}
      // Single accent border + soft drop shadow for depth. `outline: none`
      // is set inline (not via Tailwind) because globals.css has a global
      // `:focus-visible { outline: 2px solid var(--accent) }` rule that
      // wins over Tailwind utilities — without the inline override, the
      // input rendered with both a border AND a focus outline (the user's
      // "double border" report).
      className="rounded border px-2 py-0.5 text-xs font-medium capitalize"
      style={{
        color: "var(--text-primary)",
        backgroundColor: "var(--surface-0)",
        borderColor: "var(--accent)",
        boxShadow: "0 1px 4px rgba(0,0,0,0.08)",
        outline: "none",
        minWidth: `${Math.max(value.length, 4) + 1}ch`,
      }}
      aria-label="Renommer le dossier"
    />
  );
}

// ── Editable note date ────────────────────────────────────────────────────────
//
// Displays the note's date (custom override stored in `fields.noteDate`,
// falling back to the auto-managed `updatedAt`). Click to backdate via a
// native date picker, with a "Réinitialiser" link to drop the override
// and fall back to the modification time. Persists silently in
// `entities.update({fields:{noteDate}})`.

interface EditableNoteDateProps {
  noteId: string;
  /** ISO datetime — auto-managed by the worker; used when no override is set. */
  fallbackDate: string;
  /** ISO YYYY-MM-DD or null. When set, displayed instead of fallbackDate. */
  customDate: string | null;
}

// Note: the header date pill now uses the user's preferred calendar pattern
// via `useDateFormat()` inside EditableNoteDate. The previous fr-FR-only
// long-form ("mardi 12 mai 2025") is gone — the setting from Paramètres
// → Général is the single source of truth.

/** Convert any ISO-ish input to "YYYY-MM-DD" for the native date input. */
function toDateInputValue(iso: string | null): string {
  if (!iso) return "";
  // Already a calendar date — accept as-is.
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  // Pad month/day to 2 digits without timezone surprises.
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function EditableNoteDate({
  noteId,
  fallbackDate,
  customDate,
}: EditableNoteDateProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() => toDateInputValue(customDate ?? fallbackDate));
  const inputRef = useRef<HTMLInputElement>(null);
  const utils = trpc.useUtils();
  const { full: formatFull } = useDateFormat();
  const mutation = trpc.entities.update.useMutation({
    onSuccess: () => {
      void utils.entities.get.invalidate({ id: noteId });
      void utils.entities.list.invalidate({ typeId: "note" });
    },
  });

  // Re-seed the draft whenever the user opens the editor — they may have
  // changed something elsewhere (or we may be re-opening for a different
  // note) and we don't want to flash an obsolete value.
  useEffect(() => {
    if (editing) {
      setDraft(toDateInputValue(customDate ?? fallbackDate));
      const id = requestAnimationFrame(() => inputRef.current?.focus());
      return () => cancelAnimationFrame(id);
    }
    return undefined;
  }, [editing, customDate, fallbackDate]);

  const displaySource = customDate ?? fallbackDate;
  const displayLabel = formatFull(displaySource);
  const isOverridden = !!customDate;

  const commit = useCallback(
    async (nextValue: string | null) => {
      setEditing(false);
      // No-op when nothing actually changed.
      const current = customDate ?? "";
      const target = nextValue ?? "";
      if (current === target) return;
      try {
        await mutation.mutateAsync({
          id: noteId,
          fields: { noteDate: target || null },
        });
      } catch {
        /* silent — the date stays at its previous value */
      }
    },
    [customDate, mutation, noteId],
  );

  if (editing) {
    return (
      <div className="flex items-center gap-1.5">
        <Calendar size={13} style={{ color: "var(--accent)" }} />
        <input
          ref={inputRef}
          type="date"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void commit(draft || null);
            } else if (e.key === "Escape") {
              e.preventDefault();
              setEditing(false);
            }
          }}
          className="bg-transparent text-xs outline-none"
          style={{
            color: "var(--text-primary)",
            border: "1px solid var(--border-subtle)",
            borderRadius: "0.25rem",
            padding: "0.125rem 0.375rem",
          }}
          aria-label="Modifier la date affichée"
        />
        <button
          type="button"
          onClick={() => void commit(draft || null)}
          className="sn-eyebrow"
          style={{ color: "var(--accent)" }}
          aria-label="Enregistrer (Entrée)"
        >
          OK
        </button>
        {isOverridden && (
          <button
            type="button"
            onClick={() => void commit(null)}
            className="text-[10px] underline"
            style={{ color: "var(--text-muted)" }}
            aria-label="Réinitialiser à la date de modification"
          >
            Réinitialiser
          </button>
        )}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => setEditing(true)}
      className="sn-hit flex items-center gap-1.5 rounded px-1 py-0.5 transition-colors hover:bg-[var(--surface-2)]"
      aria-label={
        isOverridden
          ? "Date personnalisée — clic pour modifier"
          : "Clic pour fixer une date personnalisée"
      }
    >
      <Calendar
        size={13}
        style={{ color: isOverridden ? "var(--accent)" : "var(--text-muted)" }}
      />
      <span
        className="text-xs"
        style={{
          color: isOverridden ? "var(--text-secondary)" : "var(--text-muted)",
          fontWeight: isOverridden ? 500 : 400,
        }}
      >
        {displayLabel}
      </span>
    </button>
  );
}

interface NoteTagsInputProps {
  noteId: string;
  tags: string[];
  onTagsChange: (next: string[]) => void;
  aiBadge?: boolean;
}

function NoteTagsInput({ noteId, tags, onTagsChange, aiBadge }: NoteTagsInputProps) {
  const utils = trpc.useUtils();
  // Brief inline status flash so the user sees that adding/removing a tag
  // actually persisted — without it the chip just appears and the user
  // wonders whether anything happened.
  const [savedFlash, setSavedFlash] = useState(false);
  const updateMutation = trpc.entities.update.useMutation({
    onSuccess: () => {
      void utils.entities.get.invalidate({ id: noteId });
      void utils.entities.list.invalidate({ typeId: "note" });
      void utils.tags.list.invalidate();
      setSavedFlash(true);
      window.setTimeout(() => setSavedFlash(false), 1400);
    },
  });

  const handleChange = useCallback(
    async (next: string[]) => {
      onTagsChange(next);
      await updateMutation.mutateAsync({ id: noteId, tags: next });
    },
    [noteId, updateMutation, onTagsChange],
  );

  const removeTag = useCallback(
    (t: string) => {
      void handleChange(tags.filter((x) => x !== t));
    },
    [tags, handleChange],
  );

  return (
    <div className="flex items-center gap-1.5">
      <Tag size={13} style={{ color: "var(--text-muted)" }} />
      <div className="flex flex-wrap items-center gap-1">
        {tags.map((tag) => (
          <span
            key={tag}
            className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium"
            style={{ backgroundColor: "var(--accent-subtle)", color: "var(--accent)" }}
          >
            #{tag}
            <Button
              variant="ghost"
              size="sm"
              onPress={() => removeTag(tag)}
              aria-label={`Retirer le tag ${tag}`}
              className="h-4 w-4 min-w-0 bg-transparent p-0 opacity-70 hover:opacity-100"
            >
              <X size={9} weight="bold" />
            </Button>
          </span>
        ))}
        {aiBadge && tags.length > 0 && (
          <span
            className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium"
            style={{ backgroundColor: "var(--accent-subtle)", color: "var(--accent)" }}
            title="Tags suggérés par l'IA"
          >
            <Sparkle size={10} weight="fill" /> IA
          </span>
        )}
        <TagSelector value={tags} onChange={(next) => void handleChange(next)} />
        {(updateMutation.isPending || savedFlash || updateMutation.isError) && (
          <span
            className="ml-1 text-[10px] font-medium"
            style={{
              color: updateMutation.isError
                ? "var(--color-danger, #ef4444)"
                : updateMutation.isPending
                  ? "var(--text-muted)"
                  : "oklch(0.55 0.18 150)",
            }}
            aria-live="polite"
          >
            {updateMutation.isError
              ? "Erreur"
              : updateMutation.isPending
                ? "Enregistrement…"
                : "✓ Enregistré"}
          </span>
        )}
      </div>
    </div>
  );
}
