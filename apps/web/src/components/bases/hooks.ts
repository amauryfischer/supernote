/**
 * React Query hooks for the Bases feature (Coda/Notion-style databases).
 *
 * - `useViews(typeId)` — list saved views of a Base
 * - `useEnsureDefaultView(typeId)` — auto-creates the system view on first visit
 * - `useEntitiesForView(view)` — query entities matching a view's filters/sorts
 * - `useViewMutations()` — create/update/delete view
 * - `useEntityMutations()` — create/update/delete entity (cells edits go through here)
 */

import { useEffect, useMemo } from "react";
import { useQueryClient, type QueryKey } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";
import { useToast } from "@supernote/ui";
import { trpc, trpcVanillaClient } from "@/lib/trpc/client";
import { useDeleteFailure, useOfferUndo } from "@/components/trash/useTrash";
import type { EntityType, Field } from "@supernote/core";
import type { View, FilterClause, SortClause } from "@supernote/ipc";
import { isCodaBase } from "@/lib/coda/bindings";
import { ipcEntityTypeToCore } from "@/components/schemas/adapters";

export function useViews(typeId: string | undefined) {
  return trpc.views.list.useQuery(
    { typeId: typeId ?? "" },
    { enabled: !!typeId, staleTime: 30_000 },
  );
}

/**
 * Hook variant of `views.ensureDefault` — fires the mutation once when the
 * component mounts with a typeId, then refetches the list. Returns nothing —
 * just makes sure the default view exists before the caller reads it.
 */
export function useEnsureDefaultView(typeId: string | undefined): void {
  const utils = trpc.useUtils();
  const mut = trpc.views.ensureDefault.useMutation({
    onSuccess: () => {
      void utils.views.list.invalidate();
    },
  });
  useEffect(() => {
    if (!typeId) return;
    // Inspect le cache d'abord — si une vue système existe déjà, no-op.
    // Évite un burst de N mutations quand une note contient N blocs
    // `databaseView` qui pointent vers la même Base.
    const cached = utils.views.list.getData({ typeId });
    if (cached && cached.some((v) => v.isSystem)) return;
    mut.mutate({ typeId });
    // mut intentionally excluded — we only want to fire on typeId change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typeId]);
}

export function useEntitiesForView(
  typeId: string | undefined,
  filters: FilterClause[],
  sorts: SortClause[],
) {
  // Une clause fraîchement ajoutée (`eq ""`) ne doit pas vider la vue avant
  // que l'utilisateur ait choisi une valeur.
  const activeFilters = useMemo(
    () =>
      filters.filter(
        (f) => f.op === "is_empty" || f.op === "is_not_empty" || !isBlankValue(f.value),
      ),
    [filters],
  );
  return trpc.views.queryForView.useQuery(
    { typeId: typeId ?? "", filters: activeFilters, sorts },
    { enabled: !!typeId, staleTime: 5_000 },
  );
}

/** Mutations for a view's settings (rename, kind, filters, sorts, visibleFields…). */
export function useViewMutations() {
  const utils = trpc.useUtils();
  const refresh = () => {
    void utils.views.list.invalidate();
    void utils.views.get.invalidate();
  };
  return {
    create: trpc.views.create.useMutation({ onSuccess: refresh }),
    update: trpc.views.update.useMutation({ onSuccess: refresh }),
    delete: trpc.views.delete.useMutation({ onSuccess: refresh }),
  };
}

/**
 * A grid row as cached by `views.queryForView`. Extra (derived) fields ride
 * along under the index signature so optimistic spreads preserve them.
 */
type RowEntity = {
  id: string;
  typeId: string;
  filePath?: string;
  fields: Record<string, unknown>;
  body?: string;
  createdAt: string;
  updatedAt: string;
  [k: string]: unknown;
};
type ViewData = { items: RowEntity[] };
type RowSnapshot = [QueryKey, ViewData | undefined];
type MutContext = { snaps: RowSnapshot[] };

/** Vide au sens « obligatoire » : `0` et `false` sont des valeurs. */
export function isBlankValue(v: unknown): boolean {
  return (
    v === null ||
    v === undefined ||
    (typeof v === "string" && v.trim() === "") ||
    (Array.isArray(v) && v.length === 0)
  );
}

function uniqueKey(v: unknown): string {
  if (Array.isArray(v)) return v.map(String).sort().join("\u001f");
  return typeof v === "string" ? v.trim().toLowerCase() : String(v);
}

/**
 * Manquements à `required` / `unique` dans `values`, par id de champ.
 * `mustFill` liste les champs à exiger : l'appelant décide (clés du patch pour
 * une édition, champs du formulaire pour une soumission). Vider un champ déjà
 * vide n'en est pas un. L'unicité se compare à `rows`, hors `entityId`.
 */
export function checkFieldConstraints(
  fields: readonly Field[],
  values: Record<string, unknown>,
  rows: readonly { id: string; fields: Record<string, unknown> }[],
  { entityId, mustFill }: { entityId?: string; mustFill: readonly string[] },
): Record<string, string> {
  const errors: Record<string, string> = {};
  const self = entityId ? rows.find((r) => r.id === entityId) : undefined;
  for (const field of fields) {
    const label = field.label || field.name;
    const v = values[field.id];
    if (isBlankValue(v)) {
      const alreadyBlank = self !== undefined && isBlankValue(self.fields[field.id]);
      if (mustFill.includes(field.id) && !alreadyBlank) {
        errors[field.id] = `« ${label} » est obligatoire.`;
      }
      continue;
    }
    if (!field.unique || !(field.id in values)) continue;
    const key = uniqueKey(v);
    const taken = rows.some(
      (r) => r.id !== entityId && !isBlankValue(r.fields[field.id]) && uniqueKey(r.fields[field.id]) === key,
    );
    if (taken) errors[field.id] = `« ${label} » doit être unique : cette valeur existe déjà.`;
  }
  return errors;
}

class FieldConstraintError extends Error {}

/** Mutations on entities (rows) that propagate to every open view.
 *
 * Writes are OPTIMISTIC: `onMutate` patches every cached `views.queryForView`
 * result for this Base in place (insert / merge / remove) so the grid reacts
 * instantly with zero round-trip flicker — Notion-style. `onError` rolls the
 * snapshots back; `onSettled` reconciles against the worker (derived fields,
 * sort order) without a visible reflow since rows keep identity by id. */
export function useEntityMutations(typeId: string | undefined) {
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const offerUndo = useOfferUndo();
  const deleteFailed = useDeleteFailure();
  const { data: ipcSchema } = trpc.schemas.get.useQuery(
    { id: typeId ?? "" },
    { enabled: !!typeId, staleTime: 30_000 },
  );
  const fieldDefs = useMemo(
    () => (ipcSchema ? ipcEntityTypeToCore(ipcSchema).fields : []),
    [ipcSchema],
  );

  // Prefix that matches EVERY queryForView cache regardless of filters/sorts —
  // a Base can be open in several views/inline blocks at once; all must update.
  const viewsPrefix = getQueryKey(trpc.views.queryForView);

  const viewCaches = () =>
    queryClient
      .getQueriesData<ViewData>({ queryKey: viewsPrefix })
      .filter(([key]) => {
        const input = (key as [unknown, { input?: { typeId?: string } }])?.[1]?.input;
        return !!typeId && input?.typeId === typeId;
      });

  /** Patch all queryForView caches for `typeId`; return snapshots for rollback. */
  const patchRows = (fn: (rows: RowEntity[]) => RowEntity[]): RowSnapshot[] => {
    const snaps: RowSnapshot[] = [];
    for (const [key, data] of viewCaches()) {
      snaps.push([key, data]);
      if (data && Array.isArray(data.items)) {
        queryClient.setQueryData<ViewData>(key, { ...data, items: fn(data.items) });
      }
    }
    return snaps;
  };

  // ponytail: unicité vérifiée sur les lignes déjà en cache (vues ouvertes de
  // la base), pas sur tout le coffre ; route worker dédiée si ça ne suffit plus.
  const cachedRows = (): RowEntity[] => {
    const byId = new Map<string, RowEntity>();
    for (const [, data] of viewCaches()) for (const r of data?.items ?? []) byId.set(r.id, r);
    return [...byId.values()];
  };

  /** Premier manquement du patch (`null` si valide). Édition : `entityId` ; création : sans. */
  const validate = (patch: Record<string, unknown>, entityId?: string): string | null => {
    if (fieldDefs.length === 0) return null;
    const mustFill = entityId
      ? fieldDefs.filter((f) => f.required && f.id in patch).map((f) => f.id)
      : [];
    const errors = checkFieldConstraints(fieldDefs, patch, cachedRows(), { entityId, mustFill });
    return Object.values(errors)[0] ?? null;
  };
  const assertValid = (patch: Record<string, unknown>, entityId?: string) => {
    const message = validate(patch, entityId);
    if (message) throw new FieldConstraintError(message);
  };
  const onFailure = (e: unknown, ctx: MutContext | undefined) => {
    rollback(ctx);
    if (e instanceof FieldConstraintError) toast({ title: e.message, variant: "danger" });
  };
  const rollback = (ctx: MutContext | undefined) => {
    if (!ctx) return;
    for (const [key, data] of ctx.snaps) queryClient.setQueryData(key, data);
  };
  const reconcile = () => {
    void utils.views.queryForView.invalidate();
    void utils.entities.list.invalidate();
  };

  // Une contrainte violée lève dans `onMutate` : rien n'est patché ni écrit, et
  // les `onError` / `onSettled` de l'appelant tournent comme pour un échec worker.
  const create = trpc.entities.create.useMutation({
    onMutate: async (vars): Promise<MutContext> => {
      assertValid(vars.fields ?? {});
      await utils.views.queryForView.cancel();
      const ts = new Date().toISOString();
      const optimistic: RowEntity = {
        id: vars.id ?? `__opt_${ts}_${Math.round(performance.now())}`,
        typeId: vars.typeId,
        filePath: "",
        body: vars.body ?? "",
        fields: (vars.fields ?? {}) as Record<string, unknown>,
        createdAt: ts,
        updatedAt: ts,
      };
      // Sorted by createdAt ASC server-side → fresh row lands at the bottom.
      return { snaps: patchRows((rows) => [...rows, optimistic]) };
    },
    onError: (e, _v, ctx) => onFailure(e, ctx),
    onSettled: reconcile,
  });

  const update = trpc.entities.update.useMutation({
    onMutate: async (vars): Promise<MutContext> => {
      assertValid(vars.fields ?? {}, vars.id);
      await utils.views.queryForView.cancel();
      const ts = new Date().toISOString();
      // Mirror the worker's merge semantics: { ...existingFields, ...patch }.
      return {
        snaps: patchRows((rows) =>
          rows.map((r) =>
            r.id === vars.id
              ? {
                  ...r,
                  fields: { ...r.fields, ...(vars.fields ?? {}) },
                  body: vars.body ?? r.body,
                  updatedAt: ts,
                }
              : r,
          ),
        ),
      };
    },
    onError: (e, _v, ctx) => onFailure(e, ctx),
    onSettled: reconcile,
  });

  const del = trpc.entities.delete.useMutation({
    onMutate: async (vars): Promise<MutContext> => {
      await utils.views.queryForView.cancel();
      return { snaps: patchRows((rows) => rows.filter((r) => r.id !== vars.id)) };
    },
    onError: (_e, _v, ctx) => rollback(ctx),
    onSettled: reconcile,
  });

  const remove = async (ids: string[]): Promise<void> => {
    const results = await Promise.allSettled(ids.map((id) => del.mutateAsync({ id })));
    const done = ids.filter((_, i) => results[i]?.status === "fulfilled");
    const failed = ids.filter((id) => !done.includes(id));
    if (done.length > 0) void offerUndo(done, done.length > 1 ? `${done.length} entrées supprimées` : "Entrée supprimée");
    if (failed.length === 0) return;
    const { reason } = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    deleteFailed(failed.length > 1 ? `${failed.length} entrées non supprimées` : "Suppression impossible", reason, () =>
      Promise.all(failed.map((id) => trpcVanillaClient.entities.delete.mutate({ id, moveToTrash: false }))),
    );
  };

  // A Coda-mirrored base is read-only: block every write at the single
  // chokepoint every view goes through, so no view kind (grid, kanban, form…)
  // can mutate its data. The schema has no native read-only flag; the binding
  // registry is the source of truth (cf. mounts, also an app-level invariant).
  const readOnly = typeof typeId === "string" && typeId.length > 0 && isCodaBase(typeId);
  if (!readOnly) return { create, update, remove, typeId, readOnly: false, validate };

  const blocked = {
    mutate: () => toast({ title: "Base Coda en lecture seule", variant: "danger" }),
    mutateAsync: async () => {
      toast({ title: "Base Coda en lecture seule", variant: "danger" });
      return undefined;
    },
  };
  return {
    create: { ...create, ...blocked } as unknown as typeof create,
    update: { ...update, ...blocked } as unknown as typeof update,
    remove: blocked.mutateAsync,
    typeId,
    readOnly: true,
    validate,
  };
}

/**
 * Compute the ordered list of visible field IDs for a view.
 *
 * Rules:
 *   1. If `view.visibleFields` is non-empty, use it as-is — that's the user's
 *      explicit ordering.
 *   2. Otherwise, fall back to the EntityType's declared field order, minus
 *      anything explicitly hidden via `view.hiddenFields`.
 *
 * Callers pass the EntityType's `fields` array (already mapped to core Field
 * type) so we can read field ids in declaration order.
 */
export function resolveVisibleFieldIds(
  view: Pick<View, "visibleFields" | "hiddenFields">,
  allFieldIds: string[],
): string[] {
  if (view.visibleFields.length > 0) return view.visibleFields;
  const hidden = new Set(view.hiddenFields);
  return allFieldIds.filter((id) => !hidden.has(id));
}

/**
 * Stable identity helper so a memoized component sees the same array
 * reference across re-renders when the contents are equal.
 */
export function useStableArray<T>(arr: T[]): T[] {
  return useMemo(() => arr, [JSON.stringify(arr)]);
}

// ── Recherche instantanée (loupe de la toolbar) ───────────────────────────

/**
 * Texte "cherchable" d'une valeur de champ, tel que l'utilisateur le voit.
 * Pour select / multiselect / status on matche le LABEL des options (pas la
 * value interne) — chercher « En cours » doit trouver la chip « En cours »
 * même si la value stockée est `in_progress`.
 */
function fieldSearchText(field: Field, raw: unknown): string {
  if (
    field.kind === "select" ||
    field.kind === "multiselect" ||
    field.kind === "status"
  ) {
    const labelOf = (v: unknown): string => {
      const s = String(v);
      return field.options.find((o) => o.value === s)?.label ?? s;
    };
    return Array.isArray(raw) ? raw.map(labelOf).join(" ") : labelOf(raw);
  }
  if (Array.isArray(raw)) {
    return raw
      .map((v) => (v !== null && typeof v === "object" ? JSON.stringify(v) : String(v)))
      .join(" ");
  }
  if (raw !== null && typeof raw === "object") return JSON.stringify(raw);
  return String(raw);
}

/**
 * `true` si `query` (insensible à la casse) apparaît dans au moins une des
 * valeurs stringifiées des champs `fields` de l'entité. Une query vide
 * matche tout. Purement client-side — aucun round-trip worker.
 */
export function matchesQuery(
  entity: { fields: Record<string, unknown> },
  fields: readonly Field[],
  query: string,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  for (const field of fields) {
    const raw = entity.fields[field.id];
    if (raw === null || raw === undefined || raw === "") continue;
    if (fieldSearchText(field, raw).toLowerCase().includes(q)) return true;
  }
  return false;
}

/**
 * Filtre les items d'une vue par la recherche instantanée, en ne matchant
 * que les champs VISIBLES de la vue (même résolution que le rendu). Opère
 * sur le cache `queryForView` existant, mémoïsé pour ne recalculer que
 * quand items / vue / query changent.
 */
export function useSearchFilter<T extends { fields: Record<string, unknown> }>(
  items: T[],
  base: EntityType,
  view: Pick<View, "visibleFields" | "hiddenFields">,
  query: string | undefined,
): T[] {
  return useMemo(() => {
    const q = (query ?? "").trim();
    if (!q) return items;
    const visibleIds = new Set(
      resolveVisibleFieldIds(view, base.fields.map((f) => f.id)),
    );
    const visibleFields = base.fields.filter((f) => visibleIds.has(f.id));
    return items.filter((e) => matchesQuery(e, visibleFields, q));
  }, [items, base.fields, view, query]);
}
