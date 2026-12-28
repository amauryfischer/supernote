"use client";

import type { ReactNode, Ref } from "react";
import { Button, Tooltip } from "@supernote/ui";
import { CheckCircle, Clock, EnvelopeOpen, ListChecks, Star, Tag, Trash, UsersThree, WarningCircle, X } from "@phosphor-icons/react";
import { shortcutKey } from "@/lib/mail-shortcuts";
import type { TriageAction } from "@/lib/mail-triage";

/** Actions sur les fils cochés : au-dessus de la liste sur ordinateur, à la place de la navigation du bas sur téléphone. */
export function MailBulkBar({
  count,
  allStarred,
  failure,
  busy,
  mobile,
  narrow = false,
  can,
  labelRef,
  onClear,
  onLabel,
  onStar,
  onSnooze,
  onRead,
  onGather,
  onTask,
  onArchive,
  onDelete,
}: {
  count: number;
  allStarred: boolean;
  /** Dernier geste passé en partie seulement : les fils encore cochés sont ceux à reprendre. */
  failure: string | null;
  busy: boolean;
  mobile: boolean;
  /** Colonne étroite : le nombre seul, pour tenir en une rangée. */
  narrow?: boolean;
  /** Geste valable pour TOUS les fils cochés ; sinon son bouton n'est pas proposé. */
  can: (action: TriageAction | "todo") => boolean;
  labelRef: Ref<HTMLButtonElement>;
  onClear: () => void;
  onLabel: () => void;
  onStar: () => void;
  onSnooze: () => void;
  onRead: () => void;
  onGather: () => void;
  onTask: () => void;
  onArchive: () => void;
  onDelete: () => void;
}) {
  const size = mobile ? 20 : 16;
  const action = (label: string, icon: ReactNode, onPress: () => void, key?: string, ref?: Ref<HTMLButtonElement>) => (
    <Tooltip content={key ? `${label} (${key})` : label}>
      <Button
        ref={ref}
        size="icon"
        variant="ghost"
        aria-label={label}
        isDisabled={busy}
        onPress={onPress}
        className={mobile ? "h-11 min-h-11 w-11 min-w-11" : undefined}
      >
        {icon}
      </Button>
    </Tooltip>
  );
  const star = allStarred ? "Retirer l'étoile" : "Mettre une étoile";

  return (
    <div
      role="toolbar"
      aria-label="Actions sur la sélection"
      className={mobile ? "px-1 py-1" : `sn-overlay-in py-2 ${narrow ? "px-2" : "px-3"}`}
      style={mobile ? undefined : { borderBottom: "1px solid var(--border-subtle)", background: "var(--accent-subtle)" }}
    >
      {failure && (
        <p role="alert" className="flex items-center gap-1.5 px-2 pb-1 text-xs" style={{ color: "var(--danger)" }}>
          <WarningCircle size={14} weight="bold" aria-hidden className="shrink-0" />
          {failure}
        </p>
      )}
      <div className={`flex items-center ${mobile ? "justify-between" : narrow ? "" : "flex-wrap gap-1"}`}>
        {action("Tout désélectionner", <X size={size} />, onClear)}
        <span
          className={`text-sm font-medium tabular-nums ${mobile ? "min-w-6 text-center" : "mr-auto whitespace-nowrap"}`}
          style={{ color: "var(--accent)" }}
          aria-label={`${count} sélectionné${count > 1 ? "s" : ""}`}
        >
          {mobile || narrow ? count : `${count} sélectionné${count > 1 ? "s" : ""}`}
        </span>
        {action("Label", <Tag size={size} />, onLabel, shortcutKey("label"), labelRef)}
        {action(star, <Star size={size} weight={allStarred ? "fill" : "regular"} />, onStar, shortcutKey("star"))}
        {can("snooze") && action("Reporter", <Clock size={size} />, onSnooze, shortcutKey("snoozeMenu"))}
        {!mobile && action("Marquer lu", <EnvelopeOpen size={size} />, onRead)}
        {!mobile && count > 1 && action("Réunir en un sujet : qui a répondu, qui manque", <UsersThree size={size} />, onGather)}
        {!mobile && can("todo") && action("En tâches, puis ranger", <ListChecks size={size} />, onTask)}
        {can("archive") && action("Fait", <CheckCircle size={size} weight="bold" />, onArchive, shortcutKey("archive"))}
        {can("delete") && action("Supprimer", <Trash size={size} />, onDelete, shortcutKey("delete"))}
      </div>
    </div>
  );
}
