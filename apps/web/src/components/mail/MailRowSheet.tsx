"use client";

/**
 * MailRowSheet — feuille d'actions d'un email sur mobile (appui long).
 *
 * Équivalent tactile du menu contextuel (clic droit) du desktop : sans elle,
 * tout ce qui n'est pas « ouvrir » exigeait d'entrer dans le fil. Les cibles
 * font 44 px de haut (pouce), et les actions destructives sont isolées en bas.
 */

import { Button } from "@supernote/ui";
import { MobileSheet } from "@/components/shell";
import {
  CheckCircle,
  Clock,
  ListChecks,
  Trash,
  Envelope,
  EnvelopeOpen,
  Star,
  ArrowSquareOut,
  SpeakerSlash,
  UsersThree,
  ArrowBendUpLeft,
  Tag,
  CheckSquare,
  WarningOctagon,
  Tray,
  Kanban,
} from "@phosphor-icons/react";
import { useSettings } from "@/components/settings/SettingsContext";
import { openTicketPanel } from "@/lib/numerisk/panel";
import { useNumerisk } from "@/lib/numerisk/session";
import { isUnsureTally, subjectTally } from "@/lib/mail-tour";
import { isDiscarded, type TriageAction } from "@/lib/mail-triage";
import type { ThreadListItem } from "@/lib/gmail";

export interface MailRowSheetProps {
  item: ThreadListItem | null;
  onClose: () => void;
  onOpen: (threadId: string) => void;
  onTriage: (threadId: string, action: TriageAction) => void;
  canTriage: (action: TriageAction | "todo", labelIds: readonly string[]) => boolean;
  onTodo: (threadId: string) => void;
  onRemind: (threadId: string) => void;
  onSnoozeMenu: (threadId: string, subject: string) => void;
  onToggleStar: (threadId: string, labelIds: string[]) => void;
  onMarkRead: (item: ThreadListItem, read: boolean) => void;
  onMute: (threadId: string) => void;
  onLabel: (threadId: string) => void;
  /** Coche ce fil : la liste passe en sélection, un toucher coche les suivants. */
  onSelect: (threadId: string) => void;
  /** Fil en Spam ou en Corbeille : retour dans la boîte de réception. */
  onRestore: (item: ThreadListItem) => void;
  /** Sujets ouverts (fils réunis) : le fil peut en rejoindre un. */
  subjects: { id: string; title: string }[];
  onNewSubject: (threadId: string) => void;
  onAddToSubject: (threadId: string, labelId: string) => void;
}

/** Ligne d'action de la feuille (cible tactile 44 px). */
function SheetAction({
  icon,
  label,
  onPress,
  danger = false,
}: {
  icon: React.ReactNode;
  label: string;
  onPress: () => void;
  danger?: boolean;
}) {
  return (
    <Button
      variant="ghost"
      className="h-11 w-full justify-start gap-3 px-3 text-sm"
      style={danger ? { color: "var(--danger)" } : undefined}
      onPress={onPress}
    >
      {icon}
      {label}
    </Button>
  );
}

export function MailRowSheet({
  item,
  onClose,
  onOpen,
  onTriage,
  canTriage,
  onTodo,
  onRemind,
  onSnoozeMenu,
  onToggleStar,
  onMarkRead,
  onMute,
  onLabel,
  onSelect,
  onRestore,
  subjects,
  onNewSubject,
  onAddToSubject,
}: MailRowSheetProps) {
  const numerisk = useNumerisk().enabled;
  const { connectedEmail } = useSettings().settings.gmail;
  const unread = item?.labelIds.includes("UNREAD") ?? false;
  const starred = item?.labelIds.includes("STARRED") ?? false;

  const inSpam = item !== null && isDiscarded(item.labelIds, "SPAM");
  const inTrash = item !== null && isDiscarded(item.labelIds, "TRASH");

  const silent = item ? subjectTally(item.id) : null;

  const can = (action: TriageAction | "todo") => item !== null && canTriage(action, item.labelIds);
  const run = (fn: () => void) => () => {
    fn();
    onClose();
  };

  return (
    <MobileSheet
      isOpen={item !== null}
      onClose={onClose}
      title={item?.subject || "Email"}
      size="md"
    >
      {item && (
        <div className="flex flex-col gap-0.5 px-2 pb-4">
          <p className="px-3 pb-2 text-xs" style={{ color: "var(--text-muted)" }}>
            {item.from.name || item.from.email}
          </p>
          <SheetAction
            icon={<ArrowSquareOut size={18} />}
            label="Ouvrir"
            onPress={run(() => onOpen(item.id))}
          />
          {can("archive") && (
            <SheetAction
              icon={<CheckCircle size={18} weight="bold" />}
              label="Fait"
              onPress={run(() => onTriage(item.id, "archive"))}
            />
          )}
          <SheetAction
            icon={<Tag size={18} />}
            label="Label"
            onPress={run(() => onLabel(item.id))}
          />
          {numerisk && connectedEmail && (
            <SheetAction
              icon={<Kanban size={18} />}
              label="Ticket Numérisk"
              onPress={run(() => openTicketPanel({ thread: { accountId: connectedEmail, threadId: item.id, subject: item.subject } }))}
            />
          )}
          <SheetAction
            icon={<CheckSquare size={18} />}
            label="Sélectionner plusieurs"
            onPress={run(() => onSelect(item.id))}
          />
          {(inSpam || inTrash) && (
            <SheetAction
              icon={<Tray size={18} />}
              label={inSpam ? "Ce n'est pas un spam" : "Sortir de la corbeille"}
              onPress={run(() => onRestore(item))}
            />
          )}
          {silent && !isUnsureTally(silent) && (
            <SheetAction
              icon={<ArrowBendUpLeft size={18} />}
              label={`Relancer ${silent}`}
              onPress={run(() => onRemind(item.id))}
            />
          )}
          {can("todo") && (
            <SheetAction
              icon={<ListChecks size={18} />}
              label="En tâche, puis ranger"
              onPress={run(() => onTodo(item.id))}
            />
          )}
          {subjects
            .filter((sub) => !item.labelIds.includes(sub.id))
            .slice(0, 3)
            .map((sub) => (
              <SheetAction
                key={sub.id}
                icon={<UsersThree size={18} />}
                label={`Ajouter au sujet « ${sub.title} »`}
                onPress={run(() => onAddToSubject(item.id, sub.id))}
              />
            ))}
          {!subjects.some((sub) => item.labelIds.includes(sub.id)) && (
            <SheetAction
              icon={<UsersThree size={18} />}
              label="Suivre comme sujet"
              onPress={run(() => onNewSubject(item.id))}
            />
          )}
          {can("snooze") && (
            <SheetAction
              icon={<Clock size={18} />}
              label="Reporter à…"
              onPress={run(() => onSnoozeMenu(item.id, item.subject))}
            />
          )}
          <SheetAction
            icon={unread ? <EnvelopeOpen size={18} /> : <Envelope size={18} />}
            label={unread ? "Marquer comme lu" : "Marquer comme non lu"}
            onPress={run(() => onMarkRead(item, unread))}
          />
          <SheetAction
            icon={<Star size={18} weight={starred ? "fill" : "regular"} />}
            label={starred ? "Retirer l'étoile" : "Mettre une étoile"}
            onPress={run(() => onToggleStar(item.id, item.labelIds))}
          />
          {can("archive") && (
            <SheetAction
              icon={<SpeakerSlash size={18} />}
              label="Ignorer ce fil"
              onPress={run(() => onMute(item.id))}
            />
          )}
          {can("delete") && <div className="my-1 h-px" style={{ background: "var(--border-subtle)" }} />}
          {can("spam") && (
            <SheetAction
              icon={<WarningOctagon size={18} />}
              label="Signaler comme spam"
              danger
              onPress={run(() => onTriage(item.id, "spam"))}
            />
          )}
          {can("delete") && (
            <SheetAction
              icon={<Trash size={18} />}
              label="Supprimer"
              danger
              onPress={run(() => onTriage(item.id, "delete"))}
            />
          )}
        </div>
      )}
    </MobileSheet>
  );
}
