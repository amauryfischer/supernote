"use client";

import { useMemo } from "react";
import Link from "next/link";
import { Button } from "@supernote/ui";
import { PencilSimple, Copy, Trash, Plus, ArrowRight, Table } from "@phosphor-icons/react";
import type { EntityType, Field } from "@supernote/core";
import { CARDINALITY_LABEL, ipcEntityTypeToCore, relationTypesOf } from "./adapters";
import { useTypeActions } from "./useTypeActions";
import { FieldKindBadge } from "./FieldKindBadge";
import { getIcon } from "./icon-map";

interface TypePreviewProps {
  type: EntityType;
}

export function TypePreview({ type }: TypePreviewProps) {
  const Icon = getIcon(type.icon ?? "Box");
  const actions = useTypeActions(type.id, type.name);
  const { count, ipcTypes, notice } = actions;
  const allTypes = useMemo(() => (ipcTypes ?? []).map(ipcEntityTypeToCore), [ipcTypes]);
  const relations = relationTypesOf(allTypes).filter(
    (r) => r.sourceTypeId === type.id || r.targetTypeId === type.id
  );

  return (
    <div className="flex flex-col gap-6 p-6">
      {/* Header */}
      <div className="flex items-start justify-between">
        <div className="flex items-center gap-4">
          <div
            className="flex h-12 w-12 items-center justify-center rounded-xl"
            style={{ backgroundColor: (type.color ?? "#6366F1") + "22", color: type.color ?? "#6366F1" }}
          >
            <Icon size={22} />
          </div>
          <div>
            <h2 className="text-xl font-semibold" style={{ color: "var(--text-primary)" }}>
              {type.name}
            </h2>
            <p className="text-sm" style={{ color: "var(--text-muted)" }}>
              {type.plural}
              {count !== undefined && ` · ${count} entité${count > 1 ? "s" : ""}`}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Link href={`/bases/${type.id}`}>
            <Button
              variant="primary"
              size="sm"
              className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors"
            >
              <Table size={13} />
              Ouvrir la Base
            </Button>
          </Link>
          <Link href={`/schemas/${type.id}`}>
            <Button
              variant="ghost"
              size="sm"
              className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors hover:bg-[var(--surface-2)]"
              style={{ borderColor: "var(--border)", color: "var(--text-secondary)" }}
            >
              <PencilSimple size={13} />
              Schéma
            </Button>
          </Link>
          <Button
            variant="ghost"
            size="sm"
            onPress={() => void actions.duplicate()}
            isDisabled={!actions.canDuplicate}
            className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors hover:bg-[var(--surface-2)]"
            style={{ borderColor: "var(--border)", color: "var(--text-secondary)" }}
          >
            <Copy size={13} />
            Dupliquer
          </Button>
          <Button
            isIconOnly
            variant="ghost"
            size="icon"
            aria-label="Supprimer le type"
            onPress={actions.askDelete}
            isDisabled={actions.isDeleting}
            className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors hover:bg-red-50"
            style={{ borderColor: "var(--border)", color: "var(--danger)" }}
          >
            <Trash size={13} />
          </Button>
        </div>
      </div>
      {notice && (
        <p role="status" className="-mt-3 text-xs" style={{ color: "var(--danger)" }}>
          {notice}
        </p>
      )}
      {actions.confirmModal}

      {/* Fields section */}
      <section>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="sn-eyebrow">
            Champs ({type.fields.length})
          </h3>
          <Link href={`/schemas/${type.id}`}>
            <Button
              variant="ghost"
              size="sm"
              className="flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors hover:bg-[var(--surface-2)]"
              style={{ color: "var(--accent)" }}
            >
              <Plus size={12} />
              Champ
            </Button>
          </Link>
        </div>
        <div
          className="divide-y rounded-xl border"
          style={{ borderColor: "var(--border)" }}
        >
          {type.fields.map((field) => (
            <FieldRow key={field.id} field={field} />
          ))}
        </div>
      </section>

      {/* Relations section */}
      <section>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="sn-eyebrow">
            Relations ({relations.length})
          </h3>
          <Link href={`/schemas/${type.id}`}>
            <Button
              variant="ghost"
              size="sm"
              className="flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors hover:bg-[var(--surface-2)]"
              style={{ color: "var(--accent)" }}
            >
              <Plus size={12} />
              Relation
            </Button>
          </Link>
        </div>
        {relations.length === 0 ? (
          <p className="text-sm" style={{ color: "var(--text-muted)" }}>
            Aucune relation définie.
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {relations.map((rel) => {
              const source = allTypes.find((t) => t.id === rel.sourceTypeId);
              const target = allTypes.find((t) => t.id === rel.targetTypeId);
              const TargetIcon = getIcon(target?.icon ?? "Box");

              return (
                <div
                  key={rel.id}
                  className="flex items-center gap-3 rounded-lg border px-3 py-2.5"
                  style={{ borderColor: "var(--border-subtle)", backgroundColor: "var(--surface-1)" }}
                >
                  <span className="text-sm font-medium" style={{ color: "var(--text-primary)" }}>
                    {source?.name ?? rel.sourceTypeId}
                  </span>
                  <span
                    className="flex items-center gap-1 rounded px-2 py-0.5 text-xs"
                    style={{ backgroundColor: "var(--accent-subtle)", color: "var(--accent)" }}
                  >
                    <ArrowRight size={10} />
                    {rel.forwardLabel}
                  </span>
                  <TargetIcon size={14} style={{ color: target?.color ?? "#64748B" }} />
                  <span className="text-sm font-medium" style={{ color: "var(--text-primary)" }}>
                    {target?.name ?? rel.targetTypeId}
                  </span>
                  <span className="ml-auto text-xs" style={{ color: "var(--text-muted)" }}>
                    {CARDINALITY_LABEL[rel.cardinality]}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>

    </div>
  );
}

function FieldRow({ field }: { field: Field }) {
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <FieldKindBadge kind={field.kind} />
      <span className="flex-1 text-sm font-medium" style={{ color: "var(--text-primary)" }}>
        {field.label}
      </span>
      <span className="font-mono text-xs" style={{ color: "var(--text-muted)" }}>
        {field.name}
      </span>
      {field.required && (
        <span className="rounded bg-red-50 px-1.5 py-0.5 text-xs font-medium text-red-600">
          requis
        </span>
      )}
    </div>
  );
}
