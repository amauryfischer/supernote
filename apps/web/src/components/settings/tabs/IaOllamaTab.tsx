"use client";

import { Robot, CircleNotch, CheckCircle, XCircle, Copy, Check, Database } from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ProgressBar } from "@heroui/react";
import { Button, Input } from "@supernote/ui";
import { runIndex } from "@/lib/rag-indexer";
import { useSettings } from "../SettingsContext";
import { SettingRow } from "../SettingRow";
import { SettingSection } from "../SettingSection";
import { NativeSelect } from "../NativeSelect";
import { ToggleSwitch } from "../ToggleSwitch";
import { RangeSlider } from "../RangeSlider";
import type { IaSettings } from "../types";
import {
  AUTO_TITLE_ENABLED_KEY,
  AUTO_TITLE_MODEL_KEY,
  DEFAULT_OLLAMA_HOST,
  OLLAMA_HOST_KEY,
  probeOllama,
  type OllamaProbeResult,
} from "@/hooks/useAutoTitle";
import { AUTO_TAG_ENABLED_KEY } from "@/hooks/useAutoTag";
import { isAiOn, setAiOn } from "@/lib/ai/ai-runtime";
import { AI_MARGINS_ENABLED_KEY, isAiMarginsEnabled } from "@/lib/ai/blockComments";
import { INBOX_SORT_ENABLED_KEY, isInboxSortEnabled } from "@/lib/ai/inboxSort";

// Ordre = recommandation, mesurée sur 12 vrais fils (2026-11-24) : gemma4:e4b donne 1 résumé faux sur 12,
// qwen3.5:4b 6 sur 12. Les 8 Go de VRAM sont partagés avec OpenViking : un 9B déborde sur le CPU (8× plus lent).
const FALLBACK_MODELS = [
  "gemma4:e4b",
  "qwen3.5:4b",
  "llama3.2",
  "llama3.2:1b",
  "phi3",
];

const AI_FEATURES: Array<{
  key: keyof IaSettings;
  label: string;
  description: string;
}> = [
  {
    key: "autoTagging",
    label: "Auto-tagging",
    description: "Tagge automatiquement les notes sauvegardees via Ollama",
  },
  {
    key: "autoClassify",
    label: "Auto-classification",
    description: "Classe automatiquement les nouvelles notes par type",
  },
  {
    key: "mentionDetection",
    label: "Detection de mentions",
    description: "Detecte @personnes et #lieux dans le texte",
  },
  {
    key: "actionExtraction",
    label: "Extraction d'actions",
    description: "Identifie les taches et actions a faire",
  },
  {
    key: "dailyBrief",
    label: "Daily brief",
    description: "Resume quotidien de votre activite",
  },
  {
    key: "rag",
    label: "Recherche semantique (RAG)",
    description: "Recherche par sens dans vos notes",
  },
];

/**
 * Env-var-prefixed launch command we tell the user to run when CORS is the
 * culprit. We default to `*` because:
 *   - it's the only value that reliably works across Ollama versions, AND
 *   - it covers both http://localhost:3100 and http://127.0.0.1:3100 —
 *     Ollama treats those as different origins.
 */
const OLLAMA_ORIGINS_CMD = "OLLAMA_ORIGINS=* ollama serve";

export function IaOllamaTab() {
  const { settings, updateSettings } = useSettings();
  const { ia } = settings;

  // Auto-title toggle is persisted in localStorage (independent of the
  // in-memory AppSettings) so the editor hooks can read it without going
  // through React context — they fire from non-React debounced timers.
  const [autoTitle, setAutoTitle] = useState(true);
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      setAutoTitle(window.localStorage.getItem(AUTO_TITLE_ENABLED_KEY) !== "0");
    } catch {
      /* localStorage indisponible (navigation privée) : on garde le défaut */
    }
  }, []);
  const toggleAutoTitle = (v: boolean) => {
    setAutoTitle(v);
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(AUTO_TITLE_ENABLED_KEY, v ? "1" : "0");
    } catch {
      /* ignore */
    }
  };

  // Auto-tag toggle — same persistence pattern as auto-title.
  const [autoTag, setAutoTag] = useState(true);
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      setAutoTag(window.localStorage.getItem(AUTO_TAG_ENABLED_KEY) !== "0");
    } catch {
      /* localStorage indisponible : on garde le défaut */
    }
  }, []);
  const toggleAutoTag = (v: boolean) => {
    setAutoTag(v);
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(AUTO_TAG_ENABLED_KEY, v ? "1" : "0");
    } catch {
      /* ignore */
    }
  };

  // Marges IA — opt-out : la clé n'existe pas tant que l'utilisateur n'a rien
  // coupé, donc « absent » vaut activé.
  const [aiMargins, setAiMargins] = useState(true);
  const [aiOn, setAiOnState] = useState(isAiOn);
  useEffect(() => {
    setAiMargins(isAiMarginsEnabled());
  }, []);
  const toggleAiMargins = (v: boolean) => {
    setAiMargins(v);
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(AI_MARGINS_ENABLED_KEY, v ? "1" : "0");
    } catch {
      /* ignore */
    }
  };

  // Tri de l'inbox — même convention opt-out que les marges IA.
  const [inboxSort, setInboxSort] = useState(true);
  useEffect(() => {
    setInboxSort(isInboxSortEnabled());
  }, []);
  const toggleInboxSort = (v: boolean) => {
    setInboxSort(v);
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(INBOX_SORT_ENABLED_KEY, v ? "1" : "0");
    } catch {
      /* ignore */
    }
  };

  // Configurable Ollama host — kept in localStorage so non-React code paths
  // (the auto-title hook, future workers) can read it without React context.
  const [host, setHost] = useState<string>(DEFAULT_OLLAMA_HOST);
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(OLLAMA_HOST_KEY);
      if (raw && raw.trim()) setHost(raw.trim());
    } catch {
      /* ignore */
    }
  }, []);
  const persistHost = (v: string) => {
    setHost(v);
    if (typeof window === "undefined") return;
    try {
      const trimmed = v.trim();
      if (trimmed && trimmed !== DEFAULT_OLLAMA_HOST) {
        window.localStorage.setItem(OLLAMA_HOST_KEY, trimmed);
      } else {
        window.localStorage.removeItem(OLLAMA_HOST_KEY);
      }
    } catch {
      /* ignore */
    }
  };

  const updateIa = (patch: Partial<IaSettings>) => {
    updateSettings("ia", { ...ia, ...patch });
  };

  // Le miroir `supernote.ai.autoTitle.model` est supprimé : il n'était réécrit
  // que quand cet onglet était monté, donc une valeur périmée y survivait et
  // faisait annoncer « modèle non installé » ailleurs dans l'app. Tout le monde
  // lit `getAiSettings()` maintenant. Ce nettoyage retire l'ancienne clé.
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.removeItem(AUTO_TITLE_MODEL_KEY);
    } catch {
      /* ignore */
    }
  }, []);

  // ── Live Ollama probe ───────────────────────────────────────────────────
  // We deliberately bypass tRPC here: `system.ollamaStatus` is `notImplemented`
  // in the PWA build, so any call to it rejects and the banner showed
  // "Ollama non détecté" forever. Probing /api/tags directly from the
  // browser is the only reliable path in this build.
  const [probe, setProbe] = useState<OllamaProbeResult | null>(null);
  const [probing, setProbing] = useState(false);
  const probedOnceRef = useRef(false);

  const runProbe = useCallback(async () => {
    setProbing(true);
    try {
      const result = await probeOllama(host);
      setProbe(result);
    } finally {
      setProbing(false);
    }
  }, [host]);

  // Initial probe on mount + whenever the host changes.
  useEffect(() => {
    // Skip the very first effect run if it's the SSR boot — we want it to
    // fire on the client mount, which happens once. `probedOnceRef` exists
    // mainly to prevent React 18 strict-mode double-fire from triggering
    // two flight probes against the user's Ollama.
    if (probedOnceRef.current) {
      void runProbe();
      return;
    }
    probedOnceRef.current = true;
    void runProbe();
  }, [runProbe]);

  const isAvailable = probe?.status === "ok";
  const liveModels = probe?.models?.map((m) => m.name) ?? [];
  const baseModels = liveModels.length > 0 ? liveModels : FALLBACK_MODELS;
  // Un `value` absent des options fait afficher la PREMIÈRE option par le
  // navigateur, sans erreur : l'écran annonçait donc un modèle qui n'était pas
  // celui en vigueur, et le reste de l'app échouait sur « modèle non installé ».
  const modelMissing = liveModels.length > 0 && !liveModels.includes(ia.ollamaModel);
  const modelOptions = (modelMissing ? [ia.ollamaModel, ...baseModels] : baseModels).map(
    (m) => ({
      value: m,
      label: modelMissing && m === ia.ollamaModel ? `${m} — non installé` : m,
    }),
  );

  // Status text — different message per failure mode. Only the "ok" branch
  // is the success case; the others map to actionable hints.
  const origin = probe?.origin ?? (typeof window !== "undefined" ? window.location.origin : "");
  const corsCmd = OLLAMA_ORIGINS_CMD;
  const [copied, setCopied] = useState(false);
  const copyCorsCmd = async () => {
    try {
      await navigator.clipboard.writeText(corsCmd);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1_500);
    } catch {
      /* clipboard may be blocked (insecure context) — silently ignore */
    }
  };

  let banner: { tone: "ok" | "error" | "warn"; text: string };
  if (probing && !probe) {
    banner = { tone: "warn", text: "Verification Ollama..." };
  } else if (isAvailable) {
    banner = {
      tone: "ok",
      text: `Ollama actif — ${liveModels.length} modele${liveModels.length !== 1 ? "s" : ""} disponible${liveModels.length !== 1 ? "s" : ""}`,
    };
  } else if (probe?.status === "cors") {
    banner = {
      tone: "error",
      text: `Ollama refuse l'origine ${origin}. Lance Ollama avec OLLAMA_ORIGINS=* pour autoriser le navigateur.`,
    };
  } else if (probe?.status === "http") {
    banner = {
      tone: "error",
      text: `Ollama a repondu HTTP ${probe.httpStatus ?? "?"} sur ${probe.host}/api/tags.`,
    };
  } else if (probe?.status === "timeout") {
    banner = {
      tone: "error",
      text: `Ollama injoignable (timeout) a ${probe.host}. Verifie que 'ollama serve' tourne.`,
    };
  } else {
    banner = {
      tone: "error",
      text: "Ollama injoignable. Verifie que 'ollama serve' tourne.",
    };
  }

  // ── Diagnostic block ────────────────────────────────────────────────────
  // Surface the EXACT probe result + a "Copier le diagnostic" button so the
  // user can paste a full debug bundle when asking for help. Without this,
  // the user sees only "non détecté" and we (and they) are flying blind.
  const probeUrl = `${probe?.host ?? host}/api/tags`;
  const recommendation = (() => {
    if (!probe) return "";
    switch (probe.status) {
      case "ok":
        return "";
      case "cors":
        // Could be CORS proper OR Chrome Private Network Access. Mention both.
        return "Cause probable: CORS ou Private Network Access (PNA) de Chrome. Si OLLAMA_ORIGINS=* est deja actif, lance Chrome avec --disable-features=PrivateNetworkAccessForWorkers,PrivateNetworkAccessRespectPreflightResults,PrivateNetworkAccessSendPreflights ou bascule chrome://flags/#block-insecure-private-network-requests sur Disabled.";
      case "http":
        return `Ollama a repondu HTTP ${probe.httpStatus}. L'URL /api/tags est peut-etre desactivee ou modifiee.`;
      case "timeout":
        return "Le serveur n'a pas repondu dans les delais. Verifie que 'ollama serve' tourne et qu'aucun firewall ne bloque le port.";
      case "network":
        return "Pas de connectivite reseau detectee, ou aucun service sur ce port.";
    }
  })();
  const [diagCopied, setDiagCopied] = useState(false);
  const copyDiagnostic = async () => {
    const ua = typeof navigator !== "undefined" ? navigator.userAgent : "?";
    const online = typeof navigator !== "undefined" ? navigator.onLine : "?";
    const bundle = [
      "=== Diagnostic Ollama ===",
      `Date: ${new Date().toISOString()}`,
      `Origin: ${origin}`,
      `URL probee: ${probeUrl}`,
      `Statut probe: ${probe?.status ?? "(en cours)"}`,
      probe?.httpStatus !== undefined ? `HTTP: ${probe.httpStatus}` : "",
      probe?.error ? `Erreur: ${probe.error}` : "",
      `navigator.onLine: ${online}`,
      `User-Agent: ${ua}`,
      `Modeles detectes: ${liveModels.length > 0 ? liveModels.join(", ") : "(aucun)"}`,
      `Recommandation: ${recommendation || "(aucune)"}`,
    ]
      .filter(Boolean)
      .join("\n");
    try {
      await navigator.clipboard.writeText(bundle);
      setDiagCopied(true);
      window.setTimeout(() => setDiagCopied(false), 1_500);
    } catch {
      /* clipboard may be blocked in insecure contexts — silently ignore */
    }
  };

  return (
    <div className="space-y-6">
      <SettingSection
        title="IA & Ollama"
        description="Configuration de l'intelligence artificielle locale"
        icon={<Robot size={16} />}
      >
        {/* Ollama status banner */}
        <div
          className="flex items-center gap-2 rounded-lg border px-3 py-2 text-xs"
          style={{
            borderColor:
              banner.tone === "ok"
                ? "var(--success-border, #86efac)"
                : banner.tone === "error"
                ? "var(--danger-border, #fecaca)"
                : "var(--border)",
            backgroundColor:
              banner.tone === "ok"
                ? "var(--success-subtle, #f0fdf4)"
                : banner.tone === "error"
                ? "var(--danger-subtle, #fef2f2)"
                : "var(--surface-2)",
            color:
              banner.tone === "ok"
                ? "var(--success, #16a34a)"
                : banner.tone === "error"
                ? "var(--danger, #dc2626)"
                : "var(--text-muted)",
          }}
        >
          {probing ? (
            <CircleNotch size={13} className="animate-spin shrink-0" />
          ) : isAvailable ? (
            <CheckCircle size={13} weight="fill" className="shrink-0" />
          ) : (
            <XCircle size={13} weight="fill" className="shrink-0" />
          )}
          <span className="flex-1">{banner.text}</span>
          <Button
            variant="ghost"
            size="sm"
            onPress={() => void runProbe()}
            isDisabled={probing}
            className="ml-auto flex shrink-0 items-center gap-1 rounded border px-2 py-0.5"
            style={{ borderColor: "var(--border)", color: "var(--text-secondary)", backgroundColor: "var(--surface-1)" }}
          >
            {probing && <CircleNotch size={11} className="animate-spin" />}
            Tester la connexion
          </Button>
        </div>

        {/* CORS guidance — only shown when the probe says CORS is the problem */}
        {probe?.status === "cors" && (
          <div
            className="rounded-lg border px-3 py-2 text-xs space-y-2"
            style={{
              borderColor: "var(--border)",
              backgroundColor: "var(--surface-2)",
              color: "var(--text-secondary)",
            }}
          >
            <p>
              Ollama tourne mais bloque les requetes du navigateur. Relance le avec :
            </p>
            <div
              className="flex items-center gap-2 rounded border px-2 py-1 font-mono"
              style={{
                borderColor: "var(--border)",
                backgroundColor: "var(--surface-1)",
                color: "var(--text-primary)",
              }}
            >
              <code className="flex-1 truncate">{corsCmd}</code>
              <Button
                variant="ghost"
                size="sm"
                onPress={() => void copyCorsCmd()}
                className="flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5"
                style={{ color: "var(--text-secondary)" }}
                aria-label="Copier la commande"
              >
                {copied ? <Check size={11} /> : <Copy size={11} />}
                {copied ? "Copie" : "Copier"}
              </Button>
            </div>
            <p className="text-[11px] opacity-80">
              Si OLLAMA_ORIGINS=* est deja actif et que ca ne fonctionne toujours pas,
              Chrome bloque peut-etre la requete via Private Network Access (PNA).
              Voir le diagnostic ci-dessous.
            </p>
          </div>
        )}

        {/* Diagnostic block — always shown so the user can copy a debug bundle */}
        {probe && (
          <div
            className="rounded-lg border px-3 py-2 text-xs space-y-2"
            style={{
              borderColor: "var(--border)",
              backgroundColor: "var(--surface-2)",
              color: "var(--text-secondary)",
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <strong style={{ color: "var(--text-primary)" }}>Diagnostic</strong>
              <Button
                variant="ghost"
                size="sm"
                onPress={() => void copyDiagnostic()}
                className="flex shrink-0 items-center gap-1 rounded border px-2 py-0.5"
                style={{
                  borderColor: "var(--border)",
                  color: "var(--text-secondary)",
                  backgroundColor: "var(--surface-1)",
                }}
                aria-label="Copier le diagnostic"
              >
                {diagCopied ? <Check size={11} /> : <Copy size={11} />}
                {diagCopied ? "Copie" : "Copier le diagnostic"}
              </Button>
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono">
              <dt className="opacity-70">URL</dt>
              <dd className="break-all" style={{ color: "var(--text-primary)" }}>
                {probeUrl}
              </dd>
              <dt className="opacity-70">Origine</dt>
              <dd style={{ color: "var(--text-primary)" }}>{origin}</dd>
              <dt className="opacity-70">Statut</dt>
              <dd style={{ color: "var(--text-primary)" }}>
                {probe.status}
                {probe.httpStatus !== undefined ? ` (HTTP ${probe.httpStatus})` : ""}
              </dd>
              {probe.error && (
                <>
                  <dt className="opacity-70">Erreur</dt>
                  <dd className="break-all" style={{ color: "var(--text-primary)" }}>
                    {probe.error}
                  </dd>
                </>
              )}
              <dt className="opacity-70">Modeles</dt>
              <dd style={{ color: "var(--text-primary)" }}>
                {liveModels.length > 0 ? liveModels.join(", ") : "(aucun)"}
              </dd>
            </dl>
            {recommendation && (
              <p
                className="rounded border px-2 py-1 text-[11px]"
                style={{
                  borderColor: "var(--border)",
                  backgroundColor: "var(--surface-1)",
                  color: "var(--text-primary)",
                }}
              >
                {recommendation}
              </p>
            )}
          </div>
        )}

        <SettingRow label="Activer l'IA" description="Coupé : Supernote n'appelle jamais Ollama. Allumé : les modules ci-dessous peuvent charger le modèle en mémoire.">
          <ToggleSwitch
            checked={aiOn}
            onChange={(v) => {
              setAiOn(v);
              setAiOnState(v);
            }}
          />
        </SettingRow>

        <SettingRow
          label="Hote Ollama"
          description={`Defaut: ${DEFAULT_OLLAMA_HOST}`}
        >
          <Input
            type="text"
            value={host}
            onChange={(e) => setHost(e.target.value)}
            onBlur={(e) => persistHost(e.target.value || DEFAULT_OLLAMA_HOST)}
            placeholder={DEFAULT_OLLAMA_HOST}
            wrapperClassName="w-56"
          />
        </SettingRow>

        <SettingRow label="Modele Ollama">
          <NativeSelect
            value={ia.ollamaModel}
            onChange={(v) => updateIa({ ollamaModel: v })}
            options={modelOptions}
          />
        </SettingRow>

        <SettingRow
          label="Seuil de confiance"
          description={`${Math.round(ia.confidenceThreshold * 100)}%`}
        >
          <RangeSlider
            min={0.1}
            max={1}
            step={0.05}
            value={ia.confidenceThreshold}
            onChange={(v) => updateIa({ confidenceThreshold: v })}
          />
        </SettingRow>
      </SettingSection>

      <RagIndexSection host={host} model={ia.ollamaModel} />

      <SettingSection
        title="Fonctionnalites IA"
        description="Activez ou desactivez chaque module"
      >
        {AI_FEATURES.map(({ key, label, description }) => (
          <SettingRow key={key} label={label} description={description}>
            <ToggleSwitch
              checked={ia[key] as boolean}
              onChange={(v) => updateIa({ [key]: v })}
            />
          </SettingRow>
        ))}
        <SettingRow
          label="Generer automatiquement les titres de notes"
          description="Quand le titre est vide ou par defaut, Ollama propose un titre apres 2s d'inactivite"
        >
          <ToggleSwitch checked={autoTitle} onChange={toggleAutoTitle} />
        </SettingRow>
        <SettingRow
          label="Suggérer automatiquement des tags"
          description="Quand la note n'a aucun tag, Ollama propose 3 à 5 tags après 5s d'inactivité"
        >
          <ToggleSwitch checked={autoTag} onChange={toggleAutoTag} />
        </SettingRow>
        <SettingRow
          label="Marges IA"
          description="Commenter chaque bloc pendant l'écriture (reformulation, mise en forme, incohérences). Une note peut forcer l'inverse via son bouton ✦."
        >
          <ToggleSwitch checked={aiMargins} onChange={toggleAiMargins} />
        </SettingRow>
        <SettingRow
          label="Ranger l'inbox automatiquement"
          description="Quand vous ne tapez plus, Ollama classe les notes de l'inbox dans vos dossiers existants — jamais pendant la frappe, et chaque passe est annulable."
        >
          <ToggleSwitch checked={inboxSort} onChange={toggleInboxSort} />
        </SettingRow>
      </SettingSection>
    </div>
  );
}

// ── RAG Index Section ──────────────────────────────────────────────────────

interface RagIndexSectionProps {
  host: string;
  model: string;
}

function RagIndexSection({ host, model }: RagIndexSectionProps) {
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const handleIndex = async () => {
    setRunning(true);
    setResult(null);
    setProgress(null);
    try {
      const res = await runIndex({
        host,
        onProgress: (done, total) => setProgress({ done, total }),
      });
      const base = `Indexation terminée — ${res.indexed} indexées, ${res.skipped} ignorées, ${res.failed} échecs.`;
      setResult(res.failed > 0 && res.firstError ? `${base}\nCause : ${res.firstError}` : base);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setResult(`Erreur : ${msg}`);
    } finally {
      setRunning(false);
    }
  };

  const pct = progress ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <SettingSection
      title="Index RAG"
      description="Indexez vos notes pour la recherche sémantique"
      icon={<Database size={16} />}
    >
      <SettingRow
        label="Indexer le vault"
        description="Embed chaque note via Ollama (nomic-embed-text). Durée : ~0.5 s/note."
      >
        <Button variant="primary"
          size="sm"
          onPress={() => void handleIndex()}
          isDisabled={running}
          className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium"
        >
          {running && <CircleNotch size={13} className="animate-spin" />}
          {running ? "Indexation…" : "Indexer le vault"}
        </Button>
      </SettingRow>

      {running && progress && (
        <div className="space-y-1 px-1">
          <ProgressBar
            value={pct}
            minValue={0}
            maxValue={100}
            aria-label="Progression indexation"
          >
            <ProgressBar.Track>
              <ProgressBar.Fill />
            </ProgressBar.Track>
          </ProgressBar>
          <p className="text-xs" style={{ color: "var(--text-muted)" }}>
            {progress.done} / {progress.total} notes ({pct}%)
          </p>
        </div>
      )}

      {result && (
        <p className="whitespace-pre-line px-1 text-xs" style={{ color: "var(--text-secondary)" }}>
          {result}
        </p>
      )}
    </SettingSection>
  );
}
