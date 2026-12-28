"use client";

import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Alarm, ArrowSquareOut } from "@phosphor-icons/react";
import { formatDateFull } from "@/lib/dateFormat";
import { EPIC_VISIBILITY, followEpic, patchEpic, type EpicDetail, type EpicItem, type Person } from "@/lib/numerisk/api";
import { patchEpicCache } from "@/lib/numerisk/queries";
import { useNumerisk } from "@/lib/numerisk/session";
import { SIGNALS, factsOf } from "@/lib/numerisk/tableau";
import { errorText } from "./bits";
import { Choose, FollowSection } from "./fields";
import { Initials, PoleTags, PriorityTag, SignalIcon, UrgencyTag } from "./epicCells";

const RED = "var(--color-danger)";
const day = (iso: string) => formatDateFull(iso, "DD/MM/YYYY");
/** Un groupe resté vide disparaît, et le suivant ne garde pas de filet en tête. */
const GROUP = "flex flex-col gap-4 border-t pt-4 first:border-t-0 first:pt-0 empty:hidden [:empty+&]:border-t-0 [:empty+&]:pt-0";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>{label}</dt>
      <dd className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">{children}</dd>
    </div>
  );
}

const Persons = ({ names }: { names: readonly string[] }) => (
  <ul className="flex flex-col gap-1.5">
    {names.map((n) => (
      <li key={n} className="flex items-center gap-2"><Initials name={n} />{n}</li>
    ))}
  </ul>
);

/** Les faits de l'epic, à droite de ses tickets. */
export function EpicFacts({ epic, item, people, me, today }: { epic: EpicDetail; item: EpicItem; people: readonly Person[]; me: Person | null; today: string }) {
  const client = useQueryClient();
  const { status } = useNumerisk();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ at: "visibilite" | "suivi"; text: string } | null>(null);
  const write = async (at: "visibilite" | "suivi", fn: () => Promise<unknown>, patch: Partial<EpicItem> = {}) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError({ at, text: errorText(err) });
      patch = {};
    }
    await patchEpicCache(client, epic.key, patch);
    setBusy(false);
  };
  const { signals } = factsOf(item, today);
  const late = signals.includes("FIN_DEPASSEE");
  const shown = SIGNALS.filter((s) => s.id !== "FIN_DEPASSEE" && signals.includes(s.id));
  const end = item.targetEnd && (late ? <span className="inline-flex items-center gap-1 font-semibold" style={{ color: RED }}><Alarm size={14} aria-hidden />{day(item.targetEnd)} en retard</span> : day(item.targetEnd));
  const levels = [item.urgency && "Urgence", item.priority && "Priorité"].filter(Boolean);
  const isDisabled = busy || status !== "connected";
  const border = { borderColor: "var(--border)" };
  return (
    <aside aria-label="Fiche de l'epic" className="flex shrink-0 flex-col gap-4 border-t px-4 py-5 md:px-6 lg:w-72 lg:border-l lg:border-t-0 lg:px-5" style={{ ...border, background: "var(--surface-0)" }}>
      <dl className={GROUP} style={border}>
        {shown.length > 0 && (
          <Fact label="Signaux">
            {shown.map((s) => (
              <span key={s.id} className="inline-flex items-center gap-1" style={{ color: s.id === "TICKET_EN_RETARD" || s.id === "BLOQUE_RETARD" ? RED : undefined }}><SignalIcon signal={s.id} />{s.label}</span>
            ))}
          </Fact>
        )}
        {levels.length > 0 && (
          <Fact label={levels.join(" · ")}>
            {item.urgency && <UrgencyTag urgency={item.urgency} />}
            {item.priority && <PriorityTag priority={item.priority} />}
          </Fact>
        )}
        {(item.startDate || end) && (
          <Fact label="Période">
            <span className="inline-flex flex-wrap items-center gap-1 tabular-nums">
              {item.startDate && end ? <>{day(item.startDate)} → {end}</> : item.startDate ? `Depuis le ${day(item.startDate)}` : <>Jusqu'au {end}</>}
            </span>
          </Fact>
        )}
      </dl>
      <dl className={GROUP} style={border}>
        {item.owners.length > 0 && <Fact label="Porteurs"><Persons names={item.owners} /></Fact>}
        {epic.contributors.length > 0 && <Fact label="Contributeurs"><Persons names={epic.contributors.map((p) => p.name)} /></Fact>}
        {epic.pole && (
          <Fact label="Pôles">
            {epic.pole}
            <PoleTags codes={(item.associated ?? []).map((p) => p.code)} prefix="+" />
          </Fact>
        )}
      </dl>
      <dl className={GROUP} style={border}>
        {item.driveUrl && (
          <Fact label="Drive">
            <a href={item.driveUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-8 items-center gap-1 font-medium hover:underline md:min-h-0" style={{ color: "var(--projets-lien)" }}>
              Ouvrir le dossier
              <ArrowSquareOut size={14} aria-hidden />
            </a>
          </Fact>
        )}
        {epic.objective.trim() && <Fact label="Objectif"><p className="whitespace-pre-line leading-relaxed" style={{ color: "var(--text-secondary)" }}>{epic.objective}</p></Fact>}
      </dl>
      {item.visibility && (
        <div className="flex flex-col gap-1.5 border-t pt-4" style={border}>
          <div className="flex items-center justify-between gap-3">
            <span aria-hidden className="text-xs font-semibold" style={{ color: "var(--text-secondary)" }}>Visibilité</span>
            <div className="w-40">
              <Choose
                label="Visibilité"
                options={EPIC_VISIBILITY.map((v) => ({ id: v.key, label: v.key === "POLE" ? `Pôle ${epic.pole}` : v.label }))}
                value={item.visibility}
                isDisabled={isDisabled}
                onChange={(visibility) => void write("visibilite", () => patchEpic(epic.id, "visibility", visibility), { visibility })}
              />
            </div>
          </div>
          {error?.at === "visibilite" && <p role="alert" className="text-xs" style={{ color: RED }}>{error.text}</p>}
        </div>
      )}
      <FollowSection
        followers={epic.followers}
        people={people}
        me={me}
        isDisabled={isDisabled}
        error={error?.at === "suivi" ? error.text : ""}
        onFollow={(person, on) => void write("suivi", () => followEpic(epic.id, person.id, on))}
      />
    </aside>
  );
}
