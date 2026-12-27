import { NAV_ITEMS } from "@/lib/navigation/catalog";
import { openTicketPanel } from "@/lib/numerisk/panel";
import { numeriskConfig } from "@/lib/numerisk/session";
import type { Command } from "./types";

const numeriskEnabled = () => numeriskConfig()?.enabled ?? false;

export interface SeedCommandDeps {
  /** Navigation SPA (react-router) — évite le reboot worker de window.location. */
  navigate: (to: string) => void;
  /** Bascule thème clair ↔ sombre. */
  toggleTheme: () => void;
  /** Affiche/masque le panneau droit (event → shell-chrome-context). */
  toggleRightPanel: () => void;
  /** Crée une note vierge dans l'Inbox et l'ouvre. */
  newNote: () => void;
  /** Ouvre le choix du modèle, puis crée la note. */
  newNoteFromTemplate: () => void;
}

/**
 * Commandes de la palette, liées au contexte React (navigation SPA, thème,
 * chrome) : un module ne peut pas appeler les hooks. Câblé depuis CommandSurface.
 */
export function buildSeedCommands(deps: SeedCommandDeps): Command[] {
  const { navigate, toggleTheme, toggleRightPanel, newNote, newNoteFromTemplate } = deps;
  const commands: Command[] = [
    // ---- Création ----------------------------------------------------------
    {
      id: "note.create",
      label: "Nouvelle note",
      description: "Créer une nouvelle note vide dans l'Inbox",
      icon: "file-plus",
      shortcut: "mod+alt+c",
      group: "creation",
      keywords: ["new", "note", "create", "ajouter", "capture", "rapide", "inbox", "noter"],
      run: newNote,
    },
    {
      id: "note.create-from-template",
      label: "Nouvelle note depuis un modèle",
      description: "Choisir un modèle, répondre à ses questions, ouvrir la note",
      icon: "file-plus",
      group: "creation",
      keywords: ["modèle", "modele", "template", "gabarit", "new", "note", "créer"],
      run: newNoteFromTemplate,
    },

    {
      id: "event.create",
      label: "Nouvel événement",
      description: "Créer un événement dans Google Agenda",
      icon: "calendar",
      group: "creation",
      keywords: ["agenda", "calendrier", "rendez-vous", "réunion", "event", "meeting", "rdv"],
      run: () => navigate("/agenda?new=1"),
    },

    {
      id: "projets.create",
      label: "Nouveau ticket Numérisk",
      description: "Créer un ticket dans un epic de Numérisk",
      icon: "kanban",
      group: "creation",
      keywords: ["ticket", "numerisk", "projet", "epic", "tâche", "dev"],
      when: numeriskEnabled,
      run: () => void openTicketPanel({ mode: "create" }),
    },

    // ---- Navigation --------------------------------------------------------
    {
      id: "nav.agenda",
      label: "Aller à l'agenda",
      icon: "calendar",
      group: "navigation",
      keywords: ["agenda", "calendrier", "calendar", "semaine", "aujourd'hui"],
      run: () => navigate("/agenda"),
    },
    {
      id: "nav.projets.tableau",
      label: "Projets : tableau",
      icon: "kanban",
      group: "navigation",
      keywords: ["projets", "numerisk", "tableau", "epic", "admin"],
      when: numeriskEnabled,
      run: () => navigate("/projets?vue=tableau"),
    },
    {
      id: "nav.projets",
      label: "Projets : mes tickets",
      icon: "kanban",
      group: "navigation",
      keywords: ["projets", "numerisk", "ticket", "kanban"],
      when: numeriskEnabled,
      run: () => navigate("/projets?vue=moi"),
    },
    {
      id: "nav.projets.epics",
      label: "Projets : epics et user stories",
      icon: "kanban",
      group: "navigation",
      keywords: ["projets", "numerisk", "epic", "user story"],
      when: numeriskEnabled,
      run: () => navigate("/projets?vue=epics"),
    },
    {
      id: "nav.notes",
      label: "Aller aux Notes",
      icon: "file-text",
      group: "navigation",
      keywords: ["notes", "liste"],
      run: () => navigate("/notes"),
    },
    {
      id: "nav.contacts",
      label: "Aller aux Contacts",
      icon: "users",
      group: "navigation",
      keywords: ["contacts", "personnes", "crm"],
      run: () => navigate("/contacts"),
    },
    {
      id: "nav.habits",
      label: "Aller aux Habitudes",
      icon: "grid",
      group: "navigation",
      keywords: ["habitudes", "habits", "tracker", "pixels", "streak"],
      run: () => navigate("/habits"),
    },
    {
      id: "nav.tunnel",
      label: "Entrer dans le Tunnel",
      icon: "spiral",
      group: "navigation",
      keywords: ["tunnel", "focus", "un par un", "inbox zero"],
      run: () => navigate("/tunnel"),
    },
    {
      id: "nav.campfire",
      label: "Aller au Feu de camp",
      icon: "fire",
      group: "navigation",
      keywords: ["feu de camp", "froid", "cendres", "refroidi", "campfire"],
      run: () => navigate("/feu-de-camp"),
    },
    {
      id: "nav.routines",
      label: "Aller aux Routines",
      icon: "zap",
      group: "navigation",
      keywords: ["routines", "automations"],
      run: () => navigate("/routines"),
    },
    {
      id: "nav.schemas",
      label: "Aller aux Schémas",
      icon: "hash",
      group: "navigation",
      keywords: ["schemas", "types", "entités"],
      run: () => navigate("/schemas"),
    },
    {
      id: "nav.templates",
      label: "Aller aux Modèles",
      icon: "file-text",
      group: "navigation",
      keywords: ["modèles", "modeles", "templates", "gabarits"],
      run: () => navigate("/templates"),
    },
    {
      id: "nav.settings",
      label: "Paramètres",
      icon: "settings",
      shortcut: "mod+,",
      group: "navigation",
      keywords: ["settings", "preferences", "paramètres"],
      run: () => navigate("/parametres"),
    },

    // ---- Affichage ---------------------------------------------------------
    {
      id: "view.toggle-right-panel",
      label: "Afficher / Masquer le panneau droit",
      icon: "panel-right",
      group: "view",
      keywords: ["right panel", "panneau", "context"],
      run: () => toggleRightPanel(),
    },
    {
      id: "view.toggle-theme",
      label: "Basculer thème clair / sombre",
      icon: "sun",
      group: "view",
      keywords: ["theme", "dark", "light", "sombre", "clair"],
      run: () => toggleTheme(),
    },

    // ---- Recherche ---------------------------------------------------------
    {
      id: "search.open",
      label: "Recherche globale",
      description: "Recherche full-text dans tout le vault",
      icon: "search",
      shortcut: "mod+shift+f",
      group: "tools",
      keywords: ["search", "find", "recherche", "fts"],
      run: () => navigate("/recherche"),
    },
  ];
  return commands.map((c) => ({
    ...c,
    shortcut: c.shortcut ?? NAV_ITEMS.find((item) => `nav.${item.href.slice(1)}` === c.id)?.shortcut,
  }));
}
