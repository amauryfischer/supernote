"use client";

import { Toolbox } from "@phosphor-icons/react";
import { SettingSection } from "../SettingSection";
import { ToggleSwitch } from "../ToggleSwitch";
import {
  BUILT_IN_PLUGINS,
  setPluginEnabled,
  usePluginEnabled,
  type BuiltInPlugin,
} from "@/hooks/usePluginEnabled";

function BuiltInPluginRow({ plugin }: { plugin: BuiltInPlugin }) {
  const enabled = usePluginEnabled(plugin.slug, plugin.defaultOn);
  return (
    <div
      className="flex items-center justify-between gap-4 rounded-lg border p-4"
      style={{ borderColor: "var(--border)", backgroundColor: "var(--surface-1)" }}
    >
      <div className="flex items-start gap-3">
        <div
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
          style={{ backgroundColor: "var(--accent-subtle)", color: "var(--accent)" }}
        >
          <Toolbox size={14} />
        </div>
        <div>
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium" style={{ color: "var(--text-primary)" }}>
              {plugin.name}
            </span>
            <span
              className="rounded-full px-1.5 py-0.5 text-[10px]"
              style={{ backgroundColor: "var(--surface-2)", color: "var(--text-muted)" }}
            >
              intégré
            </span>
          </div>
          <p className="mt-0.5 text-xs" style={{ color: "var(--text-muted)" }}>
            {plugin.description}
          </p>
        </div>
      </div>
      <ToggleSwitch
        checked={enabled}
        onChange={(next) => setPluginEnabled(plugin.slug, next)}
      />
    </div>
  );
}

export function PluginsTab() {
  return (
    <div className="space-y-6">
      <SettingSection
        title="Fonctionnalités intégrées"
        description="Activez ou masquez les modules livrés avec Supernote. Désactiver un module retire son entrée dans la barre latérale ; sa page reste accessible via une URL directe."
        icon={<Toolbox size={16} />}
      >
        <div className="space-y-2">
          {BUILT_IN_PLUGINS.map((plugin) => (
            <BuiltInPluginRow key={plugin.slug} plugin={plugin} />
          ))}
        </div>
      </SettingSection>

    </div>
  );
}
