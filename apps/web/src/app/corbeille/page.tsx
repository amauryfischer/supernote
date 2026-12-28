"use client";

/**
 * /corbeille : tout ce qui a été supprimé dans ce coffre depuis moins de
 * 30 jours (notes, contacts, tâches, fichiers…), regroupé par dossier d'origine.
 */

import { useMemo, useState } from "react";
import { ArrowUUpLeft, CheckSquare, File, FileText, Folder, Trash, User } from "@phosphor-icons/react";
import type { TrashItem } from "@supernote/ipc";
import { Button, EmptyState, Skeleton, Tooltip, useToast } from "@supernote/ui";
import { AppShell, useMobileHeaderActions, useMobileTitle } from "@/components/shell";
import { useWorkerReady } from "@/components/notes/hooks";
import { useEraseFromTrash, useRestoreFromTrash } from "@/components/trash/useTrash";
import { useConfirm } from "@/hooks/usePrompt";
import { useIsMobile } from "@/hooks/useIsMobile";
import { FeedbackIcon, useActionFeedback } from "@/lib/action-feedback";
import { ATTACHMENTS_DIR } from "@/lib/attachments-path";
import { formatAgo, useDateFormat } from "@/lib/dateFormat";
import { hasWorkerBackend, trpc } from "@/lib/trpc/client";

const DAY_MS = 24 * 60 * 60 * 1000;

const TYPE_LABELS: Record<string, string> = { personne: "Contact", todo: "Tâche" };
const TYPE_ICONS: Record<string, typeof FileText> = { personne: User, todo: CheckSquare };

const isFile = (item: TrashItem) => !/\.(md|markdown)$/i.test(item.filePath);

/** Dossier d'origine ; une image collée appartient au dossier de sa note. */
function folderOf(filePath: string): string {
  const segments = filePath.split("/").slice(0, -1);
  if (segments.at(-1) === ATTACHMENTS_DIR) segments.pop();
  return segments.join("/") || "Racine du coffre";
}

const count = (n: number) => `${n} élément${n > 1 ? "s" : ""}`;

export default function TrashPage() {
  const isMobile = useIsMobile();
  const confirm = useConfirm();
  const { toast } = useToast();
  const workerReady = useWorkerReady();
  const hasBackend = hasWorkerBackend();
  const query = trpc.trash.list.useQuery(undefined, { enabled: hasBackend && workerReady, staleTime: 0 });
  const erase = useEraseFromTrash();
  const [erasing, setErasing] = useState<string | null>(null);
  const restore = useRestoreFromTrash();
  const items = useMemo(() => query.data?.items ?? [], [query.data]);

  const groups = useMemo(() => {
    const byFolder = new Map<string, TrashItem[]>();
    for (const item of items) {
      const folder = folderOf(item.filePath);
      const group = byFolder.get(folder);
      if (group) group.push(item);
      else byFolder.set(folder, [item]);
    }
    return [...byFolder];
  }, [items]);

  const deleteForever = async (ids: string[], title: string) => {
    const ok = await confirm({
      title,
      description: "Rien ne pourra être récupéré depuis cet appareil.",
      confirmLabel: "Supprimer définitivement",
      destructive: true,
    });
    if (!ok) return;
    setErasing("Suppression…");
    try {
      await erase(ids, (done, total) => setErasing(total > 1 ? `Suppression ${done}/${total}` : "Suppression…"));
    } catch (err) {
      toast({
        title: "Suppression définitive impossible",
        description: err instanceof Error ? err.message : String(err),
        variant: "danger",
      });
    } finally {
      setErasing(null);
    }
  };
  const empty = () =>
    void deleteForever(items.map((i) => i.id), `Vider la corbeille (${count(items.length)}) ?`);

  useMobileTitle(isMobile ? "Corbeille du coffre" : null, isMobile && items.length > 0 ? (erasing ?? count(items.length)) : null);
  useMobileHeaderActions(
    isMobile && items.length > 0 && !erasing ? [{ id: "empty-trash", icon: Trash, label: "Vider la corbeille", onPress: empty }] : [],
  );

  return (
    <AppShell>
      <div className="flex h-full flex-col" style={{ backgroundColor: "var(--surface-0)" }}>
        <div
          className="hidden items-center justify-between gap-4 px-6 py-4 md:flex"
          style={{ borderBottom: "1px solid var(--border-subtle)" }}
        >
          <div>
            <h1 className="text-base font-semibold" style={{ color: "var(--text-primary)" }}>
              Corbeille du coffre
            </h1>
            <p className="text-xs" style={{ color: "var(--text-muted)" }}>
              {items.length > 0 ? count(items.length) : "Vide"}
            </p>
          </div>
          {items.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              onPress={empty}
              isDisabled={erasing !== null}
              className="flex items-center gap-1.5"
              style={{ color: "var(--color-danger)" }}
            >
              <Trash size={14} />
              {erasing ?? "Vider la corbeille"}
            </Button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-3 py-3 md:p-6">
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
            {!hasBackend ? (
              <EmptyState
                icon={<Trash size={24} />}
                title="Aucun coffre ouvert"
                description="La corbeille s'affiche une fois un coffre ouvert sur cet appareil."
              />
            ) : query.isError ? (
              <EmptyState
                icon={<Trash size={24} />}
                title="Corbeille illisible"
                description={query.error.message}
                action={{ label: "Réessayer", onClick: () => void query.refetch() }}
              />
            ) : query.isPending ? (
              <div className="flex flex-col gap-1.5" aria-busy="true" aria-label="Chargement de la corbeille">
                {[1, 2, 3].map((i) => (
                  <Skeleton key={i} className="h-14 w-full" />
                ))}
              </div>
            ) : items.length === 0 ? (
              <EmptyState
                icon={<Trash size={24} />}
                title="La corbeille est vide"
                description="Une note, un contact ou une tâche supprimés restent ici 30 jours, le temps de changer d'avis."
              />
            ) : (
              <>
                <p className="px-1 text-xs" style={{ color: "var(--text-muted)" }}>
                  Chaque élément s&apos;efface pour de bon après 30 jours. Cette corbeille est propre à cet appareil ; ce que
                  vous restaurez revient aussi sur les autres.
                </p>
                {groups.map(([folder, group]) => (
                  <section key={folder} className="flex flex-col gap-2">
                    <header className="flex items-center justify-between gap-2 px-1">
                      <div className="flex min-w-0 items-center gap-2">
                        <Folder size={13} className="shrink-0" style={{ color: "var(--text-muted)" }} />
                        <h2 className="sn-eyebrow sn-eyebrow--compact truncate" style={{ color: "var(--text-secondary)" }}>
                          {folder}
                        </h2>
                      </div>
                      {group.length > 1 && (
                        <RestoreButton
                          label="Tout restaurer"
                          ariaLabel={`Restaurer les ${group.length} éléments de ${folder}`}
                          onRestore={(onProgress) => restore(group.map((i) => i.id), onProgress)}
                        />
                      )}
                    </header>
                    <ul className="flex flex-col gap-1.5">
                      {group.map((item) => (
                        <TrashRow
                          key={item.id}
                          item={item}
                          onRestore={() => restore([item.id])}
                          onDelete={() => void deleteForever([item.id], `Supprimer définitivement « ${item.title} » ?`)}
                        />
                      ))}
                    </ul>
                  </section>
                ))}
              </>
            )}
          </div>
        </div>
      </div>
    </AppShell>
  );
}

function RestoreButton({
  label,
  ariaLabel,
  onRestore,
}: {
  label: string;
  ariaLabel: string;
  onRestore: (onProgress: (done: number, total: number) => void) => Promise<void>;
}) {
  const [progress, setProgress] = useState<string | null>(null);
  const { toast } = useToast();
  const { state, error, run, isPending } = useActionFeedback();
  return (
    <Button
      variant="outline"
      size="sm"
      isDisabled={isPending}
      aria-label={ariaLabel}
      onPress={() =>
        void run(
          () => onRestore((done, total) => setProgress(total > 1 ? `${done}/${total}` : null)).finally(() => setProgress(null)),
          (description) => toast({ title: "Restauration impossible", description, variant: "danger" }))
      }
      className="flex shrink-0 items-center gap-1.5 text-xs"
      style={{ color: "var(--text-secondary)" }}
    >
      <FeedbackIcon state={state} error={error} size={14} idle={<ArrowUUpLeft size={14} />} />
      {progress ? <span className="tabular-nums">{progress}</span> : label}
    </Button>
  );
}

function TrashRow({
  item,
  onRestore,
  onDelete,
}: {
  item: TrashItem;
  onRestore: () => Promise<void>;
  onDelete: () => void;
}) {
  const { full } = useDateFormat();
  const file = isFile(item);
  const Icon = file ? File : (TYPE_ICONS[item.typeId] ?? FileText);
  const daysLeft = Math.max(1, Math.ceil((Date.parse(item.expiresAt) - Date.now()) / DAY_MS));
  return (
    <li
      className="flex items-center gap-2 rounded-lg py-2 pl-3 pr-2 md:gap-3"
      style={{ backgroundColor: "var(--surface-1)", border: "1px solid var(--border-subtle)" }}
    >
      <Icon size={16} className="shrink-0" style={{ color: "var(--text-muted)" }} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium" style={{ color: "var(--text-primary)" }}>
          {item.title}
        </p>
        <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
          {file ? "Fichier" : (TYPE_LABELS[item.typeId] ?? item.typeName)}
          {" · "}
          <time dateTime={item.deletedAt} title={full(item.deletedAt)}>
            supprimé {formatAgo(Date.parse(item.deletedAt))}
          </time>
          {` · encore ${daysLeft} j`}
        </p>
      </div>
      <RestoreButton label="Restaurer" ariaLabel={`Restaurer « ${item.title} »`} onRestore={onRestore} />
      <Tooltip content="Supprimer définitivement">
        <Button
          variant="ghost"
          size="icon"
          onPress={onDelete}
          aria-label={`Supprimer définitivement « ${item.title} »`}
          className="shrink-0"
          style={{ color: "var(--text-muted)" }}
        >
          <Trash size={15} />
        </Button>
      </Tooltip>
    </li>
  );
}
