import type { TicketLink } from "@/lib/numerisk/links";
import { StateIcon } from "./bits";

/** Tickets liés, sur la ligne d'un mail : le premier non terminé, et combien d'autres. */
export function RowTickets({ links: all }: { links: readonly TicketLink[] }) {
  // Une ligne peut réunir plusieurs fils liés au même ticket.
  const links = all.filter((l, i) => all.findIndex((x) => x.key === l.key) === i);
  const first = links.find((l) => l.category !== "TERMINE") ?? links[0];
  if (!first) return null;
  return (
    <span
      className="inline-flex h-4 shrink-0 items-center gap-1 rounded-[4px] px-1 font-mono text-[10.5px] font-medium leading-4 tabular-nums"
      style={{ background: "var(--surface-2)", color: "var(--text-secondary)" }}
      title={links.map((l) => `${l.key} · ${l.title}${l.column ? ` (${l.column})` : ""}`).join("\n")}
    >
      <StateIcon category={first.category} size={10} />
      {first.key}
      {links.length > 1 && <span style={{ color: "var(--text-muted)" }}>+{links.length - 1}</span>}
    </span>
  );
}
