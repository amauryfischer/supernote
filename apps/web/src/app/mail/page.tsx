import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { Spinner, TabsRoot, TabList, Tab } from "@heroui/react";
import { Badge, Button, EmptyState, Skeleton, Checkbox } from "@supernote/ui";
import {
  MagnifyingGlass,
  PencilSimple,
  CheckCircle,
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
  ListChecks,
  UsersThree,
} from "@phosphor-icons/react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { createPortal } from "react-dom";
import { TOPBAR_SEARCH_SLOT } from "@/components/shell/TopBar";
import { useSettings } from "@/components/settings/SettingsContext";
import { MAIL_SYNC_REQUEST_EVENT, useMailSyncAge } from "@/components/mail/MailSyncAge";
import { AppShell, MobileSheet, useMobileTitle, useMobileFab, useMobileHeaderActions, useMobileBack } from "@/components/shell";
import { TodayPanel } from "@/components/agenda/TodayPanel";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useGmailConnected } from "@/hooks/useGmailConnected";
import { useConfirm } from "@/hooks/usePrompt";
import { EmailThreadView, type EmailThreadHandle } from "@/components/mail/EmailThreadView";
import { MailConsoleBar } from "@/components/mail/MailConsoleBar";
import { useSelfNotes } from "@/components/mail/useSelfNotes";
import { awaitsMyReply } from "@/lib/mail-awaiting";
import { SUBJECT_PREFIX, rememberSubjectTally, strayReplies as strayRepliesOf, subjectTally, tourDeTable } from "@/lib/mail-tour";
import { TourDeTable } from "@/components/mail/TourDeTable";
import { useSubjectThreads } from "@/components/mail/useSubjectThreads";
import { useTourTallies } from "@/components/mail/useTourTallies";
import { topicsWithPeople, type PersonTopics } from "@/lib/mail-agenda";
import { buildPiles, detectPiles, inPileAndRead, PILE_HORIZON_MS, type Pile } from "@/lib/mail-piles";
import { Etabli, PilesNow } from "@/components/mail/Piles";
import { usePileTotals } from "@/components/mail/usePileTotals";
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
import { MailRowSheet } from "@/components/mail/MailRowSheet";
import { usePullToRefresh } from "@/components/mail/usePullToRefresh";
import { SwipeableRow, type SwipeAction } from "@/components/mail/SwipeableRow";
import type { ForwardThread } from "@/lib/mail-forward";
import { useMailKeyboard } from "@/components/mail/useMailKeyboard";
import { ActiveTunnel, CampfireTunnel } from "@/components/tunnel/Tunnel";
import type { TunnelEntry } from "@/components/tunnel/useTunnelQueue";
import { useMailList, DEFAULT_MAIL_QUERY } from "@/components/mail/useMailList";
import { useMailAnnotations } from "@/components/mail/useMailAnnotations";
import { useMailMirror } from "@/components/mail/useMailMirror";
import { useMailDrafts } from "@/components/mail/useMailDrafts";
import { MAIL_COMPOSE_EVENT, type MailActionId, type MailContext } from "@/lib/mail-shortcuts";
import {
  hasGmailToken,
  gmailReconnectRequired,
  GMAIL_AUTH_EVENT,
  addThreadLabel,
  modifyThreadLabels,
  markThreadRead,
  markThreadUnread,
  markThreadSpam,
  toggleStar,
  updateLabel,
  createLabel,
  deleteLabel,
  type EmailThread,
  type GmailLabel,
  type GmailLabelColor,
  type ThreadListItem,
  fetchOutgoingAttachment,
  type EmailAttachment,
} from "@/lib/gmail";
import type { PendingAttachment } from "@/lib/mail-attachments";
import {
  removeSnooze,
  addSnooze,
  MAIL_SNOOZE_EVENT,
  applyTriage,
  undoTriage,
  INBOX_LABEL,
  DEFAULT_SNOOZE_PRESET,
  type TriageAction,
} from "@/lib/mail-triage";
import { buildMailOverlay, type OverlayRow } from "@/lib/mail-overlay";
import {
  mirrorAvailable,
  mirrorApplyMutation,
  mirrorCancelOutbox,
  mirrorGetThread,
  MAIL_MIRROR_RECEIVED_EVENT,
  type MirrorMutation,
} from "@/lib/mail-mirror";
import { ensureThread, prefetchThreadBodies, PREFETCH_THREAD_COUNT } from "@/lib/mail-sync";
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
import { pushSearchHistory, isEmptyQuery } from "@/lib/mail-search";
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
import { useToast, Tooltip, DropdownMenu } from "@supernote/ui";
import { useNewInboxNote } from "@/components/notes/hooks";

type GroupRow = Extract<OverlayRow, { kind: "group" }>;

/** Libellé annoncé aux lecteurs d'écran par action de triage. */
const TRIAGE_DONE_LABEL: Record<TriageAction, string> = {
  archive: "Email archivé",
  snooze: "Email reporté",
  delete: "Email supprimé",
};

type UndoTarget = { id: string; opId: string | null; todoId?: string };

const TRIAGE_DONE_PLURAL: Record<TriageAction, string> = {
  archive: "emails archivés",
  snooze: "emails reportés",
  delete: "emails supprimés",
};

const plainUndoLabel = (count: number, action: TriageAction) =>
  count > 1 ? `${count} ${TRIAGE_DONE_PLURAL[action]}` : TRIAGE_DONE_LABEL[action];
// Un fil passé en tâche n'est pas seulement archivé : la pastille doit le dire, c'est la seule confirmation.
const undoLabelOf = (targets: readonly UndoTarget[], action: TriageAction) => {
  const tasks = targets.filter((t) => t.todoId).length;
  return tasks > 0 ? `${tasks} tâche${tasks > 1 ? "s créées" : " créée"}, fil${tasks > 1 ? "s rangés" : " rangé"}` : plainUndoLabel(targets.length, action);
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
    : { threadId: id, kind: "modifyLabels", removeLabelIds: [INBOX_LABEL] };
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

  // Onglet du pane gauche : « inbox », « todo », ou « g:<id> » (groupe).
  const [mailTab, setMailTab] = useState<string>("inbox");
  const [groups, setGroups] = useState<MailGroup[]>(() => loadGroups());
  const [groupsManagerOpen, setGroupsManagerOpen] = useState(false);
  useEffect(() => {
    const refresh = () => setGroups(loadGroups());
    window.addEventListener(MAIL_GROUPS_EVENT, refresh);
    return () => window.removeEventListener(MAIL_GROUPS_EVENT, refresh);
  }, []);
  // Refs lues par les reconstructions d'overlay (callbacks stables).
  const mailTabRef = useRef(mailTab);
  const groupsRef = useRef(groups);
  const pileIdsRef = useRef<ReadonlySet<string>>(new Set());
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
  // Fil ouvert : la liste se réduit à un rail ; `peekList` la déplie par-dessus.
  const [peekList, setPeekList] = useState(false);
  const [thread, setThread] = useState<EmailThread | null>(null);
  // Compteur : chaque « . » demande à la liste d'ouvrir le menu de la ligne sous le curseur.
  const [rowMenuRequest, setRowMenuRequest] = useState(0);
  const openSubject = selectedThreadId
    ? (thread && annotations.get(thread.id)?.title) || thread?.messages[0]?.subject || "(sans objet)"
    : null;
  useMobileTitle(
    isMobile ? (openSubject ?? "Mail") : null,
    isMobile && !openSubject
      ? syncStatus.syncing
        ? "Synchronisation…"
        : syncStatus.failed
          ? `${syncStatus.failed} — tirer pour réessayer`
          : syncStatus.age
      : null,
  );
  const [threadLoading, setThreadLoading] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);
  const threadRef = useRef<EmailThreadHandle>(null);

  const [captureOpen, setCaptureOpen] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  // Cible du menu « Reporter à… » (raccourci `h`, menu contextuel, mobile).
  const [snoozeTarget, setSnoozeTarget] = useState<{ id: string; subject: string } | null>(null);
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
  const [composeInitial, setComposeInitial] = useState<{
    to?: string;
    subject: string;
    body: string;
    thread?: ForwardThread;
    attachments?: PendingAttachment[];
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
    async ({
      attachments = [],
      ...prefill
    }: { to?: string; subject: string; body: string; thread?: ForwardThread; attachments?: EmailAttachment[] }) => {
      // Un second déclenchement réinitialiserait le composeur déjà ouvert sur le premier.
      if (forwardBusyRef.current) return;
      let forwarded: PendingAttachment[] = [];
      if (attachments.length > 0 && clientId) {
        forwardBusyRef.current = true;
        setForwardLoading(true);
        // Une pièce illisible ne bloque pas le transfert : il part sans elle.
        const fetched = await Promise.allSettled(attachments.map((a) => fetchOutgoingAttachment(clientId, a)));
        forwarded = fetched.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
        forwardBusyRef.current = false;
        setForwardLoading(false);
        if (forwarded.length < attachments.length) {
          toast({
            title: `${attachments.length - forwarded.length} pièce(s) jointe(s) non reprise(s)`,
            description: "Le transfert part sans elles : rejoins-les à la main.",
            variant: "danger",
          });
        }
      }
      setComposeInitial({ ...prefill, attachments: forwarded });
      setComposeOpen(true);
    },
    [clientId, toast],
  );

  // Action « créer » → FAB sur mobile ; masqué dans un fil, où il couvrirait
  // le composer de réponse.
  useMobileFab(
    selectedThreadId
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
    useMemo(() => threadCorrespondent(thread, accountId), [thread, accountId]),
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
          { id: "mail-tunnel", icon: Spiral, label: "Tunnel", onPress: () => navigate("/tunnel") },
          { id: "mail-campfire", icon: Fire, label: coldLabel, onPress: () => navigate("/feu-de-camp") },
          ...(settings.gmail.listSummary && aiConfigured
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

  const flatLabelIds = useCallback(() => flatLabelIdsForTab(mailTabRef.current, groupsRef.current), []);

  // Items visibles pour l'onglet ACTIF (lit des refs → callback stable).
  const computeVisible = useCallback((items: ThreadListItem[]): ThreadListItem[] => {
    // Onglet « En attente » : aucune ligne d'inbox derrière, sinon j/k/e agiraient sur des fils invisibles.
    if (mailTabRef.current === "waiting" || mailTabRef.current === "etabli") return [];
    const groupId = groupIdFromTab(mailTabRef.current);
    if (groupId !== null) {
      return filterGroupItems(items, groupsRef.current.find((g) => g.id === groupId));
    }
    // « À trier » : un fil rangé dans une pile attend son moment dans l'Établi, sauf s'il reçoit du nouveau.
    const piles = pileIdsRef.current;
    return filterInboxItems(items, groupsRef.current).filter((it) => !inPileAndRead(it, piles));
  }, []);

  const resetSelection = useCallback(() => {
    setSelectedGroup(null);
    setSelectedThreadId(null);
    setThread(null);
  }, []);

  const list = useMailList({
    clientId,
    accountId,
    selfAddresses,
    computeVisible,
    flatLabelIds,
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
  const inboxLabelIds = useMemo(
    () => [...new Set(cumItems.flatMap((it) => it.labelIds.filter((id) => labelNames.has(id))))],
    [cumItems, labelNames],
  );
  const labelTotals = usePileTotals(clientId, accountId, inboxLabelIds);
  const pileIds = useMemo(
    () => detectPiles(cumItems, labelNames, labelTotals, [cendresLabelId]),
    [cumItems, labelNames, labelTotals, cendresLabelId],
  );
  // Clé de contenu : la liste ne se reconstruit que si l'ensemble des piles change vraiment.
  const pileKey = [...pileIds].sort().join(",");
  useEffect(() => {
    pileIdsRef.current = pileIds;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pileKey]);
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
        rows,
        Date.now(),
        todoLabelIdSet(todoLabelIds),
        (it) => awaitsMyReply(it, selfAddresses),
        // Fil suivi, ou fil d'un sujet dont quelqu'un n'a pas répondu.
        (it) => Boolean(subjectTally(it.id)) || it.labelIds.some((id) => Boolean(subjectTally(id))),
        cendresLabelId,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, todoLabelIds, selfAddresses, today, cendresLabelId],
  );
  const { rows: displayRows, markers: sectionMarkers } = useMemo(
    () => flattenSections(mailSections, collapsedSections),
    [mailSections, collapsedSections],
  );
  const [listSeen, setListSeen] = useState(false);
  useEffect(() => {
    if (listLoading) setListSeen(true);
  }, [listLoading]);
  const tunnelPile = isTunnel ? searchParams.get("pile") : null;
  const tunnelMails = useMemo<TunnelEntry[] | null>(() => {
    if (!isTunnel || tunnelMode !== "active") return null;
    if (connected && cumItems.length === 0 && !listError && (!listSeen || listLoading)) return null;
    const toEntry = (it: ThreadListItem): TunnelEntry => ({
      kind: "mail",
      threadId: it.id,
      subject: it.subject || "(sans objet)",
      from: it.from.name || it.from.email,
    });
    // Dépiler : la pile seule, du plus ancien au plus récent.
    if (tunnelPile) {
      return cumItems.filter((it) => it.labelIds.includes(tunnelPile)).sort((a, b) => a.date.localeCompare(b.date)).map(toEntry);
    }
    // Sinon toute la boîte, piles comprises, dans l'ordre de priorité : Todo, Étoilés, À toi.
    const sections = buildMailSections(
      buildMailOverlay(filterInboxItems(cumItems, groups), labelNames, selfAddresses),
      Date.now(),
      todoLabelIdSet(todoLabelIds),
      (it) => awaitsMyReply(it, selfAddresses),
      (it) => Boolean(subjectTally(it.id)) || it.labelIds.some((id) => Boolean(subjectTally(id))),
      cendresLabelId,
    );
    const byId = new Map(sections.map((sec) => [sec.id, sec.rows]));
    return (["todo", "starred", "awaiting"] as const)
      .flatMap((id) => byId.get(id) ?? [])
      .flatMap((r) => (r.kind === "single" ? [r.item] : r.items))
      .map(toEntry);
  }, [isTunnel, tunnelMode, tunnelPile, connected, listError, listSeen, listLoading, cumItems, groups, labelNames, selfAddresses, todoLabelIds, cendresLabelId]);
  // Rangé (Todo, étoilé, cendres, pile) ou en attente des autres : ça ne refroidit pas.
  const coolStagesRef = useRef<ReadonlyMap<string, MailCool>>(new Map());
  const coolStages = useMemo(() => {
    const now = Date.now();
    const todoIds = todoLabelIdSet(todoLabelIds);
    const next = new Map<string, MailCool>();
    for (const it of cumItems) {
      if (it.labelIds.some((id) => id === "STARRED" || id === cendresLabelId || todoIds.has(id) || pileIds.has(id)) || subjectTally(it.id)) continue;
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
  }, [cumItems, todoLabelIds, cendresLabelId, coolingMarks, today, pileKey]);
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

  const { patchMirror, pushOutboxNow, commitMutation } = useMailMirror(clientId, accountId);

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

  const selfNotes = useSelfNotes(clientId, selfAddresses[0] ?? "", cumItems.length > 0);

  // Bascule d'onglet inbox ↔ groupe : re-dérive les rows depuis les items déjà
  // chargés (mirror INBOX), sans refetch réseau → instantané.
  useEffect(() => {
    if (mailTab === "todo") return;
    setRows(
      buildMailOverlay(computeVisible(cumItems), labelNames, selfAddresses, flatLabelIds()),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mailTab, groups, cumItems, labelNames, selfAddresses, computeVisible, flatLabelIds, pileKey]);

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

  const openThread = useCallback(
    async (threadId: string) => {
      const reqId = ++reqRef.current;
      setThreadError(null);
      setSelectedThreadId(threadId);
      setPeekList(false); // sélection faite → on referme l'overlay liste

      // Optimiste : ouvrir un fil le marque lu → retirer UNREAD de la ligne.
      // Un fil déjà lu laisse la liste intacte : la recomposer redessinerait toutes les lignes.
      const unreadHere = (it: ThreadListItem) => it.id === threadId && it.labelIds.includes("UNREAD");
      const markRead = (it: ThreadListItem) => ({ ...it, labelIds: it.labelIds.filter((id) => id !== "UNREAD") });
      setRows((rs) => {
        if (!rs.some((r) => (r.kind === "single" ? unreadHere(r.item) : r.items.some(unreadHere)))) return rs;
        return rs.map<OverlayRow>((r) => {
          if (r.kind === "single") return unreadHere(r.item) ? { ...r, item: markRead(r.item) } : r;
          if (!r.items.some(unreadHere)) return r;
          return { ...r, items: r.items.map((it) => (unreadHere(it) ? markRead(it) : it)) };
        });
      });

      const canMirror = mirrorAvailable() && !!accountId;
      if (canMirror) patchMirror({ threadId, kind: "modifyLabels", removeLabelIds: ["UNREAD"] });

      // 1) Affichage instantané depuis le mirror si les messages y sont cachés.
      let shownFromMirror = false;
      if (canMirror) {
        try {
          const cached = await mirrorGetThread(accountId, threadId);
          if (reqId !== reqRef.current) return;
          if (cached && cached.thread.messages.length > 0) {
            setThread(cached.thread);
            setThreadLoading(false);
            shownFromMirror = true;
          }
        } catch {
          /* miss mirror → fetch live ci-dessous */
        }
      }
      if (!shownFromMirror) setThreadLoading(true);

      // 2) ensureThread ne retouche Gmail que si le mirror est incomplet/périmé.
      try {
        const t = await ensureThread(clientId, accountId, threadId);
        if (reqId !== reqRef.current) return;
        setThread(t);
      } catch (err) {
        if (reqId !== reqRef.current) return;
        if (!shownFromMirror) setThreadError(err instanceof Error ? err.message : String(err));
      } finally {
        if (reqId === reqRef.current) setThreadLoading(false);
      }
    },
    [accountId, clientId, patchMirror, setRows],
  );

  // Exécute l'intention différée dès que le fil demandé est monté.
  useEffect(() => {
    const intent = pendingIntentRef.current;
    if (!intent || !thread) return;
    pendingIntentRef.current = null;
    const h = threadRef.current;
    if (!h) return;
    if (intent === "reply") h.focusReply();
    else if (intent === "replyAll") h.replyAll();
    else if (intent === "forward") h.forward();
    else if (intent === "label") h.openLabelPicker();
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
        : selectedGroup
          ? () => setSelectedGroup(null)
          : null,
  );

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
    if (!thread) return;
    threadScrollRef.current?.focus({ preventScroll: true });
  }, [thread?.id]);

  // À l'ouverture d'un fil : on se place EN BAS (dernier message).
  useEffect(() => {
    if (!thread) return undefined;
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
  }, [thread]);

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
    return { from, to: from + PILE_HORIZON_MS + 86_400_000 };
  }, [Math.floor(agendaNow / 86_400_000)]); // eslint-disable-line react-hooks/exhaustive-deps
  const agendaEvents = useAgendaData(agendaRange, { checklists: false }).events;
  const piles = useMemo(
    () => buildPiles(cumItems, labelNames, pileIds, agendaEvents, agendaNow, selfAddresses),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cumItems, labelNames, pileKey, agendaEvents, agendaNow, selfAddresses],
  );
  const depilePile = useCallback((p: Pile) => navigate(`/tunnel?pile=${encodeURIComponent(p.labelId)}`), [navigate]);
  const personTopics = useMemo(() => {
    if (!thread) return [];
    const self = new Set(selfAddresses.map((a) => a.toLowerCase()));
    const people = thread.messages.map((m) => m.from).filter((p) => p.email && !self.has(p.email.toLowerCase()));
    return topicsWithPeople(people, cumItems, labelNames, thread.id);
  }, [thread, selfAddresses, cumItems, labelNames]);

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
  const openLabelGroup = useCallback(
    (labelId: string, title: string, items: ThreadListItem[]) =>
      onPick({
        kind: "group",
        groupType: "label",
        key: `label:${labelId}`,
        title,
        count: items.length,
        items,
        date: items.at(-1)?.date ?? "",
      }),
    [onPick],
  );
  const openTopics = useCallback((t: PersonTopics) => openLabelGroup(t.labelId, t.labelName, t.items), [openLabelGroup]);
  const openPile = useCallback((p: Pile) => openLabelGroup(p.labelId, p.name, p.items), [openLabelGroup]);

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
  const lastUndoableRef = useRef<{
    targets: UndoTarget[];
    action: TriageAction;
    at: number;
  } | null>(null);
  // Pastille visible pendant UNDO_TOAST_DURATION_MS : état (pas juste le ref
  // ci-dessus) pour déclencher le rendu.
  const [undoBanner, setUndoBanner] = useState<{
    targets: UndoTarget[];
    action: TriageAction;
  } | null>(null);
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

  const performUndo = useCallback(
    (targets: UndoTarget[], action: TriageAction) => {
      if (!clientId) return;
      lastUndoableRef.current = null; // consommé
      if (undoBannerTimerRef.current) clearTimeout(undoBannerTimerRef.current);
      setUndoBanner(null);
      const undoOne = async ({ id, opId, todoId }: UndoTarget) => {
        // Le fil revient dans la boîte : la tâche qui le remplaçait ferait doublon.
        if (todoId) await trpcVanillaClient.entities.delete.mutate({ id: todoId });
        if (opId && mirrorAvailable() && accountId) {
          await mirrorCancelOutbox([opId]);
          const reverse: MirrorMutation =
            action === "delete"
              ? { threadId: id, kind: "untrash", addLabelIds: [INBOX_LABEL] }
              : { threadId: id, kind: "modifyLabels", addLabelIds: [INBOX_LABEL] };
          await mirrorApplyMutation(accountId, { ...reverse, enqueue: true });
          if (action === "snooze") removeSnooze(id);
        } else {
          await undoTriage(clientId, id, action);
        }
      };
      Promise.all(targets.map(undoOne))
        .then(() => {
          pushOutboxNow();
          void loadList(query);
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
    [clientId, accountId, toast, loadList, query, pushOutboxNow],
  );

  const offerUndo = useCallback(
    (targets: UndoTarget[], action: TriageAction) => {
      setLiveMessage(undoLabelOf(targets, action));
      if (!clientId || targets.length === 0) return;
      const entry = { targets, action };
      lastUndoableRef.current = { ...entry, at: Date.now() };
      setUndoBanner(entry);
      armUndoBannerTimer();
    },
    [clientId, armUndoBannerTimer],
  );

  // « Fait » vide aussi la matrice : sinon le label todo survit à l'archivage et
  // le fil reste visible dans une vue par label (Gmail, Shortwave).
  const stripTodoLabels = useCallback(
    (id: string) => {
      if (!clientId) return;
      const todoIds = todoLabelIdSet(todoLabelIds);
      const labelIds =
        cumItems.find((it) => it.id === id)?.labelIds ?? (thread?.id === id ? thread.labelIds : []);
      const removeLabelIds = labelIds.filter((l) => todoIds.has(l));
      if (removeLabelIds.length === 0) return;
      commitMutation({ threadId: id, kind: "modifyLabels", removeLabelIds }, () =>
        modifyThreadLabels(clientId, id, { removeLabelIds }),
      ).catch((err) => {
        toast({
          title: "Retrait du label Todo échoué",
          description: err instanceof Error ? err.message : String(err),
          variant: "danger",
        });
      });
    },
    [clientId, todoLabelIds, cumItems, thread, commitMutation, toast],
  );

  // ── Triage : un seul cœur pour la liste, le groupe et le fil ouvert ─────────
  const triageThread = useCallback(
    (id: string, action: TriageAction, until?: number) => {
      if (!clientId) return;
      // Geste manuel noté : trois archivages du même expéditeur feront une
      // proposition de règle (cf. mail-rules).
      if (action === "archive") {
        const item = cumItems.find((it) => it.id === id);
        if (item) recordAction(item.from.email, "archive");
        stripTodoLabels(id);
      }
      dropThreadFromList(id);
      if (action === "snooze") {
        const item = cumItems.find((it) => it.id === id) ?? (thread?.id === id ? thread.messages[0] : undefined);
        addSnooze(id, until ?? DEFAULT_SNOOZE_PRESET.computeUntil(new Date()), {
          subject: item?.subject,
          from: item ? item.from.name || item.from.email : undefined,
        });
      }
      bumpTriaged();
      // Échec : le rechargement fait réapparaître le fil, c'est le retour visible.
      commitMutation(triageMutation(id, action), () => applyTriage(clientId, id, action))
        .then((opId) => offerUndo([{ id, opId: opId ?? null }], action))
        .catch((err) => {
          console.error(err);
          if (action === "snooze") removeSnooze(id);
          void loadList(query);
        });
    },
    [
      clientId,
      cumItems,
      thread,
      stripTodoLabels,
      dropThreadFromList,
      commitMutation,
      offerUndo,
      loadList,
      query,
    ],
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
    async (kind: "archive" | "delete" | "read" | "todo", ids: string[] = [...selectedThreadIds]) => {
      if (!clientId || ids.length === 0 || bulkBusy) return;
      setBulkBusy(true);
      const triage: TriageAction = kind === "todo" || kind === "archive" ? "archive" : "delete";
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
      if (kind === "read") {
        const strip = (it: ThreadListItem): ThreadListItem =>
          ids.includes(it.id) ? { ...it, labelIds: it.labelIds.filter((l) => l !== "UNREAD") } : it;
        // `cumItems` aussi : les lignes en sont reconstruites, les non-lus y reviendraient.
        setCumItems((items) => items.map(strip));
        setRows((rs) =>
          rs.map<OverlayRow>((r) => {
            return r.kind === "single"
              ? { ...r, item: strip(r.item) }
              : { ...r, items: r.items.map(strip) };
          }),
        );
      } else {
        if (triage === "archive") for (const id of ids) stripTodoLabels(id);
        for (const id of ids) dropThreadFromList(id);
        bumpTriaged(ids.length);
      }
      try {
        if (kind === "read") {
          await Promise.all(
            ids.map((id) =>
              commitMutation({ threadId: id, kind: "modifyLabels", removeLabelIds: ["UNREAD"] }, () =>
                markThreadRead(clientId, id),
              ),
            ),
          );
          setLiveMessage(`${ids.length} email(s) marqué(s) lu(s)`);
        } else {
          const targets = await Promise.all(
            ids.map(async (id) => ({
              id,
              todoId: todoIds.get(id),
              opId:
                (await commitMutation(triageMutation(id, triage), () => applyTriage(clientId, id, triage))) ??
                null,
            })),
          );
          offerUndo(targets, triage);
        }
      } catch (err) {
        console.error(err);
        void loadList(query);
      } finally {
        setSelectedThreadIds(new Set());
        setBulkBusy(false);
      }
    },
    [
      clientId,
      selectedThreadIds,
      bulkBusy,
      stripTodoLabels,
      dropThreadFromList,
      offerUndo,
      loadList,
      query,
      commitMutation,
      setRows,
      cumItems,
      toast,
    ],
  );
  // Lot complet : tout sort de la boîte d'un coup, le label reste dans Gmail ; la pastille Annuler couvre l'erreur.
  const releasePile = useCallback((p: Pile) => void runBulkAction("archive", p.items.map((it) => it.id)), [runBulkAction]);

  const triageGroup = useCallback(
    (group: GroupRow, kind: "archive" | "delete") => {
      setSelectedGroup(null);
      setSelectedThreadId(null);
      setThread(null);
      void runBulkAction(
        kind,
        group.items.map((it) => it.id),
      );
    },
    [runBulkAction],
  );

  const markGroupRead = useCallback(
    async (group: GroupRow) => {
      if (!clientId) return;
      const ids = group.items.filter((it) => it.labelIds.includes("UNREAD")).map((it) => it.id);
      if (ids.length === 0) return;
      const strip = (it: ThreadListItem): ThreadListItem =>
        ids.includes(it.id) ? { ...it, labelIds: it.labelIds.filter((l) => l !== "UNREAD") } : it;
      setRows((rs) =>
        rs.map<OverlayRow>((r) =>
          r.kind === "single" ? { ...r, item: strip(r.item) } : { ...r, items: r.items.map(strip) },
        ),
      );
      setCumItems((items) => items.map(strip));
      setSelectedGroup((g) => (g ? { ...g, items: g.items.map(strip) } : g));
      try {
        await Promise.all(
          ids.map((id) =>
            commitMutation({ threadId: id, kind: "modifyLabels", removeLabelIds: ["UNREAD"] }, () =>
              markThreadRead(clientId, id),
            ),
          ),
        );
      } catch (err) {
        console.error(err);
        void loadList(query);
      }
    },
    [clientId, loadList, query, commitMutation, setRows, setCumItems],
  );

  // ── Resynchronisation des labels optimistes ────────────────────────────────
  const syncThreadLabels = useCallback(
    (id: string, labelIds: string[]) => {
      const apply = (it: ThreadListItem): ThreadListItem =>
        it.id === id ? { ...it, labelIds } : it;
      setRows((rs) => {
        const items = rs.flatMap((r) => (r.kind === "single" ? [r.item] : r.items)).map(apply);
        return buildMailOverlay(computeVisible(items), labelNames, selfAddresses, flatLabelIds());
      });
      setCumItems((items) => items.map(apply));
      setSelectedGroup((g) =>
        g && g.items.some((it) => it.id === id) ? { ...g, items: g.items.map(apply) } : g,
      );
      setThread((t) =>
        t && t.id === id ? { ...t, labelIds, messages: t.messages.map((m) => ({ ...m })) } : t,
      );
    },
    [labelNames, selfAddresses, computeVisible, flatLabelIds, setRows, setCumItems],
  );


  const handleApplyLabel = useCallback(
    (threadId: string, labelId: string) => {
      if (!clientId || !labelId) return;
      const tagged = cumItems.find((it) => it.id === threadId);
      if (tagged) recordAction(tagged.from.email, "label", labelId);
      const rebuild = (items: ThreadListItem[]) =>
        setRows(
          buildMailOverlay(computeVisible(items), labelNames, selfAddresses, flatLabelIds()),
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
      computeVisible,
      flatLabelIds,
      setRows,
      setCumItems,
    ],
  );

  // ── Classement automatique (IA locale) ─────────────────────────────────────
  const autoLabel = useMailAutoLabel({
    enabled: Boolean(settings.gmail.autoLabel) && aiConfigured,
    clientId,
    accountId,
    minConfidence: confidenceThreshold(settings.gmail.autoLabelConfidence),
    items: cumItems,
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

  /**
   * « Tout marquer lu » d'une section : optimiste en UNE reconstruction de la
   * surcouche pour tout le lot (appeler `syncThreadLabels` fil par fil la
   * referait N fois), puis une mutation par fil — l'API Gmail n'expose pas de
   * modification de labels groupée. En cas d'échec, on recharge la liste plutôt
   * que de deviner quels fils sont réellement passés.
   */
  const markThreadsRead = useCallback(
    (threadIds: string[]) => {
      if (!clientId || threadIds.length === 0) return;
      const ids = new Set(threadIds);
      const strip = (it: ThreadListItem): ThreadListItem =>
        ids.has(it.id) && it.labelIds.includes("UNREAD")
          ? { ...it, labelIds: it.labelIds.filter((l) => l !== "UNREAD") }
          : it;
      setRows((rs) =>
        buildMailOverlay(
          computeVisible(
            rs.flatMap((r) => (r.kind === "single" ? [r.item] : r.items)).map(strip),
          ),
          labelNames,
          selfAddresses,
          flatLabelIds(),
        ),
      );
      setCumItems((items) => items.map(strip));
      setSelectedGroup((g) => (g ? { ...g, items: g.items.map(strip) } : g));
      setLiveMessage(`${threadIds.length} email(s) marqué(s) lu(s)`);
      void Promise.all(
        threadIds.map((id) =>
          commitMutation(
            { threadId: id, kind: "modifyLabels", removeLabelIds: ["UNREAD"] },
            () => markThreadRead(clientId, id),
          ),
        ),
      ).catch((err) => {
        console.error(err);
        void loadList(query);
      });
    },
    [
      clientId,
      commitMutation,
      computeVisible,
      flatLabelIds,
      labelNames,
      selfAddresses,
      setRows,
      setCumItems,
      loadList,
      query,
    ],
  );

  // ── Fils ignorés / expéditeurs bloqués ─────────────────────────────────────
  // L'API Gmail n'a ni « mute » ni filtre de blocage accessible : on applique
  // donc la règle nous-mêmes à chaque rafraîchissement de la boîte. Silencieux
  // par construction — l'utilisateur a demandé à ne plus voir ces fils.
  useEffect(() => {
    if (!clientId || cumItems.length === 0) return;
    const ids = threadsToAutoArchive(cumItems, loadMutedThreads(), loadBlockedSenders());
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
  }, [cumItems, clientId, dropThreadFromList, commitMutation]);

  // ── Règles locales ─────────────────────────────────────────────────────────
  // Appliquées à chaque rafraîchissement de la boîte, une seule règle par fil
  // (la première qui correspond) : deux règles contradictoires ne se battent
  // pas sur le même email. Une règle n'efface jamais un email.
  useEffect(() => {
    if (!clientId || cumItems.length === 0) return;
    const matches = matchRules(cumItems, loadRules());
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
  }, [cumItems, clientId, dropThreadFromList, syncThreadLabels, commitMutation]);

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
      for (const it of picked) handleApplyLabel(it.id, id);
      clearSelection();
    } catch (err) {
      labelError("Création du sujet échouée", err);
    }
  }, [clientId, cumItems, selectedThreadIds, labelNames, addLabel, handleApplyLabel, clearSelection, labelError]);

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
  const handleReplied = useCallback(() => {
    if (refreshStateRef.current.idle) void refreshList();
    const id = selectedThreadId;
    if (!id) return;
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
  }, [clientId, accountId, selectedThreadId, refreshList]);

  // On relit le fil quand l'envoi est vraiment parti, direct ou à la sortie de la file.
  useEffect(() => {
    const onSent = () => handleReplied();
    window.addEventListener(MAIL_SENT_EVENT, onSent);
    return () => window.removeEventListener(MAIL_SENT_EVENT, onSent);
  }, [handleReplied]);

  // Triage émis DEPUIS le fil ouvert (TriageBar a déjà poussé Gmail).
  const handleTriaged = useCallback(
    (action: TriageAction) => {
      const id = selectedThreadId;
      // Rafale : sur desktop, le fil suivant s'ouvre aussitôt, on ne repasse pas par la liste.
      const singles = displayRows.flatMap((r) => (r.kind === "single" ? [r.item.id] : []));
      const at = id ? singles.indexOf(id) : -1;
      const next = at >= 0 ? (singles[at + 1] ?? singles[at - 1]) : undefined;
      setSelectedThreadId(null);
      setThread(null);
      if (!id) return;
      if (next && !isMobile) void openThread(next);
      if (action === "archive") stripTodoLabels(id);
      dropThreadFromList(id);
      bumpTriaged();
      patchMirror(
        action === "delete"
          ? { threadId: id, kind: "trash", dropThread: true }
          : {
              threadId: id,
              kind: "modifyLabels",
              removeLabelIds: [INBOX_LABEL],
              dropThread: true,
            },
      );
      offerUndo([{ id, opId: null }], action);
    },
    [selectedThreadId, stripTodoLabels, offerUndo, patchMirror, dropThreadFromList, displayRows, isMobile, openThread],
  );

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
      const next = pruneSelection(prev, displayRows);
      return next.size === prev.size ? prev : next;
    });
  }, [displayRows]);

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
          // Sortie de recherche sans changer de requête : on re-dérive la boîte
          // depuis les items déjà chargés, sans refetch.
          setRows(
      buildMailOverlay(computeVisible(cumItems), labelNames, selfAddresses, flatLabelIds()),
    );
        }
        return;
      }
      searchDebounceRef.current = setTimeout(() => {
        void searchLocal(next).then((count) => {
          setRemoteSearch(false);
          setLocalCount(count);
        });
      }, 120);
    },
    [
      query,
      loadList,
      searchLocal,
      setRows,
      computeVisible,
      flatLabelIds,
      cumItems,
      labelNames,
      selfAddresses,
    ],
  );

  const submitSearch = useCallback(
    (raw: string) => {
      const q = raw.trim();
      if (!q) {
        setSearchText("");
        setLocalCount(null);
        setRemoteSearch(false);
        setQuery(DEFAULT_MAIL_QUERY);
        void loadList(DEFAULT_MAIL_QUERY);
        return;
      }
      pushSearchHistory(q);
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

  /** Fil visé par une action : le fil ouvert, sinon l'item sous le curseur. */
  const targetThreadId = useCallback((): string | null => {
    if (selectedThreadId) return selectedThreadId;
    if (activeGroup) return activeGroup.items[groupCursor]?.id ?? null;
    const row = displayRows[selectedRowIndex];
    return row && row.kind === "single" ? row.item.id : null;
  }, [selectedThreadId, activeGroup, groupCursor, displayRows, selectedRowIndex]);

  /** Sujet du fil visé (pour les intitulés de menus). */
  const targetSubject = useCallback((): string => {
    if (selectedThreadId) return thread?.messages[0]?.subject ?? "";
    if (activeGroup) return activeGroup.items[groupCursor]?.subject ?? "";
    const row = displayRows[selectedRowIndex];
    return row && row.kind === "single" ? row.item.subject : "";
  }, [selectedThreadId, thread, activeGroup, groupCursor, displayRows, selectedRowIndex]);

  /** Labels courants du fil visé (étoile / non-lu depuis la liste). */
  const targetItem = useCallback((): ThreadListItem | null => {
    if (activeGroup && !selectedThreadId) return activeGroup.items[groupCursor] ?? null;
    const row = displayRows[selectedRowIndex];
    if (!selectedThreadId && row && row.kind === "single") return row.item;
    return cumItems.find((it) => it.id === selectedThreadId) ?? null;
  }, [activeGroup, selectedThreadId, groupCursor, displayRows, selectedRowIndex, cumItems]);

  /** Ouvre le fil visé puis exécute une action qui n'a de sens que fil ouvert. */
  const openThenIntent = useCallback(
    (intent: MailActionId) => {
      if (selectedThreadId) {
        const h = threadRef.current;
        if (!h) return;
        if (intent === "reply") h.focusReply();
        else if (intent === "replyAll") h.replyAll();
        else if (intent === "forward") h.forward();
        else if (intent === "label") h.openLabelPicker();
        return;
      }
      const id = targetThreadId();
      if (!id) return;
      pendingIntentRef.current = intent;
      void openThread(id);
    },
    [selectedThreadId, targetThreadId, openThread],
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
        for (let i = 0; i < displayRows.length; i++) {
          if (displayRows[i]?.kind === "single") singles.push(i);
        }
        const openRowIndex = displayRows.findIndex(
          (r) => r.kind === "single" && r.item.id === selectedThreadId,
        );
        const cur = singles.indexOf(openRowIndex);
        const pos = cur < 0 ? 0 : Math.min(Math.max(cur + delta, 0), singles.length - 1);
        const ri = singles[pos];
        if (ri == null) return;
        const r = displayRows[ri];
        if (r && r.kind === "single") {
          setSelectedRowIndex(ri);
          void openThread(r.item.id);
        }
        return;
      }
      setSelectedRowIndex((cur) =>
        displayRows.length === 0
          ? -1
          : cur < 0
            ? 0
            : Math.min(Math.max(cur + delta, 0), displayRows.length - 1),
      );
    },
    [activeGroup, groupCursor, selectedThreadId, displayRows, openThread],
  );

  const keyboardHandlers = useMemo<Partial<Record<MailActionId, () => void>>>(() => {
    const fileTodo = (quadrant: EisenhowerQuadrant) => () => {
      if (selectedThreadId) {
        threadRef.current?.fileTodo(quadrant);
        return;
      }
      const it = targetItem();
      if (it) assignQuadrant(it.id, quadrant);
    };
    const triage = (action: TriageAction) => () => {
      // Hors fil ouvert, la sélection cochée prime sur le curseur ; `e` sur une
      // ligne-groupe archive le groupe (annulable par `z`).
      if (!selectedThreadId && action !== "snooze") {
        if (selectedThreadIds.size > 0) return void runBulkAction(action);
        const row = activeGroup ? undefined : displayRows[selectedRowIndex];
        if (action === "archive" && row?.kind === "group") return triageGroup(row, "archive");
      }
      const id = targetThreadId();
      if (id) triageThread(id, action);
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
        const row = displayRows[selectedRowIndex];
        if (row && !(row.kind === "single" && row.item.id === selectedThreadId)) onPick(row);
      },
      close: () => {
        if (selectedThreadId) closeThread();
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
        const i = displayRows.findIndex((r) => r.kind === "group" && r.key === selectedGroup.key);
        if (i >= 0) setSelectedRowIndex(i);
      },
      goInbox: () => {
        setMailTab("inbox");
        resetSelection();
      },
      goTodo: () => {
        setMailTab("todo");
        resetSelection();
      },
      goStarred: () => submitSearch("is:starred"),
      archive: triage("archive"),
      snooze: triage("snooze"),
      delete: triage("delete"),
      snoozeMenu: () => {
        const id = targetThreadId();
        if (id) setSnoozeTarget({ id, subject: targetSubject() });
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
        if (selectedThreadId) {
          threadRef.current?.toggleStar();
          return;
        }
        const it = targetItem();
        if (it) toggleRowStar(it.id, it.labelIds);
      },
      label: () => openThenIntent("label"),
      todoDo: fileTodo("do"),
      todoSchedule: fileTodo("schedule"),
      todoDelegate: fileTodo("delegate"),
      todoEliminate: fileTodo("eliminate"),
      toTask: () => {
        const id = targetThreadId();
        if (id) void runBulkAction("todo", [id]);
      },
      mute: () => {
        const id = targetThreadId();
        if (!id) return;
        muteThread(id);
        triageThread(id, "archive");
      },
      spam: () => {
        const id = targetThreadId();
        if (!id || !clientId) return;
        dropThreadFromList(id);
        void markThreadSpam(clientId, id)
          .then(() => {
            patchMirror({
              threadId: id,
              kind: "modifyLabels",
              removeLabelIds: [INBOX_LABEL],
              dropThread: true,
            });
            setLiveMessage("Email signalé comme spam");
          })
          .catch((err) => {
            console.error(err);
            void loadList(query);
          });
      },
      select: () => {
        if (activeGroup) {
          const it = activeGroup.items[groupCursor];
          if (it) toggleThreadSelected(it.id);
          return;
        }
        if (selectedRowIndex < 0) {
          const first = displayRows[0];
          setSelectedRowIndex(displayRows.length === 0 ? -1 : 0);
          if (first) toggleRowSelected(first);
          return;
        }
        const row = displayRows[selectedRowIndex];
        if (row) toggleRowSelected(row);
      },
      selectAll: () => {
        const items = activeGroup
          ? activeGroup.items
          : displayRows.flatMap((r) => (r.kind === "single" ? [r.item] : r.items));
        setSelectedThreadIds((prev) =>
          prev.size >= items.length ? new Set() : new Set(items.map((it) => it.id)),
        );
      },
      undo: () => {
        const last = lastUndoableRef.current;
        if (last && Date.now() - last.at < UNDO_WINDOW_MS) {
          performUndo(last.targets, last.action);
        }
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
      help: () => setHelpOpen(true),
      rowMenu: () => setRowMenuRequest((n) => n + 1),
    };
  }, [
    moveCursor,
    selectedGroup,
    activeGroup,
    groupCursor,
    displayRows,
    selectedRowIndex,
    selectedThreadId,
    openThread,
    onPick,
    closeThread,
    resetSelection,
    submitSearch,
    loadList,
    query,
    targetThreadId,
    selectedThreadIds,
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
    clientId,
    dropThreadFromList,
    patchMirror,
  ]);

  // Clavier actif sur desktop uniquement, et jamais par-dessus une modale.
  const chordPrefix = useMailKeyboard({
    enabled:
      !isMobile &&
      connected &&
      !captureOpen &&
      !composeOpen &&
      !helpOpen &&
      snoozeTarget === null,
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
      { root, rootMargin: "300px" },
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

  // Barre d'actions groupées (desktop uniquement).
  const bulkBar =
    !isMobile && selectedThreadIds.size > 0 ? (
      <div
        className="sn-overlay-in flex items-center gap-2 px-3 py-2"
        style={{ borderBottom: "1px solid var(--border-subtle)", background: "var(--accent-subtle)" }}
      >
        <Button
          size="icon"
          variant="ghost"
          aria-label="Tout désélectionner"
          onPress={clearSelection}
        >
          <X size={16} />
        </Button>
        <span className="text-sm font-medium" style={{ color: "var(--accent)" }}>
          {selectedThreadIds.size} sélectionné{selectedThreadIds.size > 1 ? "s" : ""}
        </span>
        <span className="flex-1" />
        <Tooltip content="Marquer lu">
          <Button
            size="icon"
            variant="ghost"
            aria-label="Marquer lu"
            isDisabled={bulkBusy}
            onPress={() => void runBulkAction("read")}
          >
            <EnvelopeOpen size={16} />
          </Button>
        </Tooltip>
        {selectedThreadIds.size > 1 && (
          <Tooltip content="Réunir en un sujet : qui a répondu, qui manque">
            <Button size="icon" variant="ghost" aria-label="Réunir en un sujet" onPress={() => void gatherSubject()}>
              <UsersThree size={16} />
            </Button>
          </Tooltip>
        )}
        <Tooltip content="En tâches, puis ranger">
          <Button
            size="icon"
            variant="ghost"
            aria-label="En tâches, puis ranger"
            isDisabled={bulkBusy}
            onPress={() => void runBulkAction("todo")}
          >
            <ListChecks size={16} />
          </Button>
        </Tooltip>
        <Tooltip content="Fait">
          <Button
            size="icon"
            variant="ghost"
            aria-label="Fait"
            isDisabled={bulkBusy}
            onPress={() => void runBulkAction("archive")}
          >
            <CheckCircle size={16} weight="bold" />
          </Button>
        </Tooltip>
        <Tooltip content="Supprimer">
          <Button
            size="icon"
            variant="ghost"
            aria-label="Supprimer"
            isDisabled={bulkBusy}
            onPress={() => void runBulkAction("delete")}
          >
            <Trash size={16} />
          </Button>
        </Tooltip>
      </div>
    ) : null;

  const unreadOf = (items: readonly { labelIds: string[] }[]) =>
    items.filter((it) => it.labelIds.includes("UNREAD")).length;
  const waitingOf = (items: readonly ThreadListItem[]) => items.filter((it) => awaitsMyReply(it, selfAddresses)).length;
  const inboxItems = filterInboxItems(cumItems, groups).filter((it) => !inPileAndRead(it, pileIds));
  const pileItems = cumItems.filter((it) => it.labelIds.some((id) => pileIds.has(id)));
  const todoItems = todoCards.map((c) => c.item);
  const tabs: { id: string; label: string; count?: number; unread: number; waiting: number }[] = [
    { id: "inbox", label: "À trier", count: inboxItems.length || undefined, unread: unreadOf(inboxItems), waiting: waitingOf(inboxItems) },
    { id: "etabli", label: "Établi", count: piles.length || undefined, unread: unreadOf(pileItems), waiting: 0 },
    {
      id: "todo",
      label: "Todo",
      count: todoCards.length || undefined,
      unread: unreadOf(todoItems),
      waiting: waitingOf(todoItems),
    },
    ...(awaitingOthers.length > 0 || mailTab === "waiting"
      ? [{ id: "waiting", label: "En attente", count: awaitingOthers.length || undefined, unread: 0, waiting: 0 }]
      : []),
    ...groups.map((g) => {
      const items = filterGroupItems(cumItems, g);
      return {
        id: groupTabKey(g.id),
        label: g.name,
        count: items.length || undefined,
        unread: unreadOf(items),
        waiting: waitingOf(items),
      };
    }),
  ];
  const tabStrip = (
    <div
      className="flex items-center gap-2 overflow-x-auto border-b px-3 py-2"
      style={{ borderColor: "var(--border-subtle)" }}
    >
      <TabsRoot selectedKey={mailTab} onSelectionChange={(k) => setMailTab(String(k))} className="w-auto shrink-0">
        <TabList
          aria-label="Vue mail"
          className="inline-flex gap-0 rounded-full border-0 p-0.5"
          style={{ backgroundColor: "var(--surface-2)" }}
        >
          {tabs.map((t) => {
            const active = mailTab === t.id;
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
          items={[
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
          ]}
          onAction={(key) => {
            if (key === "classify") void autoLabel.runNow();
            else if (key === "summarize") void listSummaries.runNow();
            else if (key === "assistant") navigate("/ai");
          }}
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
        sections={[
          {
            key: "boite",
            title: "Réglages de la boîte",
            items: [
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
            ],
          },
        ]}
        onAction={(key) => {
          if (key === "groups") setGroupsManagerOpen(true);
          else if (key === "rules") setRulesOpen(true);
          else if (key === "labels") setLabelsManagerOpen(true);
        }}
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
        {/* Rappels de relance en attente. */}
        <MailFollowupBadge onOpenThread={(id) => void openThread(id)} />
        <MailSnoozedBadge clientId={clientId} onOpenThread={(id) => void openThread(id)} />
        {/* Envois programmés / en échec (file d'envoi différé). */}
        <MailOutgoingBadge />
        {accountId ? <MailOutboxBadge accountId={accountId} clientId={clientId} /> : null}
      </div>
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
    </div>
  );

  // Écran « inbox zero » : arriver à zéro doit valoir quelque chose.
  const inboxZero = (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
      <Confetti size={34} weight="duotone" style={{ color: "var(--accent)" }} aria-hidden />
      <p className="text-base font-semibold" style={{ color: "var(--text-primary)" }}>
        Rien à trier.
      </p>
      {piles.length > 0 && (
        <Button variant="ghost" size="sm" onPress={() => setMailTab("etabli")}>
          {piles.length} pile{piles.length > 1 ? "s" : ""} t&apos;attendent sur l&apos;établi
        </Button>
      )}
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

  const pane1 =
    mailTab === "todo" ? (
      <div
        className="flex h-full flex-col overflow-hidden"
        style={{ borderRight: "1px solid var(--border-subtle)" }}
      >
        {isMobile && tabStrip}
        <div className="flex-1 overflow-y-auto pb-4">
          <MailEisenhowerBoard
            cards={todoCards}
            summaries={listSummaries.summaries}
            onOpen={handleTodoOpen}
          />
        </div>
      </div>
    ) : mailTab === "etabli" ? (
      <div className="flex h-full flex-col overflow-hidden" style={{ borderRight: "1px solid var(--border-subtle)" }}>
        {isMobile && tabStrip}
        <div className="flex-1 overflow-y-auto">
          <Etabli piles={piles} now={agendaNow} onOpen={openPile} onDepile={depilePile} onRelease={releasePile} />
        </div>
      </div>
    ) : mailTab === "waiting" ? (
      <div
        className="flex h-full flex-col overflow-hidden"
        style={{ borderRight: "1px solid var(--border-subtle)" }}
      >
        {isMobile && tabStrip}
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
        {isMobile && tabStrip}
        <PushPromptBanner onOpenSync={() => navigate("/parametres")} />
        {/* Mobile : la recherche est repliée derrière l'action d'en-tête (la
            liste garde toute la hauteur) ; desktop : toujours visible. */}
        {isMobile ? mobileSearchOpen && searchBox : !searchSlot && searchBox}
        {!activeGroup && bulkBar}
        {mailTab === "inbox" && query === DEFAULT_MAIL_QUERY && (
          <PilesNow piles={piles} now={agendaNow} onOpen={openPile} onDepile={depilePile} />
        )}
        {/* `relative` = bloc englobant : sans ça, un descendant `position:absolute`
            (ex. span interne de la Checkbox HeroUI) prend `html` comme référent,
            échappe au clip de l'overflow et fait scroller TOUT le document. */}
        <div ref={listScrollRef} className="relative flex-1 overflow-y-auto px-2 pb-4">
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
                title="Aucun résultat"
                description="Aucun email ne correspond à cette recherche."
              />
            ) : (
              inboxZero
            )
          )}
          {!listLoading && !listError && rows.length > 0 && (
            <>
              {isMobile && consoleBar}
              <MailOverlayList
                rows={displayRows}
                activeKey={activeKey}
                onPick={(row) => {
                  // Le clic déplace aussi le curseur clavier : Entrée vise ensuite la ligne vue.
                  setSelectedRowIndex(displayRows.indexOf(row));
                  onPick(row);
                }}
                onToggleStar={toggleRowStar}
                labelColors={labelColors}
                selectedIndex={isMobile || activeGroup ? undefined : selectedRowIndex}
                selectedThreadIds={isMobile ? undefined : selectedThreadIds}
                onToggleRowSelection={isMobile ? undefined : toggleRowSelected}
                onConvertRowToTodo={handleConvertRow}
                onTriageRow={handleTriageRow}
                onSnoozeRow={(row) => row.kind === "single" && setSnoozeTarget({ id: row.item.id, subject: row.item.subject })}
                onTaskRow={(row) => row.kind === "single" && void runBulkAction("todo", [row.item.id])}
                onRemindRow={(row) => row.kind === "single" && remindSilent(row.item.id)}
                onMarkRowRead={handleMarkRowRead}
                onApplyLabel={isMobile ? undefined : handleApplyLabel}
                userLabels={labelNames}
                scrollElementRef={listScrollRef}
                onSwipeRow={isMobile ? handleSwipeRow : undefined}
                onLongPressRow={isMobile ? handleLongPressRow : undefined}
                summaries={listSummaries.summaries}
                annotations={annotations}
                selfEmails={selfAddresses}
                selfNoteIds={selfNotes?.ids}
                sections={sectionMarkers}
                coolStages={coolStages}
                ashedLabelId={cendresLabelId}
                onToggleSection={toggleSection}
                onMarkSectionRead={markThreadsRead}
                menuRequest={rowMenuRequest}
              />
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
              {mailTab === "inbox" &&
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
          onSnoozeRow={(row) => row.kind === "single" && setSnoozeTarget({ id: row.item.id, subject: row.item.subject })}
          onTaskRow={(row) => row.kind === "single" && void runBulkAction("todo", [row.item.id])}
                onRemindRow={(row) => row.kind === "single" && remindSilent(row.item.id)}
          onMarkRowRead={handleMarkRowRead}
          onDeleteAll={() => triageGroup(selectedGroup, "delete")}
          onArchiveAll={() => triageGroup(selectedGroup, "archive")}
          onMarkAllRead={() => void markGroupRead(selectedGroup)}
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

  const threadView = thread ? (
    <EmailThreadView
      ref={threadRef}
      thread={thread}
      listSummary={listSummaries.summaries.get(thread.id)}
      onClose={isMobile || isTunnel ? undefined : closeThread}
      tunnel={isTunnel}
      cold={coolStages.get(thread.id)?.stage === "cold"}
      selfEmail={settings.gmail.connectedEmail}
      subjectTour={subjectLabelId && openThreadLabelIds.includes(subjectLabelId) ? subjectTour : null}
      onRemindElsewhere={remindFromSubject}
      onOpenThread={(id) => void openThread(id)}
      onOpenAttachments={(who) => setGallery({ kind: "person", email: who.email, name: who.name })}
      topSlot={
        personTopics.length > 0 ? (
          <PersonTopicsBanner
            topics={personTopics}
            annotations={annotations}
            onOpenThread={(id) => void openThread(id)}
            onOpenLabel={openTopics}
          />
        ) : undefined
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
      onTriaged={handleTriaged}
      onTriage={handleThreadTriage}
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
  ) : null;

  const pane3 = (
    <div className="flex h-full min-w-0 flex-1 flex-col overflow-hidden">
      {threadLoading && (
        <div className="flex flex-1 items-center justify-center">
          <Spinner aria-label="Chargement de l'email" />
        </div>
      )}
      {!threadLoading && threadError && (
        <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
          <p className="text-sm" style={{ color: "var(--danger)" }}>
            {threadError}
          </p>
          {selectedThreadId && (
            <Button size="sm" variant="ghost" onPress={() => void openThread(selectedThreadId)}>
              Réessayer
            </Button>
          )}
        </div>
      )}
      {!threadLoading && !threadError && thread && (
        <div
          // Clé sur le fil affiché, pas sur la sélection : celle-ci change avant l'arrivée du fil et
          // remontait tout le panneau (~450 composants) avec l'ANCIEN fil, avant de le refaire.
          key={thread.id}
          className="sn-overlay-in flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <div className="flex min-h-0 flex-1 overflow-hidden">
            <SwipeableRow
              onSwipe={handleSwipeThread}
              disabled={!isMobile}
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
      )}
      {!threadLoading && !threadError && !thread && (
        <div className="h-full overflow-y-auto">{!todayOpen && <TodayPanel />}</div>
      )}
    </div>
  );

  const renderTunnelThread = (threadId: string) =>
    threadLoading || (!thread && !threadError) ? (
      <div className="flex h-full items-center justify-center">
        <Spinner aria-label="Chargement de l'email" />
      </div>
    ) : threadError ? (
      <div role="alert" className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
        <p className="text-sm" style={{ color: "var(--danger)" }}>
          {threadError}
        </p>
        <Button size="sm" variant="ghost" onPress={() => void openThread(threadId)}>
          Réessayer
        </Button>
      </div>
    ) : (
      threadView
    );
  const onTunnelCurrent = (e: TunnelEntry | null) => {
    if (e?.kind === "mail") void openThread(e.threadId);
    else closeThread();
  };
  const exitTunnel = () => navigate(tunnelMode === "campfire" ? "/feu-de-camp" : "/mail");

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
      {isMobile && todaySheet && (
        <MobileSheet isOpen onClose={() => setTodaySheet(false)} title="Aujourd'hui" size="lg">
          <TodayPanel />
        </MobileSheet>
      )}
      {isMobile && dossierSheet && threadContact && (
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
        restore={composeInitial.restore}
        onSendCancelled={(restore) => {
          setComposeInitial({
            subject: restore.subject,
            body: restore.body,
            ...(restore.thread ? { thread: restore.thread } : {}),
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
        onTodo={(id) => void runBulkAction("todo", [id])}
        onRemind={remindSilent}
        subjects={[...labelNames].filter(([, n]) => n.startsWith(SUBJECT_PREFIX)).map(([id, n]) => ({ id, title: n.replace(SUBJECT_PREFIX, "") }))}
        onNewSubject={(id) => void gatherSubject([id])}
        onAddToSubject={handleApplyLabel}
        onSnoozeMenu={(id, subject) => setSnoozeTarget({ id, subject })}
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
          if (snoozeTarget) triageThread(snoozeTarget.id, "snooze", until);
        }}
      />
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
            <span>{undoLabelOf(undoBanner.targets, undoBanner.action)}</span>
            <Button
              variant="ghost"
              size="sm"
              className="min-h-[32px] min-w-[32px]"
              aria-label={`Annuler : ${undoLabelOf(undoBanner.targets, undoBanner.action)}`}
              onPress={() => performUndo(undoBanner.targets, undoBanner.action)}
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
            mailsOnly={tunnelPile !== null}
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
                onPick={(id) => void openThread(id)}
                onToggleStar={toggleRowStar}
                onSwipeRow={handleSwipeRow}
                onLongPressRow={handleLongPressRow}
                onTriageRow={handleTriageRow}
                onMarkRowRead={handleMarkRowRead}
                onDeleteAll={() => triageGroup(selectedGroup, "delete")}
          onArchiveAll={() => triageGroup(selectedGroup, "archive")}
                onMarkAllRead={() => void markGroupRead(selectedGroup)}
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
