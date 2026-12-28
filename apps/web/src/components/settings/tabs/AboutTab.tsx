"use client";

import { Info, GithubLogo } from "@phosphor-icons/react";
import { SettingSection } from "../SettingSection";
import { SettingRow } from "../SettingRow";

const REPO_URL = "https://github.com/amauryfischer/supernote";

const TECH_STACK = ["React 19", "Vite 6", "HeroUI v3", "Tailwind v4", "tRPC 11", "SQLite"];

export function AboutTab() {
  return (
    <div className="space-y-6">
      <SettingSection
        title="Supernote"
        description="Système de connaissance personnel local-first"
        icon={<Info size={16} />}
      >
        <SettingRow label="Licence">
          <span className="text-sm" style={{ color: "var(--text-secondary)" }}>
            MIT
          </span>
        </SettingRow>
      </SettingSection>

      <SettingSection title="Liens" description="Code source">
        <SettingRow label="Ressources">
          <a
            href={REPO_URL}
            target="_blank"
            rel="noreferrer"
            className="flex min-h-8 items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm transition-all hover:opacity-80"
            style={{
              borderColor: "var(--border)",
              color: "var(--text-secondary)",
              backgroundColor: "var(--surface-1)",
            }}
          >
            <GithubLogo size={14} />
            GitHub
          </a>
        </SettingRow>
      </SettingSection>

      <SettingSection title="Technologies" description="Stack open source">
        <SettingRow label="Composants">
          <div className="flex flex-wrap gap-1.5">
            {TECH_STACK.map((tech) => (
              <span
                key={tech}
                className="rounded-full px-2 py-0.5 text-xs"
                style={{ backgroundColor: "var(--surface-2)", color: "var(--text-secondary)" }}
              >
                {tech}
              </span>
            ))}
          </div>
        </SettingRow>
      </SettingSection>
    </div>
  );
}
