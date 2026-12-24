"use client";

import { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, X } from "@phosphor-icons/react";
import { Button } from "@supernote/ui";
import { AppShell, useMobileTitle } from "@/components/shell";
import { useIsMobile } from "@/hooks/useIsMobile";
import { ENTITY_TYPES } from "@/components/schemas/fixtures";

// RelationsGraph pulls in @xyflow/react and its CSS — that's >100KB of JS plus
// canvas tooling that nothing else in the app uses. Keeping it as a client-only
// dynamic import means the rest of the schemas surface (and any other route
// that ever transitively touches this module) skips the cost.
const RelationsGraph = dynamic(
  () =>
    import("@/components/schemas/RelationsGraph").then((m) => ({
      default: m.RelationsGraph,
    })),
  { ssr: false },
);
import { trpc } from "@/lib/trpc/client";
import { CARDINALITY_LABEL, ipcEntityTypeToCore, relationTypesOf } from "@/components/schemas/adapters";
import type { RelationType, EntityType } from "@supernote/core";

export default function RelationsPage() {
  const router = useRouter();
  const isMobile = useIsMobile();
  useMobileTitle(isMobile ? "Graphe des relations" : null);
  const [selectedRel, setSelectedRel] = useState<RelationType | null>(null);

  // Load entity types from tRPC; fallback to fixtures on error
  const { data: ipcTypes, isError: typesError, isLoading } = trpc.schemas.list.useQuery({ search: undefined });
  // Les types de démonstration ne servent qu'en mode dégradé (sans worker), jamais pendant le chargement.
  const entityTypes = useMemo<EntityType[]>(
    () => (ipcTypes ? ipcTypes.map(ipcEntityTypeToCore) : typesError ? ENTITY_TYPES : []),
    [ipcTypes, typesError],
  );
  const relations = useMemo(() => relationTypesOf(entityTypes), [entityTypes]);

  const srcType = selectedRel
    ? entityTypes.find((t) => t.id === selectedRel.sourceTypeId)
    : null;
  const tgtType = selectedRel
    ? entityTypes.find((t) => t.id === selectedRel.targetTypeId)
    : null;

  return (
    <AppShell>
      <div className="flex h-full flex-col">
        {/* Top bar — hidden on mobile (shell top bar shows the title) */}
        <div
          className="hidden items-center gap-3 border-b px-6 py-3 md:flex"
          style={{ borderColor: "var(--border-subtle)", backgroundColor: "var(--surface-1)" }}
        >
          <Button
            onPress={() => router.push("/schemas")}
            variant="ghost"
            size="sm"
            className="text-sm"
            style={{ color: "var(--text-secondary)" }}
          >
            <ArrowLeft size={14} />
            Schémas
          </Button>
          <span style={{ color: "var(--border)" }}>/</span>
          <span className="text-sm font-medium" style={{ color: "var(--text-primary)" }}>
            Graphe des relations
          </span>
          {!isLoading && (
            <span
              className="ml-2 rounded-full px-2 py-0.5 text-xs"
              style={{ backgroundColor: "var(--accent-subtle)", color: "var(--accent)" }}
            >
              {entityTypes.length} types · {relations.length} relation{relations.length > 1 ? "s" : ""}
            </span>
          )}
        </div>

        {/* Graph area */}
        <div className="relative flex-1">
          {!isLoading && (
            <RelationsGraph
              key={[...entityTypes, ...relations].map((x) => x.id).join()}
              entityTypes={entityTypes}
              relations={relations}
              onEdgeClick={setSelectedRel}
            />
          )}

          {/* Edge detail panel */}
          {selectedRel && (
            <div
              className="absolute bottom-6 right-6 z-10 flex w-80 flex-col gap-3 rounded-2xl border p-5 shadow-xl"
              style={{ backgroundColor: "var(--surface-0)", borderColor: "var(--border)" }}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold" style={{ color: "var(--text-primary)" }}>
                  Relation
                </h3>
                <Button
                  onPress={() => setSelectedRel(null)}
                  variant="ghost"
                  isIconOnly
                  size="icon"
                  aria-label="Fermer le détail de la relation"
                  className="h-6 w-6"
                >
                  <X size={14} style={{ color: "var(--text-muted)" }} />
                </Button>
              </div>

              {/* Source → Target */}
              <div className="flex items-center gap-2 text-sm">
                <span
                  className="rounded-md px-2 py-1 font-medium"
                  style={{
                    backgroundColor: (srcType?.color ?? "#6366F1") + "22",
                    color: srcType?.color ?? "#6366F1",
                  }}
                >
                  {srcType?.name ?? selectedRel.sourceTypeId}
                </span>
                <div className="flex flex-col items-center gap-0.5">
                  <span
                    className="rounded bg-[var(--accent-subtle)] px-2 py-0.5 text-xs"
                    style={{ color: "var(--accent)" }}
                  >
                    {selectedRel.forwardLabel}
                  </span>
                </div>
                <span
                  className="rounded-md px-2 py-1 font-medium"
                  style={{
                    backgroundColor: (tgtType?.color ?? "#0EA5E9") + "22",
                    color: tgtType?.color ?? "#0EA5E9",
                  }}
                >
                  {tgtType?.name ?? selectedRel.targetTypeId}
                </span>
              </div>

              <RelField label="Cardinalité" value={CARDINALITY_LABEL[selectedRel.cardinality]} />

              <Link href={`/schemas/${selectedRel.sourceTypeId}`}>
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full text-sm font-medium"
                  style={{ borderColor: "var(--border)", color: "var(--text-secondary)" }}
                >
                  Modifier dans le schéma de {srcType?.name ?? selectedRel.sourceTypeId}
                </Button>
              </Link>
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}

function RelField({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="mb-0.5 text-xs font-medium" style={{ color: "var(--text-muted)" }}>{label}</p>
      <p className="text-sm" style={{ color: "var(--text-primary)" }}>
        {value}
      </p>
    </div>
  );
}
