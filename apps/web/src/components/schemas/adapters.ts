/**
 * Adapters to convert IPC (tRPC) types to @supernote/core UI types.
 *
 * The IPC schema uses `FieldDefinition` with a `type` field,
 * while the UI uses the discriminated `Field` union with a `kind` field.
 */

import type { EntityType, Field, FieldKind, FieldValue, SelectOption, RelationType, Cardinality } from "@supernote/core";

// Kinds de la famille « nombre » qui partagent min/max/precision/currencyCode.
const NUMBER_KINDS = new Set<FieldKind>([
  "number",
  "currency",
  "percent",
  "rating",
  "progress",
  "duration",
  "autoNumber",
]);
import type {
  EntityType as IpcEntityType,
  FieldDefinition,
  RelationType as IpcRelationType,
} from "@supernote/ipc";

/** Map an IPC FieldDefinition to a core Field */
export function ipcFieldToCore(f: FieldDefinition): Field {
  const base = {
    id: f.id,
    name: f.name,
    // Préserve le libellé humain — fallback sur `name` (slug) seulement quand
    // l'ancien enregistrement n'avait pas de label persisté.
    label: f.label?.trim() ? f.label : f.name,
    required: f.required ?? false,
    unique: f.unique ?? false,
    helpText: f.helpText,
    group: f.group,
    defaultValue: f.defaultValue as FieldValue | undefined,
  };
  // Rétro-compatibilité : les seeds historiques persistaient `kind` alors que
  // le contrat IPC actuel utilise `type`. On accepte les deux pour que les
  // vaults pré-existants continuent d'afficher le bon kind.
  const kind = (f.type ?? (f as unknown as { kind?: string }).kind ?? "text") as FieldKind;

  if (kind === "select" || kind === "multiselect") {
    return { ...base, kind, options: (f.options ?? []) as SelectOption[] };
  }
  if (kind === "status") {
    return { ...base, kind, options: (f.options ?? []) as SelectOption[] };
  }
  if (kind === "formula") {
    return {
      ...base,
      kind,
      expression: f.formulaExpr ?? "",
      outputKind: (f.formulaOutputKind ?? "text") as "text" | "number" | "date" | "bool",
      outputFormat: f.formulaOutputFormat,
    };
  }
  if (kind === "rollup") {
    return {
      ...base,
      kind,
      relationFieldId: f.relationFieldId ?? "",
      targetFieldId: f.targetFieldId ?? "",
      aggregation: f.aggregation ?? "count",
    };
  }
  if (kind === "lookup") {
    return {
      ...base,
      kind,
      relationFieldId: f.relationFieldId ?? "",
      targetFieldId: f.targetFieldId ?? "",
    };
  }
  if (NUMBER_KINDS.has(kind)) {
    return {
      ...base,
      kind,
      min: f.min,
      max: f.max,
      precision: f.precision,
      currencyCode: f.currencyCode,
    } as Field;
  }
  if (kind === "date" || kind === "datetime") {
    return { ...base, kind, format: f.format } as Field;
  }
  if (kind === "ai") {
    return {
      ...base,
      kind,
      prompt: f.aiPrompt ?? "",
      outputKind: (f.aiOutputKind ?? "text") as "text" | "longtext" | "number" | "bool" | "select",
      model: f.aiModel,
      autoRecompute: f.aiAutoRecompute,
    };
  }
  if (kind === "relation") {
    return {
      ...base,
      kind,
      targetTypeId: f.targetTypeId ?? "",
      cardinality: (f.cardinality ?? "many_to_many") as Cardinality,
      relationTypeId: f.relationTypeId,
    } as Field;
  }
  // All other kinds (text, number, date, bool, file, auto, etc.)
  return { ...base, kind } as Field;
}

/** Map an IPC EntityType to a core EntityType */
export function ipcEntityTypeToCore(et: IpcEntityType): EntityType {
  return {
    id: et.id,
    name: et.name,
    plural: et.plural,
    icon: et.icon,
    color: et.color,
    fields: et.fields.map(ipcFieldToCore),
    defaultPath: et.defaultPath ?? "",
    fileNamePattern: et.fileNamePattern ?? "{name}",
  };
}

/** Convert a core Field back to an IPC FieldDefinition for mutations */
export function coreFieldToIpc(f: Field): FieldDefinition {
  const base: FieldDefinition = {
    id: f.id,
    name: f.name,
    label: f.label,
    type: f.kind as FieldDefinition["type"],
    required: f.required,
    unique: f.unique,
    multiple: false,
    helpText: f.helpText,
    group: f.group,
  };
  if (f.defaultValue !== undefined) base.defaultValue = f.defaultValue;

  if (f.kind === "select" || f.kind === "multiselect" || f.kind === "status") {
    base.options = [...f.options] as FieldDefinition["options"];
  }
  if (NUMBER_KINDS.has(f.kind)) {
    const nf = f as { min?: number; max?: number; precision?: number; currencyCode?: string };
    if (nf.min !== undefined) base.min = nf.min;
    if (nf.max !== undefined) base.max = nf.max;
    if (nf.precision !== undefined) base.precision = nf.precision;
    if (nf.currencyCode) base.currencyCode = nf.currencyCode;
  }
  if (f.kind === "date" || f.kind === "datetime") {
    if (f.format) base.format = f.format;
  }
  if (f.kind === "rollup") {
    base.relationFieldId = f.relationFieldId;
    base.targetFieldId = f.targetFieldId;
    base.aggregation = f.aggregation;
  }
  if (f.kind === "lookup") {
    base.relationFieldId = f.relationFieldId;
    base.targetFieldId = f.targetFieldId;
  }
  if (f.kind === "formula") {
    base.formulaExpr = f.expression;
    const ok = f.outputKind;
    if (ok === "text" || ok === "number" || ok === "date" || ok === "bool") {
      base.formulaOutputKind = ok;
    }
    if (f.outputFormat) base.formulaOutputFormat = f.outputFormat;
  }
  if (f.kind === "ai") {
    base.aiPrompt = f.prompt;
    base.aiOutputKind = f.outputKind;
    if (f.model) base.aiModel = f.model;
    if (f.autoRecompute !== undefined) base.aiAutoRecompute = f.autoRecompute;
  }
  if (f.kind === "relation") {
    base.targetTypeId = f.targetTypeId;
    base.cardinality = f.cardinality;
    base.multiple = f.cardinality !== "one_to_one";
    if (f.relationTypeId) base.relationTypeId = f.relationTypeId;
  }
  return base;
}

/** Map an IPC RelationType to a core RelationType */
export function ipcRelationTypeToCore(r: IpcRelationType): RelationType {
  return {
    id: r.id,
    forwardLabel: r.forwardLabel,
    inverseLabel: r.inverseLabel,
    sourceTypeId: r.sourceTypeId ?? "",
    targetTypeId: r.targetTypeId ?? "",
    cardinality: (r.cardinality === "one-to-one"
      ? "one_to_one"
      : r.cardinality === "one-to-many"
      ? "one_to_many"
      : "many_to_many") as RelationType["cardinality"],
  };
}

/** Les relations réelles d'un coffre sont ses champs `relation` : une par champ, du type porteur vers le type ciblé. */
export function relationTypesOf(types: EntityType[]): RelationType[] {
  return types.flatMap((t) =>
    t.fields.flatMap((f) =>
      f.kind === "relation" && f.targetTypeId
        ? [{
            id: `${t.id}:${f.id}`,
            forwardLabel: f.label,
            inverseLabel: "",
            sourceTypeId: t.id,
            targetTypeId: f.targetTypeId,
            cardinality: f.cardinality,
          }]
        : [],
    ),
  );
}

export const CARDINALITY_LABEL: Record<Cardinality, string> = {
  one_to_one: "1:1",
  one_to_many: "1:N",
  many_to_many: "N:N",
};
