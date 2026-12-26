"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { AppSettings } from "./types";
import { DEFAULT_SETTINGS, migrateGmail, migrateIa, migrateNotifications } from "./defaults";

interface SettingsContextValue {
  settings: AppSettings;
  updateSettings: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

const STORAGE_KEY = "supernote.settings";

/** Hydrate from localStorage on mount; returns DEFAULT_SETTINGS otherwise.
 *  Lazy initializer so we only hit storage once. */
function loadInitialSettings(): AppSettings {
  if (typeof window === "undefined") return DEFAULT_SETTINGS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    // Defensive merge: any missing slot falls back to the default. Protects
    // against schema bumps where a new section was added after the user's
    // last save.
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      general: { ...DEFAULT_SETTINGS.general, ...(parsed.general ?? {}) },
      ia: migrateIa({ ...DEFAULT_SETTINGS.ia, ...(parsed.ia ?? {}) }),
      notifications: migrateNotifications(
        { ...DEFAULT_SETTINGS.notifications, ...(parsed.notifications ?? {}) },
        parsed.notifications?.pushDefaultApplied === true,
      ),
      gmail: migrateGmail(
        { ...DEFAULT_SETTINGS.gmail, ...(parsed.gmail ?? {}) },
        parsed.gmail?.undoSendZeroApplied === true,
      ),
      editorShortcuts: parsed.editorShortcuts ?? DEFAULT_SETTINGS.editorShortcuts,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<AppSettings>(loadInitialSettings);

  // Persist on every change so the user's preferences (date format, theme,
  // etc.) survive reloads — and propagate across pages without a tRPC
  // round-trip. Cheap; localStorage writes are sub-millisecond.
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      /* quota / disabled storage — best-effort */
    }
  }, [settings]);

  const updateSettings = useCallback(
    <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
      setSettings((prev) => ({ ...prev, [key]: value }));
    },
    [],
  );

  // Provider monté à la racine : sans useMemo, la value change de référence à
  // chaque render (déclenché par tout parent, ex. scopeStack du ShortcutProvider)
  // et re-rend tous les useSettings. Les callbacks sont déjà stables.
  const value = useMemo(
    () => ({ settings, updateSettings }),
    [settings, updateSettings],
  );

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings() {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error("useSettings must be used within SettingsProvider");
  return ctx;
}
