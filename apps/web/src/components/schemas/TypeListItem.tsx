"use client";

import { Button } from "@supernote/ui";
import { EntityType } from "@supernote/core";
import { trpc } from "@/lib/trpc/client";
import { getIcon } from "./icon-map";

interface TypeListItemProps {
  type: EntityType;
  selected: boolean;
  onSelect: () => void;
}

export function TypeListItem({ type, selected, onSelect }: TypeListItemProps) {
  const Icon = getIcon(type.icon ?? "Box");
  const { data } = trpc.entities.count.useQuery({ typeId: type.id }, { retry: false });

  return (
    <Button
      variant="ghost"
      onPress={onSelect}
      className="flex h-auto w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors"
      style={
        selected
          ? { backgroundColor: "var(--accent-subtle)", color: "var(--accent)" }
          : { color: "var(--text-secondary)" }
      }
    >
      <span
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md"
        style={{
          backgroundColor: selected ? "var(--btn-primary-bg)" : (type.color ?? "#64748B") + "22",
          color: selected ? "var(--btn-primary-fg)" : (type.color ?? "#64748B"),
        }}
      >
        <Icon size={14} />
      </span>
      <span className="flex-1 text-sm font-medium" style={{ color: selected ? "var(--accent)" : "var(--text-primary)" }}>
        {type.name}
      </span>
      <span className="text-xs" style={{ color: "var(--text-muted)" }}>
        {data?.count ?? ""}
      </span>
    </Button>
  );
}
