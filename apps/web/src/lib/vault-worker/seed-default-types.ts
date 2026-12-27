/**
 * seed-default-types — idempotent seeding of canonical entity types and
 * their default relations into the vault DB.
 *
 * Stable IDs (id = name) are used so the rest of the app can reference
 * `typeId: "note"` / `typeId: "personne"` literally without a prior lookup.
 * Default seeds are marked `isSystem = 1` but remain editable from the UI.
 *
 * Mirrored from `apps/web/src/components/schemas/fixtures.ts` to keep the
 * worker bundle self-contained (no @/ alias resolution into client code).
 */

import type { Database } from "./sqlite-adapter";

interface SeedField {
  id: string;
  name: string;
  label: string;
  kind: string;
  required?: boolean;
  unique?: boolean;
  options?: { value: string; label: string; color?: string }[];
  min?: number;
  max?: number;
  currencyCode?: string;
  targetTypeId?: string;
  cardinality?: string;
}

interface SeedEntityType {
  id: string;
  name: string;
  plural: string;
  icon: string;
  color: string;
  fields: SeedField[];
  defaultPath: string;
  fileNamePattern: string;
}

interface SeedRelationType {
  id: string;
  forwardLabel: string;
  inverseLabel: string;
  sourceTypeId: string;
  targetTypeId: string;
  cardinality: "one_to_one" | "one_to_many" | "many_to_many";
}

const personneFields: SeedField[] = [
  { id: "per_name", name: "name", label: "Nom complet", kind: "text", required: true, unique: true },
  { id: "per_email", name: "email", label: "Email", kind: "email", unique: true },
  { id: "per_phone", name: "phone", label: "Téléphone", kind: "phone" },
  { id: "per_company", name: "company", label: "Entreprise", kind: "text" },
  { id: "per_role", name: "role", label: "Rôle", kind: "text" },
  // Alias list, stored as a JSON-encoded string array (e.g. `["LD","Linh"]`).
  // Indexed alongside `name` so MiniSearch resolves "@LD" → this contact.
  { id: "per_aliases", name: "aliases", label: "Alias", kind: "longtext" },
  {
    id: "per_status", name: "status", label: "Statut", kind: "select",
    options: [
      { value: "actif", label: "Actif", color: "#10B981" },
      { value: "inactif", label: "Inactif", color: "#94A3B8" },
      { value: "prospect", label: "Prospect", color: "#FBBF24" },
    ],
  },
  { id: "per_linkedin", name: "linkedin", label: "LinkedIn", kind: "url" },
  // Date d'anniversaire — utilisée par la routine système "Rappel
  // anniversaires" (alarm trigger recurAnnually) pour notifier le jour-J.
  { id: "per_birthday", name: "birthday", label: "Anniversaire", kind: "date" },
  { id: "per_avatar", name: "avatar", label: "Photo", kind: "image" },
  { id: "per_notes", name: "notes", label: "Notes", kind: "markdown" },
  { id: "per_created_at", name: "createdAt", label: "Créé le", kind: "createdAt" },
  { id: "per_updated_at", name: "updatedAt", label: "Modifié le", kind: "updatedAt" },
];

const orgaFields: SeedField[] = [
  { id: "org_name", name: "name", label: "Nom", kind: "text", required: true, unique: true },
  {
    id: "org_type", name: "type", label: "Type", kind: "select",
    options: [
      { value: "startup", label: "Startup", color: "#A78BFA" },
      { value: "pme", label: "PME", color: "#60A5FA" },
      { value: "grand_groupe", label: "Grand groupe", color: "#34D399" },
      { value: "association", label: "Association", color: "#FBBF24" },
    ],
  },
  { id: "org_website", name: "website", label: "Site web", kind: "url" },
  { id: "org_sector", name: "sector", label: "Secteur", kind: "text" },
  { id: "org_size", name: "size", label: "Taille", kind: "number" },
  { id: "org_description", name: "description", label: "Description", kind: "longtext" },
  { id: "org_logo", name: "logo", label: "Logo", kind: "image" },
  { id: "org_created_at", name: "createdAt", label: "Créé le", kind: "createdAt" },
  { id: "org_updated_at", name: "updatedAt", label: "Modifié le", kind: "updatedAt" },
];

const interactionFields: SeedField[] = [
  { id: "int_title", name: "title", label: "Titre", kind: "text", required: true },
  {
    id: "int_type", name: "type", label: "Type", kind: "select",
    options: [
      { value: "email", label: "Email", color: "#60A5FA" },
      { value: "appel", label: "Appel", color: "#34D399" },
      { value: "reunion", label: "Réunion", color: "#A78BFA" },
      { value: "message", label: "Message", color: "#FBBF24" },
    ],
  },
  { id: "int_date", name: "date", label: "Date", kind: "datetime" },
  { id: "int_duration", name: "duration", label: "Durée (min)", kind: "number" },
  { id: "int_summary", name: "summary", label: "Résumé", kind: "longtext" },
  { id: "int_next_action", name: "next_action", label: "Prochaine action", kind: "text" },
  { id: "int_created_at", name: "createdAt", label: "Créé le", kind: "createdAt" },
];

const noteFields: SeedField[] = [
  { id: "note_title", name: "title", label: "Titre", kind: "text", required: true },
  { id: "note_body", name: "body", label: "Contenu", kind: "markdown" },
  {
    id: "note_type", name: "type", label: "Type", kind: "select",
    options: [
      { value: "note", label: "Note", color: "#60A5FA" },
      { value: "ressource", label: "Ressource", color: "#34D399" },
      { value: "idee", label: "Idée", color: "#FBBF24" },
    ],
  },
  { id: "note_pinned", name: "pinned", label: "Épinglée", kind: "bool" },
  // Stores the JSON-serialized CanvasDocument for the canvas view of this
  // note. Canvas is a *view* of the note, not a separate entity, so the
  // doc lives alongside `body` on the same row. Empty/absent → render the
  // default canvas (a single block holding the note's body).
  { id: "note_canvas", name: "canvas", label: "Vue canvas", kind: "longtext" },
  // Cache of the AI-verified checklist extraction for this note. Internal
  // book-keeping for the smart-todos feature: re-running detection skips
  // the LLM call when the body hash is unchanged. JSON-encoded; see
  // `apps/web/src/hooks/useTodoSync.ts` for the schema.
  { id: "note_todo_cache", name: "todoCache", label: "Cache todos", kind: "longtext" },
  { id: "note_created_at", name: "createdAt", label: "Créé le", kind: "createdAt" },
  { id: "note_updated_at", name: "updatedAt", label: "Modifié le", kind: "updatedAt" },
];

const tagFields: SeedField[] = [
  { id: "tag_name", name: "name", label: "Nom", kind: "text", required: true, unique: true },
  { id: "tag_color", name: "color", label: "Couleur", kind: "color" },
  { id: "tag_description", name: "description", label: "Description", kind: "text" },
  { id: "tag_parent", name: "parent", label: "Parent", kind: "relation", targetTypeId: "tag", cardinality: "one_to_many" },
];

const accountFields: SeedField[] = [
  { id: "acc_name", name: "name", label: "Nom du compte", kind: "text", required: true },
  {
    id: "acc_kind", name: "kind", label: "Type", kind: "select",
    options: [
      { value: "checking", label: "Courant", color: "#60A5FA" },
      { value: "savings", label: "Épargne", color: "#34D399" },
      { value: "pea", label: "PEA", color: "#FBBF24" },
      { value: "crypto", label: "Crypto", color: "#F59E0B" },
    ],
  },
  { id: "acc_balance", name: "current_balance", label: "Solde actuel", kind: "currency", currencyCode: "EUR" },
  { id: "acc_iban", name: "iban", label: "IBAN", kind: "text" },
  { id: "acc_created_at", name: "createdAt", label: "Créé le", kind: "createdAt" },
];

const assetFields: SeedField[] = [
  { id: "ast_name", name: "name", label: "Nom", kind: "text", required: true },
  {
    id: "ast_category", name: "category", label: "Catégorie", kind: "select",
    options: [
      { value: "immo", label: "Immobilier", color: "#7C3AED" },
      { value: "action", label: "Action", color: "#2563EB" },
      { value: "crypto", label: "Crypto", color: "#D97706" },
      { value: "fond", label: "Fonds", color: "#0891B2" },
    ],
  },
  { id: "ast_value", name: "current_value", label: "Valeur actuelle", kind: "currency", currencyCode: "EUR" },
  { id: "ast_acquisition", name: "acquisition_value", label: "Valeur d'acquisition", kind: "currency", currencyCode: "EUR" },
  { id: "ast_created_at", name: "createdAt", label: "Créé le", kind: "createdAt" },
];

const loanFields: SeedField[] = [
  { id: "loan_name", name: "name", label: "Nom", kind: "text", required: true },
  { id: "loan_amount", name: "amount", label: "Montant", kind: "currency", currencyCode: "EUR" },
  { id: "loan_rate", name: "rate", label: "Taux (%)", kind: "percent" },
  { id: "loan_start", name: "start_date", label: "Début", kind: "date" },
  { id: "loan_end", name: "end_date", label: "Fin", kind: "date" },
  { id: "loan_created_at", name: "createdAt", label: "Créé le", kind: "createdAt" },
];

const snapshotFields: SeedField[] = [
  { id: "snap_date", name: "date", label: "Date", kind: "date", required: true },
  { id: "snap_net_worth", name: "net_worth", label: "Patrimoine net", kind: "currency", currencyCode: "EUR" },
  { id: "snap_total_assets", name: "total_assets", label: "Total actifs", kind: "currency", currencyCode: "EUR" },
  { id: "snap_total_debts", name: "total_debts", label: "Total dettes", kind: "currency", currencyCode: "EUR" },
  { id: "snap_notes", name: "notes", label: "Notes", kind: "longtext" },
  { id: "snap_created_at", name: "createdAt", label: "Créé le", kind: "createdAt" },
];

const canvasFields: SeedField[] = [
  { id: "canvas_name", name: "name", label: "Nom", kind: "text", required: true },
  { id: "canvas_data", name: "data", label: "Données", kind: "longtext" },
  { id: "canvas_created_at", name: "createdAt", label: "Créé le", kind: "createdAt" },
  { id: "canvas_updated_at", name: "updatedAt", label: "Modifié le", kind: "updatedAt" },
];

const routineFields: SeedField[] = [
  { id: "routine_name", name: "name", label: "Nom", kind: "text", required: true },
  { id: "routine_description", name: "description", label: "Description", kind: "longtext" },
  { id: "routine_cron", name: "cron", label: "Planification (cron)", kind: "text" },
  { id: "routine_actions", name: "actions", label: "Actions (JSON)", kind: "longtext" },
  { id: "routine_enabled", name: "enabled", label: "Activée", kind: "bool" },
  { id: "routine_template_key", name: "templateKey", label: "Modèle", kind: "text" },
  { id: "routine_trigger", name: "trigger", label: "Déclencheur (JSON)", kind: "longtext" },
  { id: "routine_conditions", name: "conditions", label: "Conditions", kind: "longtext" },
  { id: "routine_created_at", name: "createdAt", label: "Créé le", kind: "createdAt" },
  { id: "routine_updated_at", name: "updatedAt", label: "Modifié le", kind: "updatedAt" },
];

const todoFields: SeedField[] = [
  { id: "todo_text", name: "text", label: "Texte", kind: "text", required: true },
  { id: "todo_done", name: "done", label: "Fait", kind: "bool" },
  // Source linkage — the note this todo was extracted from. Optional because
  // a todo can also be created standalone from the /todos page.
  { id: "todo_source_note", name: "sourceNoteId", label: "Note source", kind: "text" },
  // JSON-encoded `{ start, end, blockId? }` so we know where in the note's
  // markdown the corresponding `- [ ]` line lives. Used to flip the checkbox
  // back when the user toggles the todo from the TODO panel.
  { id: "todo_source_range", name: "sourceLineRange", label: "Plage source", kind: "longtext" },
  { id: "todo_due", name: "dueDate", label: "Échéance", kind: "date" },
  // Numeric priority 1-9 (lower = more urgent). Surfaced as a "P{n}" badge.
  // Defaults to 5 in UI when missing; not required at the storage level so
  // legacy todos created before this field existed still load.
  { id: "todo_priority", name: "priority", label: "Priorité (1-9)", kind: "number", min: 1, max: 9 },
  // Pastille importance — qualitative urgency. Distinct from `priority` (a
  // number for sorting); importance drives the colored dot at the row's
  // left edge and the "Mes priorités" widget filter.
  {
    id: "todo_importance", name: "importance", label: "Importance", kind: "select",
    options: [
      { value: "low", label: "Basse", color: "#22C55E" },
      { value: "medium", label: "Moyenne", color: "#FBBF24" },
      { value: "high", label: "Haute", color: "#F97316" },
      { value: "critical", label: "Critique", color: "#EF4444" },
    ],
  },
  // Rappel one-shot: l'engine génère automatiquement une AutomationConfig
  // `reminder:<id>` quand reminderAt est défini et reminderFiredAt vide. Une
  // fois fire, reminderFiredAt est écrit côté worker pour empêcher tout
  // rejeu (catch-up boot, hot reload, etc.).
  { id: "todo_reminder_at", name: "reminderAt", label: "Rappel — date/heure", kind: "datetime" },
  { id: "todo_reminder_text", name: "reminderText", label: "Rappel — message", kind: "longtext" },
  { id: "todo_reminder_fired_at", name: "reminderFiredAt", label: "Rappel envoyé le", kind: "datetime" },
  { id: "todo_created_at", name: "createdAt", label: "Créé le", kind: "createdAt" },
  { id: "todo_updated_at", name: "updatedAt", label: "Modifié le", kind: "updatedAt" },
];

const habitFields: SeedField[] = [
  { id: "habit_name", name: "name", label: "Nom", kind: "text", required: true },
  // Emoji affiché sur la tuile de la carte (texte libre, un seul glyphe).
  { id: "habit_icon", name: "icon", label: "Emoji", kind: "text" },
  { id: "habit_color", name: "color", label: "Couleur", kind: "color" },
  // Check-ins requis pour valider une période (1 = simple coche).
  { id: "habit_target", name: "target", label: "Objectif / période", kind: "number", min: 1, max: 50 },
  { id: "habit_unit", name: "unit", label: "Unité", kind: "text" },
  { id: "habit_period", name: "period", label: "Période", kind: "select", options: [{ value: "day", label: "Jour" }, { value: "week", label: "Semaine" }, { value: "month", label: "Mois" }] },
  // Heures entre deux rappels push (0 = aucun, 24 = une fois par jour).
  { id: "habit_remind_every", name: "remindEvery", label: "Rappel toutes les (h)", kind: "number", min: 0, max: 24 },
  { id: "habit_remind_from", name: "remindFrom", label: "Rappels dès (h)", kind: "number", min: 0, max: 23 },
  { id: "habit_remind_to", name: "remindTo", label: "Rappels jusqu'à (h)", kind: "number", min: 0, max: 23 },
  // Map JSON `{ "YYYY-MM-DD": count }` — le schéma IPC n'accepte pas
  // d'objet imbriqué dans `fields`, donc la map voyage en string. Voir
  // `apps/web/src/lib/habits/habitData.ts` pour la (dé)sérialisation.
  { id: "habit_checkins", name: "checkins", label: "Check-ins (JSON)", kind: "longtext" },
  { id: "habit_archived", name: "archived", label: "Archivée", kind: "bool" },
  { id: "habit_created_at", name: "createdAt", label: "Créé le", kind: "createdAt" },
  { id: "habit_updated_at", name: "updatedAt", label: "Modifié le", kind: "updatedAt" },
];

export const EMAIL_AI_CACHE_TYPE_ID = "email_ai_cache";

const emailAiCacheFields: SeedField[] = [
  { id: "eac_thread_id", name: "threadId", label: "Gmail thread ID", kind: "text", required: true },
  { id: "eac_account_email", name: "accountEmail", label: "Compte Gmail", kind: "email" },
  { id: "eac_category", name: "aiCategory", label: "Catégorie IA", kind: "text" },
  { id: "eac_category_confidence", name: "aiCategoryConfidence", label: "Confiance", kind: "number" },
  { id: "eac_category_runs", name: "aiCategoryRuns", label: "Passes IA", kind: "number" },
  { id: "eac_category_at", name: "aiCategoryAt", label: "Classifié le", kind: "number" },
  { id: "eac_summary", name: "aiSummary", label: "Résumé IA", kind: "text" },
  { id: "eac_summary_fp", name: "aiSummaryFp", label: "Fingerprint résumé", kind: "text" },
  { id: "eac_summary_at", name: "aiSummaryAt", label: "Résumé le", kind: "number" },
];

export const MAIL_COMMITMENT_TYPE_ID = "mail_commitment";

const mailCommitmentFields: SeedField[] = [
  { id: "mc_thread_id", name: "threadId", label: "Gmail thread ID", kind: "text", required: true },
  { id: "mc_account_email", name: "accountEmail", label: "Compte Gmail", kind: "email" },
  { id: "mc_subject", name: "subject", label: "Objet", kind: "text" },
  { id: "mc_items", name: "items", label: "Engagements (JSON)", kind: "longtext" },
  { id: "mc_fp", name: "fingerprint", label: "Empreinte du fil", kind: "text" },
  { id: "mc_at", name: "analyzedAt", label: "Analysé le", kind: "number" },
];

export const COOLING_MARK_TYPE_ID = "cooling_mark";

// Refroidissement : date de rallumage, de mise en cendres ou du dernier feu de camp, par référence.
const coolingMarkFields: SeedField[] = [
  { id: "cm_ref", name: "ref", label: "Référence", kind: "text", required: true },
  { id: "cm_at", name: "at", label: "Date", kind: "number" },
];

export const MAIL_ANNOTATION_TYPE_ID = "mail_annotation";

// Repères perso posés sur un fil : jamais envoyés à Gmail, invisibles des correspondants.
const mailAnnotationFields: SeedField[] = [
  { id: "ma_thread_id", name: "threadId", label: "Gmail thread ID", kind: "text", required: true },
  { id: "ma_account_email", name: "accountEmail", label: "Compte Gmail", kind: "email" },
  { id: "ma_title", name: "title", label: "Objet perso", kind: "text" },
  { id: "ma_note", name: "note", label: "Note privée", kind: "longtext" },
  { id: "ma_highlights", name: "highlights", label: "Passages surlignés (JSON)", kind: "longtext" },
  { id: "ma_at", name: "updatedAt", label: "Modifié le", kind: "number" },
];

export const MAIL_TICKET_TYPE_ID = "mail_ticket";

// Lien fil ↔ ticket Numérisk. Délié = drapeau, pas suppression : l'autre appareil doit l'apprendre.
const mailTicketFields: SeedField[] = [
  { id: "mt_thread_id", name: "threadId", label: "Gmail thread ID", kind: "text", required: true },
  { id: "mt_account_email", name: "accountEmail", label: "Compte Gmail", kind: "email" },
  { id: "mt_key", name: "key", label: "Clé du ticket", kind: "text", required: true },
  { id: "mt_title", name: "title", label: "Titre", kind: "text" },
  { id: "mt_state", name: "state", label: "Catégorie de la colonne", kind: "text" },
  { id: "mt_column", name: "column", label: "Colonne", kind: "text" },
  { id: "mt_assignee", name: "assignee", label: "Responsable", kind: "text" },
  { id: "mt_subject", name: "subject", label: "Objet du mail", kind: "text" },
  { id: "mt_off", name: "off", label: "Délié", kind: "boolean" },
  { id: "mt_at", name: "updatedAt", label: "Modifié le", kind: "number" },
];

export const MAIL_RETURN_TYPE_ID = "mail_return";

// Échéance d'un fil reporté ou à relancer. Le serveur lit ces champs dans l'op-log (`parseReturn`, push-backend.mjs).
const mailReturnFields: SeedField[] = [
  { id: "mr_thread_id", name: "threadId", label: "Gmail thread ID", kind: "text", required: true },
  { id: "mr_account_email", name: "accountEmail", label: "Compte Gmail", kind: "email" },
  { id: "mr_kind", name: "kind", label: "Nature", kind: "text" },
  { id: "mr_until", name: "until", label: "Échéance", kind: "number" },
  { id: "mr_subject", name: "subject", label: "Objet", kind: "text" },
  { id: "mr_from", name: "from", label: "Expéditeur", kind: "text" },
  { id: "mr_message_count", name: "messageCount", label: "Messages à la pose", kind: "number" },
  { id: "mr_at", name: "at", label: "Posé le", kind: "number" },
];

const vaultMountFields: SeedField[] = [
  { id: "vm_label", name: "label", label: "Nom affiché", kind: "text", required: true },
  { id: "vm_server_url", name: "serverUrl", label: "URL du serveur", kind: "text", required: true },
  { id: "vm_vault_key", name: "vaultKey", label: "Clé du coffre", kind: "text" },
  { id: "vm_token", name: "token", label: "Jeton d'accès", kind: "text" },
];

export const TEMPLATE_TYPE_ID = "template";
export const TEMPLATE_FOLDER = "Modèles";
// Horodatage des modèles de départ intacts : toute édition ou suppression réelle le bat en LWW.
export const TEMPLATE_SEED_TS = "2000-01-01T00:00:00.000Z";

// `frontmatter` : objet sérialisé en JSON, le YAML plat du miroir ne garde pas les objets imbriqués.
const templateFields: SeedField[] = [
  { id: "tpl_name", name: "name", label: "Nom", kind: "text", required: true },
  { id: "tpl_description", name: "description", label: "Description", kind: "text" },
  { id: "tpl_icon", name: "icon", label: "Icône", kind: "text" },
  { id: "tpl_entity_type", name: "entityType", label: "Type cible", kind: "text" },
  { id: "tpl_frontmatter", name: "frontmatter", label: "Champs initiaux (JSON)", kind: "text" },
];

const goalFields: SeedField[] = [
  { id: "goal_name", name: "name", label: "Objectif", kind: "text", required: true },
  { id: "goal_target", name: "target_amount", label: "Montant cible", kind: "currency", currencyCode: "EUR" },
  { id: "goal_current", name: "current_amount", label: "Montant actuel", kind: "currency", currencyCode: "EUR" },
  { id: "goal_deadline", name: "deadline", label: "Échéance", kind: "date" },
  {
    id: "goal_status", name: "status", label: "Statut", kind: "select",
    options: [
      { value: "en_cours", label: "En cours", color: "#60A5FA" },
      { value: "atteint", label: "Atteint", color: "#10B981" },
      { value: "abandonne", label: "Abandonné", color: "#EF4444" },
    ],
  },
  { id: "goal_created_at", name: "createdAt", label: "Créé le", kind: "createdAt" },
];

export const DEFAULT_ENTITY_TYPES: SeedEntityType[] = [
  { id: "personne", name: "Personne", plural: "Personnes", icon: "User", color: "#6366F1", fields: personneFields, defaultPath: "Contacts", fileNamePattern: "{name}" },
  { id: "organisation", name: "Organisation", plural: "Organisations", icon: "Building2", color: "#0EA5E9", fields: orgaFields, defaultPath: "Contacts/Organisations", fileNamePattern: "{name}" },
  { id: "interaction", name: "Interaction", plural: "Interactions", icon: "MessageCircle", color: "#10B981", fields: interactionFields, defaultPath: "Interactions", fileNamePattern: "{date}-{title}" },
  { id: "note", name: "Note", plural: "Notes", icon: "FileText", color: "#F59E0B", fields: noteFields, defaultPath: "Notes", fileNamePattern: "{title}" },
  { id: "tag", name: "Tag", plural: "Tags", icon: "Tag", color: "#64748B", fields: tagFields, defaultPath: "Tags", fileNamePattern: "{name}" },
  { id: "account", name: "Account", plural: "Accounts", icon: "Wallet", color: "#4F8EF7", fields: accountFields, defaultPath: "Finance/Accounts", fileNamePattern: "{name}" },
  { id: "asset", name: "Asset", plural: "Assets", icon: "TrendingUp", color: "#10B981", fields: assetFields, defaultPath: "Finance/Assets", fileNamePattern: "{name}" },
  { id: "loan", name: "Loan", plural: "Loans", icon: "CreditCard", color: "#EF4444", fields: loanFields, defaultPath: "Finance/Loans", fileNamePattern: "{name}" },
  { id: "snapshot", name: "Snapshot", plural: "Snapshots", icon: "BarChart2", color: "#06B6D4", fields: snapshotFields, defaultPath: "Finance/Snapshots", fileNamePattern: "{date}" },
  { id: "goal", name: "Goal", plural: "Goals", icon: "Target", color: "#F97316", fields: goalFields, defaultPath: "Finance/Goals", fileNamePattern: "{name}" },
  { id: "canvas", name: "Canvas", plural: "Canvas", icon: "SquaresFour", color: "#0EA5E9", fields: canvasFields, defaultPath: "Canvas", fileNamePattern: "{name}" },
  { id: "routine", name: "Routine", plural: "Routines", icon: "Lightning", color: "#F59E0B", fields: routineFields, defaultPath: "Routines", fileNamePattern: "{name}" },
  { id: "todo", name: "Todo", plural: "Todos", icon: "CheckSquare", color: "#22C55E", fields: todoFields, defaultPath: "Todos", fileNamePattern: "{text}" },
  { id: "habit", name: "Habitude", plural: "Habitudes", icon: "GridNine", color: "#8B5CF6", fields: habitFields, defaultPath: "Habitudes", fileNamePattern: "{name}" },
  { id: "vault_mount", name: "vault_mount", plural: "vault_mounts", icon: "Plugs", color: "#8b5cf6", fields: vaultMountFields, defaultPath: "VaultMounts", fileNamePattern: "{label}" },
  { id: EMAIL_AI_CACHE_TYPE_ID, name: "email_ai_cache", plural: "email_ai_cache", icon: "Brain", color: "#6366F1", fields: emailAiCacheFields, defaultPath: "@system/email-ai", fileNamePattern: "{threadId}" },
  { id: MAIL_COMMITMENT_TYPE_ID, name: "mail_commitment", plural: "mail_commitment", icon: "Handshake", color: "#6366F1", fields: mailCommitmentFields, defaultPath: "@system/mail-commitments", fileNamePattern: "{threadId}" },
  { id: MAIL_ANNOTATION_TYPE_ID, name: "mail_annotation", plural: "mail_annotation", icon: "NotePencil", color: "#6366F1", fields: mailAnnotationFields, defaultPath: "@system/mail-annotations", fileNamePattern: "{threadId}" },
  { id: MAIL_TICKET_TYPE_ID, name: "mail_ticket", plural: "mail_ticket", icon: "Kanban", color: "#6366F1", fields: mailTicketFields, defaultPath: "@system/mail-tickets", fileNamePattern: "{key}" },
  { id: MAIL_RETURN_TYPE_ID, name: "mail_return", plural: "mail_return", icon: "Clock", color: "#6366F1", fields: mailReturnFields, defaultPath: "@system/mail-returns", fileNamePattern: "{threadId}" },
  { id: COOLING_MARK_TYPE_ID, name: "cooling_mark", plural: "cooling_mark", icon: "Snowflake", color: "#6366F1", fields: coolingMarkFields, defaultPath: "@system/cooling", fileNamePattern: "{ref}" },
  { id: TEMPLATE_TYPE_ID, name: "Modèle", plural: "Modèles", icon: "FileDashed", color: "#64748B", fields: templateFields, defaultPath: TEMPLATE_FOLDER, fileNamePattern: "{name}" },
];

export const DEFAULT_RELATION_TYPES: SeedRelationType[] = [
  { id: "rel_personne_org", forwardLabel: "travaille chez", inverseLabel: "emploie", sourceTypeId: "personne", targetTypeId: "organisation", cardinality: "many_to_many" },
  { id: "rel_interaction_personne", forwardLabel: "implique", inverseLabel: "a participé à", sourceTypeId: "interaction", targetTypeId: "personne", cardinality: "many_to_many" },
  { id: "rel_asset_account", forwardLabel: "détenu dans", inverseLabel: "contient", sourceTypeId: "asset", targetTypeId: "account", cardinality: "many_to_many" },
  { id: "rel_loan_asset", forwardLabel: "finance", inverseLabel: "financé par", sourceTypeId: "loan", targetTypeId: "asset", cardinality: "one_to_many" },
  { id: "rel_todo_note", forwardLabel: "extraite de", inverseLabel: "contient la todo", sourceTypeId: "todo", targetTypeId: "note", cardinality: "many_to_many" },
];

/**
 * Seed default entity types and relation types into the vault DB.
 * Idempotent: existing rows are left untouched (INSERT OR IGNORE).
 * Stable IDs (id = name) so callers can reference `typeId: "note"` directly.
 */
export function seedDefaults(db: Database, vaultId: string, ts: string): void {
  for (const t of DEFAULT_ENTITY_TYPES) {
    db.run(
      `INSERT OR IGNORE INTO entity_type
         (id, vaultId, name, plural, icon, color, fields,
          defaultPath, fileNamePattern,
          validations, workflowIds, isSystem, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', '[]', 1, ?, ?)`,
      [
        t.id,
        vaultId,
        t.name,
        t.plural,
        t.icon,
        t.color,
        JSON.stringify(t.fields),
        t.defaultPath,
        t.fileNamePattern,
        ts,
        ts,
      ],
    );
  }

  // Un type reçu par la synchro avant la mise à jour de cet appareil y est arrivé comme une base ordinaire.
  db.run(`UPDATE entity_type SET isSystem = 1 WHERE id = ? AND isSystem = 0`, [MAIL_RETURN_TYPE_ID]);

  for (const r of DEFAULT_RELATION_TYPES) {
    db.run(
      `INSERT OR IGNORE INTO relation_type
         (id, vaultId, forwardLabel, inverseLabel, sourceTypeId, targetTypeId,
          cardinality, fields, isSystem, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, '[]', 1, ?, ?)`,
      [
        r.id,
        vaultId,
        r.forwardLabel,
        r.inverseLabel,
        r.sourceTypeId,
        r.targetTypeId,
        r.cardinality.toUpperCase(),
        ts,
        ts,
      ],
    );
  }
}
