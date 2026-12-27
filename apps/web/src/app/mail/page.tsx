import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { Spinner, TabsRoot, TabList, Tab } from "@heroui/react";
import { Badge, Button, EmptyState, Skeleton, Checkbox } from "@supernote/ui";
import {
  MagnifyingGlass,
  PencilSimple,
  Trash,
  EnvelopeOpen,
  X,
  CaretDoubleRight,
  CaretDoubleLeft,
  MagicWand,
  ArrowsClockwise,
  Faders,
  Keyboard,
  Confetti,
  ArrowClockwise,
  ArrowCounterClockwise,
  ArrowLineUp,
  Check,
  Hourglass,
  ListChecks,
  Sparkle,
  ChatCircleDots,
  Funnel,
  TextAlignLeft,
  Tag,
  CalendarBlank,
  Spiral,
  Fire,
  CaretDown,
  AddressBook,
  Rows,
  Tray,
  PaperPlaneTilt,
  NotePencil,
  WarningOctagon,
  EnvelopeSimple,
  ArrowSquareOut,
} from "@phosphor-icons/react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { createPortal } from "react-dom";
import { TOPBAR_SEARCH_SLOT } from "@/components/shell/TopBar";
import { useSettings } from "@/components/settings/SettingsContext";
import { MAIL_SYNC_REQUEST_EVENT, useMailSyncAge } from "@/components/mail/MailSyncAge";
import { AppShell, MobileSheet, useMobileTitle, useMobileFab, useMobileHeaderActions, useMobileBack, useMobileBottomBar, useMobileTopBar, usePagePanel } from "@/components/shell";
import { TodayPanel } from "@/components/agenda/TodayPanel";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useGmailConnected } from "@/hooks/useGmailConnected";
import { useConfirm } from "@/hooks/usePrompt";
import { EmailThreadView, type EmailThreadHandle, type ThreadParts } from "@/components/mail/EmailThreadView";
import { MailConsoleBar } from "@/components/mail/MailConsoleBar";
import { useSelfNotes } from "@/components/mail/useSelfNotes";
import { awaitsMyReply } from "@/lib/mail-awaiting";
import { SUBJECT_PREFIX, rememberSubjectTally, strayReplies as strayRepliesOf, subjectTally, tourDeTable } from "@/lib/mail-tour";
import { TourDeTable } from "@/components/mail/TourDeTable";
import { useSubjectThreads } from "@/components/mail/useSubjectThreads";
import { useTourTallies } from "@/components/mail/useTourTallies";
import { AGENDA_HORIZON_MS, meetingAgendas, meetingWhen, topicsWithPeople, type MeetingAgenda, type PersonTopics } from "@/lib/mail-agenda";
import { MeetingAgendaStrip } from "@/components/mail/MeetingAgendaStrip";
import { PersonTopicsBanner } from "@/components/mail/PersonTopicsBanner";
import { AttachmentGallery, type GalleryScope } from "@/components/mail/AttachmentGallery";
import { useAgendaData } from "@/components/agenda/useAgendaData";
import { MAIL_SENT_EVENT } from "@/lib/mail-outgoing";
import { MailOverlayList, type MailCool } from "@/components/mail/MailOverlayList";
import { useCoolingMarks } from "@/components/cooling/useCoolingMarks";
import { coldForDays, coolStage, markRef, touchedAtOf } from "@/lib/cooling";
import { setCoolingMarks } from "@/lib/cooling-marks";
import { cendresOps, resolveCendresLabelId } from "@/lib/mail-cendres";
import { useColdCount } from "@/components/cooling/useColdCount";
import { MailGroupList } from "@/components/mail/MailGroupList";
import { useAwaitingOthers } from "@/components/mail/useAwaitingOthers";
import { ThreadDossier, threadCorrespondent, useThreadContact } from "@/components/mail/ThreadDossier";
import { useCaptureEmail } from "@/components/mail/useCaptureEmail";
import { CaptureEmailModal } from "@/components/mail/CaptureEmailModal";
import { ComposeModal, type ComposeRestore } from "@/components/mail/ComposeModal";
import { MailEisenhowerBoard, type MailTodoCard } from "@/components/mail/MailEisenhowerBoard";
import { MailShortcutsHelp } from "@/components/mail/MailShortcutsHelp";
import { MailLabelsManager } from "@/components/mail/MailLabelsManager";
import { MailSearchBar } from "@/components/mail/MailSearchBar";
import { SnoozeMenu } from "@/components/mail/SnoozeMenu";
import { ThreadPreview } from "@/components/mail/ThreadPreview";
import { MailRowSheet } from "@/components/mail/MailRowSheet";
import { MailBulkBar } from "@/components/mail/MailBulkBar";
import { LabelPicker } from "@/components/mail/LabelPicker";
import { usePullToRefresh } from "@/components/mail/usePullToRefresh";
import { SwipeableRow, type SwipeAction } from "@/components/mail/SwipeableRow";
import type { ForwardPrefill } from "@/lib/mail-forward";
import { holdKeys, keysHeld } from "@/components/command/HeldKeys";
import { ownsKeyboard, useMailKeyboard } from "@/components/mail/useMailKeyboard";
import { ActiveTunnel, CampfireTunnel } from "@/components/tunnel/Tunnel";
import type { TunnelEntry } from "@/components/tunnel/useTunnelQueue";
import { useMailList, DEFAULT_MAIL_QUERY } from "@/components/mail/useMailList";
import { openTicketPanel } from "@/lib/numerisk/panel";
import { useMailAnnotations } from "@/components/mail/useMailAnnotations";
import { useMailMirror } from "@/components/mail/useMailMirror";
import { useMailDrafts } from "@/components/mail/useMailDrafts";
import { MAIL_COMPOSE_EVENT, shortcutKey, type MailActionId, type MailContext } from "@/lib/mail-shortcuts";
import {
  hasGmailToken,
  gmailReconnectRequired,
  GMAIL_AUTH_EVENT,
  addThreadLabel,
  modifyThreadLabels,
  markThreadRead,
  markThreadUnread,
  toggleStar,
  updateLabel,
  createLabel,
  deleteLabel,
  type EmailThread,
  type GmailLabel,
  type GmailLabelColor,
  type ThreadListItem,
  buildGmailThreadUrl,
  fetchOutgoingAttachment,
  type EmailAttachment,
} from "@/lib/gmail";
import type { PendingAttachment } from "@/lib/mail-attachments";
import {
  removeSnooze,
  addSnooze,
  loadSnoozed,
  type SnoozeEntry,
  MAIL_SNOOZE_EVENT,
  applyTriage,
  undoTriage,
  actionToLabelOps,
  undoLabelOps,
  canTriage,
  type LabelOps,
  INBOX_LABEL,
  DEFAULT_SNOOZE_PRESET,
  type TriageAction,
} from "@/lib/mail-triage";
import { buildMailOverlay, type OverlayRow } from "@/lib/mail-overlay";
import { isLegacyMail, setLegacyMail } from "@/lib/mail-layout";
import { useNumerisk } from "@/lib/numerisk/session";
import { ConversationList } from "@/components/mail/dossier/ConversationList";
import { DossierColumn, DossierGist, DossierRail, type DossierProps } from "@/components/mail/dossier/DossierColumn";
import { DossierLayout, FilterEmpty } from "@/components/mail/dossier/DossierLayout";
import { FilterBar } from "@/components/mail/dossier/FilterBar";
import { isSelfNote, itemOfThread } from "@/components/mail/dossier/MailWait";
import { ThreadFrame, ThreadFramePreview } from "@/components/mail/dossier/ThreadFrame";
import { ThreadToolbar } from "@/components/mail/dossier/ThreadToolbar";
import { ViewMenu, ViewSheet } from "@/components/mail/dossier/ViewMenu";
import { useMailColumns } from "@/components/mail/dossier/useMailColumns";
import { plainRows, useMailFilters, type MailFilter } from "@/components/mail/dossier/useMailFilters";
import {
  mirrorAvailable,
  mirrorApplyMutation,
  mirrorCancelOutbox,
  MAIL_MIRROR_RECEIVED_EVENT,
  type MirrorMutation,
} from "@/lib/mail-mirror";
import { ensureThread, mailSyncFailureLabel, prefetchThreadBodies, PREFETCH_THREAD_COUNT, syncFailureOf } from "@/lib/mail-sync";
import { gmailHasRoom, gmailUnits } from "@/lib/gmail-budget";
import { isWorkerReady } from "@/lib/trpc/browser-link";
import { hasWorkerBackend, trpcVanillaClient } from "@/lib/trpc/client";
import { TODO_TYPE_ID } from "@/hooks/useTodoSync";
import { isAiConfigured } from "@/lib/mail-ai";
import { toggleRowSelection, pruneSelection } from "@/lib/mail-selection";
import {
  muteThread,
  loadMutedThreads,
  loadBlockedSenders,
  threadsToAutoArchive,
} from "@/lib/mail-mute";
import { pushSearchHistory, isEmptyQuery, mailFolderOf, MAIL_FOLDERS, type MailFolderId } from "@/lib/mail-search";
import { bumpTriaged, loadStats, MAIL_STATS_EVENT } from "@/lib/mail-stats";
import {
  resolveTodoLabelIds,
  todoLabelIdSet,
  quadrantOfLabels,
  ensureTodoLabels,
  todoLabelChange,
  applyLabelChange,
  migrateLegacyTodoBindings,
  hasLegacyTodoBindings,
  type EisenhowerQuadrant,
} from "@/lib/mail-eisenhower";
import {
  loadGroups,
  filterInboxItems,
  filterGroupItems,
  groupTabKey,
  groupIdFromTab,
  flatLabelIdsForTab,
  seedDefaultGroups,
  MAIL_GROUPS_EVENT,
  type MailGroup,
} from "@/lib/mail-groups";
import { MailGroupsManager } from "@/components/mail/MailGroupsManager";
import { MailOutboxBadge } from "@/components/mail/MailOutboxBadge";
import { MailOutgoingBadge } from "@/components/mail/MailOutgoingBadge";
import { MailFollowupBadge } from "@/components/mail/MailFollowupBadge";
import { MailSnoozedBadge } from "@/components/mail/MailSnoozedBadge";
import { GmailReconnectBanner } from "@/components/mail/GmailReconnectBanner";
import { PushPromptBanner } from "@/components/mail/PushPromptBanner";
import { useMailAutoLabel } from "@/components/mail/useMailAutoLabel";
import { useMailSummaries } from "@/components/mail/useMailSummaries";
import {
  buildMailSections,
  flattenSections,
  loadCollapsedSections,
  saveCollapsedSections,
  type MailSectionId,
} from "@/lib/mail-sections";
import { MailRulesManager } from "@/components/mail/MailRulesManager";
import {
  loadRules,
  matchRules,
  bumpApplied,
  recordAction,
  suggestRules,
  MAIL_RULES_EVENT,
} from "@/lib/mail-rules";
import { confidenceThreshold } from "@/lib/mail-autolabel";
import { prefersReducedMotion } from "@/lib/motion";
import { useActionFeedback, FeedbackIcon } from "@/lib/action-feedback";
import { useToast, Tooltip, DropdownMenu, type DropdownMenuItem } from "@supernote/ui";
import { useNewInboxNote } from "@/components/notes/hooks";

type GroupRow = Extract<OverlayRow, { kind: "group" }>;

/** Libellé annoncé aux lecteurs d'écran par action de triage. */
const TRIAGE_DONE_LABEL: Record<TriageAction, string> = {
  archive: "Email archivé",
  snooze: "Email reporté",
  spam: "Email signalé comme spam",
  delete: "Email supprimé",
};

/** Fils tels qu'ils étaient avant un geste, et la vue où ils se trouvaient. */
type Snapshot = { items: ThreadListItem[]; listed: ReadonlySet<string>; view: string };
/** `snoozed` : le report que le fil portait avant le geste. */
type UndoTarget = { id: string; opId: string | null; ops: LabelOps; todoId?: string; snoozed?: SnoozeEntry };
type UndoEntry =
  | { kind: "triage"; targets: UndoTarget[]; action: TriageAction; before: Snapshot; next?: string }
  | { kind: "label"; items: ThreadListItem[]; labelId: string; on: boolean; text: (count: number) => string };

const FOLDER_ICONS: Record<MailFolderId, typeof Tray> = {
  sent: PaperPlaneTilt,
  drafts: NotePencil,
  spam: WarningOctagon,
  trash: Trash,
  all: EnvelopeSimple,
};
const NO_ITEMS: ThreadListItem[] = [];
const NO_ROWS: OverlayRow[] = [];
const NO_IDS: string[] = [];

/** Pause sans j/k avant de lire d'avance les voisins du fil ouvert. */
const NEIGHBOR_PAUSE_MS = 400;

const TRIAGE_DONE_PLURAL: Record<TriageAction, string> = {
  archive: "emails archivés",
  snooze: "emails reportés",
  spam: "emails signalés comme spam",
  delete: "emails supprimés",
};

const plainUndoLabel = (count: number, action: TriageAction) =>
  count > 1 ? `${count} ${TRIAGE_DONE_PLURAL[action]}` : TRIAGE_DONE_LABEL[action];
// Un fil passé en tâche n'est pas seulement archivé : la pastille doit le dire, c'est la seule confirmation.
const undoLabelOf = (targets: readonly UndoTarget[], action: TriageAction) => {
  const tasks = targets.filter((t) => t.todoId).length;
  return tasks > 0 ? `${tasks} tâche${tasks > 1 ? "s créées" : " créée"}${targets.some((t) => t.ops.addLabelIds.length > 0) ? `, fil${tasks > 1 ? "s rangés" : " rangé"}` : ""}` : plainUndoLabel(targets.length, action);
};

const undoTextOf = (e: UndoEntry) => (e.kind === "triage" ? undoLabelOf(e.targets, e.action) : e.text(e.items.length));
const restoreSnooze = ({ threadId, until, subject, from }: SnoozeEntry) => addSnooze(threadId, until, { subject, from });

/** L'annulation sans les fils que Gmail a refusés : eux ont déjà repris leur état. */
const withoutThreads = (e: UndoEntry, ids: readonly string[]): UndoEntry | null => {
  if (e.kind === "triage") {
    const targets = e.targets.filter((t) => !ids.includes(t.id));
    return targets.length > 0 ? { ...e, targets } : null;
  }
  const items = e.items.filter((it) => !ids.includes(it.id));
  return items.length > 0 ? { ...e, items } : null;
};

/** Durée du toast « Annuler » d'une suppression : assez longue pour cliquer (6 s). */
const UNDO_TOAST_DURATION_MS = 6000;

/** Fenêtre du raccourci clavier « z » (annuler la dernière action) : 10 s. */
const UNDO_WINDOW_MS = 10000;

/**
 * Mutation mirror équivalente à une action de triage (modèle inbox zero). PAS de
 * `dropThread` : on retire seulement INBOX (le fil sort de la liste filtrée
 * INBOX) en GARDANT la ligne, pour que l'« Annuler » puisse la re-patcher. La
 * reconciliation incrémentale récupère la place (drop) au prochain sync.
 */
function triageMutation(id: string, action: TriageAction): MirrorMutation {
  return action === "delete"
    ? { threadId: id, kind: "trash", removeLabelIds: [INBOX_LABEL] }
    : { threadId: id, kind: "modifyLabels", ...actionToLabelOps(action) };
}

/** Délai laissé au champ pour prendre le focus ; au-delà (fil sans réponse possible), la frappe retenue est rendue. */
const FIELD_FOCUS_MS = 1000;

/** Exécute une action qui ouvre un champ dans le fil affiché. */
function runIntent(h: EmailThreadHandle, intent: MailActionId, releaseKeys: () => void) {
  const opened =
    intent === "reply" ? h.focusReply() : intent === "replyAll" ? h.replyAll() : intent === "forward" ? h.forward() : h.openLabelPicker();
  void Promise.resolve(opened).finally(() => window.setTimeout(releaseKeys, FIELD_FOCUS_MS));
}

// Après un clic, le focus reste sur la ligne cliquée : sans ça, j/k affiche un
// second anneau (focus-visible) en plus du curseur clavier.
function followCursor(el: HTMLElement, rowSelector: string) {
  el.scrollIntoView({ block: "nearest" });
  const focused = document.activeElement;
  if (focused instanceof HTMLElement && focused !== el && focused.matches(rowSelector)) {
    el.focus({ preventScroll: true });
  }
}


export default function MailPage() {
  const { settings } = useSettings();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const isMobile = useIsMobile();
  const isTunnel = useLocation().pathname === "/tunnel";
  const numerisk = useNumerisk().enabled;
  const [legacy, setLegacy] = useState(isLegacyMail);
  const dossier = !legacy && !isTunnel;
  const coldCount = useColdCount();
  const coldLabel = coldCount > 0 ? `Feu de camp · ${coldCount} froid${coldCount > 1 ? "s" : ""}` : "Feu de camp";
  const tunnelMode = searchParams.get("mode") === "campfire" ? "campfire" : "active";
  const tunnelScope = searchParams.get("scope") === "all" ? "all" : "week";
  const [todayOpen, setTodayOpen] = useState(() => {
    try {
      return window.localStorage.getItem("supernote.mail.todayPanel") === "1";
    } catch {
      return false;
    }
  });
  const [todaySheet, setTodaySheet] = useState(false);
  const [viewSheet, setViewSheet] = useState<"views" | "options" | null>(null);
  const toggleToday = () =>
    setTodayOpen((open) => {
      try {
        window.localStorage.setItem("supernote.mail.todayPanel", open ? "0" : "1");
      } catch {
        /* préférence valable pour la session */
      }
      return !open;
    });
  const syncStatus = useMailSyncAge();

  const clientId = settings.googleDrive.clientId.trim();
  // Compte Gmail connecté = clé de scoping du mirror local (mail_* tables).
  const accountId = settings.gmail.connectedEmail;
  const annotations = useMailAnnotations(accountId);
  const connected = useGmailConnected();
  // Prêt du worker vault : `connected` (settings) passe à true AVANT que le
  // worker OPFS ait fini de booter. Sans ce signal, loadList se lancerait trop
  // tôt (mirror indispo → chemin live → OAuth) et ne se relancerait jamais.
  const [workerReady, setWorkerReady] = useState(
    typeof window === "undefined" ? false : isWorkerReady(),
  );
  useEffect(() => {
    if (isWorkerReady()) {
      setWorkerReady(true);
      return;
    }
    const onReady = () => setWorkerReady(true);
    window.addEventListener("supernote:vault-ready", onReady);
    return () => window.removeEventListener("supernote:vault-ready", onReady);
  }, []);
  // Adresses « à moi » (compte connecté + alias/boîtes partagées) → exclues du
  // regroupement par expéditeur dans la surcouche mail (cf. buildMailOverlay).
  const selfAddresses = useMemo(
    () => [settings.gmail.connectedEmail, ...settings.gmail.aliases],
    [settings.gmail.connectedEmail, settings.gmail.aliases],
  );

  const awaitingOthers = useAwaitingOthers(clientId, selfAddresses);
  const { captureToNote } = useCaptureEmail();
  const captureFb = useActionFeedback();
  const { toast } = useToast();
  const confirm = useConfirm();

  const [query, setQuery] = useState(DEFAULT_MAIL_QUERY);
  // Texte de recherche AFFICHÉ (vide par défaut → placeholder). La requête Gmail
  // effective (`query`) reste `in:inbox` quand le champ est vide.
  const [searchText, setSearchText] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  // Mode de recherche courant : `null` = boîte normale ; un nombre = résultats
  // LOCAUX (mirror) ; `remote` = résultats Gmail après validation.
  const [localCount, setLocalCount] = useState<number | null>(null);
  const [remoteSearch, setRemoteSearch] = useState(false);
  const searchMode = localCount !== null && !remoteSearch ? "local" : query !== DEFAULT_MAIL_QUERY ? "remote" : "none";
  const searchModeRef = useRef(searchMode);
  searchModeRef.current = searchMode;
  const folder = searchMode === "remote" ? mailFolderOf(query) : undefined;
  const inDrafts = searchMode === "remote" && /(?:^|\s)(?:in|is|label):drafts?\b/i.test(query);
  const triageAllowed = useCallback(
    (action: TriageAction | "todo", labelIds: readonly string[]) => canTriage(action, labelIds, inDrafts),
    [inDrafts],
  );
  const viewRef = useRef("");
  viewRef.current = searchMode === "local" ? `local:${searchText}` : `${searchMode}:${query}`;
  // Navigation clavier desktop : index de la ligne « curseur » dans `rows`
  // (distinct du fil ouvert). -1 = aucune sélection.
  const [selectedRowIndex, setSelectedRowIndex] = useState(-1);
  // Curseur clavier DANS un groupe ouvert (pane2).
  const [groupCursor, setGroupCursor] = useState(0);
  // Groupe ouvert : volet qui reçoit ↑/↓/↵ et les actions (← / → pour basculer).
  const [pane, setPane] = useState<"list" | "group">("group");
  const groupScrollRef = useRef<HTMLDivElement | null>(null);
  const listScrollRef = useRef<HTMLDivElement | null>(null);
  // Conteneur scrollable du fil ouvert : on s'y positionne EN BAS à l'ouverture.
  const threadScrollRef = useRef<HTMLDivElement | null>(null);
  // Anti-course : une réponse réseau plus lente qu'un souhait plus récent est
  // ignorée (jeton croissant par ouverture de fil).
  const reqRef = useRef(0);
  // Sélection multiple (desktop) : Set des threadIds cochés.
  const [selectedThreadIds, setSelectedThreadIds] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkFailure, setBulkFailure] = useState<string | null>(null);
  const selecting = isMobile && selectedThreadIds.size > 0;
  useEffect(() => {
    if (selectedThreadIds.size === 0) setBulkFailure(null);
  }, [selectedThreadIds]);

  // Onglet du pane gauche : « inbox », « todo », ou « g:<id> » (groupe).
  const [mailTab, setMailTab] = useState<string>("inbox");
  const [groups, setGroups] = useState<MailGroup[]>(() => loadGroups());
  const [groupsManagerOpen, setGroupsManagerOpen] = useState(false);
  useEffect(() => {
    const refresh = () => setGroups(loadGroups());
    window.addEventListener(MAIL_GROUPS_EVENT, refresh);
    return () => window.removeEventListener(MAIL_GROUPS_EVENT, refresh);
  }, []);
  // Nouvel affichage : « inbox » est la liste à plat, l'ancienne vue en sections y devient l'onglet « grouped ».
  const flat = dossier && mailTab === "inbox";
  const sectioned = mailTab === (dossier ? "grouped" : "inbox");
  // Refs lues par les reconstructions d'overlay (callbacks stables).
  const flatRef = useRef(flat);
  flatRef.current = flat;
  const mailTabRef = useRef(mailTab);
  const groupsRef = useRef(groups);
  useEffect(() => {
    mailTabRef.current = mailTab;
  }, [mailTab]);
  useEffect(() => {
    groupsRef.current = groups;
  }, [groups]);
  // Groupe actif supprimé (depuis le manager) → repli sur l'inbox.
  useEffect(() => {
    const gid = groupIdFromTab(mailTab);
    if (gid !== null && !groups.some((g) => g.id === gid)) setMailTab("inbox");
  }, [mailTab, groups]);


  const [selectedGroup, setSelectedGroup] = useState<GroupRow | null>(null);
  const [gallery, setGallery] = useState<GalleryScope | null>(null);
  const selectedGroupLabelId =
    selectedGroup?.groupType === "label"
      ? selectedGroup.key.replace(/^label:/, "").replace(/#star$/, "")
      : undefined;
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const selectedThreadIdRef = useRef(selectedThreadId);
  selectedThreadIdRef.current = selectedThreadId;
  // Fil ouvert : la liste se réduit à un rail ; `peekList` la déplie par-dessus.
  const [peekList, setPeekList] = useState(false);
  const [thread, setThread] = useState<EmailThread | null>(null);
  // Ligne de liste du fil demandé : elle le représente tant que `thread` n'est pas arrivé.
  const [openedItem, setOpenedItem] = useState<ThreadListItem | null>(null);
  const openItem = openedItem?.id === selectedThreadId ? openedItem : null;
  /** Le Tunnel montre aussi des fils absents de la liste : leur objet vient de sa file. */
  const tunnelSubjectRef = useRef("");
  // Compteur : chaque « . » demande à la liste d'ouvrir le menu de la ligne sous le curseur.
  const [rowMenuRequest, setRowMenuRequest] = useState(0);
  const openSubject = selectedThreadId
    ? annotations.get(selectedThreadId)?.title || (thread?.messages[0] ?? openItem)?.subject || (thread || openItem ? "(sans objet)" : "Email")
    : null;
  useMobileTitle(
    isMobile ? (openSubject ?? folder?.label ?? "Mail") : null,
    isMobile && !openSubject
      ? syncStatus.syncing
        ? "Synchronisation…"
        : syncStatus.failed
          ? `${syncStatus.failed} — tirer pour réessayer`
          : syncStatus.age
      : null,
  );
  const [threadError, setThreadError] = useState<string | null>(null);
  const threadRef = useRef<EmailThreadHandle>(null);

  const [captureOpen, setCaptureOpen] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  // Cible du menu « Reporter à… » (raccourci `h`, menu contextuel, mobile).
  const [snoozeTarget, setSnoozeTarget] = useState<{ ids: string[]; subject: string } | null>(null);
  const [labelTarget, setLabelTarget] = useState<{ ids: string[]; rect: DOMRect } | null>(null);
  const bulkLabelRef = useRef<HTMLButtonElement>(null);
  // Feuille d'actions mobile (appui long sur une ligne).
  const [sheetItem, setSheetItem] = useState<ThreadListItem | null>(null);
  // Assistant de boîte (questions en langage naturel, IA locale).
  // Règles locales + propositions issues des gestes répétés.
  const [rulesOpen, setRulesOpen] = useState(false);
  const [labelsManagerOpen, setLabelsManagerOpen] = useState(false);
  const [suggestionCount, setSuggestionCount] = useState(0);
  useEffect(() => {
    const refresh = () => setSuggestionCount(suggestRules().length);
    refresh();
    window.addEventListener(MAIL_RULES_EVENT, refresh);
    return () => window.removeEventListener(MAIL_RULES_EVENT, refresh);
  }, []);
  // Valeurs initiales du compose (transfert → objet/corps pré-remplis).
  const [composeInitial, setComposeInitial] = useState<Omit<ForwardPrefill, "attachments"> & {
    attachments?: PendingAttachment[];
    /** Pièces du message transféré qui n'ont pas pu être reprises. */
    missing?: string[];
    restore?: ComposeRestore;
  }>({ subject: "", body: "" });
  // Annonce vocale (lecteurs d'écran) du résultat de la dernière action.
  const [liveMessage, setLiveMessage] = useState("");
  // Compteur « traités aujourd'hui » (écran inbox zero).
  const [dayStats, setDayStats] = useState(() => loadStats());
  useEffect(() => {
    const refresh = () => setDayStats(loadStats());
    window.addEventListener(MAIL_STATS_EVENT, refresh);
    return () => window.removeEventListener(MAIL_STATS_EVENT, refresh);
  }, []);

  // Ouvre un compose vierge (« Nouveau message »).
  const openCompose = useCallback(() => {
    setComposeInitial({ subject: "", body: "" });
    setComposeOpen(true);
  }, []);
  useEffect(() => {
    window.addEventListener(MAIL_COMPOSE_EVENT, openCompose);
    return () => window.removeEventListener(MAIL_COMPOSE_EVENT, openCompose);
  }, [openCompose]);
  const newInboxNote = useNewInboxNote();

  // Transfert : pré-remplit le compose (objet « Fwd: … » + corps cité), To vide.
  const forwardBusyRef = useRef(false);
  const [forwardLoading, setForwardLoading] = useState(false);
  const handleForward = useCallback(
    async ({ attachments = [], ...prefill }: ForwardPrefill) => {
      // Un second déclenchement réinitialiserait le composeur déjà ouvert sur le premier.
      if (forwardBusyRef.current) return;
      let taken: PendingAttachment[] = [];
      let missing: string[] = [];
      if (attachments.length > 0 && clientId) {
        forwardBusyRef.current = true;
        setForwardLoading(true);
        // Une pièce illisible ne bloque pas le transfert : le composeur le dit avant l'envoi.
        const fetched = await Promise.allSettled(attachments.map((a) => fetchOutgoingAttachment(clientId, a)));
        taken = fetched.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
        missing = attachments.filter((_, i) => fetched[i]?.status === "rejected").map((a) => a.filename);
        forwardBusyRef.current = false;
        setForwardLoading(false);
      }
      setComposeInitial({ ...prefill, attachments: taken, missing });
      setComposeOpen(true);
    },
    [clientId],
  );

  // Action « créer » → FAB sur mobile ; masqué dans un fil, où il couvrirait
  // le composer de réponse.
  useMobileFab(
    selectedThreadId || selecting
      ? false
      : connected
        ? { icon: PencilSimple, label: "Nouveau message", onPress: openCompose }
        : null,
  );

  // Déclaré ici (et non près des autres appels IA) parce que la barre du haut
  // mobile, publiée juste en dessous, en dépend.
  const aiConfigured = useMemo(() => isAiConfigured(), [settings.ia.ollamaModel]);
  /**
   * Passe de résumés déclenchée à la main. Le hook qui la fournit dépend de la
   * liste, donc n'existe que plus bas : on publie une référence stable ici et on
   * la branche une fois le hook monté.
   */
  const runSummariesRef = useRef<() => void>(() => {});
  const runSummariesNow = useCallback(() => runSummariesRef.current(), []);

  // Recherche dans la barre du haut mobile : le champ de recherche large
  // n'existe que sur desktop, donc inaccessible au doigt.
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  // Fil ouvert : ses actions (capture comprise) vivent dans « Plus » de la barre du bas.
  const threadContact = useThreadContact(
    useMemo(
      () => (thread || openItem?.from.email.toLowerCase() === accountId.toLowerCase() ? threadCorrespondent(thread, accountId) : (openItem?.from ?? null)),
      [thread, openItem, accountId],
    ),
  );
  const [dossierSheet, setDossierSheet] = useState(false);
  // Une ligne du dossier ouvre un autre fil : la feuille ne doit pas rester par-dessus.
  useEffect(() => setDossierSheet(false), [selectedThreadId]);
  useMobileHeaderActions(
    connected && selectedThreadId
      ? threadContact
        ? [{ id: "mail-dossier", icon: AddressBook, label: "Dossier du contact", onPress: () => setDossierSheet(true) }]
        : []
      : connected && !selectedGroup
      ? [
          {
            id: "mail-search",
            icon: MagnifyingGlass,
            label: "Rechercher",
            onPress: () => {
              setMobileSearchOpen((v) => !v);
              requestAnimationFrame(() => searchInputRef.current?.focus());
            },
            active: mobileSearchOpen,
          },
          {
            id: "mail-labels",
            icon: Tag,
            label: "Gérer les labels",
            onPress: () => setLabelsManagerOpen(true),
          },
          {
            id: "mail-today",
            icon: CalendarBlank,
            label: "Aujourd'hui",
            onPress: () => setTodaySheet(true),
          },
          ...(dossier
            ? [
                { id: "mail-views", icon: Tray, label: "Boîtes et vues", onPress: () => setViewSheet("views") },
                { id: "mail-options", icon: Faders, label: "Options du mail", onPress: () => setViewSheet("options") },
              ]
            : [
                { id: "mail-tunnel", icon: Spiral, label: "Tunnel", onPress: () => navigate("/tunnel") },
                { id: "mail-campfire", icon: Fire, label: coldLabel, onPress: () => navigate("/feu-de-camp") },
              ]),
          ...(!dossier && settings.gmail.listSummary && aiConfigured
            ? [
                {
                  id: "mail-summaries",
                  icon: TextAlignLeft,
                  label: "Résumer les emails",
                  onPress: runSummariesNow,
                },
              ]
            : []),
        ]
      : [],
  );

  // Items visibles pour l'onglet ACTIF (lit des refs → callback stable).
  const computeVisible = useCallback((items: ThreadListItem[]): ThreadListItem[] => {
    // Onglet « En attente » : aucune ligne d'inbox derrière, sinon j/k/e agiraient sur des fils invisibles.
    if (mailTabRef.current === "waiting") return [];
    // Une recherche ou une boîte (Envoyés, Spam…) montre aussi les fils routés dans un groupe.
    if (searchModeRef.current === "local") return items;
    const groupId = groupIdFromTab(mailTabRef.current);
    if (groupId === null && searchModeRef.current === "remote") return items;
    if (groupId !== null) {
      return filterGroupItems(items, groupsRef.current.find((g) => g.id === groupId));
    }
    return filterInboxItems(items, groupsRef.current);
  }, []);

  const buildRows = useCallback(
    (items: ThreadListItem[], names: Map<string, string>, all = false): OverlayRow[] => {
      if (flatRef.current) return plainRows(items);
      if (all) return buildMailOverlay(items, names, selfAddresses);
      return buildMailOverlay(computeVisible(items), names, selfAddresses, flatLabelIdsForTab(mailTabRef.current, groupsRef.current));
    },
    [computeVisible, selfAddresses],
  );

  const resetSelection = useCallback(() => {
    setSelectedGroup(null);
    setSelectedThreadId(null);
    setThread(null);
  }, []);

  const list = useMailList({
    clientId,
    accountId,
    buildRows,
    onResetSelection: resetSelection,
  });
  const {
    rows,
    setRows,
    cumItems,
    setCumItems,
    labelNames,
    labelColors,
    listLoading,
    listError,
    nextPageToken,
    moreLoading,
    loadList,
    refresh: refreshList,
    rereadMirror,
    truncatedTotal,
    loadMore,
    searchLocal,
    addLabel,
    removeLabel,
  } = list;
  const correspondents = useMemo(() => cumItems.map((it) => it.from), [cumItems]);
  const selfNotes = useSelfNotes(clientId, selfAddresses[0] ?? "", cumItems.length > 0);

  // ── Sections de liste ──────────────────────────────────────────────────────
  // La liste n'est plus un ruban : elle est découpée en « Todo », « Étoilés »
  // puis en tranches de temps, chacune avec un mini-en-tête repliable (cf. Shortwave).
  // `displayRows` est la liste RÉELLEMENT affichée — donc aussi celle que
  // parcourt le clavier : sections repliées exclues, ordre identique.
  const [collapsedSections, setCollapsedSections] =
    useState<ReadonlySet<MailSectionId>>(loadCollapsedSections);
  const toggleSection = useCallback((id: MailSectionId) => {
    setCollapsedSections((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      saveCollapsedSections(next);
      return next;
    });
  }, []);
  useEffect(() => {
    seedDefaultGroups(labelNames);
  }, [labelNames]);

  const todoLabelIds = useMemo(() => resolveTodoLabelIds(labelNames), [labelNames]);
  const cendresLabelId = useMemo(() => resolveCendresLabelId(labelNames), [labelNames]);
  const coolingMarks = useCoolingMarks();
  // ⚠️ Le résultat ne doit pas recomposer les sections : une demande détectée en fond marque sa
  // ligne tout de suite, mais ne rejoint « On attend » qu'au prochain changement de la liste,
  // sinon la liste descend d'un cran sous le doigt 1,5 s après l'ouverture.
  useTourTallies(clientId, accountId, cumItems, selfAddresses);
  // Les lignes inchangées gardent leur identité : sans ce jour en dépendance, « Aujourd'hui » survivrait à minuit.
  const today = new Date().toDateString();
  const mailSections = useMemo(
    () =>
      buildMailSections(
        flat ? NO_ROWS : rows,
        Date.now(),
        todoLabelIdSet(todoLabelIds),
        (it) => awaitsMyReply(it, selfAddresses),
        // Fil suivi, ou fil d'un sujet dont quelqu'un n'a pas répondu.
        (it) => Boolean(subjectTally(it.id)) || it.labelIds.some((id) => Boolean(subjectTally(id))),
        cendresLabelId,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, flat, todoLabelIds, selfAddresses, today, cendresLabelId],
  );
  const { rows: sectionRows, markers: sectionMarkers } = useMemo(
    // Une boîte se lit à plat : ses fils étoilés ou en Todo seraient cachés dans une section repliée.
    () => (folder ? { rows, markers: [] } : flattenSections(mailSections, collapsedSections)),
    [folder, rows, mailSections, collapsedSections],
  );
  const filtering = flat && searchMode === "none";
  const filters = useMailFilters({
    rows: flat ? rows : NO_ROWS,
    inbox: searchMode === "remote" ? null : cumItems,
    openId: selectedThreadId,
    selfEmails: selfAddresses,
    selfNoteIds: selfNotes?.ids,
    labelNames,
    ashedLabelId: cendresLabelId,
  });
  const displayRows = !flat ? sectionRows : filtering ? filters.shown : rows;
  // Le Tunnel prend les fils dans l'ordre de priorité de la boîte : Todo, Étoilés, À toi.
  const [listSeen, setListSeen] = useState(false);
  useEffect(() => {
    if (listLoading) setListSeen(true);
  }, [listLoading]);
  const tunnelMails = useMemo<TunnelEntry[] | null>(() => {
    if (!isTunnel || tunnelMode !== "active") return null;
    if (connected && rows.length === 0 && !listError && (!listSeen || listLoading)) return null;
    const byId = new Map(mailSections.map((sec) => [sec.id, sec.rows]));
    return (["todo", "starred", "awaiting"] as const)
      .flatMap((id) => byId.get(id) ?? [])
      .flatMap((r) => (r.kind === "single" ? [r.item] : r.items))
      .map((it) => ({ kind: "mail", threadId: it.id, subject: it.subject || "(sans objet)", from: it.from.name || it.from.email }));
  }, [isTunnel, tunnelMode, connected, rows.length, listError, listSeen, listLoading, mailSections]);
  // Rangé (Todo, étoilé, cendres) ou en attente des autres : ça ne refroidit pas.
  const coolStagesRef = useRef<ReadonlyMap<string, MailCool>>(new Map());
  const coolStages = useMemo(() => {
    const now = Date.now();
    const todoIds = todoLabelIdSet(todoLabelIds);
    const next = new Map<string, MailCool>();
    for (const it of cumItems) {
      if (it.labelIds.some((id) => id === "STARRED" || id === cendresLabelId || todoIds.has(id)) || subjectTally(it.id)) continue;
      const touched = touchedAtOf(Date.parse(it.date), "mail", it.id, coolingMarks);
      const stage = coolStage(touched, now);
      if (stage !== "hot") next.set(it.id, { stage, days: coldForDays(touched, now) });
    }
    // Même contenu → même Map : une nouvelle identité redessinerait les ~1000 lignes mémoïsées.
    const prev = coolStagesRef.current;
    const same =
      prev.size === next.size &&
      [...next].every(([id, c]) => prev.get(id)?.stage === c.stage && prev.get(id)?.days === c.days);
    if (!same) coolStagesRef.current = next;
    return coolStagesRef.current;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cumItems, todoLabelIds, cendresLabelId, coolingMarks, today]);
  // Squelette, erreur, Todo, En attente, Tunnel : `displayRows` n'est pas à l'écran, rien ne doit la viser.
  const listShown = !listLoading && !listError && !isTunnel && mailTab !== "todo" && mailTab !== "waiting";
  const shownRows = listShown ? displayRows : NO_ROWS;
  /** Voisins du fil ouvert dans l'ordre affiché : le suivant d'abord, puis le précédent. */
  const neighborIds = useMemo(() => {
    if (!selectedThreadId) return NO_IDS;
    const ids = selectedGroup
      ? selectedGroup.items.map((it) => it.id)
      : shownRows.flatMap((r) => (r.kind === "single" ? [r.item.id] : []));
    const at = ids.indexOf(selectedThreadId);
    return at < 0 ? NO_IDS : [ids[at + 1], ids[at - 1]].filter((id) => id !== undefined);
  }, [selectedThreadId, selectedGroup, shownRows]);
  const threadPosition = useMemo(() => {
    if (!selectedThreadId) return null;
    const singles = displayRows.flatMap((r) => (r.kind === "single" ? [r.item.id] : []));
    const at = singles.indexOf(selectedThreadId);
    return at < 0 ? null : { index: at + 1, total: singles.length };
  }, [displayRows, selectedThreadId]);
  const todoCards = useMemo(
    () =>
      cumItems.flatMap<MailTodoCard>((item) => {
        const quadrant = quadrantOfLabels(item.labelIds, todoLabelIds);
        return quadrant ? [{ item, quadrant }] : [];
      }),
    [cumItems, todoLabelIds],
  );

  const { pushOutboxNow, commitMutation, commitMutations } = useMailMirror(clientId, accountId);

  // Une réponse arrivée sur un fil en cendres le rallume : sinon elle resterait dans une section repliée.
  const rekindlingRef = useRef(new Set<string>());
  useEffect(() => {
    if (!cendresLabelId || !clientId) return;
    const revived = cumItems.filter(
      (it) =>
        it.labelIds.includes(cendresLabelId) &&
        !rekindlingRef.current.has(it.id) &&
        Date.parse(it.date) > (coolingMarks.get(markRef.ash("mail", it.id)) ?? Infinity),
    );
    if (revived.length === 0) return;
    const ops = cendresOps(cendresLabelId, false);
    for (const it of revived) {
      rekindlingRef.current.add(it.id);
      void commitMutation({ threadId: it.id, kind: "modifyLabels", ...ops }, () => modifyThreadLabels(clientId, it.id, ops))
        .catch(() => rekindlingRef.current.delete(it.id));
    }
    const now = Date.now();
    void setCoolingMarks(revived.map((it) => ({ ref: markRef.rekindle("mail", it.id), at: now }))).catch(() => {});
  }, [cumItems, cendresLabelId, clientId, coolingMarks, commitMutation]);
  const drafts = useMailDrafts(thread, settings.gmail.connectedEmail, selfAddresses);

  useEffect(() => {
    // Un worker qui boote va servir le miroir : charger avant lirait toute la
    // page de fils sur Gmail pour rien.
    if (hasWorkerBackend() && !workerReady) return;
    if (connected) void loadList(DEFAULT_MAIL_QUERY);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, workerReady]);

  // Bascule d'onglet inbox ↔ groupe : re-dérive les rows depuis les items déjà
  // chargés (mirror INBOX), sans refetch réseau → instantané.
  useEffect(() => {
    if (mailTab === "todo" || searchMode === "local") return;
    setRows(buildRows(cumItems, labelNames));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mailTab, flat, groups, cumItems, labelNames, buildRows, searchMode]);

  // Resynchro pendant la session : la liste suit Gmail sans rechargement. Jamais
  // sous une recherche, une sélection multiple ou un chargement, et jamais sans
  // jeton en cache (une acquisition ouvrirait la popup Google hors geste).
  const refreshStateRef = useRef({ idle: false, listError, query });
  refreshStateRef.current = {
    idle:
      query === DEFAULT_MAIL_QUERY &&
      localCount === null &&
      !remoteSearch &&
      !listLoading &&
      selectedThreadIds.size === 0,
    listError,
    query,
  };
  useEffect(() => {
    if (!connected || !clientId) return undefined;
    const tick = () => {
      if (document.hidden || !refreshStateRef.current.idle || !hasGmailToken(clientId)) return;
      void refreshList();
    };
    const onAuth = () => {
      if (gmailReconnectRequired()) return;
      const { listError: error, query: q } = refreshStateRef.current;
      if (error) void loadList(q);
      else tick();
    };
    const onMirrorReceived = () => {
      if (!refreshStateRef.current.idle) return;
      void rereadMirror()
        .then((items) => {
          if (items.length === 0) return;
          void prefetchThreadBodies(clientId, accountId, items.slice(0, PREFETCH_THREAD_COUNT).map((it) => it.id)).catch(
            (err) => console.warn("[mail] préchargement des corps échoué", err),
          );
        })
        .catch(() => undefined);
    };
    const onManualSync = () => void loadList(refreshStateRef.current.query);
    const id = window.setInterval(tick, 120_000);
    window.addEventListener(MAIL_SYNC_REQUEST_EVENT, onManualSync);
    window.addEventListener(MAIL_MIRROR_RECEIVED_EVENT, onMirrorReceived);
    window.addEventListener("online", tick);
    window.addEventListener(MAIL_SNOOZE_EVENT, tick);
    window.addEventListener(GMAIL_AUTH_EVENT, onAuth);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(id);
      window.removeEventListener(MAIL_SYNC_REQUEST_EVENT, onManualSync);
      window.removeEventListener(MAIL_MIRROR_RECEIVED_EVENT, onMirrorReceived);
      window.removeEventListener("online", tick);
      window.removeEventListener(MAIL_SNOOZE_EVENT, tick);
      window.removeEventListener(GMAIL_AUTH_EVENT, onAuth);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [connected, clientId, accountId, refreshList, loadList, rereadMirror]);

  // ── Ouverture d'un fil ──────────────────────────────────────────────────────
  // Intention différée : `r` / `a` / `f` / `l` sur une ligne de la LISTE ouvrent
  // le fil puis exécutent l'action une fois le fil monté.
  const pendingIntentRef = useRef<MailActionId | null>(null);
  const releaseKeysRef = useRef<() => void>(() => undefined);
  useEffect(() => () => releaseKeysRef.current(), []);

  const itemsOfRef = useRef<(ids: readonly string[]) => ThreadListItem[]>(() => NO_ITEMS);
  const openThread = useCallback(
    async (threadId: string, item = itemsOfRef.current([threadId])[0]) => {
      const reqId = ++reqRef.current;
      pendingIntentRef.current = null;
      setThreadError(null);
      setSelectedThreadId(threadId);
      setOpenedItem(item ?? null);
      // L'ancien fil quitte l'écran tout de suite : aucune action ne peut plus le viser.
      setThread((t) => (t?.id === threadId ? t : null));
      setPeekList(false); // sélection faite → on referme l'overlay liste

      const show = (t: EmailThread) => {
        if (reqId === reqRef.current) setThread(t);
      };
      let partial = false;
      try {
        show(
          await ensureThread(clientId, accountId, threadId, {
            onCached: (t) => {
              partial = true;
              show(t);
            },
          }),
        );
      } catch (err) {
        if (reqId !== reqRef.current || partial) return;
        releaseKeysRef.current();
        const cause = syncFailureOf(err);
        setThreadError(`${cause === "unknown" ? "Gmail ne répond pas" : mailSyncFailureLabel(cause)}. Le contenu de cet email n'est pas encore sur cet appareil.`);
      }
    },
    [accountId, clientId],
  );

  /** Lignes retouchées sur place : recomposer la liste pourrait en sortir le fil ouvert. */
  const markRowRead = useCallback(
    (threadId: string) => {
      const here = (it: ThreadListItem) => it.id === threadId;
      const read = (it: ThreadListItem) => (here(it) ? { ...it, labelIds: it.labelIds.filter((id) => id !== "UNREAD") } : it);
      setRows((rs) =>
        rs.map<OverlayRow>((r) => {
          if (r.kind === "single") return here(r.item) ? { ...r, item: read(r.item) } : r;
          return r.items.some(here) ? { ...r, items: r.items.map(read) } : r;
        }),
      );
    },
    [setRows],
  );

  // Voisins lus d'avance : `j`, `k` ou un fil rangé ouvrent sans attendre Gmail.
  const displayedId = thread?.id;
  const neighborKey = neighborIds.join(" ");
  useEffect(() => {
    if (!displayedId || !neighborKey || isMobile || !mirrorAvailable()) return undefined;
    const ids = neighborKey.split(" ");
    const timer = window.setTimeout(() => {
      if (!gmailHasRoom(ids.length * gmailUnits("/threads/x"))) return;
      void prefetchThreadBodies(clientId, accountId, ids, "sync").catch((err) =>
        console.warn("[mail] préchargement des voisins échoué", err),
      );
    }, NEIGHBOR_PAUSE_MS);
    return () => window.clearTimeout(timer);
  }, [displayedId, neighborKey, isMobile, clientId, accountId]);

  // Exécute l'intention différée dès que le fil demandé est monté.
  useEffect(() => {
    const intent = pendingIntentRef.current;
    if (!intent || !thread) return;
    pendingIntentRef.current = null;
    const h = threadRef.current;
    if (h && keysHeld()) runIntent(h, intent, releaseKeysRef.current);
  }, [thread]);

  const closeThread = useCallback(() => {
    // Invalide un chargement en vol : sa réponse tardive rouvrirait le fil fermé.
    reqRef.current++;
    setSelectedThreadId(null);
    setThread(null);
    setThreadError(null);
    setPeekList(false);
  }, []);

  // Mobile : fil et groupe s'empilent sans route propre → le retour vit dans
  // la barre du haut. Pas dans le Tunnel : fermer un fil y faisait un history.back()
  // dont le popstate refermait le fil suivant.
  useMobileBack(
    !isMobile || isTunnel
      ? null
      : selectedThreadId
        ? closeThread
        : selecting
          ? () => clearSelection()
          : selectedGroup
            ? () => setSelectedGroup(null)
            : folder
              ? () => clearSearch()
              : null,
  );
  const bulkSlot = useMobileBottomBar(selecting && !selectedThreadId);
  const toolbarSlot = useMobileTopBar(isMobile && dossier && selectedThreadId !== null);

  // Deep-link `/mail?thread=<id>` : ouvre le fil. Avec `&action=archive|read`
  // (venu d'une action de notification sans jeton Gmail côté SW), le fil n'est
  // pas ouvert : on réutilise les mêmes chemins de triage que la liste.
  useEffect(() => {
    const tid = searchParams.get("thread");
    if (!tid || !connected || !clientId) return;
    const action = searchParams.get("action");
    if (action === "archive") {
      triageThread(tid, "archive");
    } else if (action === "read") {
      void commitMutation(
        { threadId: tid, kind: "modifyLabels", removeLabelIds: ["UNREAD"] },
        () => markThreadRead(clientId, tid),
      ).catch((err) => console.error(err));
    } else {
      void openThread(tid);
    }
    const next = new URLSearchParams(searchParams);
    next.delete("thread");
    next.delete("action");
    setSearchParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, connected, clientId]);

  // Raccourcis PWA : `/mail?compose=1` (nouveau message) et `/mail?new=note`
  // (nouvelle note Inbox). Pas `/?new=note` : la redirection du loader `/` →
  // `/mail` perd la query.
  useEffect(() => {
    const compose = searchParams.get("compose");
    const newParam = searchParams.get("new");
    if (!compose && !newParam) return;
    const next = new URLSearchParams(searchParams);
    next.delete("compose");
    next.delete("new");
    setSearchParams(next, { replace: true });
    if (newParam === "note") void newInboxNote();
    else if (connected) openCompose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, connected]);

  // À l'ouverture d'un fil, on déplace le FOCUS sur le panneau de lecture : le
  // lecteur d'écran annonce le fil, et Tab enchaîne sur ses actions plutôt que
  // de repartir du haut du document. `tabIndex={-1}` rend le conteneur focusable
  // sans l'insérer dans l'ordre de tabulation.
  useEffect(() => {
    // ⚠️ Arrivé pendant une saisie : prendre le focus ferait des lettres suivantes autant de raccourcis.
    if (!thread || ownsKeyboard(document.activeElement)) return;
    threadScrollRef.current?.focus({ preventScroll: true });
  }, [thread?.id]);

  // À l'ouverture d'un fil : on se place EN BAS (dernier message). Le nouvel affichage replie les
  // messages lus et part du haut.
  useEffect(() => {
    if (!thread || dossier) return undefined;
    const el = threadScrollRef.current;
    if (!el) return undefined;
    const toBottom = () => {
      el.scrollTop = el.scrollHeight;
    };
    const raf = requestAnimationFrame(toBottom);
    const t = setTimeout(toBottom, 220);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t);
    };
  }, [thread, dossier]);

  const openAsItem = useMemo(() => (thread ? itemOfThread(thread, selfAddresses) : openItem), [thread, openItem, selfAddresses]);
  const openNote = Boolean(openAsItem && isSelfNote(openAsItem, selfAddresses, selfNotes?.ids));
  const columns = useMailColumns(selectedThreadId, openNote);
  usePagePanel(dossier && !isMobile ? columns.dossierOpen : null, columns.toggleDossier);
  const [moreSlot, setMoreSlot] = useState<HTMLElement | null>(null);

  // La ligne de liste reçoit un label posé à l'instant avant que le fil ouvert ne soit relu.
  const openThreadLabelIds = useMemo(
    () => (thread ? [...thread.labelIds, ...(cumItems.find((it) => it.id === thread.id)?.labelIds ?? [])] : []),
    [thread, cumItems],
  );
  // Sujet actif : celui du groupe ouvert, sinon celui du fil ouvert.
  const subjectLabelId =
    [selectedGroupLabelId, ...openThreadLabelIds].find((id) => id && labelNames.get(id)?.startsWith(SUBJECT_PREFIX)) ?? null;
  const subjectThreads = useSubjectThreads(
    clientId,
    accountId,
    subjectLabelId,
    cumItems.filter((it) => subjectLabelId && it.labelIds.includes(subjectLabelId)).length,
  );
  const subjectTour = useMemo(
    () => (subjectThreads ? tourDeTable(subjectThreads, selfAddresses) : null),
    [subjectThreads, selfAddresses],
  );

  useEffect(() => {
    if (subjectLabelId && subjectThreads) rememberSubjectTally(subjectLabelId, subjectTour);
  }, [subjectLabelId, subjectThreads, subjectTour]);

  // Des silencieux du fil ouvert ont écrit ailleurs depuis la demande : leurs fils se réunissent en un geste.
  const strayReplies = useMemo(() => {
    if (!thread || (subjectLabelId && openThreadLabelIds.includes(subjectLabelId))) return [];
    const own = tourDeTable([thread], selfAddresses);
    if (!own) return [];
    return strayRepliesOf(own, thread.id, thread.messages[0]?.subject ?? "", cumItems);
  }, [thread, subjectLabelId, openThreadLabelIds, selfAddresses, cumItems]);

  // Recalé à chaque changement de liste : assez pour « dans 2 h », sans minuterie.
  const agendaNow = useMemo(() => Date.now(), [cumItems]); // eslint-disable-line react-hooks/exhaustive-deps
  const agendaRange = useMemo(() => {
    const from = new Date(agendaNow).setHours(0, 0, 0, 0);
    return { from, to: from + AGENDA_HORIZON_MS + 86_400_000 };
  }, [Math.floor(agendaNow / 86_400_000)]); // eslint-disable-line react-hooks/exhaustive-deps
  const agendaEvents = useAgendaData(agendaRange, { checklists: false }).events;
  const agendas = useMemo(
    () => meetingAgendas(agendaEvents, cumItems, labelNames, agendaNow),
    [agendaEvents, cumItems, labelNames, agendaNow],
  );
  const personTopics = useMemo(() => {
    const id = thread?.id ?? openItem?.id;
    if (!id) return [];
    const self = new Set(selfAddresses.map((a) => a.toLowerCase()));
    const people = (thread?.messages ?? [openItem!]).map((m) => m.from).filter((p) => p.email && !self.has(p.email.toLowerCase()));
    return topicsWithPeople(people, cumItems, labelNames, id);
  }, [thread, openItem, selfAddresses, cumItems, labelNames]);

  const onPick = useCallback(
    (row: OverlayRow) => {
      setPeekList(false);
      // Un groupe d'un seul fil n'a rien à déplier : on ouvre le fil.
      const only = row.kind === "single" ? row.item : row.items.length === 1 ? row.items[0] : undefined;
      if (only) {
        setSelectedGroup(null);
        void openThread(only.id);
      } else if (row.kind === "group") {
        setSelectedGroup(row);
        setPane("group");
        setSelectedThreadId(null);
        setThread(null);
      }
    },
    [openThread],
  );
  const openTopics = useCallback(
    (t: PersonTopics) =>
      onPick({
        kind: "group",
        groupType: "label",
        key: `label:${t.labelId}`,
        title: t.labelName,
        count: t.items.length,
        items: t.items,
        date: t.items.at(-1)?.date ?? "",
      }),
    [onPick],
  );

  // Retire un fil (par id) de la liste + désélectionne s'il était ouvert.
  const dropThreadFromList = useCallback(
    (id: string) => {
      setRows((rs) =>
        rs.flatMap<OverlayRow>((r) => {
          if (r.kind === "single") return r.item.id === id ? [] : [r];
          const items = r.items.filter((it) => it.id !== id);
          return items.length ? [{ ...r, items, count: items.length }] : [];
        }),
      );
      // Les lignes sont reconstruites depuis `cumItems` (étoile, tag, onglet) :
      // un fil laissé là ressusciterait à la prochaine reconstruction.
      setCumItems((items) => items.filter((it) => it.id !== id));
      setSelectedGroup((g) => {
        if (!g) return g;
        const items = g.items.filter((it) => it.id !== id);
        return items.length ? { ...g, items, count: items.length } : null;
      });
      setSelectedThreadId((cur) => {
        if (cur === id) {
          reqRef.current++;
          setThread(null);
          return null;
        }
        return cur;
      });
    },
    [setRows, setCumItems],
  );

  // ── Annuler (raccourci `z` ; pastille cliquable après chaque triage) ────────
  // Pile : ranger ouvre le suivant, on en range donc plusieurs avant de voir l'erreur.
  const undoStackRef = useRef<{ entry: UndoEntry; at: number }[]>([]);
  // Pastille visible pendant UNDO_TOAST_DURATION_MS : état (pas juste le ref
  // ci-dessus) pour déclencher le rendu.
  const [undoBanner, setUndoBanner] = useState<UndoEntry | null>(null);
  const undoBannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (undoBannerTimerRef.current) clearTimeout(undoBannerTimerRef.current);
  }, []);

  // Survol ou focus figent la pastille (WCAG 2.2.1) ; le délai repart à la sortie.
  const armUndoBannerTimer = useCallback(() => {
    if (undoBannerTimerRef.current) clearTimeout(undoBannerTimerRef.current);
    undoBannerTimerRef.current = setTimeout(() => setUndoBanner(null), UNDO_TOAST_DURATION_MS);
  }, []);
  const pauseUndoBanner = useCallback(() => {
    if (undoBannerTimerRef.current) clearTimeout(undoBannerTimerRef.current);
  }, []);

  const showUndo = useCallback(
    (entry: UndoEntry) => {
      setLiveMessage(undoTextOf(entry));
      const last = undoStackRef.current.at(-1);
      if (last && Date.now() - last.at >= UNDO_WINDOW_MS) undoStackRef.current = [];
      undoStackRef.current.push({ entry, at: Date.now() });
      setUndoBanner(entry);
      armUndoBannerTimer();
    },
    [armUndoBannerTimer],
  );

  const offerUndo = useCallback(
    (targets: UndoTarget[], action: TriageAction, before: Snapshot, next?: string) => {
      if (clientId && targets.length > 0) showUndo({ kind: "triage", targets, action, before, next });
    },
    [clientId, showUndo],
  );

  // ── Labels sur un ou plusieurs fils ────────────────────────────────────────
  const patchThreadLabels = useCallback(
    (labelsById: ReadonlyMap<string, string[]>) => {
      const apply = (it: ThreadListItem): ThreadListItem => {
        const labelIds = labelsById.get(it.id);
        return labelIds ? { ...it, labelIds } : it;
      };
      setRows((rs) => {
        const items = rs.flatMap((r) => (r.kind === "single" ? [r.item] : r.items)).map(apply);
        return buildRows(items, labelNames);
      });
      setCumItems((items) => items.map(apply));
      setSelectedGroup((g) =>
        g && g.items.some((it) => labelsById.has(it.id)) ? { ...g, items: g.items.map(apply) } : g,
      );
      setThread((t) => {
        const labelIds = t && labelsById.get(t.id);
        return labelIds ? { ...t, labelIds, messages: t.messages.map((m) => ({ ...m })) } : t;
      });
    },
    [labelNames, selfAddresses, buildRows, setRows, setCumItems],
  );
  const syncThreadLabels = useCallback(
    (id: string, labelIds: string[]) => patchThreadLabels(new Map([[id, labelIds]])),
    [patchThreadLabels],
  );

  /** Fils connus de l'écran ; une recherche locale en montre qui ne sont pas dans `cumItems`. */
  const itemsOf = useCallback(
    (ids: readonly string[]): ThreadListItem[] => {
      if (ids.length === 0) return NO_ITEMS;
      const byId = new Map(
        [...cumItems, ...(selectedGroup?.items ?? []), ...rows.flatMap((r) => (r.kind === "single" ? [r.item] : r.items))].map(
          (it) => [it.id, it],
        ),
      );
      return ids.flatMap((id) => byId.get(id) ?? []);
    },
    [cumItems, selectedGroup, rows],
  );
  itemsOfRef.current = itemsOf;

  const unselect = useCallback((ids: readonly string[]) => {
    setSelectedThreadIds((prev) => {
      const next = new Set([...prev].filter((id) => !ids.includes(id)));
      return next.size === prev.size ? prev : next;
    });
  }, []);

  const labelsOf = useCallback(
    (id: string) => itemsOf([id])[0]?.labelIds ?? (thread?.id === id ? thread.labelIds : undefined),
    [itemsOf, thread],
  );

  const snapshotOf = useCallback(
    (ids: readonly string[]): Snapshot => ({
      items: itemsOf(ids),
      listed: new Set(cumItems.map((it) => it.id)),
      view: viewRef.current,
    }),
    [itemsOf, cumItems],
  );

  /** Remet des fils dans leur état d'avant. Rend `false` si l'écran montre une autre vue : ils n'y sont pas ajoutés. */
  const putBack = useCallback(
    (before: Snapshot, ids: readonly string[]): boolean => {
      const sameView = before.view === viewRef.current;
      const back = new Map(before.items.filter((it) => ids.includes(it.id)).map((it) => [it.id, it]));
      const restore = (items: ThreadListItem[], missing: (it: ThreadListItem) => boolean) => {
        const present = new Set(items.map((it) => it.id));
        return [
          ...items.map((it) => back.get(it.id) ?? it),
          ...[...back.values()].filter((it) => sameView && !present.has(it.id) && missing(it)),
        ];
      };
      setCumItems((items) => restore(items, (it) => before.listed.has(it.id)));
      setRows((rs) =>
        buildRows(restore(rs.flatMap((r) => (r.kind === "single" ? [r.item] : r.items)), () => true), labelNames),
      );
      setSelectedGroup((g) => (g ? { ...g, items: g.items.map((it) => back.get(it.id) ?? it) } : g));
      setThread((t) => {
        const item = t && back.get(t.id);
        return item ? { ...t, labelIds: item.labelIds } : t;
      });
      const shown = sameView && back.size > 0;
      if (!shown && searchModeRef.current === "none") void (mirrorAvailable() ? rereadMirror() : loadList(query));
      return shown;
    },
    [buildRows, labelNames, setRows, setCumItems, rereadMirror, loadList, query],
  );

  // Enregistre un geste sur plusieurs fils. Ceux qui échouent, tout de suite ou au refus
  // de Gmail, reprennent leur état d'avant et restent cochés pour un nouvel essai.
  const commitThreads = useCallback(
    async (mutations: MirrorMutation[], before: Snapshot, onBack?: (ids: string[]) => void) => {
      setBulkFailure(null);
      const giveBack = (ids: string[]) => {
        if (ids.length === 0) return;
        onBack?.(ids);
        undoStackRef.current = undoStackRef.current.flatMap((u) => {
          const entry = withoutThreads(u.entry, ids);
          return entry ? [{ ...u, entry }] : [];
        });
        setUndoBanner((e) => e && (undoStackRef.current.at(-1)?.entry ?? null));
        const failure =
          mutations.length > 1 ? `Échec pour ${ids.length} email${ids.length > 1 ? "s" : ""} sur ${mutations.length}` : "Échec : Gmail a refusé";
        setLiveMessage(failure);
        if (putBack(before, ids)) {
          setSelectedThreadIds((prev) => new Set([...prev, ...ids]));
          setBulkFailure(`${failure}. ${ids.length > 1 ? "Ils restent cochés" : "Il reste coché"}.`);
        } else {
          toast({ title: failure, description: "Rien n'a changé pour ces emails.", variant: "danger" });
        }
      };
      const { opIds, failed, refused } = await commitMutations(mutations);
      giveBack(failed);
      void refused.then(giveBack);
      return { opIds, failed };
    },
    [commitMutations, putBack, toast],
  );

  /** Pose ou retire un label (étoile et non-lu compris) ; les fils restent dans la boîte. */
  const setThreadsLabel = useCallback(
    (
      ids: readonly string[],
      labelId: string,
      on: boolean,
      undoText?: (count: number) => string,
      offScreen: readonly ThreadListItem[] = NO_ITEMS,
    ) => {
      if (!clientId) return;
      const shown = itemsOf(ids);
      const missing = offScreen.filter((it) => !shown.some((s) => s.id === it.id));
      const before = [...shown, ...missing].filter((it) => it.labelIds.includes(labelId) !== on);
      if (before.length === 0) return;
      const change = { addLabelIds: on ? [labelId] : [], removeLabelIds: on ? [] : [labelId] };
      const after = before.map((it) => ({ ...it, labelIds: applyLabelChange(it.labelIds, change) }));
      patchThreadLabels(new Map(after.map((it) => [it.id, it.labelIds])));
      void commitThreads(
        before.map((it) => ({ threadId: it.id, kind: "modifyLabels", ...change })),
        { ...snapshotOf([]), items: before },
      );
      if (undoText) {
        showUndo({ kind: "label", items: after, labelId, on, text: undoText });
      }
    },
    [clientId, itemsOf, patchThreadLabels, commitThreads, showUndo, snapshotOf],
  );

  const applyLabelTo = useCallback(
    (ids: readonly string[], label: { id: string; name: string }, on: boolean) => {
      setThreadsLabel(
        ids,
        label.id,
        on,
        (n) => `« ${label.name} » ${on ? "posé sur" : "retiré de"} ${n} email${n > 1 ? "s" : ""}`,
      );
      unselect(ids);
    },
    [setThreadsLabel, unselect],
  );

  const starSelection = useCallback(() => {
    const ids = [...selectedThreadIds];
    const on = itemsOf(ids).some((it) => !it.labelIds.includes("STARRED"));
    setThreadsLabel(ids, "STARRED", on, (n) => `Étoile ${on ? "posée sur" : "retirée de"} ${n} email${n > 1 ? "s" : ""}`);
    unselect(ids);
  }, [selectedThreadIds, itemsOf, setThreadsLabel, unselect]);

  const openLabelPicker = useCallback(
    (ids: string[]) =>
      setLabelTarget({ ids, rect: bulkLabelRef.current?.getBoundingClientRect() ?? new DOMRect(window.innerWidth / 2 - 130, 80) }),
    [],
  );
  const openBulkSnooze = useCallback(
    () => setSnoozeTarget({ ids: [...selectedThreadIds], subject: `${selectedThreadIds.size} email${selectedThreadIds.size > 1 ? "s" : ""}` }),
    [selectedThreadIds],
  );
  const selectThreads = useCallback((ids: string[], on: boolean) => {
    setSelectedThreadIds((prev) => new Set(on ? [...prev, ...ids] : [...prev].filter((id) => !ids.includes(id))));
  }, []);

  const performUndo = useCallback(
    () => {
      const entry = clientId ? undoStackRef.current.pop()?.entry : undefined;
      if (!entry) return;
      const previous = undoStackRef.current.at(-1);
      if (previous) previous.at = Date.now();
      setUndoBanner(previous?.entry ?? null);
      armUndoBannerTimer();
      if (entry.kind === "label") {
        // La liste a pu changer depuis (autre boîte, recherche) : l'annulation vise quand même ces fils.
        setThreadsLabel(entry.items.map((it) => it.id), entry.labelId, !entry.on, undefined, entry.items);
        setLiveMessage("Action annulée");
        return;
      }
      const { targets, action, before, next } = entry;
      const undoOne = async ({ id, opId, todoId, ops, snoozed }: UndoTarget) => {
        // Le fil revient dans la boîte : la tâche qui le remplaçait ferait doublon.
        if (todoId) await trpcVanillaClient.entities.delete.mutate({ id: todoId });
        if (snoozed) restoreSnooze(snoozed);
        else if (action === "snooze") removeSnooze(id);
        if (opId && mirrorAvailable() && accountId) {
          await mirrorCancelOutbox([opId]);
          await mirrorApplyMutation(accountId, {
            threadId: id,
            kind: action === "delete" ? "untrash" : "modifyLabels",
            ...ops,
            thread: before.items.find((it) => it.id === id && it.labelIds.includes(INBOX_LABEL)),
            enqueue: true,
          });
        } else {
          await undoTriage(clientId, id, action, ops);
        }
      };
      Promise.all(targets.map(undoOne))
        .then(() => {
          pushOutboxNow();
          // Sans relire la vue sur Gmail : elle coûterait autant que l'ouvrir.
          putBack(before, targets.map((t) => t.id));
          // Encore sur le fil ouvert à sa place : on revient à celui qu'on vient de rendre.
          if (next && selectedThreadIdRef.current === next) void openThread(targets[0]!.id, before.items[0]);
          setLiveMessage("Triage annulé");
        })
        .catch((err) => {
          toast({
            title: "Annulation impossible",
            description: err instanceof Error ? err.message : String(err),
            variant: "danger",
          });
        });
    },
    [clientId, accountId, toast, pushOutboxNow, setThreadsLabel, putBack, openThread, armUndoBannerTimer],
  );

  /** Sort un fil du Spam ou de la Corbeille vers la boîte de réception. */
  const restoreThread = useCallback(
    (item: ThreadListItem) => {
      if (!clientId) return;
      const before = snapshotOf([item.id]);
      const inTrash = item.labelIds.includes("TRASH");
      const ops: LabelOps = { addLabelIds: [INBOX_LABEL], removeLabelIds: inTrash ? [] : ["SPAM"] };
      dropThreadFromList(item.id);
      commitMutation({ threadId: item.id, kind: inTrash ? "untrash" : "modifyLabels", ...ops }, () =>
        undoTriage(clientId, item.id, inTrash ? "delete" : "spam", ops),
      )
        .then(() => setLiveMessage("Email remis dans la boîte de réception"))
        .catch((err) => {
          putBack(before, [item.id]);
          toast({ title: "L'email n'a pas pu être sorti", description: err instanceof Error ? err.message : String(err), variant: "danger" });
        });
    },
    [clientId, snapshotOf, dropThreadFromList, commitMutation, putBack, toast],
  );

  // ── Triage : un seul cœur pour la liste, le groupe et le fil ouvert ─────────
  /** Range des fils en un envoi ; `todoIds` = tâches créées à leur place, à retirer si on annule ; `next` = fil ouvert à la suite. */
  const triageThreads = useCallback(
    async (ids: string[], action: TriageAction, until?: number, todoIds?: ReadonlyMap<string, string>, next?: string) => {
      const before = snapshotOf(ids);
      const todoLabels = todoLabelIdSet(todoLabelIds);
      const undoOps = new Map<string, LabelOps>();
      const changes = ids.map((id) => {
        const labelIds = before.items.find((it) => it.id === id)?.labelIds ?? (thread?.id === id ? thread.labelIds : undefined);
        const m = triageMutation(id, action);
        // « Fait » vide aussi la matrice : sinon le label todo survit à l'archivage et
        // le fil reste visible dans une vue par label (Gmail, Shortwave).
        if (action === "archive") m.removeLabelIds = [...(m.removeLabelIds ?? []), ...(labelIds ?? []).filter((l) => todoLabels.has(l))];
        // Rien que des labels présents : annuler ou refuser ne doit pas en ajouter un que le fil n'avait pas.
        if (labelIds) m.removeLabelIds = m.removeLabelIds?.filter((l) => labelIds.includes(l));
        undoOps.set(id, undoLabelOps(m, labelIds));
        return m;
      });
      // Mail envoyé mis en tâche : rien à ranger, Gmail refuserait un changement vide.
      const mutations = changes.filter((m) => m.kind === "trash" || m.addLabelIds?.length || m.removeLabelIds?.length);
      const snoozed = new Map(loadSnoozed().map((e) => [e.threadId, e]));
      if (action === "snooze") {
        const due = until ?? DEFAULT_SNOOZE_PRESET.computeUntil(new Date());
        const opened = thread && ids.includes(thread.id) ? thread.messages[0] : undefined;
        for (const id of ids) {
          const item = before.items.find((it) => it.id === id) ?? opened;
          addSnooze(id, due, { subject: item?.subject, from: item ? item.from.name || item.from.email : undefined });
        }
      } else if (action === "archive") {
        // Fil revenu avant l'heure puis rangé : son report le ramènerait par erreur. À la corbeille ou en spam, il est sans effet.
        for (const id of ids) removeSnooze(id);
      }
      for (const m of mutations) dropThreadFromList(m.threadId);
      unselect(ids);
      bumpTriaged(ids.length);
      const { opIds, failed } = await commitThreads(mutations, before, (back) => {
        if (action === "delete" || action === "spam") return;
        for (const id of back) {
          const was = snoozed.get(id);
          if (was) restoreSnooze(was);
          else removeSnooze(id);
        }
      });
      offerUndo(
        ids
          .filter((id) => !failed.includes(id))
          .map((id) => ({ id, todoId: todoIds?.get(id), opId: opIds.get(id) ?? null, ops: undoOps.get(id)!, snoozed: snoozed.get(id) })),
        action,
        before,
        next,
      );
    },
    [snapshotOf, todoLabelIds, thread, dropThreadFromList, unselect, commitThreads, offerUndo],
  );

  const triageThread = useCallback(
    (id: string, action: TriageAction, until?: number) => {
      const labelIds = labelsOf(id);
      if (!clientId || inDrafts || (labelIds && !triageAllowed(action, labelIds))) return;
      // Geste manuel noté : trois archivages du même expéditeur feront une
      // proposition de règle (cf. mail-rules).
      if (action === "archive") {
        const item = cumItems.find((it) => it.id === id);
        if (item) recordAction(item.from.email, "archive");
      }
      // Le fil ouvert laisse sa place au suivant. Ouvert avant d'être retiré : le retrait ferme le fil sélectionné.
      // Pas dans le Spam : ouvrir le suivant chargerait ses images.
      const next =
        id === selectedThreadId && !selectedGroup && !isMobile && !labelIds?.includes("SPAM") ? neighborIds[0] : undefined;
      if (next) {
        const rowOf = (tid: string) => shownRows.findIndex((r) => r.kind === "single" && r.item.id === tid);
        setSelectedRowIndex(rowOf(next) - (rowOf(next) > rowOf(id) ? 1 : 0));
        void openThread(next);
      }
      void triageThreads([id], action, until, undefined, next);
    },
    [clientId, cumItems, labelsOf, inDrafts, triageAllowed, triageThreads, selectedThreadId, selectedGroup, isMobile, neighborIds, shownRows, openThread],
  );

  const handleTriageRow = useCallback(
    (row: OverlayRow, action: TriageAction, until?: number) => {
      if (row.kind !== "single") return;
      triageThread(row.item.id, action, until);
    },
    [triageThread],
  );

  // ── Sélection multiple (desktop) ───────────────────────────────────────────
  const toggleRowSelected = useCallback((row: OverlayRow) => {
    setSelectedThreadIds((prev) => toggleRowSelection(row, prev));
  }, []);

  const toggleThreadSelected = useCallback((id: string) => {
    setSelectedThreadIds((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);

  const clearSelection = useCallback(() => setSelectedThreadIds(new Set()), []);

  const runBulkAction = useCallback(
    async (kind: TriageAction | "todo", ids: string[] = [...selectedThreadIds], until?: number) => {
      if (!clientId || ids.length === 0 || bulkBusy) return;
      if (inDrafts || ids.some((id) => !triageAllowed(kind, labelsOf(id) ?? [INBOX_LABEL]))) {
        setBulkFailure("Ce geste ne s'applique pas à tous ces emails.");
        return;
      }
      setBulkBusy(true);
      const todoIds = new Map<string, string>();
      const tasked: string[] = [];
      if (kind === "todo") {
        try {
          // Les tâches d'abord : si une création échoue, rien n'a encore quitté la boîte.
          const known = cumItems.filter((c) => ids.includes(c.id));
          // Fil ouvert depuis la recherche ou l'onglet Todo : absent de la liste chargée, on le lit dans le fil lui-même.
          const last = thread?.messages.at(-1);
          const opened =
            thread && last && ids.includes(thread.id) && !known.some((c) => c.id === thread.id)
              ? [{ id: thread.id, subject: thread.messages[0]?.subject ?? "", snippet: last.snippet ?? "", from: last.from }]
              : [];
          // Un fil déjà en tâche ouverte n'en reçoit pas une seconde : il est seulement rangé.
          const todos = await trpcVanillaClient.entities.list.query({ typeId: TODO_TYPE_ID, limit: 1000 });
          const alreadyTasked = new Set(
            todos.items.filter((e) => e.fields.done !== true).map((e) => e.fields.mailThreadId).filter((v): v is string => typeof v === "string"),
          );
          for (const it of [...known, ...opened]) {
            if (alreadyTasked.has(it.id)) {
              tasked.push(it.id);
              continue;
            }
            const created = await trpcVanillaClient.entities.create.mutate({
              typeId: TODO_TYPE_ID,
              fields: {
                text: it.subject.replace(/^\s*((re|tr|fwd?|todo)\s*:\s*)+/i, "").trim() || it.snippet.slice(0, 120) || "(sans objet)",
                done: false,
                priority: 5,
                // « high » = quadrant « Planifier » ; à « medium » la tâche tomberait dans « Éliminer ».
                importance: "high",
                urgent: false,
                mailThreadId: it.id,
                mailFromName: it.from.name,
                mailFromEmail: it.from.email,
                mailSnippet: it.snippet,
              },
            });
            todoIds.set(it.id, created.id);
          }
        } catch (err) {
          // Sans ce ménage, un nouvel essai doublerait les tâches déjà créées.
          await Promise.allSettled([...todoIds.values()].map((id) => trpcVanillaClient.entities.delete.mutate({ id })));
          setBulkBusy(false);
          toast({ title: "Création des tâches échouée", description: err instanceof Error ? err.message : String(err), variant: "danger" });
          return;
        }
        ids = [...todoIds.keys(), ...tasked];
        if (ids.length === 0) {
          setBulkBusy(false);
          return;
        }
      }
      await triageThreads(ids, kind === "todo" ? "archive" : kind, until, todoIds);
      setBulkBusy(false);
    },
    [
      clientId,
      selectedThreadIds,
      bulkBusy,
      thread,
      cumItems,
      toast,
      inDrafts,
      triageAllowed,
      labelsOf,
      triageThreads,
    ],
  );

  const triageGroup = useCallback(
    (group: GroupRow, kind: "archive" | "delete") => {
      if (!group.items.every((it) => triageAllowed(kind, it.labelIds))) return;
      setSelectedGroup(null);
      setSelectedThreadId(null);
      setThread(null);
      void runBulkAction(
        kind,
        group.items.map((it) => it.id),
      );
    },
    [runBulkAction, triageAllowed],
  );

  const markThreadsRead = useCallback(
    (ids: string[]) => {
      setThreadsLabel(ids, "UNREAD", false);
      setLiveMessage(`${ids.length} email(s) marqué(s) lu(s)`);
    },
    [setThreadsLabel],
  );

  const handleApplyLabel = useCallback(
    (threadId: string, labelId: string) => {
      if (!clientId || !labelId) return;
      const tagged = cumItems.find((it) => it.id === threadId);
      if (tagged) recordAction(tagged.from.email, "label", labelId);
      const rebuild = (items: ThreadListItem[]) =>
        setRows(
          buildRows(items, labelNames),
        );
      let prev: ThreadListItem[] | null = null;
      setCumItems((items) => {
        prev = items;
        const next = items.map((it) =>
          it.id === threadId && !it.labelIds.includes(labelId)
            ? { ...it, labelIds: [...it.labelIds, labelId] }
            : it,
        );
        rebuild(next);
        return next;
      });
      setThread((t) =>
        t && t.id === threadId && !t.labelIds.includes(labelId)
          ? { ...t, labelIds: [...t.labelIds, labelId] }
          : t,
      );
      void commitMutation({ threadId, kind: "modifyLabels", addLabelIds: [labelId] }, () =>
        addThreadLabel(clientId, threadId, labelId),
      ).catch((err) => {
        console.error(err);
        if (prev) {
          const restored = prev;
          setCumItems(() => {
            rebuild(restored);
            return restored;
          });
        }
        setThread((t) =>
          t && t.id === threadId
            ? { ...t, labelIds: t.labelIds.filter((l) => l !== labelId) }
            : t,
        );
      });
    },
    [
      clientId,
      cumItems,
      labelNames,
      selfAddresses,
      commitMutation,
      buildRows,
      setRows,
      setCumItems,
    ],
  );

  // Une boîte ouverte (Envoyés, Spam…) remplace la liste : ni règle, ni blocage, ni classement n'y touche.
  const inboxOnly = useMemo(
    () => (cumItems.every((it) => it.labelIds.includes(INBOX_LABEL)) ? cumItems : cumItems.filter((it) => it.labelIds.includes(INBOX_LABEL))),
    [cumItems],
  );

  // ── Classement automatique (IA locale) ─────────────────────────────────────
  const autoLabel = useMailAutoLabel({
    enabled: Boolean(settings.gmail.autoLabel) && aiConfigured,
    clientId,
    accountId,
    minConfidence: confidenceThreshold(settings.gmail.autoLabelConfidence),
    items: inboxOnly,
    labelNames,
    selfAddresses,
    applyLabel: handleApplyLabel,
    onLabelCreated: addLabel,
  });

  // ── Mini-résumés de liste (IA locale) ──────────────────────────────────────
  // Le corps vient du miroir local : aucune requête Gmail ajoutée, aucun quota.
  const listSummaries = useMailSummaries({
    enabled: Boolean(settings.gmail.listSummary) && aiConfigured,
    accountId,
    selfEmails: selfAddresses,
    items: cumItems,
  });
  runSummariesRef.current = listSummaries.runNow;

  const toggleRowStar = useCallback(
    (id: string, current: string[]) => {
      if (!clientId) return;
      const next = !current.includes("STARRED");
      const nextIds = next ? [...current, "STARRED"] : current.filter((l) => l !== "STARRED");
      syncThreadLabels(id, nextIds);
      void commitMutation(
        {
          threadId: id,
          kind: "modifyLabels",
          ...(next ? { addLabelIds: ["STARRED"] } : { removeLabelIds: ["STARRED"] }),
        },
        () => toggleStar(clientId, id, next),
      ).catch((err) => {
        console.error(err);
        syncThreadLabels(id, current);
      });
    },
    [clientId, syncThreadLabels, commitMutation],
  );

  const handleMarkRowRead = useCallback(
    (row: OverlayRow, read: boolean) => {
      if (row.kind !== "single" || !clientId) return;
      const id = row.item.id;
      const current = row.item.labelIds;
      const nextIds = read ? current.filter((l) => l !== "UNREAD") : [...current, "UNREAD"];
      syncThreadLabels(id, nextIds);
      void commitMutation(
        {
          threadId: id,
          kind: "modifyLabels",
          ...(read ? { removeLabelIds: ["UNREAD"] } : { addLabelIds: ["UNREAD"] }),
        },
        () => (read ? markThreadRead(clientId, id) : markThreadUnread(clientId, id)),
      ).catch((err) => {
        console.error(err);
        syncThreadLabels(id, current);
      });
    },
    [clientId, syncThreadLabels, commitMutation],
  );

  // ── Fils ignorés / expéditeurs bloqués ─────────────────────────────────────
  // L'API Gmail n'a ni « mute » ni filtre de blocage accessible : on applique
  // donc la règle nous-mêmes à chaque rafraîchissement de la boîte. Silencieux
  // par construction — l'utilisateur a demandé à ne plus voir ces fils.
  useEffect(() => {
    if (!clientId || inboxOnly.length === 0) return;
    const ids = threadsToAutoArchive(inboxOnly, loadMutedThreads(), loadBlockedSenders());
    if (ids.length === 0) return;
    for (const id of ids) dropThreadFromList(id);
    for (const id of ids) {
      void commitMutation(
        { threadId: id, kind: "modifyLabels", removeLabelIds: [INBOX_LABEL], dropThread: true },
        () => applyTriage(clientId, id, "archive"),
      ).catch(() => {
        /* best-effort : la règle sera ré-appliquée au prochain chargement */
      });
    }
  }, [inboxOnly, clientId, dropThreadFromList, commitMutation]);

  // ── Règles locales ─────────────────────────────────────────────────────────
  // Appliquées à chaque rafraîchissement de la boîte, une seule règle par fil
  // (la première qui correspond) : deux règles contradictoires ne se battent
  // pas sur le même email. Une règle n'efface jamais un email.
  useEffect(() => {
    if (!clientId || inboxOnly.length === 0) return;
    const matches = matchRules(inboxOnly, loadRules());
    if (matches.length === 0) return;
    for (const { thread: item, rule } of matches) {
      const add: string[] = [];
      const remove: string[] = [];
      if (rule.then.addLabelId && !item.labelIds.includes(rule.then.addLabelId)) {
        add.push(rule.then.addLabelId);
      }
      if (rule.then.star && !item.labelIds.includes("STARRED")) add.push("STARRED");
      if (rule.then.markRead && item.labelIds.includes("UNREAD")) remove.push("UNREAD");
      if (rule.then.archive) remove.push(INBOX_LABEL);
      if (add.length === 0 && remove.length === 0) continue;

      if (rule.then.archive) dropThreadFromList(item.id);
      else syncThreadLabels(item.id, [...item.labelIds.filter((l) => !remove.includes(l)), ...add]);

      bumpApplied(rule.id);
      void commitMutation(
        {
          threadId: item.id,
          kind: "modifyLabels",
          addLabelIds: add,
          removeLabelIds: remove,
          ...(rule.then.archive ? { dropThread: true } : {}),
        },
        () => modifyThreadLabels(clientId, item.id, { addLabelIds: add, removeLabelIds: remove }),
      ).catch(() => {
        /* best-effort : la règle sera ré-appliquée au prochain chargement */
      });
    }
  }, [inboxOnly, clientId, dropThreadFromList, syncThreadLabels, commitMutation]);

  // ── Gestes tactiles (mobile) ───────────────────────────────────────────────
  // Glisser une ligne ou le fil ouvert : droite = archiver, gauche = supprimer.
  // Reporter reste dans l'appui long et la barre d'actions du fil.
  const handleSwipeRow = useCallback(
    (row: OverlayRow, action: SwipeAction) => {
      if (row.kind === "single") triageThread(row.item.id, action);
    },
    [triageThread],
  );

  const handleSwipeThread = useCallback(
    (action: SwipeAction) => {
      if (selectedThreadId) triageThread(selectedThreadId, action);
    },
    [selectedThreadId, triageThread],
  );

  const handleThreadTriage = useCallback(
    (action: TriageAction, until?: number) => {
      if (selectedThreadId) triageThread(selectedThreadId, action, until);
    },
    [selectedThreadId, triageThread],
  );

  const handleLongPressRow = useCallback((row: OverlayRow) => {
    if (row.kind !== "single") return;
    setSheetItem(row.item);
  }, []);

  // Tirer pour rafraîchir : resynchronise la boîte (mirror + Gmail).
  const { pull, refreshing } = usePullToRefresh(
    listScrollRef,
    () => loadList(query),
    isMobile && mailTab !== "todo",
  );

  const [labelsError, setLabelsError] = useState<string | null>(null);
  const labelError = useCallback((title: string, err: unknown) => {
    console.error(err);
    setLabelsError(`${title} : ${err instanceof Error ? err.message : String(err)}`);
  }, []);

  const patchLabel = useCallback(
    async (id: string, patch: { name?: string; color?: GmailLabelColor }) => {
      const name = labelNames.get(id);
      if (!clientId || !name) return;
      const color = labelColors.get(id);
      addLabel({ id, name: patch.name ?? name, color: patch.color ?? color });
      try {
        await updateLabel(clientId, id, patch);
      } catch (err) {
        console.error(err);
        addLabel({ id, name, color });
      }
    },
    [clientId, labelNames, labelColors, addLabel],
  );

  const createUserLabel = useCallback(
    async (name: string) => {
      if (!clientId) return false;
      setLabelsError(null);
      try {
        addLabel(await createLabel(clientId, name));
        return true;
      } catch (err) {
        labelError("Création du label échouée", err);
        return false;
      }
    },
    [clientId, addLabel, labelError],
  );

  const createLabelFor = useCallback(
    async (ids: string[], name: string) => {
      if (!clientId) return;
      try {
        const created = await createLabel(clientId, name);
        addLabel(created);
        applyLabelTo(ids, created, true);
      } catch (err) {
        console.error(err);
        // Le sélecteur s'est refermé : plus aucun contrôle ne peut porter l'échec.
        toast({ title: "Création du label échouée", description: err instanceof Error ? err.message : String(err), variant: "danger" });
      }
    },
    [clientId, addLabel, applyLabelTo, toast],
  );

  const gatherSubject = useCallback(async (only?: string[]) => {
    const picked = cumItems
      .filter((it) => (only ? only.includes(it.id) : selectedThreadIds.has(it.id)))
      .sort((a, b) => a.date.localeCompare(b.date));
    if (!clientId || picked.length < (only ? 1 : 2)) return;
    // Depuis un fil, le sujet porte son objet ; sinon celui du plus ancien fil coché.
    const lead = picked.find((it) => it.id === only?.[0]) ?? picked[0]!;
    const title = (lead.subject.replace(/^\s*((re|tr|fwd?)\s*:\s*)+/i, "").trim() || "Sans titre").slice(0, 60);
    const name = `${SUBJECT_PREFIX}${title}`;
    setLabelsError(null);
    try {
      let id = [...labelNames].find(([, n]) => n.toLowerCase() === name.toLowerCase())?.[0];
      if (!id) {
        const created = await createLabel(clientId, name);
        addLabel(created);
        id = created.id;
      }
      setThreadsLabel(picked.map((it) => it.id), id, true);
      clearSelection();
    } catch (err) {
      labelError("Création du sujet échouée", err);
    }
  }, [clientId, cumItems, selectedThreadIds, labelNames, addLabel, setThreadsLabel, clearSelection, labelError]);

  const deleteUserLabel = useCallback(
    async (id: string) => {
      const name = labelNames.get(id);
      if (!clientId || !name) return;
      const ok = await confirm({
        title: `Supprimer le label « ${name} » ?`,
        description: "Il est retiré de tous les emails dans Gmail. Les emails eux-mêmes sont conservés.",
        destructive: true,
        confirmLabel: "Supprimer",
      });
      if (!ok) return;
      setLabelsError(null);
      try {
        await deleteLabel(clientId, id);
        removeLabel(id);
        void loadList(query);
      } catch (err) {
        labelError("Suppression du label échouée", err);
      }
    },
    [clientId, labelNames, confirm, removeLabel, loadList, query, labelError],
  );

  const closeSubject = useCallback(
    async (id: string) => {
      if (!clientId) return;
      const ok = await confirm({
        title: "Clore ce sujet ?",
        description: "Ses fils ne sont plus réunis. Aucun email n'est supprimé ni rangé.",
        confirmLabel: "Clore",
      });
      if (!ok) return;
      try {
        await deleteLabel(clientId, id);
        removeLabel(id);
        setSelectedGroup(null);
        void loadList(query);
      } catch (err) {
        labelError("Clôture du sujet échouée", err);
      }
    },
    [clientId, confirm, removeLabel, loadList, query, labelError],
  );

  // ── Matrice todo : 4 labels Gmail ──────────────────────────────────────────
  const loadTodoLabels = useCallback(async () => {
    const labels = await ensureTodoLabels(clientId, labelNames);
    for (const l of Object.values(labels)) addLabel(l);
    return labels;
  }, [clientId, labelNames, addLabel]);

  const assignQuadrant = useCallback(
    (threadId: string, quadrant: EisenhowerQuadrant) => {
      if (!clientId) return;
      let prev: ThreadListItem[] | null = null;
      void loadTodoLabels()
        .then((labels) => {
          const change = todoLabelChange(labels, quadrant);
          setCumItems((items) => {
            prev = items;
            return items.map((it) =>
              it.id === threadId ? { ...it, labelIds: applyLabelChange(it.labelIds, change) } : it,
            );
          });
          setThread((t) =>
            t && t.id === threadId ? { ...t, labelIds: applyLabelChange(t.labelIds, change) } : t,
          );
          return commitMutation({ threadId, kind: "modifyLabels", ...change }, () =>
            modifyThreadLabels(clientId, threadId, change),
          );
        })
        .catch((err) => {
          console.error(err);
          if (prev) setCumItems(prev);
        });
    },
    [clientId, loadTodoLabels, commitMutation, setCumItems],
  );

  const handleConvertRow = useCallback(
    (row: OverlayRow, quadrant: EisenhowerQuadrant) => {
      if (row.kind === "single") assignQuadrant(row.item.id, quadrant);
    },
    [assignQuadrant],
  );

  const migrationStartedRef = useRef(false);
  useEffect(() => {
    if (!connected || !clientId || migrationStartedRef.current || !hasLegacyTodoBindings()) return;
    migrationStartedRef.current = true;
    void loadTodoLabels()
      .then((labels) =>
        migrateLegacyTodoBindings(labels, (id, change) => modifyThreadLabels(clientId, id, change)),
      )
      .then((n) => {
        if (n > 0) void loadList(query);
      })
      .catch(() => {
        migrationStartedRef.current = false;
      });
  }, [connected, clientId, loadTodoLabels, loadList, query]);

  // ── Réponse envoyée : re-fetch fil + liste ─────────────────────────────────
  // Pas de loadList : il vide la sélection, le fil se fermait puis se rouvrait vide à chaque envoi.
  // shortcut: refreshList relit la boîte de réception, d'où le garde idle ; une liste de recherche garde sa ligne d'avant jusqu'à la prochaine recherche.
  const handleReplied = useCallback((sentIn: string | undefined) => {
    if (refreshStateRef.current.idle) void refreshList();
    const id = thread?.id;
    // Un autre fil a pu s'ouvrir depuis l'envoi : relire celui-là couperait son chargement pour rien.
    if (!id || id !== sentIn) return;
    const reqId = ++reqRef.current;
    // refresh:true — une réponse vient de partir, le mirror est forcément
    // périmé (le message envoyé n'y est pas encore) : on veut Gmail, pas le cache.
    ensureThread(clientId, accountId, id, { refresh: true })
      .then((t) => {
        if (reqId !== reqRef.current) return;
        setThread(t);
      })
      .catch(() => {
        /* re-fetch best-effort : la liste rechargée reflète déjà l'envoi */
      });
  }, [clientId, accountId, thread?.id, refreshList]);

  // On relit le fil quand l'envoi est vraiment parti, direct ou à la sortie de la file.
  useEffect(() => {
    const onSent = (e: Event) => handleReplied((e as CustomEvent<{ threadId?: string }>).detail?.threadId);
    window.addEventListener(MAIL_SENT_EVENT, onSent);
    return () => window.removeEventListener(MAIL_SENT_EVENT, onSent);
  }, [handleReplied]);

  // Le fil a déjà enregistré le changement (mirror + outbox) et resynchronisé ses labels.
  const handleConvertedToTodo = useCallback(
    (_threadId: string, todoLabels: GmailLabel[]) => {
      for (const l of todoLabels) addLabel(l);
      setSelectedThreadId(null);
      setThread(null);
    },
    [addLabel],
  );

  // ── Onglet Todo ────────────────────────────────────────────────────────────
  const handleTodoOpen = useCallback(
    (threadId: string) => {
      setSelectedGroup(null);
      void openThread(threadId);
    },
    [openThread],
  );

  // ── Curseurs clavier ───────────────────────────────────────────────────────
  useEffect(() => {
    setSelectedRowIndex((cur) => {
      if (displayRows.length === 0) return -1;
      if (cur < 0) {
        return !isMobile && !selectedThreadId && !selectedGroup ? 0 : cur;
      }
      return Math.min(cur, displayRows.length - 1);
    });
  }, [displayRows, isMobile, selectedThreadId, selectedGroup]);

  const selectedGroupKey = selectedGroup?.key ?? null;
  useEffect(() => {
    setGroupCursor(0);
  }, [selectedGroupKey]);

  // Un triage retire l'item du groupe : sans ce bornage, le curseur pointe
  // dans le vide et les raccourcis suivants ne visent plus rien.
  const selectedGroupSize = selectedGroup?.items.length ?? 0;
  useEffect(() => {
    setGroupCursor((c) => Math.min(c, Math.max(selectedGroupSize - 1, 0)));
  }, [selectedGroupSize]);

  useEffect(() => {
    if (!selectedGroup || pane !== "group") return;
    const el = groupScrollRef.current?.querySelector<HTMLElement>(
      `[data-mail-group-index="${groupCursor}"]`,
    );
    if (el) followCursor(el, "[data-mail-group-index]");
  }, [groupCursor, selectedGroup, pane]);

  useEffect(() => {
    setSelectedThreadIds((prev) => {
      if (prev.size === 0) return prev;
      const next = pruneSelection(prev, rows);
      return next.size === prev.size ? prev : next;
    });
  }, [rows]);

  useEffect(() => {
    if (selectedRowIndex < 0) return;
    const el = listScrollRef.current?.querySelector<HTMLElement>(
      `[data-mail-row-index="${selectedRowIndex}"]`,
    );
    if (el) followCursor(el, "[data-mail-row-index]");
  }, [selectedRowIndex, displayRows]);

  useEffect(() => {
    if (!selectedThreadId) setPeekList(false);
  }, [selectedThreadId]);

  // ── Recherche ──────────────────────────────────────────────────────────────
  // Deux temps : la frappe filtre le MIRROR local (instantané, aucun réseau) ;
  // `↵` lance la recherche Gmail, qui couvre aussi ce qui n'est pas mirroré.
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const onSearchChange = useCallback(
    (next: string) => {
      setSearchText(next);
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
      if (isEmptyQuery(next)) {
        setLocalCount(null);
        setRemoteSearch(false);
        if (query !== DEFAULT_MAIL_QUERY) {
          setQuery(DEFAULT_MAIL_QUERY);
          void loadList(DEFAULT_MAIL_QUERY);
        } else {
          // La boîte se re-dérive des items déjà chargés ; cet appel écarte une recherche encore en vol.
          void searchLocal("");
        }
        return;
      }
      searchDebounceRef.current = setTimeout(() => {
        void searchLocal(next).then((count) => {
          if (count === undefined) return;
          setRemoteSearch(false);
          setLocalCount(count);
        });
      }, 120);
    },
    [query, loadList, searchLocal],
  );

  const submitSearch = useCallback(
    (raw: string) => {
      const q = raw.trim();
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
      if (!q) {
        setSearchText("");
        setLocalCount(null);
        setRemoteSearch(false);
        setQuery(DEFAULT_MAIL_QUERY);
        void loadList(DEFAULT_MAIL_QUERY);
        return;
      }
      if (!mailFolderOf(q)) pushSearchHistory(q);
      setSearchText(q);
      setRemoteSearch(true);
      setLocalCount(0);
      setQuery(q);
      void loadList(q);
    },
    [loadList],
  );

  const clearSearch = useCallback(() => {
    setSearchText("");
    setLocalCount(null);
    setRemoteSearch(false);
    setQuery(DEFAULT_MAIL_QUERY);
    void loadList(DEFAULT_MAIL_QUERY);
  }, [loadList]);

  const openFolder = useCallback(
    (q: string) => {
      setMailTab("inbox");
      clearSelection();
      setSelectedRowIndex(-1);
      submitSearch(q);
    },
    [clearSelection, submitSearch],
  );

  // Les résultats Gmail remplacent les lignes : le compteur affiché suit.
  useEffect(() => {
    if (remoteSearch) setLocalCount(rows.length);
  }, [rows.length, remoteSearch]);

  // Desktop : la recherche mail prend la place de la recherche globale dans la barre du haut.
  const [searchSlot, setSearchSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setSearchSlot(document.getElementById(TOPBAR_SEARCH_SLOT));
  }, []);

  const consoleBar = (
    <MailConsoleBar
      inline={!isMobile}
      items={rows.flatMap((r) => (r.kind === "single" ? [r.item] : r.items))}
      selfEmails={selfAddresses}
      position={threadPosition}
    />
  );

  const searchBox = (
    <MailSearchBar
      inTopBar={Boolean(searchSlot) && !isMobile}
      value={searchText}
      onChange={onSearchChange}
      onSubmit={submitSearch}
      onClear={clearSearch}
      inputRef={searchInputRef}
      localCount={localCount}
      remote={remoteSearch}
    />
  );

  // ── Clavier : câblage des actions (table déclarative → handlers) ────────────
  const kbContext: MailContext = selectedThreadId ? "thread" : selectedGroup ? "group" : "list";
  // Groupe qui a la main au clavier ; null quand ← a rendu la main à la liste.
  const activeGroup = pane === "group" ? selectedGroup : null;

  useEffect(() => {
    if (!listShown && !selectedGroup) setSelectedThreadIds((prev) => (prev.size > 0 ? new Set() : prev));
  }, [listShown, selectedGroup]);

  /** Fil visé par une action : le fil ouvert, sinon l'item sous le curseur. */
  const targetThreadId = useCallback((): string | null => {
    // Ni fil ni ligne de liste : son objet n'est pas à l'écran, rien ne doit le ranger à l'aveugle.
    if (selectedThreadId) return thread || openItem ? selectedThreadId : null;
    if (activeGroup) return activeGroup.items[groupCursor]?.id ?? null;
    const row = shownRows[selectedRowIndex];
    return row && row.kind === "single" ? row.item.id : null;
  }, [selectedThreadId, thread, openItem, activeGroup, groupCursor, shownRows, selectedRowIndex]);

  /** Sujet du fil visé (pour les intitulés de menus). */
  const targetSubject = useCallback((): string => {
    if (selectedThreadId) return (thread?.messages[0] ?? openItem)?.subject ?? "";
    if (activeGroup) return activeGroup.items[groupCursor]?.subject ?? "";
    const row = shownRows[selectedRowIndex];
    return row && row.kind === "single" ? row.item.subject : "";
  }, [selectedThreadId, thread, openItem, activeGroup, groupCursor, shownRows, selectedRowIndex]);

  /** Labels courants du fil visé (étoile / non-lu depuis la liste). */
  const targetItem = useCallback((): ThreadListItem | null => {
    if (activeGroup && !selectedThreadId) return activeGroup.items[groupCursor] ?? null;
    const row = shownRows[selectedRowIndex];
    if (!selectedThreadId && row && row.kind === "single") return row.item;
    return cumItems.find((it) => it.id === selectedThreadId) ?? null;
  }, [activeGroup, selectedThreadId, groupCursor, shownRows, selectedRowIndex, cumItems]);

  /** Ouvre le fil visé puis exécute une action qui n'a de sens que fil ouvert. */
  const openThenIntent = useCallback(
    (intent: MailActionId) => {
      const id = selectedThreadId ?? targetThreadId();
      if (!id || threadError) return;
      releaseKeysRef.current = holdKeys();
      if (selectedThreadId && threadRef.current) return runIntent(threadRef.current, intent, releaseKeysRef.current);
      if (!selectedThreadId) void openThread(id);
      pendingIntentRef.current = intent;
    },
    [selectedThreadId, targetThreadId, openThread, threadError],
  );

  const moveCursor = useCallback(
    (delta: 1 | -1) => {
      // Groupe ouvert : on feuillette ses items (et on ouvre au vol si un fil
      // est déjà affiché → lecture en rafale).
      if (activeGroup) {
        const items = activeGroup.items;
        if (items.length === 0) return;
        const next = Math.min(Math.max(groupCursor + delta, 0), items.length - 1);
        setGroupCursor(next);
        if (selectedThreadId) {
          const it = items[next];
          if (it) void openThread(it.id);
        }
        return;
      }
      // Fil ouvert hors groupe : on feuillette les lignes `single` de la liste.
      if (selectedThreadId) {
        const singles: number[] = [];
        for (let i = 0; i < shownRows.length; i++) {
          if (shownRows[i]?.kind === "single") singles.push(i);
        }
        const openRowIndex = shownRows.findIndex(
          (r) => r.kind === "single" && r.item.id === selectedThreadId,
        );
        const cur = singles.indexOf(openRowIndex);
        const pos = cur < 0 ? 0 : Math.min(Math.max(cur + delta, 0), singles.length - 1);
        const ri = singles[pos];
        if (ri == null) return;
        const r = shownRows[ri];
        if (r && r.kind === "single") {
          setSelectedRowIndex(ri);
          void openThread(r.item.id);
        }
        return;
      }
      setSelectedRowIndex((cur) =>
        shownRows.length === 0
          ? -1
          : cur < 0
            ? 0
            : Math.min(Math.max(cur + delta, 0), shownRows.length - 1),
      );
    },
    [activeGroup, groupCursor, selectedThreadId, shownRows, openThread],
  );

  const keyboardHandlers = useMemo<Partial<Record<MailActionId, () => void>>>(() => {
    const fileTodo = (quadrant: EisenhowerQuadrant) => () => {
      if (threadRef.current) return threadRef.current.fileTodo(quadrant);
      const it = targetItem();
      if (it) assignQuadrant(it.id, quadrant);
    };
    const triage = (action: TriageAction) => () => {
      // Fil ouvert d'abord, puis la sélection cochée, puis le curseur ;
      // `e` sur une ligne-groupe archive le groupe (annulable par `z`).
      if (selectedThreadIds.size > 0 && !selectedThreadId) return void runBulkAction(action);
      const row = selectedThreadId || activeGroup ? undefined : shownRows[selectedRowIndex];
      if (action === "archive" && row?.kind === "group") return triageGroup(row, "archive");
      const id = targetThreadId();
      if (id) triageThread(id, action);
    };
    const openTicket = (mode: "link" | "done") => {
      if (!accountId) return;
      const row = selectedThreadId || activeGroup ? undefined : shownRows[selectedRowIndex];
      const many = selectedThreadIds.size > 0 && !selectedThreadId ? itemsOf([...selectedThreadIds]) : row?.kind === "group" ? row.items : [];
      const id = targetThreadId();
      const [thread, ...others] = many.length
        ? many.map((it) => ({ accountId, threadId: it.id, subject: it.subject }))
        : id ? [{ accountId, threadId: id, subject: targetSubject() }] : [];
      if (thread) openTicketPanel({ thread, others, mode });
    };
    return {
      next: () => moveCursor(1),
      prev: () => moveCursor(-1),
      open: () => {
        if (activeGroup) {
          const it = activeGroup.items[groupCursor];
          if (it && it.id !== selectedThreadId) void openThread(it.id);
          return;
        }
        const row = shownRows[selectedRowIndex];
        if (row && !(row.kind === "single" && row.item.id === selectedThreadId)) onPick(row);
      },
      close: () => {
        if (dossier && columns.floating && columns.dossierOpen) columns.closeDossier();
        else if (selectedThreadId) closeThread();
        else if (selectedGroup) setSelectedGroup(null);
      },
      paneGroup: () => {
        if (!selectedGroup?.items.length) return;
        setPane("group");
        setGroupCursor(0);
      },
      paneList: () => {
        if (!selectedGroup) return;
        setPane("list");
        const i = shownRows.findIndex((r) => r.kind === "group" && r.key === selectedGroup.key);
        if (i >= 0) setSelectedRowIndex(i);
      },
      goInbox: () => {
        filters.setFilter("all");
        setMailTab("inbox");
        resetSelection();
        if (folder) clearSearch();
      },
      goTodo: () => {
        setMailTab("todo");
        resetSelection();
        clearSelection();
      },
      goStarred: () => submitSearch("is:starred"),
      archive: triage("archive"),
      snooze: triage("snooze"),
      delete: triage("delete"),
      snoozeMenu: () => {
        if (selectedThreadIds.size > 0 && !selectedThreadId) return openBulkSnooze();
        const id = targetThreadId();
        if (id && triageAllowed("snooze", labelsOf(id) ?? [INBOX_LABEL])) setSnoozeTarget({ ids: [id], subject: targetSubject() });
      },
      markUnread: () => {
        if (selectedThreadId) {
          threadRef.current?.markUnread();
          return;
        }
        const it = targetItem();
        if (it) handleMarkRowRead({ kind: "single", item: it }, false);
      },
      star: () => {
        if (selectedThreadIds.size > 0 && !selectedThreadId) return starSelection();
        if (threadRef.current) return threadRef.current.toggleStar();
        const it = targetItem();
        if (it) toggleRowStar(it.id, it.labelIds);
      },
      label: () => {
        if (selectedThreadIds.size > 0 && !selectedThreadId) openLabelPicker([...selectedThreadIds]);
        else openThenIntent("label");
      },
      todoDo: fileTodo("do"),
      todoSchedule: fileTodo("schedule"),
      todoDelegate: fileTodo("delegate"),
      todoEliminate: fileTodo("eliminate"),
      toTask: () => {
        const id = targetThreadId();
        if (id && !inDrafts) void runBulkAction("todo", [id]);
      },
      ticket: () => openTicket("link"),
      ticketDone: () => openTicket("done"),
      mute: () => {
        const id = targetThreadId();
        if (!id || !triageAllowed("archive", labelsOf(id) ?? [INBOX_LABEL])) return;
        muteThread(id);
        triageThread(id, "archive");
      },
      spam: triage("spam"),
      select: () => {
        if (activeGroup) {
          const it = activeGroup.items[groupCursor];
          if (it) toggleThreadSelected(it.id);
          return;
        }
        if (selectedRowIndex < 0) {
          const first = shownRows[0];
          setSelectedRowIndex(shownRows.length === 0 ? -1 : 0);
          if (first) toggleRowSelected(first);
          return;
        }
        const row = shownRows[selectedRowIndex];
        if (row) toggleRowSelected(row);
      },
      selectAll: () => {
        const items = activeGroup
          ? activeGroup.items
          : shownRows.flatMap((r) => (r.kind === "single" ? [r.item] : r.items));
        setSelectedThreadIds((prev) =>
          prev.size >= items.length ? new Set() : new Set(items.map((it) => it.id)),
        );
      },
      undo: () => {
        const last = undoStackRef.current.at(-1);
        if (last && Date.now() - last.at < UNDO_WINDOW_MS) performUndo();
      },
      reply: () => openThenIntent("reply"),
      replyAll: () => openThenIntent("replyAll"),
      forward: () => openThenIntent("forward"),
      compose: openCompose,
      aiDraft: () => void drafts.generate(),
      search: () => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      },
      assistant: () => {
        if (aiConfigured && accountId) navigate("/ai");
      },
      foldList: dossier ? columns.toggleList : undefined,
      foldDossier: dossier ? columns.toggleDossier : undefined,
      help: () => setHelpOpen(true),
      rowMenu: () => setRowMenuRequest((n) => n + 1),
    };
  }, [
    moveCursor,
    selectedGroup,
    activeGroup,
    groupCursor,
    shownRows,
    selectedRowIndex,
    selectedThreadId,
    openThread,
    onPick,
    closeThread,
    resetSelection,
    submitSearch,
    targetThreadId,
    selectedThreadIds,
    itemsOf,
    runBulkAction,
    triageGroup,
    targetSubject,
    targetItem,
    triageThread,
    assignQuadrant,
    handleMarkRowRead,
    toggleRowStar,
    openThenIntent,
    toggleRowSelected,
    toggleThreadSelected,
    performUndo,
    openCompose,
    drafts,
    aiConfigured,
    accountId,
    folder,
    clearSearch,
    openBulkSnooze,
    starSelection,
    openLabelPicker,
    clearSelection,
    triageAllowed,
    labelsOf,
    inDrafts,
    dossier,
    columns,
    filters.setFilter,
  ]);

  // Clavier actif sur desktop uniquement, et jamais par-dessus une modale.
  const chordPrefix = useMailKeyboard({
    enabled:
      !isMobile &&
      connected &&
      !captureOpen &&
      !composeOpen &&
      !helpOpen &&
      snoozeTarget === null &&
      labelTarget === null,
    context: kbContext,
    handlers: keyboardHandlers,
  });

  // ── Scroll infini (chemin live : recherche / mode limité) ──────────────────
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = sentinelRef.current;
    const root = listScrollRef.current;
    if (!el || !root || !nextPageToken) return undefined;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadMore(query);
      },
      // Sans marge d'avance : une page coûte ~1000 unités de quota, elle attend qu'on arrive en bas.
      { root },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [nextPageToken, loadMore, query, rows.length]);

  const handleCaptureNote = async () => {
    const msg = thread?.messages[0];
    if (!msg) return;
    // L'action vit dans un menu (ou l'en-tête mobile) : aucun bouton pour porter l'échec.
    await captureFb.run(
      async () => navigate(`/notes/${await captureToNote(msg)}`),
      (message) => toast({ title: "Échec de la capture", description: message, variant: "danger" }),
    );
  };

  // Volet liste actif : le groupe ouvert perd son surlignage, sinon il masquerait
  // l'anneau du curseur posé dessus par ←.
  const activeKey = activeGroup?.key ?? (selectedThreadId ? `t:${selectedThreadId}` : undefined);

  const bulkActions =
    selectedThreadIds.size > 0 ? (
      <MailBulkBar
        count={selectedThreadIds.size}
        allStarred={itemsOf([...selectedThreadIds]).every((it) => it.labelIds.includes("STARRED"))}
        failure={bulkFailure}
        busy={bulkBusy}
        mobile={isMobile}
        narrow={dossier}
        can={(action) => itemsOf([...selectedThreadIds]).every((it) => triageAllowed(action, it.labelIds))}
        labelRef={bulkLabelRef}
        onClear={clearSelection}
        onLabel={() => openLabelPicker([...selectedThreadIds])}
        onStar={starSelection}
        onSnooze={openBulkSnooze}
        onRead={() => {
          markThreadsRead([...selectedThreadIds]);
          clearSelection();
        }}
        onGather={() => void gatherSubject()}
        onTask={() => void runBulkAction("todo")}
        onArchive={() => void runBulkAction("archive")}
        onDelete={() => void runBulkAction("delete")}
      />
    ) : null;
  const bulkBar = isMobile ? null : bulkActions;

  const unreadOf = (items: readonly { labelIds: string[] }[]) =>
    items.filter((it) => it.labelIds.includes("UNREAD")).length;
  const waitingOf = (items: readonly ThreadListItem[]) => items.filter((it) => awaitsMyReply(it, selfAddresses)).length;
  // Dans une boîte Gmail, la liste chargée n'est plus l'inbox : les onglets taisent leurs comptes.
  const tabItems = folder ? NO_ITEMS : cumItems;
  const inboxItems = filterInboxItems(tabItems, groups);
  const todoItems = folder ? NO_ITEMS : todoCards.map((c) => c.item);
  const tabs: { id: string; label: string; count?: number; unread: number; waiting: number }[] = [
    ...(folder ? [{ id: "folder", label: folder.label, unread: 0, waiting: 0 }] : []),
    { id: "inbox", label: "Inbox", count: inboxItems.length || undefined, unread: unreadOf(inboxItems), waiting: waitingOf(inboxItems) },
    {
      id: "todo",
      label: "Todo",
      count: todoItems.length || undefined,
      unread: unreadOf(todoItems),
      waiting: waitingOf(todoItems),
    },
    ...(awaitingOthers.length > 0 || mailTab === "waiting"
      ? [{ id: "waiting", label: "En attente", count: awaitingOthers.length || undefined, unread: 0, waiting: 0 }]
      : []),
    ...groups.map((g) => {
      const items = filterGroupItems(tabItems, g);
      return {
        id: groupTabKey(g.id),
        label: g.name,
        count: items.length || undefined,
        unread: unreadOf(items),
        waiting: waitingOf(items),
      };
    }),
  ];
  const boxItems: DropdownMenuItem[] = [
    { key: "inbox", label: "Boîte de réception", startContent: <Tray size={14} />, shortcut: isMobile ? undefined : shortcutKey("goInbox") },
    ...MAIL_FOLDERS.map((f) => {
      const Icon = FOLDER_ICONS[f.id];
      return { key: f.query, label: f.label, startContent: <Icon size={14} />, separator: f.id === "sent" };
    }),
  ];
  const onBoxAction = (key: string) => {
    if (key !== "inbox") return openFolder(key);
    setMailTab("inbox");
    resetSelection();
    if (searchMode !== "none") clearSearch();
  };
  const aiItems: DropdownMenuItem[] = [
    ...(settings.gmail.autoLabel
      ? [
          {
            key: "classify",
            label: autoLabel.busy
              ? "Classement en cours…"
              : autoLabel.remaining > 0
                ? `Classer · ${autoLabel.remaining} à classer`
                : "Classer · tout est classé",
            startContent: <Sparkle size={14} />,
            isDisabled: autoLabel.busy,
          },
        ]
      : []),
    ...(settings.gmail.listSummary
      ? [
          {
            key: "summarize",
            label: listSummaries.busy
              ? "Résumés en cours…"
              : listSummaries.error
                ? `Résumer · ${listSummaries.error}`
                : listSummaries.remaining > 0
                  ? `Résumer · ${listSummaries.remaining} sans résumé`
                  : "Résumer · tout est résumé",
            startContent: <TextAlignLeft size={14} />,
            isDisabled: listSummaries.busy,
          },
        ]
      : []),
    ...(accountId
      ? [{ key: "assistant", label: "Assistant de boîte", startContent: <ChatCircleDots size={14} />, shortcut: "i" }]
      : []),
  ];
  const openMeeting = (a: MeetingAgenda) =>
    onPick({
      kind: "group",
      groupType: "label",
      key: `label:${a.labelId}`,
      title: `${a.event.summary} · ${meetingWhen(a.event.startAt, agendaNow)}`,
      count: a.items.length,
      items: a.items,
      date: a.items.at(-1)?.date ?? "",
    });
  const onAiAction = (key: string) => {
    if (key === "classify") void autoLabel.runNow();
    else if (key === "summarize") void listSummaries.runNow();
    else if (key === "assistant") navigate("/ai");
  };
  const settingsItems: DropdownMenuItem[] = [
    { key: "groups", label: "Groupes mail (onglets)", startContent: <Faders size={14} /> },
    {
      key: "rules",
      label:
        suggestionCount > 0
          ? `Règles · ${suggestionCount} proposée${suggestionCount > 1 ? "s" : ""}`
          : "Règles de la boîte",
      startContent: <Funnel size={14} />,
    },
    ...(isMobile ? [] : [{ key: "labels", label: "Labels", startContent: <Tag size={14} /> }]),
  ];
  const onSettingsAction = (key: string) => {
    if (key === "groups") setGroupsManagerOpen(true);
    else if (key === "rules") setRulesOpen(true);
    else if (key === "labels") setLabelsManagerOpen(true);
  };
  const switchLayout = (old: boolean) => {
    setLegacyMail(old);
    setLegacy(old);
    setMailTab("inbox");
    resetSelection();
  };
  const badges = (
    <>
      {/* Rappels de relance en attente. */}
      <MailFollowupBadge onOpenThread={(id) => void openThread(id)} />
      <MailSnoozedBadge clientId={clientId} onOpenThread={(id) => void openThread(id)} />
      {/* Envois programmés / en échec (file d'envoi différé). */}
      <MailOutgoingBadge />
      {accountId ? <MailOutboxBadge accountId={accountId} clientId={clientId} /> : null}
    </>
  );
  const managers = (
    <>
      <MailLabelsManager
        isOpen={labelsManagerOpen}
        onClose={() => {
          setLabelsManagerOpen(false);
          setLabelsError(null);
        }}
        labelNames={labelNames}
        labelColors={labelColors}
        error={labelsError}
        onCreate={createUserLabel}
        onRename={(id, name) => void patchLabel(id, { name })}
        onDelete={(id) => void deleteUserLabel(id)}
        onPick={(id, color) => void patchLabel(id, { color })}
      />
      <MailRulesManager
        isOpen={rulesOpen}
        onClose={() => setRulesOpen(false)}
        labelNames={labelNames}
      />
      <MailGroupsManager
        isOpen={groupsManagerOpen}
        onClose={() => setGroupsManagerOpen(false)}
        labelNames={labelNames}
      />
    </>
  );
  const tabStrip = (
    <div
      className="flex items-center gap-2 overflow-x-auto border-b px-3 py-2"
      style={{ borderColor: "var(--border-subtle)" }}
    >
      <DropdownMenu
        trigger={
          <Button
            size="icon"
            variant="ghost"
            className="shrink-0 max-md:h-10 max-md:min-h-10 max-md:w-10 max-md:min-w-10"
            aria-label={`Changer de boîte, ici : ${folder?.label ?? "Boîte de réception"}`}
          >
            <Tray size={16} weight={folder ? "fill" : "regular"} />
          </Button>
        }
        items={boxItems}
        onAction={onBoxAction}
      />
      <TabsRoot
        selectedKey={folder ? "folder" : mailTab}
        onSelectionChange={(k) => {
          if (k === "folder") return;
          setMailTab(String(k));
          clearSelection();
          if (folder) clearSearch();
        }}
        className="w-auto shrink-0"
      >
        <TabList
          aria-label="Vue mail"
          className="inline-flex gap-0 rounded-full border-0 p-0.5"
          style={{ backgroundColor: "var(--surface-2)" }}
        >
          {tabs.map((t) => {
            const active = (folder ? "folder" : mailTab) === t.id;
            return (
              <Tab
                key={t.id}
                id={t.id}
                className="sn-motion-colors flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-0.5 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-focus)]"
                style={
                  active
                    ? {
                        backgroundColor: "var(--surface-0)",
                        color: "var(--accent)",
                        boxShadow: "0 1px 2px rgb(0 0 0 / 0.08)",
                      }
                    : { backgroundColor: "transparent", color: "var(--text-muted)" }
                }
              >
                {t.waiting > 0 && t.id === "inbox" && <span className="sn-ember" aria-hidden />}
                {t.label}
                {/* Un seul chiffre : les non-lus s'il y en a, sinon le total en retrait. */}
                {(t.unread > 0 || t.count) && (
                  <span
                    className={`font-mono text-[11px] tabular-nums ${t.unread > 0 ? "font-semibold" : ""}`}
                    style={{ color: t.unread > 0 ? "var(--text-primary)" : "var(--text-muted)" }}
                  >
                    {t.unread > 0 ? t.unread : t.count}
                  </span>
                )}
                <span className="sr-only">
                  {[
                    t.unread > 0 && `${t.unread} non lus`,
                    t.count && `${t.count} fils`,
                    t.waiting > 0 && `${t.waiting} à toi de répondre`,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </span>
              </Tab>
            );
          })}
        </TabList>
      </TabsRoot>
      {!isMobile && (
        <Tooltip content={todayOpen ? "Masquer la journée" : "Voir la journée (agenda)"}>
          <Button
            size="icon"
            variant="ghost"
            onPress={toggleToday}
            aria-label="Panneau Aujourd'hui"
            aria-pressed={todayOpen}
            className="hidden shrink-0 xl:inline-flex"
          >
            <CalendarBlank size={16} weight={todayOpen ? "fill" : "regular"} />
          </Button>
        </Tooltip>
      )}
      {!isMobile && (
        <Tooltip content="Tunnel : un élément à la fois">
          <Button size="icon" variant="ghost" onPress={() => navigate("/tunnel")} aria-label="Tunnel" className="shrink-0">
            <Spiral size={16} />
          </Button>
        </Tooltip>
      )}
      {!isMobile && (
        <Tooltip content={coldLabel}>
          {/* Compte en ligne, pas en pastille : la barre rogne ce qui dépasse en haut. */}
          <Button size="sm" variant="ghost" onPress={() => navigate("/feu-de-camp")} aria-label={coldLabel} className="h-8 shrink-0 gap-1 px-2">
            <Fire size={16} style={{ width: 16, height: 16 }} />
            {coldCount > 0 && (
              <span aria-hidden className="font-mono text-[12px] font-semibold tabular-nums" style={{ color: "var(--sn-ember-ink)" }}>
                {coldCount > 99 ? "99+" : coldCount}
              </span>
            )}
          </Button>
        </Tooltip>
      )}
      {/* IA regroupée sous un libellé : classer, résumer, interroger la boîte. */}
      {aiConfigured && (
        <DropdownMenu
          trigger={
            <Button
              size="sm"
              variant="ghost"
              className="relative h-8 shrink-0 gap-1.5 px-2 text-[13px]"
              aria-label="Actions IA"
            >
              {autoLabel.busy || listSummaries.busy ? <Spinner size="sm" aria-hidden /> : <Sparkle size={15} aria-hidden />}
              IA
              <CaretDown size={11} aria-hidden />
              {((settings.gmail.autoLabel && autoLabel.remaining > 0) ||
                (settings.gmail.listSummary && listSummaries.remaining > 0)) && (
                <span aria-hidden className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full" style={{ background: "var(--accent)" }} />
              )}
            </Button>
          }
          items={aiItems}
          onAction={onAiAction}
        />
      )}
      {/* Réglages rares regroupés : la rangée ne garde que l'usage quotidien. */}
      <DropdownMenu
        trigger={
          <Button
            size="icon"
            variant="ghost"
            className="relative shrink-0"
            aria-label={suggestionCount > 0 ? `Réglages de la boîte, ${suggestionCount} règle(s) proposée(s)` : "Réglages de la boîte"}
          >
            <Faders size={16} />
            {suggestionCount > 0 && (
              <span aria-hidden className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full" style={{ background: "var(--accent)" }} />
            )}
          </Button>
        }
        items={[...settingsItems, { key: "layout", label: "Nouvel affichage", startContent: <Rows size={14} />, separator: true }]}
        onAction={(key) => (key === "layout" ? switchLayout(false) : onSettingsAction(key))}
      />
      {!isMobile && (
        <Tooltip content="Raccourcis clavier (?)">
          <Button
            size="icon"
            variant="ghost"
            onPress={() => setHelpOpen(true)}
            aria-label="Afficher les raccourcis clavier"
            className="shrink-0"
          >
            <Keyboard size={16} />
          </Button>
        </Tooltip>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-1">
        {/* Desktop : compteurs dans la rangée des onglets, la liste commence tout de suite. */}
        {!isMobile && consoleBar}
        {badges}
      </div>
      {managers}
    </div>
  );

  // Écran « inbox zero » : arriver à zéro doit valoir quelque chose.
  const inboxZero = (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
      <Confetti size={34} weight="duotone" style={{ color: "var(--accent)" }} aria-hidden />
      <p className="text-base font-semibold" style={{ color: "var(--text-primary)" }}>
        Boîte vide — tu es à jour.
      </p>
      {dayStats.triaged > 0 && (
        <p className="text-sm" style={{ color: "var(--text-muted)" }}>
          {dayStats.triaged} email{dayStats.triaged > 1 ? "s" : ""} traité
          {dayStats.triaged > 1 ? "s" : ""} aujourd'hui.
        </p>
      )}
      <Button variant="ghost" size="sm" className="mt-1" onPress={openCompose}>
        <PencilSimple size={15} /> Écrire un message
      </Button>
    </div>
  );

  // ── Nouvel affichage ───────────────────────────────────────────────────────
  const view =
    folder?.label ??
    (searchMode !== "none"
      ? "Recherche"
      : (selectedGroup?.title ?? (sectioned ? "Groupé par label" : flat ? null : (tabs.find((t) => t.id === mailTab)?.label ?? null))));
  const leaveView = () => {
    setMailTab("inbox");
    setSelectedGroup(null);
    if (searchMode !== "none") clearSearch();
  };
  const pickFilter = (filter: MailFilter) => {
    if (view !== null) leaveView();
    filters.setFilter(filter);
    setSelectedRowIndex(-1);
    listScrollRef.current?.scrollTo({ top: 0 });
  };
  const openTab = (id: string) => {
    if (searchMode !== "none") clearSearch();
    setSelectedGroup(null);
    setMailTab(id);
    clearSelection();
  };
  const viewItems: DropdownMenuItem[] = [
    ...boxItems.map((it) => ({ ...it, onPress: () => onBoxAction(it.key) })),
    { key: "grouped", label: "Groupé par label", startContent: <Rows size={14} />, separator: true, onPress: () => openTab("grouped") },
    ...tabs
      .filter((t) => t.id !== "inbox" && t.id !== "folder")
      .map((t) => ({
        key: t.id,
        label: `${t.id === "waiting" ? "Sans réponse depuis 3 jours" : t.label}${t.count ? ` · ${t.count}` : ""}`,
        startContent: t.id === "todo" ? <ListChecks size={14} /> : t.id === "waiting" ? <Hourglass size={14} /> : <Tag size={14} />,
        onPress: () => openTab(t.id),
      })),
    ...agendas.map((a, i) => ({
      key: `meeting:${a.event.id}:${a.labelId}`,
      label: `${a.event.summary} · ${meetingWhen(a.event.startAt, agendaNow)}`,
      startContent: <CalendarBlank size={14} />,
      separator: i === 0,
      onPress: () => openMeeting(a),
    })),
    { key: "tunnel", label: "Tunnel", startContent: <Spiral size={14} />, separator: true, onPress: () => navigate("/tunnel") },
    { key: "campfire", label: coldLabel, startContent: <Fire size={14} />, onPress: () => navigate("/feu-de-camp") },
  ];
  const optionItems: DropdownMenuItem[] = [
    {
      key: "waiting-first",
      label: "« À toi » en tête",
      startContent: <ArrowLineUp size={14} />,
      endContent: filters.waitingFirst ? <Check size={14} aria-label="activé" /> : null,
      onPress: filters.toggleWaitingFirst,
    },
    ...(aiConfigured ? aiItems.map((it, i) => ({ ...it, separator: i === 0, onPress: () => onAiAction(it.key) })) : []),
    ...settingsItems.map((it, i) => ({ ...it, separator: i === 0, onPress: () => onSettingsAction(it.key) })),
    ...(isMobile ? [] : [{ key: "help", label: "Raccourcis clavier", startContent: <Keyboard size={14} />, shortcut: "?", onPress: () => setHelpOpen(true) }]),
    { key: "layout", label: "Ancien affichage", startContent: <ArrowCounterClockwise size={14} />, separator: true, onPress: () => switchLayout(true) },
  ];
  const filterBar = (
    <FilterBar
      filters={filters}
      active={view === null}
      view={view}
      onPick={pickFilter}
      onLeaveView={leaveView}
      labelColors={labelColors}
      isMobile={isMobile}
    >
      {badges}
      {!isMobile && (
        <ViewMenu
          views={viewItems}
          options={optionItems}
          alert={suggestionCount > 0 || (aiConfigured && Boolean(settings.gmail.autoLabel) && autoLabel.remaining > 0)}
        />
      )}
    </FilterBar>
  );

  const listProps = {
    rows: displayRows,
    activeKey,
    onPick: (row: OverlayRow) => {
      if (selecting) return toggleRowSelected(row);
      // Le clic déplace aussi le curseur clavier : Entrée vise ensuite la ligne vue.
      setSelectedRowIndex(displayRows.indexOf(row));
      onPick(row);
    },
    onToggleStar: toggleRowStar,
    labelColors,
    selectedIndex: isMobile || activeGroup ? undefined : flat && threadPosition ? threadPosition.index - 1 : selectedRowIndex,
    selectedThreadIds: isMobile && !selecting ? undefined : selectedThreadIds,
    onToggleRowSelection: toggleRowSelected,
    onRestoreRow: (row: OverlayRow) => row.kind === "single" && restoreThread(row.item),
    onConvertRowToTodo: handleConvertRow,
    onTriageRow: handleTriageRow,
    canTriage: triageAllowed,
    onSnoozeRow: (row: OverlayRow) => row.kind === "single" && setSnoozeTarget({ ids: [row.item.id], subject: row.item.subject }),
    onTaskRow: (row: OverlayRow) => row.kind === "single" && void runBulkAction("todo", [row.item.id]),
    onRemindRow: (row: OverlayRow) => row.kind === "single" && remindSilent(row.item.id),
    onMarkRowRead: handleMarkRowRead,
    onApplyLabel: isMobile ? undefined : handleApplyLabel,
    userLabels: labelNames,
    scrollElementRef: listScrollRef,
    onSwipeRow: isMobile && !selecting ? handleSwipeRow : undefined,
    onLongPressRow: isMobile ? handleLongPressRow : undefined,
    summaries: listSummaries.summaries,
    annotations,
    selfEmails: selfAddresses,
    selfNoteIds: selfNotes?.ids,
    coolStages,
    ashedLabelId: cendresLabelId,
    menuRequest: rowMenuRequest,
  };
  const pane1Head = isMobile && !dossier ? tabStrip : null;
  const pane1 =
    mailTab === "todo" ? (
      <div
        className="flex h-full flex-col overflow-hidden"
        style={{ borderRight: "1px solid var(--border-subtle)" }}
      >
        {pane1Head}
        <div className="flex-1 overflow-y-auto pb-4">
          <MailEisenhowerBoard
            cards={todoCards}
            summaries={listSummaries.summaries}
            onOpen={handleTodoOpen}
          />
        </div>
      </div>
    ) : mailTab === "waiting" ? (
      <div
        className="flex h-full flex-col overflow-hidden"
        style={{ borderRight: "1px solid var(--border-subtle)" }}
      >
        {pane1Head}
        <div className="flex-1 overflow-y-auto px-2 pb-4 pt-3">
          {awaitingOthers.length === 0 ? (
            <p className="px-3 py-6 text-sm" style={{ color: "var(--text-muted)" }}>
              Personne ne te doit de réponse depuis plus de 3 jours.
            </p>
          ) : (
            <MailGroupList
              title="Sans réponse depuis 3 jours et plus"
              items={awaitingOthers}
              activeThreadId={selectedThreadId ?? undefined}
              onPick={(id) => void openThread(id)}
              summaries={listSummaries.summaries}
              annotations={annotations}
            />
          )}
        </div>
      </div>
    ) : (
      <div
        className="flex h-full flex-col overflow-hidden"
        style={{ borderRight: "1px solid var(--border-subtle)" }}
      >
        {pane1Head}
        <PushPromptBanner onOpenSync={() => navigate("/parametres")} />
        {/* Mobile : la recherche est repliée derrière l'action d'en-tête (la
            liste garde toute la hauteur) ; desktop : toujours visible. */}
        {isMobile ? mobileSearchOpen && searchBox : !searchSlot && searchBox}
        {!activeGroup && bulkBar}
        {sectioned && query === DEFAULT_MAIL_QUERY && (
          <MeetingAgendaStrip
            agendas={agendas}
            now={agendaNow}
            annotations={annotations}
            onSetLabel={clientId ? setThreadsLabel : undefined}
            onOpen={openMeeting}
          />
        )}
        {/* `relative` = bloc englobant : sans ça, un descendant `position:absolute`
            (ex. span interne de la Checkbox HeroUI) prend `html` comme référent,
            échappe au clip de l'overflow et fait scroller TOUT le document. */}
        <div ref={listScrollRef} className={`relative flex-1 overflow-y-auto ${flat ? "" : "px-2 pb-4"}`}>
          {/* « Tirer pour rafraîchir » : l'indicateur suit le doigt puis tourne
              pendant la resynchronisation. */}
          {(pull > 0 || refreshing) && (
            <div
              className="flex items-center justify-center overflow-hidden"
              style={{ height: pull, transition: refreshing ? "height 160ms ease-out" : undefined }}
              aria-hidden={!refreshing}
            >
              <ArrowClockwise
                size={18}
                className={refreshing ? "animate-spin" : undefined}
                style={{
                  color: "var(--accent)",
                  transform: refreshing ? undefined : `rotate(${Math.round(pull * 3)}deg)`,
                }}
              />
            </div>
          )}
          {listLoading && (
            <div aria-hidden="true" className="flex flex-col gap-1 px-2 py-2">
              {Array.from({ length: 8 }, (_, i) => (
                <div key={i} className="flex flex-col gap-1.5 rounded-md px-3 py-2.5">
                  <Skeleton className="h-3.5 w-2/3" />
                  <Skeleton className="h-3 w-1/3" />
                </div>
              ))}
            </div>
          )}
          {listError && (
            <div role="alert" className="flex items-center gap-2 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1" style={{ color: "var(--danger)" }}>
                {listError}
              </span>
              <Button size="sm" variant="ghost" onPress={() => void loadList(query)}>
                Réessayer
              </Button>
            </div>
          )}
          {!listLoading && !listError && rows.length === 0 && (
            groupIdFromTab(mailTab) !== null ? (
              <EmptyState
                icon={<EnvelopeOpen size={26} />}
                title="Aucun email dans ce groupe"
                description="Ce groupe ne contient aucun fil pour l'instant."
              />
            ) : query !== DEFAULT_MAIL_QUERY ? (
              <EmptyState
                icon={<MagnifyingGlass size={26} />}
                title={folder ? `Rien dans « ${folder.label} »` : "Aucun résultat"}
                description={folder ? "Gmail n'y a aucun email." : "Aucun email ne correspond à cette recherche."}
              />
            ) : (
              inboxZero
            )
          )}
          {!listLoading && !listError && rows.length > 0 && (
            <>
              {pane1Head && consoleBar}
              {flat ? (
                <ConversationList {...listProps} selfEmails={selfAddresses} lead={filtering ? filters.lead : null} onToggleLead={filters.toggleLead} />
              ) : (
                <MailOverlayList
                  {...listProps}
                  onSelectThreads={selectThreads}
                  sections={sectionMarkers}
                  onToggleSection={toggleSection}
                  onMarkSectionRead={markThreadsRead}
                />
              )}
              {flat && displayRows.length === 0 && <FilterEmpty filter={filters.filter} onLeave={() => pickFilter("all")} />}
              {/* Sentinelle de scroll infini (chemin live seulement : le mirror
                  charge toute la boîte d'un coup). */}
              {nextPageToken && (
                <div ref={sentinelRef} className="px-1 pt-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="w-full"
                    isDisabled={moreLoading}
                    onPress={() => void loadMore(query)}
                  >
                    {moreLoading ? "Chargement…" : "Charger plus"}
                  </Button>
                </div>
              )}
              {/* Le mirror ne copie qu'une partie d'une grosse boîte : le dire
                  plutôt que laisser croire que la liste est complète. */}
              {(flat || sectioned) &&
                query === DEFAULT_MAIL_QUERY &&
                localCount === null &&
                truncatedTotal !== null && (
                  <p className="px-3 pt-3 text-center text-xs" style={{ color: "var(--text-muted)" }}>
                    Liste partielle : {truncatedTotal} fils en boîte de réception côté Gmail. Les plus
                    anciens n&apos;apparaissent pas ici, la recherche (Entrée) les retrouve.
                  </p>
                )}
            </>
          )}
        </div>
      </div>
    );

  // La commande n'est passée qu'au fil visé, une fois monté : sinon la relance prendrait les
  // destinataires du fil précédemment ouvert.
  const whenThreadMounted = (threadId: string, run: (h: EmailThreadHandle) => void, tries = 25) => {
    const h = threadRef.current;
    if (h?.threadId === threadId) return void window.setTimeout(() => run(h), 150);
    if (tries > 0) window.setTimeout(() => whenThreadMounted(threadId, run, tries - 1), 150);
  };
  const remindSilent = (threadId: string) =>
    void openThread(threadId).then(() => whenThreadMounted(threadId, () => threadRef.current?.remindSilent()));
  const remindFromSubject = (emails: string[]) => {
    const anchor = subjectTour?.threadId;
    if (!anchor) return;
    void openThread(anchor).then(() => whenThreadMounted(anchor, () => threadRef.current?.remind(emails)));
  };
  const subjectStrip =
    subjectLabelId && selectedGroupLabelId === subjectLabelId && subjectTour ? (
      <div className="px-1">
        <TourDeTable tour={subjectTour} onRemind={remindFromSubject}>
          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onPress={() => void closeSubject(subjectLabelId)}>
            Clore le sujet
          </Button>
        </TourDeTable>
      </div>
    ) : null;

  const pane2 = selectedGroup ? (
    <div
      className="flex h-full flex-col overflow-hidden"
      style={{ borderRight: "1px solid var(--border-subtle)" }}
    >
      {activeGroup && bulkBar}
      <div ref={groupScrollRef} className="flex-1 overflow-y-auto px-2 pb-4 pt-3">
        {subjectStrip}
        <MailGroupList
          title={selectedGroup.title}
          items={selectedGroup.items}
          activeThreadId={selectedThreadId ?? undefined}
          cursorIndex={isMobile || pane !== "group" ? undefined : groupCursor}
          onPick={(id) => {
            setPane("group");
            setGroupCursor(Math.max(0, selectedGroup.items.findIndex((it) => it.id === id)));
            void openThread(id);
          }}
          onToggleStar={toggleRowStar}
          selectedThreadIds={selectedThreadIds}
          onToggleRowSelection={toggleRowSelected}
          onConvertRowToTodo={handleConvertRow}
          onTriageRow={handleTriageRow}
                canTriage={triageAllowed}
          onSnoozeRow={(row) => row.kind === "single" && setSnoozeTarget({ ids: [row.item.id], subject: row.item.subject })}
          onTaskRow={(row) => row.kind === "single" && void runBulkAction("todo", [row.item.id])}
                onRemindRow={(row) => row.kind === "single" && remindSilent(row.item.id)}
          onMarkRowRead={handleMarkRowRead}
          onDeleteAll={selectedGroup.items.every((it) => triageAllowed("delete", it.labelIds)) ? () => triageGroup(selectedGroup, "delete") : undefined}
          onArchiveAll={selectedGroup.items.every((it) => triageAllowed("archive", it.labelIds)) ? () => triageGroup(selectedGroup, "archive") : undefined}
          onMarkAllRead={() => markThreadsRead(selectedGroup.items.map((it) => it.id))}
          deleteBusy={bulkBusy}
          summaries={listSummaries.summaries}
          annotations={annotations}
          selfEmails={selfAddresses}
          userLabels={labelNames}
          labelColors={labelColors}
          groupLabelId={selectedGroupLabelId}
          onOpenAttachments={
            selectedGroupLabelId && clientId
              ? () => setGallery({ kind: "label", labelId: selectedGroupLabelId, name: selectedGroup.title })
              : undefined
          }
        />
      </div>
    </div>
  ) : null;



  // Colonne « Brouillons IA ».
  const draftsOpen = aiConfigured && (drafts.busy || drafts.variants.length > 0 || drafts.error !== null);
  const draftsPanel = (
    <div className="flex h-full flex-col overflow-hidden">
      <div
        className="flex shrink-0 items-center gap-1.5 border-b px-3 py-2"
        style={{ borderColor: "var(--border-subtle)" }}
      >
        <MagicWand size={15} style={{ color: "var(--accent)" }} />
        <span className="text-sm font-semibold" style={{ color: "var(--text-primary)" }}>
          Brouillons IA
        </span>
        <span className="flex-1" />
        <Checkbox
          isSelected={drafts.useNotes}
          onChange={(sel) => drafts.setUseNotes(Boolean(sel))}
          aria-label="Rédiger à partir de mes notes (RAG)"
        >
          <span className="text-xs" style={{ color: "var(--text-muted)" }}>
            Mes notes
          </span>
        </Checkbox>
        <Tooltip content="Régénérer">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Régénérer les brouillons"
            isDisabled={drafts.busy}
            onPress={() => void drafts.generate()}
          >
            <ArrowsClockwise size={14} />
          </Button>
        </Tooltip>
        <Tooltip content="Fermer">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Fermer les brouillons"
            onPress={drafts.clear}
          >
            <X size={14} />
          </Button>
        </Tooltip>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3">
        {drafts.variants.map((v) => (
          <button
            key={v.tone}
            type="button"
            onClick={() => {
              threadRef.current?.loadDraft(v.text);
              drafts.clear();
            }}
            aria-label={`Charger le brouillon ${v.label}`}
            className="group flex flex-col gap-1.5 rounded-lg border p-2.5 text-left transition-colors hover:border-[var(--accent)]"
            style={{
              borderColor: "var(--border-subtle)",
              background: "var(--surface-0, var(--background))",
            }}
          >
            <span className="flex items-center justify-between gap-2">
              <span
                className="inline-flex rounded-full px-1.5 py-0.5 text-[11px] font-semibold"
                style={{ background: "var(--accent-subtle)", color: "var(--accent)" }}
              >
                {v.label}
              </span>
              <span
                className="text-[11px] font-medium opacity-0 transition-opacity group-hover:opacity-100"
                style={{ color: "var(--accent)" }}
              >
                Utiliser →
              </span>
            </span>
            <span
              className="whitespace-pre-wrap text-xs leading-relaxed"
              style={{ color: "var(--text-secondary)" }}
            >
              {v.text}
            </span>
          </button>
        ))}
        {drafts.busy && (
          <div
            className="flex items-center gap-2 px-1 py-2 text-xs"
            style={{ color: "var(--text-muted)" }}
          >
            <Spinner size="sm" /> Génération en cours…
          </div>
        )}
        {drafts.error && (
          <p role="alert" className="px-1 py-2 text-xs" style={{ color: "var(--danger)" }}>
            Brouillon IA impossible : {drafts.error}
          </p>
        )}
      </div>
    </div>
  );

  const topicsBanner = personTopics.length > 0 && (
    <PersonTopicsBanner
      topics={personTopics}
      annotations={annotations}
      onOpenThread={(id) => void openThread(id)}
      onOpenLabel={openTopics}
    />
  );
  const openLabels = (thread ?? openItem)?.labelIds ?? NO_IDS;
  const dossierProps: DossierProps = {
    thread,
    accountId,
    note: openNote,
    contact: threadContact,
    agendas,
    events: agendaEvents,
    now: agendaNow,
    onOpenThread: (id) => void openThread(id),
    onTicket: numerisk && selectedThreadId ? () => keyboardHandlers.ticket?.() : null,
    onTask: thread && !inDrafts && triageAllowed("todo", openLabels) ? () => keyboardHandlers.toTask?.() : null,
    onArchive: triageAllowed("archive", openLabels) ? () => keyboardHandlers.archive?.() : undefined,
  };
  const renderFrame = (parts: ThreadParts) =>
    thread && openAsItem ? (
      <ThreadFrame
        parts={parts}
        item={openAsItem}
        messages={thread.messages}
        selfEmails={selfAddresses}
        selfNoteIds={selfNotes?.ids}
        scrollRef={threadScrollRef}
        moreSlot={moreSlot}
        gist={
          isMobile || columns.floating ? (
            <DossierGist thread={thread} accountId={accountId} note={openNote} onOpen={() => (isMobile ? setDossierSheet(true) : columns.toggleDossier())} />
          ) : null
        }
        onTicket={dossierProps.onTicket}
        onTask={dossierProps.onTask}
      />
    ) : null;
  const threadView = thread ? (
    <EmailThreadView
      ref={threadRef}
      thread={thread}
      listSummary={listSummaries.summaries.get(thread.id)}
      onClose={isMobile || isTunnel ? undefined : closeThread}
      tunnel={isTunnel}
      cold={coolStages.get(thread.id)?.stage === "cold"}
      frame={dossier ? renderFrame : undefined}
      selfEmail={settings.gmail.connectedEmail}
      subjectTour={subjectLabelId && openThreadLabelIds.includes(subjectLabelId) ? subjectTour : null}
      onRemindElsewhere={remindFromSubject}
      onOpenThread={(id) => void openThread(id)}
      onOpenAttachments={(who) => setGallery({ kind: "person", email: who.email, name: who.name })}
      topSlot={
        <>
          {thread.labelIds.includes("DRAFT") && (
            <div
              role="note"
              className="my-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-3 py-1.5 text-sm"
              style={{ background: "var(--surface-2)", color: "var(--text-secondary)" }}
            >
              <span className="min-w-0 flex-1">Ce fil contient un brouillon Gmail : il se lit ici, il se modifie dans Gmail.</span>
              <Button
                size="sm"
                variant="ghost"
                className="max-md:min-h-10"
                onPress={() => window.open(buildGmailThreadUrl(thread.id), "_blank", "noopener")}
              >
                <ArrowSquareOut size={14} aria-hidden /> Modifier dans Gmail
              </Button>
            </div>
          )}
          {topicsBanner}
        </>
      }
      onGatherStray={
        strayReplies.length > 0
          ? { count: strayReplies.length, emails: strayReplies.map((it) => it.from.email.toLowerCase()), run: () => void gatherSubject([thread.id, ...strayReplies.map((it) => it.id)]) }
          : undefined
      }
      hideTour={!isMobile && subjectStrip !== null}
      /* La page possède le clavier (useMailKeyboard) → pas de second
         listener dans la vue fil. */
      enableShortcuts={false}
      onTriage={handleThreadTriage}
      canTriage={triageAllowed}
      onRead={markRowRead}
      commitMutation={commitMutation}
      onLabelsChanged={syncThreadLabels}
      onLabelCreated={addLabel}
      onForward={handleForward}
      onConvertedToTodo={handleConvertedToTodo}
      onGenerateDrafts={() => void drafts.generate()}
      draftsBusy={drafts.busy}
      onCaptureNote={() => void handleCaptureNote()}
      onToTask={() => thread && void runBulkAction("todo", [thread.id])}
      onCaptureBase={() => setCaptureOpen(true)}
    />
  ) : dossier ? (
    <ThreadFramePreview
      item={openItem}
      title={openSubject ?? ""}
      selfEmails={selfAddresses}
      selfNoteIds={selfNotes?.ids}
      scrollRef={threadScrollRef}
      error={threadError}
      onRetry={() => selectedThreadId && void openThread(selectedThreadId)}
    >
      {topicsBanner}
    </ThreadFramePreview>
  ) : (
    <ThreadPreview
      item={openItem}
      title={(!openItem && isTunnel && tunnelSubjectRef.current) || (openSubject ?? "")}
      error={threadError}
      onRetry={() => selectedThreadId && void openThread(selectedThreadId)}
      selfEmail={settings.gmail.connectedEmail}
      summary={aiConfigured && openItem ? (listSummaries.summaries.get(openItem.id) ?? "") : undefined}
      onClose={isMobile || isTunnel ? undefined : closeThread}
      tunnel={isTunnel}
    >
      {topicsBanner}
    </ThreadPreview>
  );

  const pane3 = (
    <div className="flex h-full min-w-0 flex-1 flex-col overflow-hidden">
      {selectedThreadId ? (
        <div
          // L'aperçu et le fil partagent ce cadre : le contenu arrive sans rejouer l'entrée ni changer de place.
          key={selectedThreadId}
          className="sn-overlay-in flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <div className="flex min-h-0 flex-1 overflow-hidden">
            <SwipeableRow
              onSwipe={handleSwipeThread}
              disabled={!isMobile || !triageAllowed("archive", (thread ?? openItem)?.labelIds ?? NO_IDS)}
              allowDelete={false}
              className="relative min-w-0 flex-1 overflow-hidden"
              innerClassName="h-full"
            >
              <div
                ref={threadScrollRef}
                tabIndex={-1}
                aria-label="Contenu de l'email"
                className="h-full min-w-0 overflow-y-auto px-4 outline-none"
              >
                {threadView}
              </div>
            </SwipeableRow>
            {draftsOpen && !isMobile && (
              <div
                className="sn-overlay-in h-full shrink-0 overflow-hidden border-l"
                style={{
                  flexGrow: 0,
                  flexShrink: 0,
                  flexBasis: "26rem",
                  borderColor: "var(--border-subtle)",
                  background: "var(--surface-1)",
                }}
              >
                {draftsPanel}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="h-full overflow-y-auto">{!todayOpen && <TodayPanel />}</div>
      )}
    </div>
  );

  const reader = selectedThreadId ? (
    // L'aperçu et le fil partagent ce cadre : le contenu arrive sans rejouer l'entrée ni changer de place.
    <div key={selectedThreadId} className="sn-overlay-in h-full overflow-hidden">
      <SwipeableRow
        onSwipe={handleSwipeThread}
        disabled={!isMobile || !triageAllowed("archive", openLabels)}
        allowDelete={false}
        className="relative h-full overflow-hidden"
        innerClassName="h-full"
      >
        {threadView}
      </SwipeableRow>
    </div>
  ) : null;
  const toolbar = (
    <ThreadToolbar
      handlers={keyboardHandlers}
      can={(action) => triageAllowed(action, openLabels)}
      position={threadPosition}
      columns={columns}
      isMobile={isMobile}
      moreRef={setMoreSlot}
    />
  );

  const renderTunnelThread = () => threadView;
  const onTunnelCurrent = (e: TunnelEntry | null) => {
    tunnelSubjectRef.current = e?.kind === "mail" ? e.subject : "";
    if (e?.kind === "mail") void openThread(e.threadId);
    else closeThread();
  };
  const exitTunnel = () => navigate(tunnelMode === "campfire" ? "/feu-de-camp" : "/mail");

  const labelCounts = new Map<string, number>();
  for (const it of itemsOf(labelTarget?.ids ?? [])) {
    for (const id of it.labelIds) labelCounts.set(id, (labelCounts.get(id) ?? 0) + 1);
  }

  // Surfaces globales (modales, annonces) montées quel que soit le layout.
  const overlays = (
    <>
      {gallery && clientId && (
        <AttachmentGallery
          clientId={clientId}
          initialScope={gallery}
          labelNames={labelNames}
          onClose={() => setGallery(null)}
          onOpenThread={(id) => void openThread(id)}
        />
      )}
      {isMobile && viewSheet && (
        <ViewSheet
          title={viewSheet === "views" ? "Boîtes et vues" : "Options du mail"}
          items={viewSheet === "views" ? viewItems : optionItems}
          onClose={() => setViewSheet(null)}
        />
      )}
      {isMobile && todaySheet && (
        <MobileSheet isOpen onClose={() => setTodaySheet(false)} title="Aujourd'hui" size="lg">
          <TodayPanel />
        </MobileSheet>
      )}
      {isMobile && dossier && dossierSheet && (
        <MobileSheet isOpen onClose={() => setDossierSheet(false)} title="Dossier" size="lg">
          <DossierColumn {...dossierProps} />
        </MobileSheet>
      )}
      {isMobile && !dossier && dossierSheet && threadContact && (
        <MobileSheet isOpen onClose={() => setDossierSheet(false)} title="Dossier du contact" size="lg">
          <ThreadDossier contact={threadContact} />
        </MobileSheet>
      )}
      <CaptureEmailModal
        isOpen={captureOpen}
        message={thread?.messages[0] ?? null}
        onClose={() => setCaptureOpen(false)}
      />
      <ComposeModal
        isOpen={composeOpen}
        onClose={() => setComposeOpen(false)}
        initialTo={composeInitial.to ?? ""}
        initialSubject={composeInitial.subject}
        initialBody={composeInitial.body}
        thread={composeInitial.thread}
        initialAttachments={composeInitial.attachments}
        missingAttachments={composeInitial.missing}
        forwarded={composeInitial.forwarded}
        restore={composeInitial.restore}
        onSendCancelled={(restore) => {
          setComposeInitial({
            subject: restore.subject,
            body: restore.body,
            ...(restore.thread ? { thread: restore.thread } : {}),
            ...(restore.forwarded ? { forwarded: restore.forwarded } : {}),
            restore,
          });
          setComposeOpen(true);
        }}
        correspondents={correspondents}
      />
      <MailShortcutsHelp isOpen={helpOpen} onClose={() => setHelpOpen(false)} />
      <MailRowSheet
        item={sheetItem}
        onClose={() => setSheetItem(null)}
        onOpen={(id) => void openThread(id)}
        onTriage={(id, action) => triageThread(id, action)}
        canTriage={triageAllowed}
        onTodo={(id) => void runBulkAction("todo", [id])}
        onRemind={remindSilent}
        subjects={[...labelNames].filter(([, n]) => n.startsWith(SUBJECT_PREFIX)).map(([id, n]) => ({ id, title: n.replace(SUBJECT_PREFIX, "") }))}
        onNewSubject={(id) => void gatherSubject([id])}
        onAddToSubject={handleApplyLabel}
        onSnoozeMenu={(id, subject) => setSnoozeTarget({ ids: [id], subject })}
        onLabel={(id) => openLabelPicker([id])}
        onSelect={(id) => selectThreads([id], true)}
        onRestore={restoreThread}
        onToggleStar={toggleRowStar}
        onMarkRead={(item, read) => handleMarkRowRead({ kind: "single", item }, read)}
        onMute={(id) => {
          muteThread(id);
          triageThread(id, "archive");
        }}
      />
      <SnoozeMenu
        isOpen={snoozeTarget !== null}
        subject={snoozeTarget?.subject}
        onClose={() => setSnoozeTarget(null)}
        onPick={(until) => {
          const ids = snoozeTarget?.ids ?? [];
          if (ids.length > 1) void runBulkAction("snooze", ids, until);
          else if (ids[0]) triageThread(ids[0], "snooze", until);
        }}
      />
      {bulkSlot && createPortal(bulkActions, bulkSlot)}
      {labelTarget && (
        <LabelPicker
          open
          anchorRect={labelTarget.rect}
          title={labelTarget.ids.length > 1 ? `Labels de ${labelTarget.ids.length} emails` : "Labels de l'email"}
          labels={[...labelNames].map(([id, name]) => ({ id, name }))}
          takenNames={new Set([...labelNames.values()].map((n) => n.toLowerCase()))}
          counts={labelCounts}
          total={labelTarget.ids.length}
          onPick={(id) =>
            applyLabelTo(labelTarget.ids, { id, name: labelNames.get(id) ?? "" }, (labelCounts.get(id) ?? 0) < labelTarget.ids.length)
          }
          onCreate={(name) => void createLabelFor(labelTarget.ids, name)}
          onClose={() => setLabelTarget(null)}
        />
      )}
      {/* Annonce du résultat des actions aux lecteurs d'écran (le triage change
          la liste sans déplacer le focus : sans ça, rien n'est signalé). */}
      <div aria-live="polite" role="status" className="sr-only">
        {liveMessage}
      </div>
      {/* Indicateur d'accord clavier en cours (« g… »). */}
      {chordPrefix && (
        <div
          className="pointer-events-none fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-md px-2.5 py-1 text-xs font-medium"
          style={{ background: "var(--surface-2)", color: "var(--text-secondary)" }}
        >
          {chordPrefix}…
        </div>
      )}
      {/* Pastille « Annuler » après un triage (archive/report/suppression) :
          même mécanisme que l'indicateur d'accord ci-dessus, pas de toast. */}
      {forwardLoading && (
        <div
          className="pointer-events-none sn-pop-in fixed inset-x-0 z-50 flex justify-center px-4"
          style={{ bottom: isMobile ? "calc(64px + env(safe-area-inset-bottom, 0px))" : "1rem" }}
          role="status"
        >
          <div
            className="flex items-center gap-2 rounded-full px-4 py-2 text-sm shadow-lg"
            style={{ background: "var(--surface-2)", color: "var(--text-secondary)" }}
          >
            <Spinner size="sm" aria-hidden />
            Récupération des pièces jointes…
          </div>
        </div>
      )}
      {undoBanner && (
        <div
          // Fil ouvert sur bureau : à gauche, sinon la pastille recouvre la barre d'envoi.
          // Tunnel : sa scène est portée sur body en z-50 ; la pastille passe au-dessus, sans couvrir pied ni barre du fil.
          className={`pointer-events-none sn-pop-in fixed inset-x-0 flex px-4 ${isTunnel ? "z-[60]" : "z-50"} ${!isMobile && selectedThreadId && !isTunnel ? "justify-start pl-20" : "justify-center"}`}
          style={{
            bottom: isTunnel
              ? "calc(8rem + env(safe-area-inset-bottom, 0px))"
              : isMobile
                ? "calc(64px + env(safe-area-inset-bottom, 0px))"
                : "1rem",
          }}
        >
          <div
            className="pointer-events-auto flex items-center gap-2 rounded-full py-1.5 pl-4 pr-1.5 text-sm shadow-lg"
            style={{ background: "var(--surface-2)", color: "var(--text-secondary)" }}
            onMouseEnter={pauseUndoBanner}
            onMouseLeave={armUndoBannerTimer}
            onFocus={pauseUndoBanner}
            onBlur={armUndoBannerTimer}
          >
            <span>{undoTextOf(undoBanner)}</span>
            <Button
              variant="ghost"
              size="sm"
              className="min-h-[32px] min-w-[32px]"
              aria-label={`Annuler : ${undoTextOf(undoBanner)}`}
              onPress={performUndo}
            >
              Annuler<span className="max-md:hidden">&nbsp;(z)</span>
            </Button>
          </div>
        </div>
      )}
    </>
  );

  if (!connected) {
    return (
      <AppShell>
        <div className="px-4 py-10 md:px-8">
          <div className="mx-auto max-w-md text-center">
            <h1 className="mb-2 text-xl font-semibold">Mail</h1>
            <p className="mb-4 text-sm" style={{ color: "var(--text-muted)" }}>
              Connecte un compte Gmail pour lire tes emails ici.
            </p>
            <Button variant="primary" onPress={() => navigate("/parametres")}>Connecter Gmail</Button>
          </div>
        </div>
      </AppShell>
    );
  }

  if (isTunnel) {
    return (
      <AppShell>
        {tunnelMode === "campfire" ? (
          <CampfireTunnel scope={tunnelScope} renderThread={renderTunnelThread} onCurrent={onTunnelCurrent} onExit={exitTunnel} />
        ) : (
          <ActiveTunnel
            mails={tunnelMails}
            onMailDone={async (id) => triageThread(id, "archive")}
            renderThread={renderTunnelThread}
            onCurrent={onTunnelCurrent}
            onExit={exitTunnel}
          />
        )}
        {overlays}
      </AppShell>
    );
  }

  if (dossier && !isMobile) {
    return (
      <AppShell>
        {searchSlot && createPortal(searchBox, searchSlot)}
        <div className="flex h-full flex-col overflow-hidden">
          <GmailReconnectBanner clientId={clientId} />
          <div className="min-h-0 flex-1">
            <DossierLayout
              columns={columns}
              filterBar={filterBar}
              list={pane1}
              side={pane2}
              wide={!selectedThreadId && !flat}
              toolbar={toolbar}
              reader={reader}
              dossier={<DossierColumn {...dossierProps} />}
              rail={<DossierRail {...dossierProps} onOpen={columns.toggleDossier} />}
              drafts={draftsOpen ? draftsPanel : null}
              today={<TodayPanel />}
            />
          </div>
        </div>
        {managers}
        {overlays}
      </AppShell>
    );
  }

  if (dossier && (selectedThreadId || !selectedGroup)) {
    return (
      <AppShell>
        <div className="relative flex h-full flex-col overflow-hidden">
          <GmailReconnectBanner clientId={clientId} />
          {!selectedThreadId && filterBar}
          <div className="min-h-0 flex-1">{reader ?? pane1}</div>
          {draftsOpen && (
            <div className="sn-overlay-in absolute inset-0 z-40 flex flex-col" style={{ background: "var(--surface-1)" }}>
              {draftsPanel}
            </div>
          )}
        </div>
        {toolbarSlot && createPortal(toolbar, toolbarSlot)}
        {managers}
        {overlays}
      </AppShell>
    );
  }

  if (isMobile) {
    // Mobile : afficher uniquement le volet le plus profond actif.
    if (selectedThreadId !== null) {
      return (
        <AppShell>
          <div className="relative flex h-full flex-col overflow-hidden">
            <GmailReconnectBanner clientId={clientId} />
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{pane3}</div>
            {draftsOpen && (
              <div
                className="sn-overlay-in absolute inset-0 z-40 flex flex-col"
                style={{ background: "var(--surface-1)" }}
              >
                {draftsPanel}
              </div>
            )}
          </div>
          {overlays}
        </AppShell>
      );
    }

    if (selectedGroup !== null) {
      return (
        <AppShell>
          <div className="flex h-full flex-col overflow-hidden">
            <GmailReconnectBanner clientId={clientId} />
            <div className="flex-1 overflow-y-auto px-2 pb-4">
              {subjectStrip}
              <MailGroupList
                title={selectedGroup.title}
                items={selectedGroup.items}
                activeThreadId={selectedThreadId ?? undefined}
                onPick={(id) => (selecting ? toggleThreadSelected(id) : void openThread(id))}
                selectedThreadIds={selecting ? selectedThreadIds : undefined}
                onToggleRowSelection={toggleRowSelected}
                onToggleStar={toggleRowStar}
                onSwipeRow={selecting ? undefined : handleSwipeRow}
                onLongPressRow={handleLongPressRow}
                onTriageRow={handleTriageRow}
                canTriage={triageAllowed}
                onMarkRowRead={handleMarkRowRead}
                onDeleteAll={selectedGroup.items.every((it) => triageAllowed("delete", it.labelIds)) ? () => triageGroup(selectedGroup, "delete") : undefined}
          onArchiveAll={selectedGroup.items.every((it) => triageAllowed("archive", it.labelIds)) ? () => triageGroup(selectedGroup, "archive") : undefined}
                onMarkAllRead={() => markThreadsRead(selectedGroup.items.map((it) => it.id))}
                deleteBusy={bulkBusy}
                summaries={listSummaries.summaries}
                annotations={annotations}
                selfEmails={selfAddresses}
                selfNoteIds={selfNotes?.ids}
                userLabels={labelNames}
                labelColors={labelColors}
                groupLabelId={selectedGroupLabelId}
              />
            </div>
          </div>
          {overlays}
        </AppShell>
      );
    }

    return (
      <AppShell>
        <div className="flex h-full flex-col overflow-hidden">
          <GmailReconnectBanner clientId={clientId} />
          {pane1}
        </div>
        {overlays}
      </AppShell>
    );
  }

  // Desktop : la boîte reste en fond, le fil s'affiche en drawer par-dessus.
  const drawerLeft = peekList ? "50%" : "23rem";
  const slide = `left ${prefersReducedMotion() ? "0ms" : "var(--sn-dur-4)"} var(--sn-ease-out)`;

  return (
    <AppShell>
      <div className="flex h-full flex-col overflow-hidden">
        {searchSlot && createPortal(searchBox, searchSlot)}
        {tabStrip}
        <GmailReconnectBanner clientId={clientId} />
        <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
          {selectedThreadId ? (
            <>
              {/* Rail : la boîte (ou le groupe ouvert) reste navigable à gauche du fil. */}
              <div className="absolute inset-y-0 left-0 overflow-hidden" style={{ width: drawerLeft }}>
                {selectedGroup ? pane2 : pane1}
              </div>
              <div
                className="sn-overlay-in absolute inset-y-0 right-0 z-20 flex overflow-hidden"
                style={{
                  left: drawerLeft,
                  transition: slide,
                  background: "var(--surface-0)",
                  borderLeft: "1px solid var(--border-subtle)",
                  boxShadow: "-12px 0 30px color-mix(in oklch, var(--text-primary) 14%, transparent)",
                }}
              >
                <button
                  type="button"
                  onClick={() => setPeekList((p) => !p)}
                  aria-label={peekList ? "Replier la boîte" : "Voir la boîte"}
                  title={peekList ? "Replier la boîte" : "Voir la boîte"}
                  className="group flex h-full w-4 shrink-0 items-center justify-center border-r transition-colors hover:bg-[var(--accent-subtle)]"
                  style={{ borderColor: "var(--border-subtle)", background: "var(--surface-1)" }}
                >
                  {peekList ? (
                    <CaretDoubleRight
                      size={12}
                      weight="bold"
                      className="group-hover:text-[var(--accent)]"
                      style={{ color: "var(--text-muted)" }}
                    />
                  ) : (
                    <CaretDoubleLeft
                      size={12}
                      weight="bold"
                      className="group-hover:text-[var(--accent)]"
                      style={{ color: "var(--text-muted)" }}
                    />
                  )}
                </button>
                <div className="h-full min-w-0 flex-1 overflow-hidden">{pane3}</div>
              </div>
            </>
          ) : selectedGroup ? (
            <>
              <div className="h-full shrink-0 overflow-hidden" style={{ flexBasis: "50%" }}>
                {pane1}
              </div>
              <div className="h-full min-w-0 flex-1 overflow-hidden">{pane2}</div>
            </>
          ) : (
            <>
              {/* La liste est l'outil principal ; le cockpit n'en est que le complément. */}
              <div className="h-full shrink-0 overflow-hidden" style={{ flexBasis: "60%" }}>
                {pane1}
              </div>
              <div className="h-full min-w-0 flex-1 overflow-hidden">{pane3}</div>
            </>
          )}
        </div>
        {todayOpen && !isMobile && (
          <aside
            className="hidden h-full w-[300px] shrink-0 border-l xl:block"
            style={{ borderColor: "var(--border-subtle)", background: "var(--surface-0)" }}
            aria-label={threadContact ? "Dossier du contact" : "Aujourd'hui"}
          >
            <ThreadDossier contact={threadContact} fallback={<TodayPanel onClose={toggleToday} />} />
          </aside>
        )}
        </div>
      </div>
      {overlays}
    </AppShell>
  );
}
