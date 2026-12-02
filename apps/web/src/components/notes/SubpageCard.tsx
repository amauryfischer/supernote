"use client";

import { FileText, CaretRight } from "@phosphor-icons/react";
import { useRouter } from "next/navigation";
import { Button } from "@supernote/ui";
import { trpc } from "@/lib/trpc/client";
import { parentIdOf } from "@/lib/subpages";
import { folderFromFilePath } from "./adapters";
import { useNoteList } from "./hooks";

export function renderSubpageCard({ noteId }: { noteId: string }): React.ReactNode {
  return <SubpageCard noteId={noteId} />;
}

export function SubpageCard({ noteId }: { noteId: string }) {
  const router = useRouter();
  const query = trpc.entities.get.useQuery({ id: noteId }, { retry: false, enabled: noteId.length > 0 });
  // shortcut: compte sur la liste client plafonnée à 500, passer par une route worker si un wiki dépasse
  const { notes } = useNoteList(null);
  const childCount = notes.filter((n) => parentIdOf(n.fields) === noteId).length;

  if (query.isError || noteId.length === 0) {
    return (
      <div
        data-state="missing"
        className="flex min-h-8 items-center gap-2 rounded-lg border border-dashed px-3 py-1.5 text-sm"
        style={{ borderColor: "var(--border-subtle)", color: "var(--text-muted)", opacity: 0.6 }}
      >
        <FileText size={16} aria-hidden className="shrink-0" />
        Page introuvable
      </div>
    );
  }

  const entity = query.data;
  const rawTitle = entity?.fields["title"];
  const title = typeof rawTitle === "string" && rawTitle.trim().length > 0 ? rawTitle : "Sans titre";
  const open = () => {
    if (!entity) return;
    router.push(`/notes/${noteId}?folder=${encodeURIComponent(folderFromFilePath(entity.filePath))}`);
  };

  return (
    <Button
      variant="ghost"
      onPress={open}
      isDisabled={!entity}
      aria-label={`Ouvrir la page ${title}`}
      className="flex h-auto min-h-8 w-full min-w-0 justify-start gap-2 rounded-lg border px-3 py-1.5 text-left text-sm font-medium hover:bg-[var(--surface-2)]"
      style={{ borderColor: "var(--border-subtle)", color: "var(--text-primary)" }}
    >
      <FileText size={16} aria-hidden className="shrink-0" style={{ color: "var(--sn-domain)" }} />
      <span className="min-w-0 flex-1 truncate">{entity ? title : "…"}</span>
      {childCount > 0 && (
        <span className="shrink-0 text-xs tabular-nums" style={{ color: "var(--text-muted)" }}>
          {childCount} {childCount > 1 ? "pages" : "page"}
        </span>
      )}
      <CaretRight size={12} weight="bold" aria-hidden className="shrink-0" style={{ opacity: 0.4 }} />
    </Button>
  );
}
