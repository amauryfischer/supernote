"use client";

import { useTheme } from "next-themes";
import { Button } from "@supernote/ui";
import { SettingRow } from "../SettingRow";
import { SettingSection } from "../SettingSection";
import { useTranslations } from "next-intl";

type Theme = "light" | "dark" | "system";

export function AppearanceTab() {
  const { theme, setTheme } = useTheme();
  const t = useTranslations("settings.appearance");

  const THEME_LABELS: Record<Theme, string> = {
    light: t("themeLight"),
    dark: t("themeDark"),
    system: t("themeSystem"),
  };

  return (
    <div className="space-y-6">
      <SettingSection title={t("theme")} description={t("themeDescription")}>
        <SettingRow label={t("displayMode")}>
          <div className="flex gap-2">
            {(["light", "dark", "system"] as const).map((th) => (
              <Button
                key={th}
                variant="ghost"
                size="sm"
                onPress={() => setTheme(th)}
                className="rounded-md border px-3 py-1.5 text-sm transition-all"
                style={{
                  borderColor: theme === th ? "var(--accent)" : "var(--border)",
                  backgroundColor: theme === th ? "var(--accent-subtle)" : "transparent",
                  color: theme === th ? "var(--accent)" : "var(--text-secondary)",
                  fontWeight: theme === th ? 500 : 400,
                }}
              >
                {THEME_LABELS[th]}
              </Button>
            ))}
          </div>
        </SettingRow>
      </SettingSection>

    </div>
  );
}
