import { useState } from "react";
import { Button, Tooltip } from "@supernote/ui";
import { ArrowArcLeft, CaretRight } from "@phosphor-icons/react";
import { TodoRow, type TodoRowData } from "./TodoRow";

/** Tâches laissées mourir au feu de camp : à part, repliées, mais jamais cachées (l'en-tête reste, même à 0). */
export function TodoCendres<R extends TodoRowData>({
  rows,
  onRekindle,
  onToggle,
  onEdit,
}: {
  rows: readonly R[];
  onRekindle: (row: R) => void;
  onToggle: (row: R) => void;
  onEdit: (row: R) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <section className="mt-6" aria-label="Cendres">
      <Button
        variant="ghost"
        onPress={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="sn-eyebrow h-8 min-w-0 justify-start gap-1.5 px-1"
      >
        <CaretRight size={11} className="sn-motion-glide" style={{ transform: open ? "rotate(90deg)" : undefined }} aria-hidden />
        <span>Cendres</span>
        <span className="font-normal tabular-nums" style={{ color: "var(--text-muted)" }}>
          · {rows.length}
        </span>
      </Button>
      {open && rows.length > 0 && (
        <ul className="mt-1 flex flex-col gap-1">
          {rows.map((row) => (
            <li key={row.id} className="flex items-start gap-1" data-cool="ashed">
              <div className="min-w-0 flex-1">
                <TodoRow as="div" row={row} onToggle={() => onToggle(row)} onEdit={() => onEdit(row)} />
              </div>
              <Tooltip content="Rallumer">
                <Button
                  isIconOnly
                  variant="ghost"
                  size="sm"
                  aria-label="Rallumer la tâche"
                  onPress={() => onRekindle(row)}
                  className="sn-hit mt-0.5 shrink-0"
                >
                  {/* Pas de flamme : dans les cendres, rien ne doit avoir l'air allumé ; la flamme dit « laisser mourir ». */}
                  <ArrowArcLeft size={15} style={{ color: "var(--text-muted)" }} />
                </Button>
              </Tooltip>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
