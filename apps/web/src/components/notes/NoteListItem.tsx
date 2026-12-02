"use client";

import { Archive, ArrowUUpLeft, Copy, DotsThree, DotsSixVertical, FolderOpen, Plugs, PushPin, PushPinSlash, Snowflake, Trash } from "@phosphor-icons/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatRelativeDate, type Note } from "./fixtures";
import { coolTitle, useInboxNoteCool } from "@/components/cooling/useInboxNoteCool";
import { useTranslations } from "next-intl";
import {
  ContextMenu,
  useContextMenu,
  useToast,
  type ContextMenuItemDef,
} from "@supernote/ui";
import { useSettings } from "@/components/settings/SettingsContext";
import { CanvasMinimap } from "./CanvasMinimap";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useLongPress } from "@/hooks/useLongPress";
import { beginNoteDrag, isNotePinned, noteDragRecentlyActive } from "./hooks";

/** Largeur (px) d'un bouton d'action révélé par le swipe tactile. */
const SWIPE_ACTION_WIDTH = 76;

interface NoteListItemProps {
  note: Note;
  isActive: boolean;
  onClick: () => void;
  /** Fired on mouse-enter / focus — used by the parent to prefetch the note. */
  onHover?: () => void;
  /** Fetch the full body for the hover-preview card (null = unavailable). */
  getPreview?: (id: string) => Promise<string | null>;
  onDelete?: () => void;
  /** When true, wraps with useSortable for DnD reordering in manual sort mode. */
  sortable?: boolean;
  /** Called when the user double-clicks the title and confirms a new name. */
  onRename?: (newTitle: string) => Promise<void>;
  /**
   * Toggle the archived state. Passing the new boolean (vs. inferring from
   * `note.archivedAt`) keeps the call site explicit and makes it obvious
   * which menu item maps to which action when reading the JSX below.
   */
  onArchive?: (archived: boolean) => Promise<void>;
  /** Called when a cross-panel drag towards the FileTree begins. */
  onDragNote?: (noteId: string) => void;
  /** Épingler / désépingler. Absent (coffre monté, démo) → l'entrée de menu disparaît. */
  onPin?: (pinned: boolean) => Promise<void>;
  /** Dupliquer la note dans son dossier puis l'ouvrir. */
  onDuplicate?: () => Promise<void>;
  /** Ouvre le sélecteur de dossier — seul chemin de déplacement au doigt (une seule colonne à l'écran). */
  onMove?: () => void;
  /**
   * Libellé du coffre monté d'où provient la note (chemin préfixé par
   * `@mounts/<slug>/`). `undefined` pour une note native du coffre courant →
   * pas de badge de provenance. Calculé en amont dans NoteList à partir de
   * `sync.listMounts` (le slug seul ne porte pas le nom humain).
   */
  mountLabel?: string;
  /** Titre de la page parente quand la note est une sous-page (mention « dans X »). */
  parentLabel?: string;
}

export function NoteListItem({ note, isActive, onClick, onHover, getPreview, onDelete, sortable, onRename, onArchive, onDragNote, mountLabel, parentLabel, onPin, onDuplicate, onMove }: NoteListItemProps) {
  const [hovered, setHovered] = useState(false);
  const cool = useInboxNoteCool(note);
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    if (!dragging) return undefined;
    const end = () => setDragging(false);
    // `drop` aussi : le dragend n'atteint pas la ligne si un re-rendu l'a remplacée.
    window.addEventListener("dragend", end, true);
    window.addEventListener("drop", end, true);
    return () => {
      window.removeEventListener("dragend", end, true);
      window.removeEventListener("drop", end, true);
    };
  }, [dragging]);
  // Pendant un glisser HTML5, le navigateur n'envoie pas de mouseleave : sans ça, la ligne survolée au départ restait en survol.
  useEffect(() => {
    if (!hovered) return undefined;
    const reset = () => setHovered(false);
    window.addEventListener("dragstart", reset, true);
    window.addEventListener("drop", reset, true);
    return () => {
      window.removeEventListener("dragstart", reset, true);
      window.removeEventListener("drop", reset, true);
    };
  }, [hovered]);
  const [isRenaming, setIsRenaming] = useState(false);
  const hasRowActions = Boolean(onDelete || onArchive || onPin || onDuplicate || onMove);
  const showActions = hasRowActions && hovered && !isRenaming;
  const t = useTranslations("notes");
  const ctxMenu = useContextMenu();
  const { toast } = useToast();
  const { settings } = useSettings();
  const dateFormat = settings.general.dateFormat;
  const preview = note.body.split("\n").slice(0, 2).join(" ").slice(0, 120);

  const canvasRaw = useMemo(() => note.fields?.["canvas"], [note.fields]);
  const canvasHref = `/notes/${note.id}?view=canvas`;

  // Surface a small extension chip on the row when the note is an
  // attachment-backed entity (image, pdf, xlsx, csv, gdoc, …) so the
  // sidebar visually distinguishes file-backed entries from "real"
  // markdown notes. Colour-coded by category for at-a-glance scanning.
  const attachmentBadge = useMemo<
    { label: string; bg: string; fg: string; title: string } | null
  >(() => {
    const af = note.fields?.["attachmentFile"];
    if (typeof af !== "string" || !af) return null;
    const dot = af.lastIndexOf(".");
    const ext = dot >= 0 ? af.slice(dot + 1).toLowerCase() : "";
    if (!ext) return null;
    const palette = badgePalette(ext);
    return {
      label: ext,
      bg: palette.bg,
      fg: palette.fg,
      title: `Fichier .${ext} — ${af}`,
    };
  }, [note.fields]);

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: note.id,
    disabled: !sortable,
  });

  const isArchived = !!note.archivedAt;
  const isPinned = isNotePinned(note);
  // Pièce jointe (image, pdf, Doc Drive…) : la copier dupliquerait le pointeur,
  // pas le fichier.
  const isFileBacked = typeof note.fields?.["attachmentFile"] === "string";

  // ── Swipe-to-reveal actions (mobile) ────────────────────────────────────
  // Au tactile il n'y a ni survol ni clic droit : on glisse la ligne vers la
  // droite pour révéler les actions (archiver / supprimer) cachées dessous,
  // à la manière de Mail iOS. Géré nativement (touch events + transform CSS)
  // — pas de lib gesture. Désactivé en mode réordonnancement (sortable) où le
  // pointeur est déjà capté par dnd-kit.
  const isMobile = useIsMobile();
  const [swipeOffset, setSwipeOffset] = useState(0);
  const [swipeAnimating, setSwipeAnimating] = useState(false);
  // x/y de départ + offset de base (pour reprendre un swipe déjà ouvert) ;
  // `axis` verrouille la direction au premier mouvement franc pour ne pas
  // voler le scroll vertical de la liste.
  const swipeStart = useRef<{ x: number; y: number; base: number } | null>(null);
  const swipeAxis = useRef<null | "h" | "v">(null);

  const swipeActions = useMemo(() => {
    const items: { key: "archive" | "delete"; label: string; icon: React.ReactNode; bg: string; fg: string; run: () => void }[] = [];
    if (onArchive) {
      items.push({
        key: "archive",
        label: isArchived ? t("swipeUnarchive") : t("swipeArchive"),
        icon: isArchived ? <ArrowUUpLeft size={18} weight="bold" /> : <Archive size={18} weight="bold" />,
        bg: "var(--surface-3)",
        fg: "var(--text-secondary)",
        run: () => {
          void onArchive(!isArchived).catch(() =>
            toast({
              title: isArchived
                ? "Impossible de désarchiver la note"
                : "Impossible d'archiver la note",
              variant: "danger",
            }),
          );
        },
      });
    }
    if (onDelete) {
      items.push({
        key: "delete",
        label: t("swipeDelete"),
        icon: <Trash size={18} weight="bold" />,
        bg: "#dc2626",
        fg: "#ffffff",
        run: () => onDelete(),
      });
    }
    return items;
  }, [onArchive, onDelete, isArchived, t, toast]);

  const swipeEnabled = isMobile && !sortable && !isRenaming && swipeActions.length > 0;
  const swipeReveal = swipeActions.length * SWIPE_ACTION_WIDTH;

  const closeSwipe = useCallback(() => {
    setSwipeAnimating(true);
    setSwipeOffset(0);
  }, []);

  const handleTouchStart = (e: React.TouchEvent) => {
    if (!swipeEnabled) return;
    const touch = e.touches[0];
    if (!touch) return;
    swipeStart.current = { x: touch.clientX, y: touch.clientY, base: swipeOffset };
    swipeAxis.current = null;
    setSwipeAnimating(false);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!swipeEnabled || !swipeStart.current) return;
    const touch = e.touches[0];
    if (!touch) return;
    const dx = touch.clientX - swipeStart.current.x;
    const dy = touch.clientY - swipeStart.current.y;
    if (swipeAxis.current === null) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      swipeAxis.current = Math.abs(dx) > Math.abs(dy) ? "h" : "v";
    }
    if (swipeAxis.current !== "h") return;
    let next = swipeStart.current.base + dx;
    if (next < 0) next = 0;
    // Léger effet élastique au-delà de la zone révélée.
    if (next > swipeReveal) next = swipeReveal + (next - swipeReveal) * 0.2;
    setSwipeOffset(next);
  };

  const handleTouchEnd = () => {
    if (!swipeEnabled || !swipeStart.current) return;
    swipeStart.current = null;
    swipeAxis.current = null;
    setSwipeAnimating(true);
    setSwipeOffset((cur) => (cur > swipeReveal / 2 ? swipeReveal : 0));
  };

  // ── Hover preview card ──────────────────────────────────────────────────
  // 500ms d'intention au survol → carte fixe à droite de la liste (portal,
  // pour échapper à l'overflow de la colonne) avec extrait du body.
  // Desktop seulement — au tactile le survol n'existe pas.
  const containerRef = useRef<HTMLDivElement | null>(null);
  const previewTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [hoverPreview, setHoverPreview] = useState<{ top?: number; bottom?: number; left: number; width: number; excerpt: string } | null>(null);

  const cancelPreview = useCallback(() => {
    if (previewTimer.current) {
      clearTimeout(previewTimer.current);
      previewTimer.current = null;
    }
    setHoverPreview(null);
  }, []);

  const schedulePreview = useCallback(() => {
    if (!getPreview || noteDragRecentlyActive()) return;
    if (typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches) return;
    if (previewTimer.current) clearTimeout(previewTimer.current);
    previewTimer.current = setTimeout(() => {
      previewTimer.current = null;
      void (async () => {
        const body = await getPreview(note.id);
        const el = containerRef.current;
        if (body === null || !el) return;
        const rect = el.getBoundingClientRect();
        const flat = body
          // Marques de titre retirées, mais le « # » des tags reste : « TODO » seul ne se lisait plus comme un tag.
          .replace(/^\s*#{1,6}\s+/gm, "")
          .replace(/[>*`~_\[\]|-]/g, " ")
          .replace(/\s+/g, " ")
          .trim();
        const excerpt = flat.length > 200 ? `${flat.slice(0, 200).replace(/\s+\S*$/, "")}…` : flat;
        // Sous la ligne, dans la colonne de liste (au-dessus en bas d'écran) : à droite, la carte recouvrait la note ouverte ou l'écran vide.
        const below = rect.bottom + 260 < window.innerHeight;
        setHoverPreview({
          ...(below ? { top: rect.bottom + 4 } : { bottom: window.innerHeight - rect.top + 4 }),
          left: rect.left + 8,
          width: Math.max(220, rect.width - 16),
          excerpt,
        });
      })();
    }, 500);
  }, [getPreview, note.id]);

  useEffect(() => () => {
    if (previewTimer.current) clearTimeout(previewTimer.current);
  }, []);

  // Single source of actions — used by both the visible "..." button and a
  // right-click anywhere on the row. Archive sits BEFORE delete so a misclick
  // on the destructive item is less likely; when the note is already archived
  // the label flips to "Désarchiver" with a restore icon.
  const failToast = (title: string) => toast({ title, variant: "danger" });
  const buildItems = (): ContextMenuItemDef[] => [
    ...(onPin
      ? [{
          key: "pin",
          label: isPinned ? "Désépingler" : "Épingler",
          icon: isPinned ? <PushPinSlash size={14} /> : <PushPin size={14} />,
          onPress: () => {
            void onPin(!isPinned).catch(() =>
              failToast(isPinned ? "Impossible de désépingler la note" : "Impossible d'épingler la note"),
            );
          },
        }]
      : []),
    ...(onDuplicate
      ? [{
          key: "duplicate",
          label: "Dupliquer",
          icon: <Copy size={14} />,
          isDisabled: isFileBacked,
          onPress: () => {
            void onDuplicate().catch(() => failToast("Impossible de dupliquer la note"));
          },
        }]
      : []),
    ...(onMove
      ? [{
          key: "move",
          label: "Déplacer…",
          icon: <FolderOpen size={14} />,
          onPress: onMove,
        }]
      : []),
    {
      key: "archive",
      label: isArchived ? t("unarchiveNote") : t("archiveNote"),
      icon: isArchived ? <ArrowUUpLeft size={14} /> : <Archive size={14} />,
      isDisabled: !onArchive,
      onPress: () => {
        if (!onArchive) return;
        void onArchive(!isArchived).catch(() =>
          toast({
            title: isArchived
              ? "Impossible de désarchiver la note"
              : "Impossible d'archiver la note",
            variant: "danger",
          }),
        );
      },
    },
    {
      key: "delete",
      label: t("deleteNote"),
      icon: <Trash size={14} />,
      isDanger: true,
      isDisabled: !onDelete,
      onPress: () => onDelete?.(),
    },
  ];

  // Appui long = clic droit du doigt : sans survol ni bouton « … », c'est le
  // seul accès au menu (donc à « Déplacer… ») sur un écran tactile. Le `click`
  // de synthèse qui suit le relâchement est avalé, sinon la note s'ouvrirait
  // derrière le menu.
  const longPressFired = useRef(false);
  const longPress = useLongPress((x, y) => {
    if (isRenaming) return;
    longPressFired.current = true;
    ctxMenu.openAt(x, belowRow(y), buildItems());
  });

  // Jamais au-dessus du bas de la ligne : ancré au doigt ou au pointeur, le menu recouvrait le titre de la note visée.
  const belowRow = (y: number) => Math.max(y, (containerRef.current?.getBoundingClientRect().bottom ?? y) + 2);

  const openActions = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    ctxMenu.openAt(e.clientX, belowRow(e.clientY), buildItems());
  };

  // À droite de la colonne : posé sur la liste, le menu du bouton « … » masquait les dates des lignes suivantes.
  const openActionsBeside = (e: React.MouseEvent<HTMLElement>) => {
    e.stopPropagation();
    e.preventDefault();
    const btn = e.currentTarget.getBoundingClientRect();
    ctxMenu.openAt((containerRef.current?.getBoundingClientRect().right ?? btn.right) + 4, btn.top, buildItems());
  };

  const handleRenameCommit = async (newTitle: string) => {
    setIsRenaming(false);
    if (!onRename || newTitle === note.title) return;
    try {
      await onRename(newTitle);
    } catch {
      toast({ title: "Impossible de renommer la note", variant: "danger" });
    }
  };

  const dndStyle = sortable
    ? {
        transform: CSS.Transform.toString(transform),
        // While actively dragging, defer to dnd-kit's own transition so we
        // never fight the pointer-follow. The interesting moment is the
        // settle-after-drop and the neighbour reflow once the pointer is up:
        // re-time those on the signature glide curve (decelerate-to-rest)
        // so rows ease into place instead of sliding linearly. We only
        // retime when dnd-kit actually supplies a transition to animate.
        transition:
          !isDragging && transition
            ? "transform var(--sn-dur-2) var(--sn-ease-glide)"
            : transition,
        opacity: isDragging ? 0.4 : 1,
        zIndex: isDragging ? 10 : undefined,
        position: isDragging ? ("relative" as const) : undefined,
      }
    : {};

  return (
    <div
      ref={(el) => {
        containerRef.current = el;
        if (sortable) setNodeRef(el);
      }}
      style={dndStyle}
      {...(sortable ? attributes : {})}
      className="relative overflow-hidden"
      onMouseEnter={() => {
        // Le navigateur rejoue un survol au dépôt, sous un pointeur qui n'a pas bougé vers la ligne.
        if (noteDragRecentlyActive()) return;
        setHovered(true);
        onHover?.();
        if (!isRenaming) schedulePreview();
      }}
      onMouseLeave={() => {
        setHovered(false);
        cancelPreview();
      }}
      onMouseDown={cancelPreview}
      onFocus={() => onHover?.()}
      onContextMenu={openActions}
    >
      {/* Drag handle — only visible on hover when sortable */}
      {sortable && hovered && (
        <button
          {...listeners}
          aria-label="Réordonner"
          className="absolute left-1 top-1/2 -translate-y-1/2 flex h-6 w-4 items-center justify-center rounded cursor-grab active:cursor-grabbing"
          style={{ color: "var(--text-muted)", zIndex: 1 }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <DotsSixVertical size={12} />
        </button>
      )}
      {/* Actions révélées au swipe — cachées sous la ligne, dévoilées quand
          le slider glisse vers la droite. */}
      {swipeEnabled && (
        <div
          className="absolute inset-y-0 left-0 flex"
          aria-hidden={swipeOffset === 0}
          style={{ width: swipeReveal }}
        >
          {swipeActions.map((action) => (
            <button
              key={action.key}
              type="button"
              aria-label={action.label}
              // Désactivé tant que la ligne est fermée pour éviter un tap
              // fantôme pendant le scroll.
              tabIndex={swipeOffset > 0 ? 0 : -1}
              onClick={(e) => {
                e.stopPropagation();
                setSwipeOffset(0);
                setSwipeAnimating(true);
                action.run();
              }}
              className="flex h-full flex-col items-center justify-center gap-1 text-[11px] font-medium"
              style={{ width: SWIPE_ACTION_WIDTH, backgroundColor: action.bg, color: action.fg }}
            >
              {action.icon}
              {action.label}
            </button>
          ))}
        </div>
      )}
      <div
        style={{
          transform: swipeEnabled ? `translateX(${swipeOffset}px)` : undefined,
          transition: swipeAnimating ? "transform var(--sn-dur-2) var(--sn-ease-glide)" : undefined,
          // Fond opaque : couvre les actions quand la ligne est fermée.
          backgroundColor: swipeEnabled ? "var(--surface-0)" : undefined,
          // pan-y : le navigateur garde le scroll vertical, JS récupère
          // l'horizontal sans preventDefault.
          touchAction: swipeEnabled ? "pan-y" : undefined,
          position: "relative",
        }}
        onTouchStart={(e) => {
          longPressFired.current = false;
          longPress.onTouchStart(e);
          handleTouchStart(e);
        }}
        onTouchMove={(e) => {
          longPress.onTouchMove(e);
          handleTouchMove(e);
        }}
        onTouchEnd={(e) => {
          longPress.onTouchEnd(e);
          handleTouchEnd();
        }}
        onTouchCancel={() => {
          longPress.onTouchCancel();
          handleTouchEnd();
        }}
      >
      <button
        data-kb-item
        onClick={() => {
          if (longPressFired.current) {
            longPressFired.current = false;
          } else if (swipeOffset > 0) {
            closeSwipe();
          } else if (!isRenaming) {
            onClick();
          }
        }}
        draggable={!!onDragNote && !isRenaming && !isMobile}
        onDragStart={onDragNote && !isRenaming && !isMobile ? (e) => {
          cancelPreview();
          beginNoteDrag(e, note.id, note.title);
          setDragging(true);
          onDragNote(note.id);
        } : undefined}
        className="sn-pressable w-full text-left focus-visible:outline-none"
        style={{
          borderLeft: isActive ? "2px solid var(--accent)" : "2px solid transparent",
          backgroundColor: isActive
            ? "var(--accent-subtle)"
            : hovered
              ? "var(--surface-2)"
              : undefined,
          // Selection/hover highlight (bg, border, text) eases on the
          // signature color curve so the active row settles instead of
          // snapping. We compose the colors token with the .sn-pressable
          // transform spring in one declaration: a single inline `transition`
          // would otherwise clobber .sn-pressable's own transform transition
          // (inline beats the class), losing the tactile press give.
          transition:
            "var(--sn-transition-colors), transform var(--sn-dur-1) var(--sn-ease-spring)",
          paddingLeft: sortable && hovered ? "8px" : undefined,
          // Archived rows are visible (when the toggle reveals them) but
          // visually demoted so they don't compete with active notes.
          opacity: dragging ? 0.45 : isArchived ? 0.6 : 1,
          cursor: onDragNote && !isRenaming ? "grab" : undefined,
        }}
      >
        <div className="px-4 py-3" data-cool={isActive ? undefined : cool?.stage}>
          <div className="flex items-start justify-between gap-2">
            {isRenaming ? (
              <InlineNoteRenameInput
                initialValue={note.title}
                onCommit={handleRenameCommit}
                onCancel={() => setIsRenaming(false)}
              />
            ) : (
              <>
                <h3
                  className="truncate text-sm font-medium leading-snug"
                  style={{ color: "var(--text-primary)" }}
                  onDoubleClick={onRename ? (e) => {
                    e.stopPropagation();
                    e.preventDefault();
                    setIsRenaming(true);
                  } : undefined}
                  onKeyDown={onRename ? (e) => {
                    if (e.key === "F2") { e.preventDefault(); setIsRenaming(true); }
                  } : undefined}
                  tabIndex={onRename ? 0 : undefined}
                >
                  {note.title}
                </h3>
                {/* À droite, avant la date : en tête du titre, la punaise décalait la note épinglée de ses voisines. */}
                {isPinned && (
                  <PushPin
                    size={12}
                    weight="fill"
                    role="img"
                    aria-label="Épinglée"
                    className="ml-auto mt-1 flex-shrink-0"
                    style={{ color: "var(--text-secondary)" }}
                  />
                )}
                {cool?.stage === "cold" && (
                  <span className="mt-1 flex-shrink-0" title={coolTitle(cool)}>
                    <Snowflake size={11} weight="bold" className="sn-frost" aria-hidden />
                    <span className="sr-only">{coolTitle(cool)}</span>
                  </span>
                )}
                <span
                  className="flex-shrink-0 text-[11px]"
                  // Au survol, la date s'écarte pour le bouton « … » (24 px, ancré à droite) au lieu de disparaître.
                  // Emplacement du « … » réservé en permanence : décalée au survol seulement, la date sortait de l'alignement des autres lignes.
                  style={{ color: "var(--text-muted)", marginRight: hasRowActions && (!isMobile || showActions) ? 28 : undefined }}
                >
                  {formatRelativeDate(note.updatedAt, dateFormat)}
                </span>
              </>
            )}
          </div>

          {preview && !isRenaming && (
            <p
              className="mt-1 line-clamp-2 text-xs leading-relaxed"
              style={{ color: "var(--text-muted)" }}
            >
              {preview}
            </p>
          )}

          {(isArchived || note.tags.length > 0 || attachmentBadge || mountLabel || parentLabel) && !isRenaming && (
            <div className="mt-2 flex flex-wrap gap-1">
              {attachmentBadge && (
                <span
                  className="rounded px-1.5 py-0.5 text-[10px] font-semibold"
                  style={{
                    backgroundColor: attachmentBadge.bg,
                    color: attachmentBadge.fg,
                  }}
                  title={attachmentBadge.title}
                >
                  {attachmentBadge.label}
                </span>
              )}
              {mountLabel && (
                // Badge de provenance — note hissée depuis un coffre monté.
                // Teinte violette discrète (cf. racines de montage du FileTree)
                // pour signaler l'origine sans voler la vedette au titre.
                <span
                  className="inline-flex max-w-[140px] items-center gap-1 truncate rounded px-1.5 py-0.5 text-[10px] font-medium"
                  style={{
                    backgroundColor: "rgba(139,92,246,0.14)",
                    color: "#8b5cf6",
                  }}
                  title={`Monté depuis « ${mountLabel} »`}
                  aria-label={`Monté depuis ${mountLabel}`}
                >
                  <Plugs size={10} weight="fill" />
                  <span className="truncate">{mountLabel}</span>
                </span>
              )}
              {parentLabel && (
                <span className="min-w-0 max-w-full truncate py-0.5 text-[10px]" style={{ color: "var(--text-muted)" }}>
                  dans {parentLabel}
                </span>
              )}
              {isArchived && (
                <span
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium"
                  style={{
                    backgroundColor: "var(--surface-3)",
                    color: "var(--text-muted)",
                    border: "1px solid var(--border-subtle)",
                  }}
                  title={`Archivée le ${new Date(note.archivedAt!).toLocaleDateString()}`}
                >
                  <Archive size={10} />
                  Archivée
                </span>
              )}
              {note.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                  style={{
                    backgroundColor: "var(--surface-3)",
                    color: "var(--text-muted)",
                  }}
                >
                  #{tag}
                </span>
              ))}
            </div>
          )}

          {!isRenaming && (
            <CanvasMinimap
              canvasRaw={canvasRaw}
              canvasHref={canvasHref}
            />
          )}
        </div>
        <div
          className="mx-4"
          style={{ borderBottom: "1px solid var(--border-subtle)" }}
        />
      </button>
      </div>

      {showActions && (
        <button
          onClick={openActionsBeside}
          aria-label="Actions de la note"
          title="Actions"
          // Hover bumps the icon to the accent color so the menu trigger is
          // visually distinct from the row's "selected" state.
          // Justified native: context-menu positioning requires clientX/clientY.
          className="sn-motion-colors absolute right-3 top-3 flex h-6 w-6 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--surface-1)] text-[var(--text-muted)] shadow-sm hover:border-[var(--accent)] hover:bg-[var(--surface-2)] hover:text-[var(--accent)]"
        >
          <DotsThree size={16} weight="bold" />
        </button>
      )}

      <ContextMenu state={ctxMenu.state} onClose={ctxMenu.close} />

      {/* Carte d'aperçu — portal vers body pour échapper à l'overflow
          de la colonne. Position fixe calculée depuis le rect de la ligne. */}
      {hoverPreview &&
        createPortal(
          <div
            className="sn-note-preview"
            style={{ top: hoverPreview.top, bottom: hoverPreview.bottom, left: hoverPreview.left, width: hoverPreview.width }}
            role="tooltip"
          >
            <p className="sn-note-preview__title">{note.title}</p>
            <p className="sn-note-preview__meta">
              {formatRelativeDate(note.updatedAt, dateFormat)}
            </p>
            {hoverPreview.excerpt ? (
              <p className="sn-note-preview__excerpt">{hoverPreview.excerpt}</p>
            ) : (
              <p className="sn-note-preview__excerpt" style={{ fontStyle: "italic" }}>
                Note vide
              </p>
            )}
            {note.tags.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {note.tags.slice(0, 6).map((tag) => (
                  <span
                    key={tag}
                    className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                    style={{ backgroundColor: "var(--surface-3)", color: "var(--text-muted)" }}
                  >
                    #{tag}
                  </span>
                ))}
              </div>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}

/**
 * Pick a foreground/background pair for the extension chip based on the
 * file category. Tuned against the app's light + dark themes — soft pastel
 * backgrounds (10–15 % saturation) so the chip never out-shouts the title.
 */
function badgePalette(ext: string): { bg: string; fg: string } {
  if (
    ext === "png" || ext === "jpg" || ext === "jpeg" || ext === "gif" ||
    ext === "webp" || ext === "svg" || ext === "avif" || ext === "bmp"
  ) {
    return { bg: "rgba(34,197,94,0.14)", fg: "#16a34a" };
  }
  if (ext === "pdf") {
    return { bg: "rgba(239,68,68,0.14)", fg: "#dc2626" };
  }
  if (ext === "xlsx" || ext === "xls" || ext === "csv" || ext === "tsv" || ext === "gsheet") {
    return { bg: "rgba(34,197,94,0.18)", fg: "#15803d" };
  }
  if (ext === "docx" || ext === "doc" || ext === "gdoc") {
    return { bg: "rgba(59,130,246,0.14)", fg: "#2563eb" };
  }
  if (ext === "pptx" || ext === "ppt" || ext === "gslides") {
    return { bg: "rgba(249,115,22,0.14)", fg: "#ea580c" };
  }
  return { bg: "var(--surface-3)", fg: "var(--text-muted)" };
}

// ── InlineNoteRenameInput ────────────────────────────────────────────────────

interface InlineNoteRenameInputProps {
  initialValue: string;
  onCommit: (value: string) => Promise<void>;
  onCancel: () => void;
}

function InlineNoteRenameInput({ initialValue, onCommit, onCancel }: InlineNoteRenameInputProps) {
  const [draft, setDraft] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const commit = () => {
    const trimmed = draft.trim().replace(/[/\\]/g, "");
    if (!trimmed) { onCancel(); return; }
    void onCommit(trimmed);
  };

  return (
    <input
      ref={inputRef}
      value={draft}
      onChange={(e) => setDraft(e.currentTarget.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") { e.preventDefault(); commit(); }
        else if (e.key === "Escape") { e.preventDefault(); onCancel(); }
      }}
      onBlur={commit}
      onClick={(e) => e.stopPropagation()}
      className="flex-1 min-w-0 rounded px-1 text-sm font-medium outline-none ring-1 ring-[var(--accent)]"
      style={{ color: "var(--text-primary)", backgroundColor: "var(--surface-1)" }}
      aria-label="Renommer la note"
    />
  );
}
