"use client";

import { useQueryClient } from "@tanstack/react-query";
import { ArrowCounterClockwise, X } from "@phosphor-icons/react";
import { Button, Kbd } from "@supernote/ui";
import { MOD_KEY } from "@/components/shell";
import { FIELD_LABEL, cellId, dismissError, undoEdit, useEpicEdits, valueLabel } from "@/lib/numerisk/epicEdits";

const FINISHED = "TERMINE";

/** Dernière modification du tableau : ce qui a été écrit ou refusé, et de quoi l'annuler. */
export function EditNote({ canEdit, keys = false, errors = true }: { canEdit: boolean; keys?: boolean; errors?: boolean }) {
  const client = useQueryClient();
  const { cells, history, last: latest } = useEpicEdits();
  const last = latest?.error && !errors ? null : latest;
  const undo = history.at(-1);
  const saving = undo && cells.get(cellId(undo.epicKey, undo.field))?.state === "saving";
  if (!last && !undo) return null;
  const mailed = last?.change.field === "status" && last.change.to === FINISHED && !last.undone;
  const where = last && `${last.change.epicKey} · ${FIELD_LABEL[last.change.field]}`;
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2 max-md:flex-col max-md:items-start max-md:gap-1">
      {last?.error ? (
        <span role="alert" className="flex min-w-0 items-center gap-1" style={{ color: "var(--color-danger)" }}>
          <span className="min-w-0 md:truncate" title={last.error}>{where} : {last.error}</span>
          <Button variant="ghost" size="icon" aria-label="Fermer ce message" className="h-10 min-h-10 w-10 min-w-10 shrink-0 md:h-6 md:min-h-6 md:w-6 md:min-w-6" onPress={() => dismissError(last.change.epicKey, last.change.field)}>
            <X size={12} aria-hidden />
          </Button>
        </span>
      ) : last ? (
        <span role="status" className="min-w-0 md:truncate">
          {where} : « {valueLabel(last.change.field, last.change.to)} » {last.undone ? "rétabli" : "enregistré"}
          {mailed && ". Le mail est parti : Annuler ne le rattrape pas."}
        </span>
      ) : null}
      {undo && canEdit && (
        <Button
          variant="secondary"
          isDisabled={saving}
          aria-label={`Annuler : ${undo.epicKey}, ${FIELD_LABEL[undo.field]}, remettre « ${valueLabel(undo.field, undo.from)} »`}
          className="h-10 min-h-10 shrink-0 gap-1.5 px-2.5 text-[12.5px] md:h-6 md:min-h-6 md:px-2 md:text-[12px]"
          onPress={() => void undoEdit(client)}
        >
          <ArrowCounterClockwise size={13} aria-hidden style={{ width: 13, height: 13 }} />
          {last?.change === undo ? "Annuler" : `Annuler ${undo.epicKey} · ${FIELD_LABEL[undo.field]}`}
          {undo.field === "status" && undo.from === FINISHED && " (peut renvoyer un mail)"}
          {keys && <Kbd>{MOD_KEY} Z</Kbd>}
        </Button>
      )}
    </span>
  );
}
