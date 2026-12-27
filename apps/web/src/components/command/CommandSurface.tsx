"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAppTheme } from "@supernote/ui";
import { useTranslations } from "next-intl";

import { useShortcut, useShortcuts } from "@/lib/keyboard/hooks";
import { useShortcutContext, type Shortcut } from "@/lib/keyboard";
import { moveListCursor } from "@/lib/keyboard/list-cursor";
import { NAV_ITEMS, NAV_SETTINGS } from "@/lib/navigation/catalog";
import { useNumerisk } from "@/lib/numerisk/session";
import { getPreviousNoteId } from "@/lib/recent-notes";
import { useRegisterCommands } from "@/lib/commands/hooks";
import { buildSeedCommands } from "@/lib/commands/seed";
import { UnifiedSearchModal } from "@/components/mail/UnifiedSearchModal";
import { useNewInboxNote } from "@/components/notes/hooks";
import { TEMPLATE_PICKER_EVENT, openTemplatePicker } from "@/components/templates/template-picker-event";
import { HeldKeys } from "./HeldKeys";
import { KeyboardHelpModal } from "./KeyboardHelpModal";
import { LetterHints } from "./LetterHints";

// Hors du premier chargement, puis préchargées au repos : la page s'ouvre d'abord.
const CommandPalette = dynamic(
  () => import("./CommandPalette").then((m) => ({ default: m.CommandPalette })),
  { ssr: false, loading: HeldKeys },
);
const TemplatePickerModal = dynamic(
  () => import("@/components/templates/TemplatePickerModal").then((m) => ({ default: m.TemplatePickerModal })),
  { ssr: false, loading: HeldKeys },
);
const PRELOAD_AFTER_MS = 5_000;

/**
 * CommandSurface registers all seed commands, wires up global keyboard
 * shortcuts (Cmd+K to open palette, Esc to close), and renders the palette
 * overlay.
 *
 * Mount this once at the app root level. It renders no visible chrome by
 * itself — only the portal-like overlay when the palette is open.
 */
export function CommandSurface() {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [unifiedOpen, setUnifiedOpen] = useState(false);
  // `null` tant que jamais ouvert : le chunk n'est chargé qu'au premier appel,
  // puis reste monté pour que les questions du modèle survivent à sa fermeture.
  const [templatePickerOpen, setTemplatePickerOpen] = useState<boolean | null>(null);

  const navigate = useNavigate();
  const { theme, setTheme, resolvedTheme } = useAppTheme();

  // Les commandes sont enregistrées une fois (useRegisterCommands ne réagit qu'au
  // changement d'id) → toggleTheme doit être stable ET lire le thème COURANT via
  // un ref, sinon il figerait le thème initial et ne basculerait plus.
  const themeRef = useRef(resolvedTheme ?? theme);
  themeRef.current = resolvedTheme ?? theme;
  const toggleTheme = useCallback(() => {
    setTheme(themeRef.current === "dark" ? "light" : "dark");
  }, [setTheme]);
  // CommandSurface vit hors du ShellChromeProvider (celui-ci est dans AppShell,
  // sous l'Outlet) → on passe par un event window que shell-chrome-context écoute.
  const toggleRightPanel = useCallback(() => {
    window.dispatchEvent(new CustomEvent("supernote:toggle-right-panel"));
  }, []);
  const newInboxNote = useNewInboxNote();
  // `useRegisterCommands` ne réagit qu'au changement d'id : ref pour que la
  // commande appelle toujours la version courante.
  const newInboxNoteRef = useRef(newInboxNote);
  newInboxNoteRef.current = newInboxNote;
  const newNote = useCallback(() => void newInboxNoteRef.current(), []);

  // Commandes liées aux vraies actions (navigation SPA, thème, chrome).
  const commands = useMemo(
    () =>
      buildSeedCommands({
        navigate,
        toggleTheme,
        toggleRightPanel,
        newNote,
        newNoteFromTemplate: openTemplatePicker,
      }),
    [navigate, toggleTheme, toggleRightPanel, newNote],
  );
  useRegisterCommands(commands);

  const t = useTranslations();
  const numerisk = useNumerisk().enabled;
  const { listShortcuts } = useShortcutContext();
  const [helpShortcuts, setHelpShortcuts] = useState<Shortcut[] | null>(null);
  const openHelp = useCallback(() => setHelpShortcuts(listShortcuts()), [listShortcuts]);
  const [hintsOpen, setHintsOpen] = useState(false);
  const closeHints = useCallback(() => setHintsOpen(false), []);
  useRegisterCommands(
    useMemo(
      () => [{ id: "help.shortcuts", label: "Raccourcis clavier", icon: "keyboard", group: "tools" as const, shortcut: "mod+/", keywords: ["clavier", "aide", "touches"], run: openHelp }],
      [openHelp],
    ),
  );

  useShortcuts([
    ...NAV_ITEMS.filter((item) => item.shortcut && (item.gate !== "numerisk" || numerisk)).map((item) => ({
      id: `nav.go${item.href}`,
      keys: item.shortcut ?? "",
      description: `Aller à : ${t(item.labelKey)}`,
      handler: () => {
        navigate(item.href);
        return true;
      },
    })),
    {
      id: "nav.go.settings",
      keys: "mod+,",
      description: `Aller à : ${t(NAV_SETTINGS.labelKey)}`,
      handler: () => {
        navigate(NAV_SETTINGS.href);
        return true;
      },
    },
    { id: "list.next", keys: "j", description: "Ligne suivante", handler: () => moveListCursor(1) },
    { id: "list.previous", keys: "k", description: "Ligne précédente", handler: () => moveListCursor(-1) },
    {
      id: "hints.open",
      keys: ";",
      description: "Lettres d'accès sur les boutons visibles",
      handler: () => {
        setHintsOpen(true);
        return true;
      },
    },
    // AZERTY : « / » demande Maj, donc Ctrl+/ arrive en Ctrl+Maj+/.
    ...["mod+/", "mod+shift+/"].map((keys) => ({
      id: `help.shortcuts.${keys}`,
      keys,
      description: "Raccourcis clavier",
      handler: () => {
        openHelp();
        return true;
      },
    })),
  ]);

  const openPalette = useCallback(() => setPaletteOpen(true), []);
  const closePalette = useCallback(() => setPaletteOpen(false), []);

  // useShortcut n'enregistre le handler qu'une fois (deps id/keys/scope) : la
  // closure capture `paletteOpen=false` pour toujours. On lit l'état courant via
  // un ref pour que le handler Échap voie la vraie valeur.
  const paletteOpenRef = useRef(paletteOpen);
  paletteOpenRef.current = paletteOpen;

  useEffect(() => {
    // Un échec ici ne coûte rien : l'ouverture recharge le morceau.
    const preload = () => void Promise.all([CommandPalette.preload(), TemplatePickerModal.preload()]).catch(() => undefined);
    const timer = window.setTimeout(() => ("requestIdleCallback" in window ? requestIdleCallback(preload) : preload()), PRELOAD_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, []);

  // Listen for the TopBar button's custom event ("Recherche rapide" click)
  useEffect(() => {
    const handler = () => setPaletteOpen(true);
    window.addEventListener("supernote:open-command-palette", handler);
    return () => window.removeEventListener("supernote:open-command-palette", handler);
  }, []);

  // Recherche unifiée : Cmd+Shift+K n'a aucune affordance visible et est
  // inaccessible au tactile. Un event window permet de l'ouvrir depuis le
  // MoreDrawer mobile et une action de header (cf. shell mobile).
  useEffect(() => {
    const handler = () => setUnifiedOpen(true);
    window.addEventListener("supernote:open-unified-search", handler);
    return () => window.removeEventListener("supernote:open-unified-search", handler);
  }, []);

  useEffect(() => {
    const handler = () => setTemplatePickerOpen(true);
    window.addEventListener(TEMPLATE_PICKER_EVENT, handler);
    return () => window.removeEventListener(TEMPLATE_PICKER_EVENT, handler);
  }, []);

  // Cmd+K / Ctrl+K — open command palette.
  // Exception : du texte sélectionné DANS l'éditeur → Cmd+K est le préfixe
  // du chord IA (Cmd+K Cmd+R reformater, etc.). On rend la main (return
  // false → pas de stopPropagation) pour que le listener de l'éditeur
  // reçoive l'événement et arme le chord.
  useShortcut({
    id: "palette.open",
    keys: "mod+k",
    scope: "global",
    description: "Ouvrir la palette de commandes",
    handler: (e) => {
      const target = e.target as HTMLElement | null;
      const inEditor = !!target?.closest?.(".sn-editor-wrapper");
      const hasTextSelection = !(window.getSelection()?.isCollapsed ?? true);
      if (inEditor && hasTextSelection) return false;
      setPaletteOpen((prev) => !prev);
      return true;
    },
  });

  // Esc — close palette (when it's open, scope shifts to modal but we handle it here)
  useShortcut({
    id: "palette.close",
    keys: "esc",
    scope: "global",
    description: "Fermer la palette de commandes",
    handler: () => {
      if (paletteOpenRef.current) {
        closePalette();
        return true;
      }
      return false;
    },
  });

  // Cmd+Shift+P — open palette (VS Code style alternative)
  useShortcut({
    id: "palette.open-alt",
    keys: "mod+shift+p",
    scope: "global",
    description: "Ouvrir la palette de commandes (alternatif)",
    handler: () => {
      openPalette();
      return true;
    },
  });

  // Cmd+Shift+K — recherche unifiée (emails + notes + bases). Cmd+K est déjà
  // pris par la palette de commandes : on prend un combo libre dédié.
  useShortcut({
    id: "search.unified",
    keys: "mod+shift+k",
    scope: "global",
    description: "Recherche unifiée (emails, notes, bases)",
    handler: () => {
      setUnifiedOpen((prev) => !prev);
      return true;
    },
  });

  // Capture rapide. ⚠️ Pas `mod+shift+n` : Chrome, Edge, Firefox et Safari le
  // confisquent tous (fenêtre de navigation privée) et la page ne le reçoit
  // jamais.
  useShortcut({
    id: "capture.open",
    keys: "mod+alt+c",
    scope: "global",
    description: "Nouvelle note vierge dans l'Inbox",
    handler: () => {
      newNote();
      return true;
    },
  });

  // Note précédente. ⚠️ Un onglet de navigateur garde Ctrl+Tab (la page ne le
  // reçoit qu'en PWA installée) : Ctrl+Alt+← est la voie qui marche partout.
  const { pathname } = useLocation();
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  const goPreviousNote = useCallback(() => {
    const currentId = /^\/notes\/([^/]+)/.exec(pathnameRef.current)?.[1] ?? null;
    const previousId = getPreviousNoteId(currentId);
    if (!previousId) return false;
    navigate(`/notes/${previousId}`);
    return true;
  }, [navigate]);
  useShortcuts([
    {
      id: "notes.previous",
      keys: "ctrl+tab",
      scope: "global",
      description: "Revenir à la note précédente",
      handler: goPreviousNote,
    },
    {
      id: "notes.previous-alt",
      keys: "ctrl+alt+arrowleft",
      scope: "global",
      description: "Revenir à la note précédente (onglet navigateur)",
      handler: goPreviousNote,
    },
  ]);

  // Cmd+N — handled inside the notes view (see /notes & /notes/[id]) so it
  // can call the real `handleNewNote` with the active folder. Registering it
  // globally here would shadow the per-page handler (first-match-wins).

  // Cmd+D — PAS de binding global : il masquait « recopier vers le bas » du
  // DataGrid (et c'est un raccourci navigateur).

  // Cmd+Shift+F — recherche globale (navigation SPA vers /recherche).
  useShortcut({
    id: "shortcut.search.open",
    keys: "mod+shift+f",
    scope: "global",
    description: "Recherche globale",
    handler: () => {
      navigate("/recherche");
      return true;
    },
  });

  return (
    <>
      {paletteOpen && <CommandPalette open={paletteOpen} onClose={closePalette} />}
      {hintsOpen && <LetterHints onClose={closeHints} />}
      {helpShortcuts && (
        <KeyboardHelpModal isOpen onClose={() => setHelpShortcuts(null)} shortcuts={helpShortcuts} />
      )}
      <UnifiedSearchModal isOpen={unifiedOpen} onClose={() => setUnifiedOpen(false)} />
      {templatePickerOpen !== null && (
        <TemplatePickerModal isOpen={templatePickerOpen} onOpenChange={setTemplatePickerOpen} />
      )}
    </>
  );
}
