import { ArrowElbowDownRight } from "@phosphor-icons/react";
import type { Person } from "@/lib/numerisk/api";
import type { ChildLine } from "@/lib/numerisk/tableau";
import { CATEGORY_NAMES, CategoryMark, Initials } from "./epicCells";

/** « ↳ clé titre statut x / y avatar », sous l'epic. */
export function ChildLineText({ line, people }: { line: ChildLine; people: readonly Person[] }) {
  const assignee = people.find((p) => p.id === line.assigneeId);
  return (
    <>
      <ArrowElbowDownRight size={12} aria-hidden className="shrink-0" style={{ color: "var(--text-secondary)" }} />
      <span className="shrink-0 text-xs font-medium tabular-nums" style={{ color: "var(--text-secondary)" }}>{line.key}</span>
      <span className={`min-w-0 truncate group-hover:underline max-md:whitespace-normal ${line.story ? "font-medium" : ""}`} title={line.title}>{line.title}</span>
      {line.category && (
        <span className="flex shrink-0 items-center gap-1 text-xs" style={{ color: "var(--text-secondary)" }}>
          <CategoryMark category={line.category} />
          {CATEGORY_NAMES[line.category]}
        </span>
      )}
      {line.progress && <span className="shrink-0 text-xs tabular-nums" style={{ color: "var(--text-secondary)" }}>{line.progress.done} / {line.progress.total}</span>}
      {assignee && <span title={assignee.name} className="shrink-0"><Initials name={assignee.name} /><span className="sr-only">{assignee.name}</span></span>}
    </>
  );
}
