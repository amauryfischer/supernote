"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, forwardRef, useImperativeHandle, type ReactNode } from "react";
import { spanLabel } from "@/lib/mail-age";
import { ArrowSquareOut, Plus, X, Tag, MagnifyingGlass, Check, PaperPlaneTilt, Quotes, Paperclip, Star, Envelope, ArrowBendUpRight, Sparkle, MagicWand, ArrowsClockwise, CaretUp, DotsThreeVertical, Copy, Image as ImageIcon, SpeakerSlash, UserMinus, UserPlus, WarningCircle, ShareNetwork, ArrowBendUpLeft, ArrowBendDoubleUpLeft, FilePlus, ListChecks, Database, CaretRight, NotePencil, PencilSimple, HighlighterCircle, Snowflake } from "@phosphor-icons/react";
import { ThreadAnnotations, ThreadHighlights, type AnnotationEditing } from "./ThreadAnnotations";
import { useMailAnnotations } from "./useMailAnnotations";
import { Spinner, Popover } from "@heroui/react";
import { AttachmentPreviewModal } from "./AttachmentPreviewModal";
import { useToast, Tooltip, Badge, Button, Input, ContextMenu, useContextMenu, Select } from "@supernote/ui";
import { useActionFeedback, FeedbackIcon } from "@/lib/action-feedback";
import { useSettings } from "@/components/settings/SettingsContext";
import { ShareDialog } from "@/components/share/ShareDialog";
import { createShareResource, deleteShareResource, useShareEnabled, type OwnedShare } from "@/lib/share/shareApi";
import { emailSnapshot, getEmailShare, setEmailShare } from "@/lib/share/emailShares";
import {
  listLabels,
  resolveUserLabels,
  modifyThreadLabels,
  createLabel,
  updateLabel,
  createDraft,
  buildGmailDraftUrl,
  buildGmailThreadUrl,
  classifyBubble,
  formatBytes,
  type EmailThread,
  type EmailMessage,
  type EmailAddress,
  type EmailAttachment,
  type GmailLabel,
  type GmailLabelColor,
  type BubbleKind,
} from "@/lib/gmail";
import { parseEmailBody } from "@/lib/email-quote";
import { senderHue } from "@/lib/mail-avatar";
import { formatMailDateTime } from "@/lib/mail-date";
import {
  sanitizeEmailHtml,
  extractStyles,
  isTemplatedHtml,
  splitQuotedHtml,
  splitSignatureHtml,
  loadImageSenders,
  trustImageSender,
  MAIL_IMAGE_SENDERS_EVENT,
} from "@/lib/mail-html";
import {
  filesToAttachments,
  imageToInlineAttachment,
  isInlineImage,
  toOutgoing,
  totalAttachmentsSize,
  exceedsAttachmentLimit,
  attachmentLabel,
  MAX_ATTACHMENTS_BYTES,
  type PendingAttachment,
} from "@/lib/mail-attachments";
import { buildReplyParams, ccKnown, pickReplyAll, buildQuotedBody, replyHeaders } from "@/lib/mail-reply";
import { ensureThread } from "@/lib/mail-sync";
import { rememberSubjectTally, tourDeTable, type TourDeTable as TourDeTableData } from "@/lib/mail-tour";
import { TourDeTable } from "./TourDeTable";
import {
  buildForwardSubject,
  buildForwardedBody,
  forwardLabel,
  forwardMarks,
  type ForwardThread,
} from "@/lib/mail-forward";
import { ComposerToolbar } from "./ComposerToolbar";
import { useDeferredSend } from "./useDeferredSend";
import { SendLaterButton } from "./SendLaterButton";
import { FollowupButton } from "./FollowupButton";
import { UnsubscribeButton } from "./UnsubscribeButton";
import { useSnippetAutocomplete, SnippetPopup } from "./SnippetAutocomplete";
import { useMailTemplates } from "./useMailTemplates";
import { firstName } from "@/lib/mail-snippets";
import { muteThread, blockSender } from "@/lib/mail-mute";
import { applyTriage } from "@/lib/mail-triage";
import type { MailMirrorApi } from "./useMailMirror";
import { markdownToHtml, hasMarkup } from "@/lib/mail-markdown";
import { withSignature } from "@/lib/mail-signature";
import { loadAutoDraft, saveAutoDraft, clearAutoDraft, threadDraftKey } from "@/lib/mail-draft-store";
import { dedupeEmails, parseRecipientInput } from "@/lib/mail-recipients";
import { RecipientField, useRecipientSuggestions } from "./ComposeModal";
import { TriageBar } from "./TriageBar";
import { EnrichContactFromEmail } from "./EnrichContactFromEmail";
import { LabelMarker, LabelStyleGrid, labelChipSoftStyle } from "./LabelMarker";
import { EmailToEventButton } from "./EmailToEventButton";
import { MailEisenhowerPicker } from "./MailEisenhowerPicker";
import { ExtractActionsButton } from "./ExtractActionsButton";
import { CommitmentsBanner } from "./CommitmentsBanner";
import { type TriageAction } from "@/lib/mail-triage";
import {
  QUADRANTS,
  ensureTodoLabels,
  resolveTodoLabelIds,
  quadrantOfLabels,
  todoLabelChange,
  applyLabelChange,
  type EisenhowerQuadrant,
} from "@/lib/mail-eisenhower";
import { QuickRepliesRow } from "./QuickRepliesRow";
import { ReplyGrid, type ReplyGridHandle } from "./ReplyGrid";
import { PromiseStrip } from "./PromiseStrip";
import {
  addressForm,
  extractQuestions,
  findPromises,
  followPromises,
  freeSlots,
  isAnswered,
  isDateQuestion,
  placeAnswer,
  unfollowPromises,
  type FollowedPromises,
} from "@/lib/mail-parapheur";
import { calListCalendars, calListEvents } from "@/lib/calendar-mirror";
import { calendarAccount } from "@/lib/calendar-sync";
import { mirrorAvailable } from "@/lib/mail-mirror";
import { useQuickReplies } from "./useQuickReplies";
import { useIsMobile } from "@/hooks/useIsMobile";
import { createPortal } from "react-dom";
import { useMobileBottomBar } from "@/components/shell/shell-chrome-context";
import { shortcutKey } from "@/lib/mail-shortcuts";
import { useKeyboardViewport } from "@/hooks/useKeyboardOpen";
import { findTextRanges, paintHighlights, selectionWithin, MAIL_MARK } from "@/lib/mail-highlight";
import { presendWarnings } from "@/lib/mail-presend";
import { RelatedThreads } from "./RelatedThreads";
import { saveAnnotation, type MailHighlight } from "@/lib/mail-annotations";
import {
  isAiConfigured,
  summarizeThread,
  toMailAiThread,
  suggestQuadrant,
  type MailAiThread,
} from "@/lib/mail-ai";

/** ↑/↓/Début/Fin entre les actions du menu « Plus » (boutons HeroUI et composants-actions mêlés). */
function moveMenuFocus(e: React.KeyboardEvent<HTMLElement>) {
  const keys = ["ArrowDown", "ArrowUp", "Home", "End"];
  if (!keys.includes(e.key)) return;
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>("button:not([disabled])")];
  if (items.length === 0) return;
  e.preventDefault();
  const at = items.indexOf(document.activeElement as HTMLElement);
  const next =
    e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : e.key === "ArrowDown" ? at + 1 : at < 0 ? -1 : at - 1;
  items[(next + items.length) % items.length]?.focus();
}

// ─── Styles du menu overflow (« Plus ») ──────────────────────────────────────
// Ligne de menu pour une action SIMPLE (Button direct) : pleine largeur, alignée
// à gauche, padding tactile (~36px de haut ≥ cible 32px mobile).
const REPLY_RESTORE_EVENT = "supernote:mail-reply-restore";
const EMAIL_NAME = /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/;

const MENU_ROW =
  "flex h-auto w-full items-center justify-start gap-2.5 rounded-md px-3 py-2 text-sm";
// Conteneur qui uniformise un COMPOSANT-action self-contained (ExtractActions,
// EmailToEvent — chacun apporte son propre
// déclencheur + overlay) en « ligne de menu » pleine largeur. Le sélecteur
// descendant ne touche QUE le déclencheur encore dans l'arbre : le contenu de
// l'overlay (Popover/Modal/Dropdown) est porté ailleurs via portal, donc non
// stylé ici. Les composants restent inchangés (juste déplacés dans le menu).
const MENU_COMPONENT_ROW =
  "w-full [&_button]:h-auto [&_button]:min-h-9 [&_button]:w-full [&_button]:justify-start [&_button]:gap-2.5 [&_button]:rounded-md [&_button]:px-3 [&_button]:py-2 [&_button]:text-sm";

/**
 * Affichage d'un thread Gmail façon messagerie (chat) : mes messages alignés à
 * droite, ceux du correspondant à gauche.
 *
 * Corps : deux chemins. Si le message a un corps text/html (`bodyHtml`), il est
 * rendu SANITIZÉ via DOMPurify (`sanitizeEmailHtml`, voir `lib/mail-html.ts`)
 * dans une iframe sandboxée ajustée à la largeur (`MailHtmlFrame`).
 * Sinon, fallback TEXTE BRUT historique (`bodyText`) avec citation/signature
 * retirées mais dépliables. Aucun HTML non sanitizé n'est jamais rendu (anti-XSS).
 *
 * En-tête : les labels utilisateur du thread sont affichés en badges supprimables
 * (X → retire le label) ; un bouton « + Label » (ou la touche `l` au clavier)
 * ouvre un sélecteur filtrable (tape, flèches, Entrée). Mutations via le scope
 * `gmail.modify` (consentement incrémental), avec mise à jour optimiste + rollback.
 *
 * `selfEmail` : adresse du compte connecté → détermine quels messages sont « moi »
 * (alignés à droite, accent). Chaque autre expéditeur reçoit une teinte
 * déterministe (même couleur que son avatar, d'un fil à l'autre) ; les collègues
 * du même domaine portent en plus une pastille « interne ». Absent → tout traité
 * comme externe à gauche.
 * `enableShortcuts` : active le raccourci clavier global `l` (défaut true). Mis à
 * false dans l'embed note (`GmailMessageView`) pour ne pas capturer `l` dans
 * l'éditeur.
 * `embedded` : mode embed note (défaut false). MASQUE le menu d'actions
 * secondaires (« Plus ») et DÉSACTIVE le composeur de réponse inline (remplacé
 * par un lien « Ouvrir dans Gmail »). Posé par `GmailMessageView`.
 */
/**
 * Handle impératif exposé au parent (page Mail) via `ref`.
 *
 * La page possède le clavier (cf. `useMailKeyboard`) : les raccourcis qui
 * agissent sur le FIL OUVERT (répondre, transférer, étoile, non lu, labels)
 * passent par ce handle plutôt que de dupliquer la logique côté page.
 */
export interface EmailThreadHandle {
  /** Charge un texte (ex. brouillon IA choisi) dans la zone de réponse + focus. */
  loadDraft: (text: string) => void;
  /** Fil réellement monté : une commande destinée à un autre fil ne doit pas s'y appliquer. */
  threadId: string;
  /** Prépare une relance adressée à ces seuls destinataires. */
  remind: (emails: string[]) => void;
  /** Prépare la relance des silencieux du tour de table, hors ceux qui ont écrit ailleurs. */
  remindSilent: () => void;
  /** Place le curseur dans la zone de réponse (raccourci `r`). */
  focusReply: () => void;
  /** Active « répondre à tous » puis focus la zone de réponse (raccourci `a`). */
  replyAll: () => void;
  /** Ouvre le sélecteur de label (raccourci `l`). */
  openLabelPicker: () => void;
  /** Bascule l'étoile du fil (raccourci `t`). */
  toggleStar: () => void;
  /** Marque le fil non lu (raccourci `n`). */
  markUnread: () => void;
  /** Pré-remplit un transfert dans le composeur (raccourci `f`). */
  forward: () => void;
  /** Range le fil dans un quadrant de la matrice (raccourcis `1`–`4`). */
  fileTodo: (quadrant: EisenhowerQuadrant) => void;
}

interface EmailThreadViewProps {
  thread: EmailThread;
  selfEmail?: string;
  enableShortcuts?: boolean;
  /**
   * Mode embed (bloc note) : masque les actions secondaires (menu « Plus ») et
   * désactive le composeur inline au profit d'un lien « Ouvrir dans Gmail ».
   */
  embedded?: boolean;
  /** Dans le Tunnel : il porte Fait / Pas maintenant, et recouvre la barre du bas mobile (actions gardées dans la vue). */
  tunnel?: boolean;
  /** Fil froid (lib/cooling) : la braise du dernier message s'éteint, comme dans la liste. */
  cold?: boolean;
  /** Appelé après un triage réussi (Done/Archive/Snooze) — l'appelant retire le fil de la liste. */
  onTriaged?: (action: TriageAction) => void;
  /**
   * Remplace l'appel Gmail direct de la barre de triage : la page le route par
   * l'outbox (et gère elle-même retrait, report et « Annuler »).
   */
  onTriage?: (action: TriageAction, until?: number) => void;
  /**
   * Chemin mirror + outbox de la page : fourni, les changements de labels
   * (lu, étoile, labels, todo) survivent au hors-ligne. Absent (bloc note),
   * appel Gmail direct.
   */
  commitMutation?: MailMirrorApi["commitMutation"];
  /**
   * Appelé quand les labelIds optimistes du thread changent (étoile, marqué non
   * lu) — l'appelant resynchronise la ligne correspondante dans la liste.
   */
  onLabelsChanged?: (threadId: string, labelIds: string[]) => void;
  /** Label créé depuis le fil : la liste doit le connaître pour le regrouper sans rechargement. */
  onLabelCreated?: (label: GmailLabel) => void;
  /**
   * Appelé quand l'utilisateur clique « Transférer » — l'appelant ouvre le
   * ComposeModal pré-rempli (objet « Fwd: … » + corps cité), destinataire vide.
   * `thread` fait partir le transfert dans ce fil, pour le marquer sur l'original.
   */
  onForward?: (prefill: {
    to?: string;
    subject: string;
    body: string;
    thread?: ForwardThread;
    /** Fichiers du message transféré, à rejoindre tels quels. */
    attachments?: EmailAttachment[];
  }) => void;
  /** Fil rangé dans un label todo, Gmail déjà poussé : `change` sert au miroir,
   *  `todoLabels` porte les labels tout juste créés. */
  onConvertedToTodo?: (
    threadId: string,
    todoLabels: GmailLabel[],
    change: { addLabelIds: string[]; removeLabelIds: string[] },
  ) => void;
  /** Déclenche la génération des brouillons IA (gérée par le parent / la colonne). */
  onGenerateDrafts?: () => void;
  /** Génération de brouillons en cours (état du bouton 🪄). */
  draftsBusy?: boolean;
  /** Encart sous l'en-tête (sujets « voir avec » le correspondant…). */
  topSlot?: ReactNode;
  /** Capture du fil (menu « Plus », desktop — la barre du haut mobile les porte déjà). */
  onCaptureNote?: () => void;
  /** Crée une tâche liée au fil puis le range (annulable depuis la page). */
  onToTask?: () => void;
  onCaptureBase?: () => void;
  /** Résumé déjà calculé pour la liste : affiché en tête du fil sans relancer l'IA. */
  listSummary?: string;
  /** Ferme le fil (desktop) : bouton à gauche de l'en-tête. */
  onClose?: () => void;
  /** Tour de table du sujet (plusieurs fils) auquel ce fil appartient : remplace celui du fil seul. */
  subjectTour?: TourDeTableData | null;
  /** Des silencieux ont écrit dans d'autres fils depuis la demande : proposer de les réunir. */
  onGatherStray?: { count: number; emails: string[]; run: () => void };
  /** Le volet du sujet, visible à côté, porte déjà le tour de table. */
  hideTour?: boolean;
  /** Relance demandée alors que la demande vit dans un autre fil du sujet. */
  onRemindElsewhere?: (emails: string[]) => void;
  /** Ouvre un autre fil (fils liés). */
  onOpenThread?: (threadId: string) => void;
  onOpenAttachments?: (who: EmailAddress) => void;
}

export const EmailThreadView = forwardRef<EmailThreadHandle, EmailThreadViewProps>(
  function EmailThreadView(
    {
      thread,
      selfEmail,
      enableShortcuts = true,
      embedded = false,
      tunnel = false,
      cold = false,
      onTriaged,
      onTriage,
      commitMutation,
      onLabelsChanged,
      onLabelCreated,
      onForward,
      onConvertedToTodo,
      onGenerateDrafts,
      draftsBusy = false,
      onCaptureNote,
      onToTask,
      subjectTour,
      onRemindElsewhere,
      onOpenThread,
      onOpenAttachments,
      hideTour,
      onGatherStray,
      topSlot,
      onCaptureBase,
      listSummary,
      onClose,
    },
    ref,
  ) {
  const { settings } = useSettings();
  const clientId = settings.googleDrive.clientId.trim();
  const { toast } = useToast();
  const { scheduleSend } = useDeferredSend();

  const [allLabels, setAllLabels] = useState<GmailLabel[]>([]);
  // État optimiste des labels du thread (resynchronisé à chaque thread chargé).
  const [labelIds, setLabelIds] = useState<string[]>(thread.labelIds);
  const [pickerOpen, setPickerOpen] = useState(false);
  // Ouverture du menu overflow « Plus » (actions secondaires regroupées).
  const [moreOpen, setMoreOpen] = useState(false);
  const shareAccount = selfEmail || settings.gmail.connectedEmail;
  const [shareOpen, setShareOpen] = useState(false);
  const shareEnabled = useShareEnabled();
  const [emailShare, setEmailShareState] = useState<OwnedShare | null>(null);
  useEffect(() => {
    setEmailShareState(shareAccount ? getEmailShare(shareAccount, thread.id) : null);
  }, [shareAccount, thread.id]);
  const rememberEmailShare = (share: OwnedShare | null) => {
    setEmailShare(shareAccount, thread.id, share);
    setEmailShareState(share);
  };
  // Message dont l'expéditeur alimente la fiche contact (null = modale fermée).
  const [contactMsg, setContactMsg] = useState<EmailMessage | null>(null);
  const addrMenu = useContextMenu();
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
  // Éditeur de couleur d'un label appliqué : id du label ciblé + ancre du badge.
  const [colorEdit, setColorEdit] = useState<{ id: string; color: GmailLabelColor | undefined; rect: DOMRect } | null>(
    null,
  );
  const triggerRef = useRef<HTMLButtonElement>(null);
  // Garde anti-double : un seul marquage-lu par thread ouvert.
  const readMarkedRef = useRef<string | null>(null);

  useEffect(() => {
    setLabelIds(thread.labelIds);
  }, [thread]);

  // Triage depuis le menu « Plus » : via l'outbox de la page (hors ligne,
  // « Annuler ») quand elle est là ; appel Gmail direct dans un bloc de note.
  const triageFromMenu = (action: "archive") => {
    if (onTriage) {
      onTriage(action);
      return;
    }
    void applyTriage(clientId, thread.id, action)
      .then(() => onTriaged?.(action))
      .catch(() =>
        toast({ title: "Archivage échoué", variant: "danger" }),
      );
  };

  const pushLabels = (change: { addLabelIds?: string[]; removeLabelIds?: string[] }): Promise<void> => {
    const direct = () => modifyThreadLabels(clientId, thread.id, change);
    return commitMutation
      ? commitMutation({ threadId: thread.id, kind: "modifyLabels", ...change }, direct).then(() => undefined)
      : direct();
  };

  // À l'ouverture d'un thread non lu : le marquer lu (optimiste + best-effort).
  // Une seule fois par thread.id ; si l'appel échoue, on resté en silence (le
  // thread reste « non lu » côté Gmail, resync au prochain chargement de liste).
  useEffect(() => {
    if (!clientId) return;
    if (readMarkedRef.current === thread.id) return;
    if (!thread.labelIds.includes("UNREAD")) return;
    readMarkedRef.current = thread.id;
    setLabelIds((prev) => prev.filter((id) => id !== "UNREAD"));
    pushLabels({ removeLabelIds: ["UNREAD"] }).catch(() => {
      /* best-effort : pas de toast pour un marquage-lu silencieux */
    });
  }, [thread.id, thread.labelIds, clientId]);

  useEffect(() => {
    if (!clientId) return undefined;
    let cancelled = false;
    listLabels(clientId)
      .then((ls) => {
        if (!cancelled) setAllLabels(ls);
      })
      .catch(() => {
        /* labels indisponibles → pas de badges, non bloquant */
      });
    return () => {
      cancelled = true;
    };
  }, [clientId]);

  const resolved = useMemo(() => resolveUserLabels(labelIds, allLabels), [labelIds, allLabels]);
  // Un label nommé comme une adresse est l'alias de réception, pas un classement.
  const aliasLabels = resolved.filter((l) => EMAIL_NAME.test(l.name));
  const current = resolved.filter((l) => !EMAIL_NAME.test(l.name));
  const addable = useMemo(
    () => allLabels.filter((l) => !labelIds.includes(l.id)),
    [allLabels, labelIds],
  );
  // Noms déjà pris (insensible à la casse) → garde anti-doublon du picker.
  const takenNames = useMemo(
    () => new Set(allLabels.map((l) => l.name.toLowerCase())),
    [allLabels],
  );

  // ─── Réponse rapide (barre fixe en bas) ───────────────────────────────────
  const replyParams = useMemo(() => buildReplyParams(thread, selfEmail), [thread, selfEmail]);
  const forwardsById = useMemo(() => forwardMarks(thread.messages), [thread.messages]);
  // « Répondre à tous » : tous les participants du fil sauf soi (Cc inclus à l'envoi).
  // Un fil d'un ancien miroir n'a pas ses copies : relu une fois chez Gmail, il sert ici sans remonter le fil affiché.
  const [completed, setCompleted] = useState<EmailThread | null>(null);
  const [ccFailedId, setCcFailedId] = useState<string | null>(null);
  const full = completed?.id === thread.id && !ccKnown(thread) ? completed : thread;
  const allCcKnown = ccKnown(full);
  const completeCc = async (): Promise<EmailThread | null> => {
    if (allCcKnown) return full;
    setCcFailedId(null);
    const fresh = await ensureThread(clientId, selfEmail ?? "", thread.id, { withCc: true }).catch(() => null);
    if (fresh && ccKnown(fresh)) {
      setCompleted(fresh);
      return fresh;
    }
    setCcFailedId(thread.id);
    return null;
  };
  useEffect(() => {
    if (embedded || !clientId || allCcKnown) return undefined;
    // Passer d'un fil à l'autre au clavier ne doit pas relire chacun (40 unités de quota pièce).
    const id = setTimeout(() => void completeCc(), 600);
    return () => clearTimeout(id);
  }, [thread.id, allCcKnown, embedded, clientId]);
  const replyAll = useMemo(
    () => pickReplyAll(full, selfEmail, settings.gmail.aliases),
    [full, selfEmail, settings.gmail.aliases],
  );
  const [replyBody, setReplyBody] = useState("");
  const replySendFb = useActionFeedback();
  const replyDraftFb = useActionFeedback();
  // Envoi « à tous » en attente des copies manquantes : repris dès qu'elles sont connues.
  const [afterCc, setAfterCc] = useState<{ mode: "send" | "draft"; sendAt?: number | undefined } | null>(null);
  const [ccArmed, setCcArmed] = useState(false);
  const replyBusy = replySendFb.isPending || replyDraftFb.isPending || afterCc !== null;
  const [replyNotice, setReplyNotice] = useState<{ tone: "danger" | "warning"; text: string } | null>(null);
  // Mobile : le composeur reste une ligne tant qu'on n'y a pas touché — déplié
  // d'office, il mangeait un tiers de l'écran au-dessus du fil.
  const [replyOpen, setReplyOpen] = useState(false);
  // Défaut = répondre à tous ; sans autre participant, le choix simple/tous est sans effet, on le masque.
  const hasCc = replyAll.cc.length > 0;
  // Destinataires modifiables (façon Shortwave) : une ligne résumé qui se déplie en De / À / Cc.
  const [replyTo, setReplyTo] = useState<string[]>([]);
  const [replyToInput, setReplyToInput] = useState("");
  const [replyCc, setReplyCc] = useState<string[]>([]);
  const [replyCcInput, setReplyCcInput] = useState("");
  const [replyFrom, setReplyFrom] = useState("");
  const [replyFieldsOpen, setReplyFieldsOpen] = useState(false);
  const replyToId = useId();
  const replyCcId = useId();
  const fromChoices = dedupeEmails([settings.gmail.connectedEmail || selfEmail || "", ...settings.gmail.aliases]);
  // Destinataires choisis (expéditeur seul, relance) ou retrouvés avec un brouillon : les copies découvertes après coup ne s'y ajoutent pas.
  const chosenRef = useRef<"user" | "draft" | null>(null);
  const applyReplyAll = () => {
    chosenRef.current = null;
    if (!allCcKnown) void completeCc();
    setReplyTo((prev) => dedupeEmails([...prev, replyAll.to]));
    setReplyCc((prev) => dedupeEmails([...prev, ...replyAll.cc]));
  };
  const replyAllPending = hasCc && replyAll.cc.some((e) => !replyCc.includes(e) && !replyTo.includes(e));
  const recipientDefaultsRef = useRef<{ id: string; to: string[]; cc: string[] } | null>(null);
  // Une réponse déjà entamée garde les destinataires choisis.
  const replySenderOnly = () => {
    if (!replyBody.trim()) {
      chosenRef.current = "user";
      setReplyTo(replyAll.to ? [replyAll.to] : []);
      setReplyCc([]);
    }
  };
  // Pièces jointes de la réponse en cours (réinitialisées au changement de fil).
  const [replyAttachments, setReplyAttachments] = useState<PendingAttachment[]>([]);
  const annotation = useMailAnnotations(selfEmail ?? "").get(thread.id);
  const [annotationEditing, setAnnotationEditing] = useState<AnnotationEditing>(null);
  const [messageFocus, setMessageFocus] = useState<{ id: string; n: number } | null>(null);
  const addHighlight = (messageId: string, text: string) => {
    if (!selfEmail) return;
    const kept = (annotation?.highlights ?? []).filter((h) => !(h.messageId === messageId && h.text === text));
    void saveAnnotation(selfEmail, thread.id, { highlights: [...kept, { messageId, text }] });
  };
  const replyFileRef = useRef<HTMLInputElement>(null);
  // Zone de saisie : grandit avec le contenu (auto-resize, plafonné). Les
  // brouillons IA sont gérés par le parent (colonne dédiée) → `loadDraft` y
  // injecte le texte choisi.
  const replyTaRef = useRef<HTMLTextAreaElement>(null);
  // Replié, le textarea n'est pas monté : le focus attend le rendu qui le déplie.
  const pendingFocusRef = useRef(false);
  // Parapheur : tant qu'on n'a rien écrit, « Répondre » ouvre d'abord les questions du message.
  const gridRef = useRef<ReplyGridHandle>(null);
  const gridFirstRef = useRef(false);
  const pendingGridFocusRef = useRef(false);
  const focusComposer = () => {
    if (!gridFirstRef.current) {
      focusComposerText();
      return;
    }
    setReplyOpen(true);
    if (gridRef.current) gridRef.current.focus();
    else pendingGridFocusRef.current = true;
  };
  // Tout ce qui porte « (r) » répond à l'expéditeur seul ; le reste garde le défaut « à tous ».
  const replyToSender = () => {
    replySenderOnly();
    focusComposer();
  };
  /** Ouvre la réponse sur le texte libre (brouillon chargé, réponse éclair…). */
  const focusComposerText = () => {
    setReplyOpen(true);
    const ta = replyTaRef.current;
    // Focus synchrone quand c'est possible : iOS n'ouvre le clavier que dans le geste.
    if (!ta) {
      pendingFocusRef.current = true;
      return;
    }
    ta.scrollIntoView({ block: "nearest" });
    ta.focus();
  };
  useEffect(() => {
    if (pendingGridFocusRef.current && gridRef.current) {
      pendingGridFocusRef.current = false;
      gridRef.current.focus();
    }
    if (!pendingFocusRef.current || !replyTaRef.current) return;
    pendingFocusRef.current = false;
    replyTaRef.current.scrollIntoView({ block: "nearest" });
    replyTaRef.current.focus();
  });
  const isMobile = useIsMobile();
  // Sur téléphone, les actions du fil prennent la place de la nav du bas (au pouce).
  const bottomSlot = useMobileBottomBar(isMobile && !embedded && !tunnel);
  const inBottomBar = (node: ReactNode) => (bottomSlot ? createPortal(node, bottomSlot) : node);
  // Mobile, clavier ouvert depuis la réponse : le composeur couvre la zone visible
  // au-dessus du clavier, jusqu'à ce qu'il se referme (pas au blur : un tap sur
  // « Envoyer » déplacerait le bouton sous le doigt avant le relâchement).
  const replyKeyboard = useKeyboardViewport(isMobile && !embedded);
  const [replyEngaged, setReplyEngaged] = useState(false);
  useEffect(() => {
    if (!replyKeyboard) setReplyEngaged(false);
  }, [replyKeyboard]);
  const replyOverlay = replyEngaged ? replyKeyboard : null;
  // ─── IA locale (Ollama) : résumé du fil + brouillon de réponse ─────────────
  // États dédiés ; resynchronisés au changement de fil (le résumé d'un fil ne
  // doit pas « fuiter » sur le suivant).
  const [summary, setSummary] = useState<string | null>(null);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [summaryBusy, setSummaryBusy] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  // Quadrant Eisenhower suggéré par l'IA (best-effort) → pré-sélectionné dans le
  // MailEisenhowerPicker (ouvre le Popover sur la cellule). Réinitialisé par fil.
  const [suggestedQuadrant, setSuggestedQuadrant] = useState<EisenhowerQuadrant | null>(null);
  const [suggestBusy, setSuggestBusy] = useState(false);
  const signature = settings.gmail.signature ?? "";
  const replyFileImageRef = useRef<HTMLInputElement>(null);

  // « Annuler l'envoi » tombe souvent après le remontage du fil (handleReplied
  // recharge la liste) : seule l'instance vivante de CE fil relit le brouillon sauvé.
  useEffect(() => {
    const restore = (e: Event) => {
      if (!(e instanceof CustomEvent) || e.detail !== thread.id) return;
      const saved = loadAutoDraft(threadDraftKey(thread.id));
      if (!saved) return;
      chosenRef.current = "user";
      setReplyBody(saved.body);
      if (saved.to?.length) setReplyTo(saved.to);
      setReplyCc(saved.cc ?? []);
      setReplyFieldsOpen(Boolean(saved.cc?.length));
      setReplyOpen(true);
    };
    window.addEventListener(REPLY_RESTORE_EVENT, restore);
    return () => window.removeEventListener(REPLY_RESTORE_EVENT, restore);
  }, [thread.id]);

  useEffect(() => {
    // Réponse en cours non envoyée : on la retrouve en revenant sur le fil
    // (fermer le fil ou recharger l'onglet ne perd plus la frappe).
    // Sans texte, l'entrée n'est que l'enregistrement auto des destinataires par défaut : elle ne fige rien.
    const loaded = loadAutoDraft(threadDraftKey(thread.id));
    const saved = loaded?.body.trim() ? loaded : null;
    setReplyBody(saved?.body ?? "");
    // Les destinataires reviennent avec le texte : une relance retrouvée ne repart pas vers le dernier expéditeur.
    const prev = recipientDefaultsRef.current;
    // Même fil relu : l'enregistrement auto porte la liste d'avant, peut-être incomplète.
    const kept = prev?.id === thread.id ? null : saved;
    const recipients = {
      id: thread.id,
      to: kept?.to?.length ? kept.to : replyAll.to ? [replyAll.to] : [],
      cc: kept?.cc ?? replyAll.cc,
    };
    // Une version plus fraîche du même fil ne remplace que des destinataires restés tels quels (« Répondre » = expéditeur seul tient).
    const chosen = prev?.id === thread.id && (chosenRef.current !== null || prev.to.join() !== replyTo.join() || prev.cc.join() !== replyCc.join());
    recipientDefaultsRef.current = recipients;
    if (!chosen) {
      chosenRef.current = kept ? "draft" : null;
      setReplyTo(recipients.to);
      setReplyCc(recipients.cc);
    }
    setReplyCcInput("");
    setReplyToInput("");
    setReplyFrom("");
    setReplyFieldsOpen(Boolean(saved?.cc?.length));
    setReplyOpen(false);
    setReplyAttachments([]);
    setSummary(null);
    setSummaryOpen(false);
    setSuggestedQuadrant(null);
    setGridHidden(false);
    setFollowed(new Set());
    gridUsedRef.current = false;
    setAfterCc(null);
    setCcArmed(false);
  }, [thread]);

  useEffect(() => {
    const base = recipientDefaultsRef.current;
    if (full === thread || base?.id !== thread.id) return;
    const known = new Set([...base.to, ...base.cc, ...replyTo, ...replyCc].map((e) => e.toLowerCase()));
    const found = [replyAll.to, ...replyAll.cc].filter((e) => e && !known.has(e.toLowerCase()));
    base.cc = replyAll.cc;
    const added = chosenRef.current ? [] : found;
    if (added.length > 0) setReplyCc((prev) => dedupeEmails([...prev, ...added]));
    if (chosenRef.current === "draft" && found.length > 0) {
      setReplyNotice({ tone: "warning", text: `En copie dans ce fil, absents de ton brouillon : ${found.join(", ")}.` });
    }
    if (!afterCc) return;
    setAfterCc(null);
    if (added.length === 0) {
      void submitReply(afterCc.mode, afterCc.sendAt);
      return;
    }
    setReplyNotice({
      tone: "warning",
      text: `Ajouté en copie : ${added.join(", ")}. Vérifie la liste, puis envoie de nouveau.`,
    });
  }, [full]);

  // Sauvegarde automatique de la réponse en cours (débattue).
  useEffect(() => {
    const id = setTimeout(() => {
      saveAutoDraft({ key: threadDraftKey(thread.id), body: replyBody, to: replyTo, cc: replyCc });
    }, 500);
    return () => clearTimeout(id);
  }, [thread.id, replyBody, replyTo, replyCc]);

  /**
   * Insère une image DANS la réponse : pièce jointe inline (Content-ID) +
   * référence `![nom](cid:…)`. Le message part en multipart/related.
   */
  const insertInlineImages = async (files: File[]): Promise<boolean> => {
    const images = files.filter((f) => isInlineImage(f.type));
    if (images.length === 0) return false;
    const added = await Promise.all(images.map((f) => imageToInlineAttachment(f)));
    setReplyAttachments((prev) => [...prev, ...added]);
    setReplyBody((prev) => {
      const refs = added.map((a) => `![${a.filename}](cid:${a.contentId})`).join("\n");
      return prev.trim() ? `${prev}\n\n${refs}\n` : `${refs}\n`;
    });
    return true;
  };

  // Auto-resize de la zone de réponse : grandit avec le contenu (saisie OU
  // brouillon IA chargé) jusqu'à un plafond, pour qu'on VOIE ce qu'on écrit sans
  // scroller un champ minuscule. `min-height` (CSS) garantit une taille de base.
  useEffect(() => {
    const ta = replyTaRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    if (replyOverlay) return;
    ta.style.height = `${Math.min(ta.scrollHeight, window.innerHeight * 0.45)}px`;
  }, [replyBody, replyOverlay]);

  // Gate d'affichage des features IA : visibles seulement si un modèle Ollama
  // est configuré dans les réglages. Réactif au modèle des réglages.
  const aiConfigured = useMemo(() => isAiConfigured(), [settings.ia.ollamaModel]);
  const aiThread = useMemo<MailAiThread>(
    () => toMailAiThread(thread, [selfEmail ?? "", ...settings.gmail.aliases]),
    [thread, selfEmail, settings.gmail.aliases],
  );

  const ownTour = useMemo(() => tourDeTable([thread], aiThread.selfEmails ?? []), [thread, aiThread.selfEmails]);
  const tour = hideTour ? null : (subjectTour ?? ownTour);
  // La liste affiche ce décompte sur la ligne du fil, sans le relire.
  const elsewhereKey = (onGatherStray?.emails ?? []).join(",");
  useEffect(
    () => rememberSubjectTally(thread.id, ownTour, elsewhereKey ? elsewhereKey.split(",") : []),
    [thread.id, ownTour, elsewhereKey],
  );

  const lastFromMe =
    (thread.messages[thread.messages.length - 1]?.from.email ?? "").toLowerCase() ===
    (selfEmail ?? "").toLowerCase();
  const composerIdle = !replyOpen && !replyBody.trim() && replyAttachments.length === 0;
  const composerCompact = isMobile && composerIdle;
  // Desktop : une barre d'actions tant qu'on n'écrit pas, la lecture garde la hauteur.
  const composerCollapsed = !isMobile && composerIdle;
  const canReply = !embedded && !!clientId && !!replyParams.to;
  const quick = useQuickReplies(thread.id, aiThread, canReply && aiConfigured && replyOpen && !lastFromMe);
  const quickRepliesShown =
    canReply && replyOpen && !replyBody.trim() && (quick.busy || quick.items.length > 0);
  const pickQuickReply = (text: string) => {
    setReplyBody(text);
    focusComposerText();
  };

  // ─── Parapheur : questions du dernier message reçu, promesses de la réponse ─
  // Règles fixes, sans IA : même comportement sur téléphone.
  const lastMessage = thread.messages[thread.messages.length - 1];
  const gridSource = lastMessage && !lastFromMe ? lastMessage.bodyText || lastMessage.snippet : "";
  const questions = useMemo(() => (gridSource ? extractQuestions(gridSource) : []), [gridSource]);
  const replyForm = useMemo(() => addressForm(gridSource), [gridSource]);
  const [gridHidden, setGridHidden] = useState(false);
  const gridAvailable = canReply && questions.length > 0 && !gridHidden;
  gridFirstRef.current = gridAvailable && !replyBody.trim();
  // La grille a servi : envoyer en laissant une question ouverte demande confirmation.
  const gridUsedRef = useRef(false);
  const [gridArmed, setGridArmed] = useState(false);
  useEffect(() => setGridArmed(false), [replyBody]);
  // Participants du fil seulement : un oubli de « répondre à tous » est le cas visé, et pas de chargement en plus.
  const threadPeople = useMemo(() => full.messages.flatMap((m) => [m.from, ...m.to, ...(m.cc ?? [])]), [full.messages]);
  const [presendArmed, setPresendArmed] = useState(false);
  const presendNotice = useRef<string | null>(null);
  useEffect(() => {
    setPresendArmed(false);
    setReplyNotice((n) => (n && n.text === presendNotice.current ? null : n));
  }, [replyBody, replyTo, replyCc, replyAttachments]);
  const openQuestions = gridAvailable ? questions.filter((q) => !isAnswered(replyBody, q)) : [];
  // Curseur à poser après une réponse : position, ou -1 pour la fin du texte.
  const pendingCursorRef = useRef<number | null>(null);
  useEffect(() => {
    const c = pendingCursorRef.current;
    const ta = replyTaRef.current;
    if (c === null || !ta) return;
    pendingCursorRef.current = null;
    const pos = c < 0 ? ta.value.length : Math.min(c, ta.value.length);
    ta.focus();
    ta.setSelectionRange(pos, pos);
  });
  const answerQuestion = (index: number, answer: string, opts: { edit: boolean }) => {
    const next = placeAnswer(replyBody, questions, index, answer);
    gridUsedRef.current = true;
    setReplyBody(next.body);
    if (opts.edit) pendingCursorRef.current = next.cursor;
  };
  const leaveGrid = () => {
    pendingCursorRef.current = -1;
    setReplyOpen(true);
  };
  // Créneaux libres pour les questions de date : seulement si l'agenda local est synchronisé
  // (sans calendrier connu, « libre » ne serait pas vérifié).
  const calAccount = calendarAccount(settings)?.accountId ?? "";
  const wantsSlots = gridAvailable && replyOpen && questions.some(isDateQuestion);
  const [slots, setSlots] = useState<Date[]>([]);
  useEffect(() => {
    if (!wantsSlots || !calAccount || !mirrorAvailable()) {
      setSlots([]);
      return undefined;
    }
    let alive = true;
    const now = new Date();
    void Promise.all([calListCalendars(calAccount), calListEvents(calAccount, now.getTime(), now.getTime() + 21 * 86_400_000)])
      .then(([calendars, events]) => {
        if (alive) setSlots(calendars.length > 0 ? freeSlots(events, now) : []);
      })
      .catch(() => {
        if (alive) setSlots([]);
      });
    return () => {
      alive = false;
    };
  }, [wantsSlots, calAccount, thread.id]);
  const promises = useMemo(() => (canReply && replyBody.trim() ? findPromises(replyBody) : []), [canReply, replyBody]);
  const [followed, setFollowed] = useState<ReadonlySet<string>>(() => new Set());
  const togglePromise = (key: string) =>
    setFollowed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const composerRef = useRef<HTMLDivElement>(null);
  // Le composeur déplié (sticky) recouvre la fin du fil : on remonte pour lire
  // le dernier message en entier au-dessus, sans jamais en perdre le début.
  useEffect(() => {
    if (!replyOpen) return undefined;
    const raf = requestAnimationFrame(() => {
      const box = composerRef.current;
      const last = box?.parentElement?.querySelector("[data-last-message]");
      let scroller = box?.parentElement ?? null;
      while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
      if (!box || !last || !scroller) return;
      const overlap = last.getBoundingClientRect().bottom - box.getBoundingClientRect().top;
      const room = last.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 8;
      if (overlap > 0) scroller.scrollBy({ top: Math.min(overlap, Math.max(0, room)) });
    });
    return () => cancelAnimationFrame(raf);
  }, [replyOpen, quickRepliesShown]);

  const runSummary = async () => {
    if (summaryBusy) return;
    setSummaryOpen(true);
    setSummaryBusy(true);
    setSummaryError(null);
    try {
      const text = await summarizeThread(aiThread);
      setSummary(text);
    } catch (e) {
      setSummaryError(e instanceof Error ? e.message : "Ollama injoignable");
    } finally {
      setSummaryBusy(false);
    }
  };

  // Clic « Résumer » : génère au 1ᵉʳ appel, sinon replie/déplie l'encart existant.
  const onSummaryClick = () => {
    if (summary === null && !summaryBusy) {
      void runSummary();
    } else {
      setSummaryOpen((o) => !o);
    }
  };

  // Suggestion IA d'un quadrant Eisenhower (best-effort, non bloquant). On reset
  // d'abord à null pour que MailEisenhowerPicker rouvre même si la suggestion est
  // identique à la précédente (null → q = toujours un changement).
  const runSuggestQuadrant = async () => {
    if (suggestBusy) return;
    setSuggestBusy(true);
    setSuggestedQuadrant(null);
    try {
      const q = await suggestQuadrant(aiThread);
      setSuggestedQuadrant(q);
    } catch (e) {
      toast({
        title: "Suggestion de quadrant impossible",
        description: e instanceof Error ? e.message : "Ollama injoignable",
        variant: "danger",
      });
    } finally {
      setSuggestBusy(false);
    }
  };

  const onPickReplyFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    try {
      const added = await filesToAttachments(Array.from(fileList));
      setReplyAttachments((prev) => {
        const next = [...prev, ...added];
        if (exceedsAttachmentLimit(next)) {
          setReplyNotice({
            tone: "warning",
            text: `Pièces jointes : ${formatBytes(totalAttachmentsSize(next))} au total, au-delà de ${formatBytes(MAX_ATTACHMENTS_BYTES)} l'envoi Gmail risque d'échouer.`,
          });
        }
        return next;
      });
    } catch (e) {
      setReplyNotice({
        tone: "danger",
        text: `Lecture du fichier échouée : ${e instanceof Error ? e.message : String(e)}`,
      });
    }
  };
  const removeReplyAttachment = (index: number) => {
    setReplyAttachments((prev) => prev.filter((_, i) => i !== index));
  };

  // Insère la citation du dernier message en tête de la zone de texte.
  const insertQuote = () => {
    const last = thread.messages[thread.messages.length - 1];
    if (!last) return;
    const quote = buildQuotedBody(last);
    setReplyBody((prev) => (prev.trim() ? `${prev}\n\n${quote}\n` : `${quote}\n`));
  };

  // ── Modèles à la frappe (`;raccourci`) ─────────────────────────────────────
  // Le correspondant et l'objet alimentent les variables du modèle ; on ne
  // calcule rien de plus que ce que le composeur a déjà sous la main.
  const { templates: snippetTemplates } = useMailTemplates();
  const snippetContext = useMemo(() => {
    const target =
      [...thread.messages]
        .reverse()
        .find((m) => m.from.email.toLowerCase() !== (selfEmail ?? "").toLowerCase()) ??
      thread.messages[0];
    return {
      prenom: firstName(target?.from.name, target?.from.email),
      nom: target?.from.name || target?.from.email || "",
      email: target?.from.email || "",
      objet: thread.messages[0]?.subject ?? "",
      moi: (settings.gmail.signature ?? "").split("\n")[0]?.trim() ?? "",
    };
  }, [thread, selfEmail, settings.gmail.signature]);

  const snippets = useSnippetAutocomplete({
    templates: snippetTemplates,
    value: replyBody,
    onChange: setReplyBody,
    textareaRef: replyTaRef,
    context: snippetContext,
  });

  const clearReply = () => {
    clearAutoDraft(threadDraftKey(thread.id));
    setReplyBody("");
    chosenRef.current = null;
    setReplyCc(replyAll.cc);
    setReplyCcInput("");
    setReplyTo(replyAll.to ? [replyAll.to] : []);
    setReplyToInput("");
    setReplyFieldsOpen(false);
    setReplyAttachments([]);
    setFollowed(new Set());
    gridUsedRef.current = false;
  };

  const submitReply = async (mode: "send" | "draft", sendAt?: number) => {
    const typed = replyBody.trim();
    if (!typed || !clientId) return;
    // Inclut une adresse tapée mais non encore validée (pas de perte silencieuse).
    const to = dedupeEmails([...replyTo, ...parseRecipientInput(replyToInput)]);
    const cc = dedupeEmails([...replyCc, ...parseRecipientInput(replyCcInput)]);
    if (!to.length) {
      setReplyFieldsOpen(true);
      setReplyNotice({ tone: "warning", text: "Ajoute au moins un destinataire." });
      return;
    }
    if (!allCcKnown && !chosenRef.current && !ccArmed) {
      setReplyNotice(null);
      setAfterCc({ mode, sendAt });
      if (await completeCc()) return;
      setAfterCc(null);
      setCcArmed(true);
      setReplyNotice({
        tone: "warning",
        text: "Personnes en copie non vérifiées : Gmail ne répond pas. Envoyer de nouveau pour partir avec la liste affichée.",
      });
      return;
    }
    const from = replyFrom || undefined;
    const attachments = replyAttachments.length ? toOutgoing(replyAttachments) : undefined;
    // Signature ajoutée si elle manque ; part HTML seulement s'il y a de la mise
    // en forme ou une image inline (sinon le message reste en texte pur).
    const body = withSignature(typed, signature);
    const inline = replyAttachments.some((a) => a.contentId);
    const html = hasMarkup(body) || inline ? markdownToHtml(body) : undefined;
    if (mode === "send" && !presendArmed) {
      const warnings = presendWarnings({
        text: typed,
        attachmentCount: replyAttachments.length,
        recipients: [...to, ...cc],
        people: threadPeople,
        selfEmails: [selfEmail ?? "", ...settings.gmail.aliases],
      });
      if (warnings.length > 0) {
        setPresendArmed(true);
        presendNotice.current = `${warnings.join(" ")} Envoyer de nouveau pour confirmer.`;
        setReplyNotice({ tone: "warning", text: presendNotice.current });
        return;
      }
    }
    if (mode === "send" && gridUsedRef.current && openQuestions.length > 0 && !gridArmed) {
      const n = openQuestions.length;
      setGridArmed(true);
      setReplyNotice({
        tone: "warning",
        text: `${n} question${n > 1 ? "s" : ""} sans réponse (« ${openQuestions[0]} »). Envoyer de nouveau pour confirmer.`,
      });
      return;
    }
    setReplyNotice(null);
    const fail = (message: string) =>
      setReplyNotice({
        tone: "danger",
        text: `${mode === "send" ? "Échec de l'envoi" : "Échec du brouillon"} : ${message}`,
      });
    if (mode === "send") {
      // Promesses suivies : tâche datée + engagement, retirés si l'envoi est annulé à temps.
      const toFollow = promises.filter((p) => followed.has(p.key));
      const followTarget = {
        accountId: selfEmail ?? "",
        threadId: thread.id,
        subject: thread.messages[0]?.subject ?? replyParams.subject,
        who: { name: snippetContext.nom === snippetContext.email ? "" : snippetContext.nom, email: snippetContext.email },
      };
      const following: { done: Promise<FollowedPromises | null> | null } = { done: null };
      const plural = toFollow.length > 1 ? "s" : "";
      // Départ direct, ou file différée si une fenêtre « Annuler l'envoi » est réglée (cf. MailOutgoingRunner).
      const result = await replySendFb.run(
        () =>
          scheduleSend(
            {
              kind: "reply",
              threadId: replyParams.threadId,
              ...(from ? { from } : {}),
              to,
              ...(cc.length ? { cc } : {}),
              subject: replyParams.subject,
              body,
              ...(html ? { html } : {}),
              ...(replyParams.inReplyTo ? { inReplyTo: replyParams.inReplyTo } : {}),
              ...(replyParams.references ? { references: replyParams.references } : {}),
              ...(attachments?.length ? { attachments } : {}),
            },
            {
              ...(sendAt !== undefined ? { sendAt } : {}),
              label: toFollow.length ? `Réponse envoyée · ${toFollow.length} promesse${plural} suivie${plural}` : "Réponse envoyée",
              onCancel: () => {
                void following.done?.then((f) => (f ? unfollowPromises(followTarget, f) : undefined));
                saveAutoDraft({ key: threadDraftKey(thread.id), body: typed, to: replyTo, cc });
                window.dispatchEvent(new CustomEvent(REPLY_RESTORE_EVENT, { detail: thread.id }));
              },
            },
          ),
        fail,
      );
      if (!result) return;
      if (toFollow.length) following.done = followPromises(followTarget, toFollow).catch(() => null);
      // Le re-fetch fil + liste vient de MAIL_SENT_EVENT, émis au départ réel (direct ou file).
      clearReply();
      return;
    }
    const draft = await replyDraftFb.run(
      () =>
        createDraft(clientId, {
          ...replyParams,
          ...(from ? { from } : {}),
          to,
          ...(cc.length ? { cc } : {}),
          body,
          ...(html ? { html } : {}),
          attachments,
        }),
      fail,
    );
    if (!draft) return;
    clearReply();
    window.open(buildGmailDraftUrl(draft.draftId), "_blank", "noopener");
  };

  // Transférer : pré-remplit le compose à partir du dernier message du fil
  // (objet « Fwd: … » + bloc « Message transféré » cité). Délégué à l'appelant
  // qui possède le ComposeModal. Destinataire laissé vide.
  const onForwardClick = () => {
    if (!onForward) return;
    const last = thread.messages[thread.messages.length - 1];
    if (!last) return;
    onForward({
      subject: buildForwardSubject(last.subject || thread.messages[0]?.subject || ""),
      body: buildForwardedBody(last),
      thread: { threadId: thread.id, ...replyHeaders(thread) },
      attachments: last.attachments.filter((a) => !a.inline),
    });
  };

  const [convertBusy, setConvertBusy] = useState(false);
  const convertToTodo = async (quadrant: EisenhowerQuadrant) => {
    if (!clientId || convertBusy) return;
    setConvertBusy(true);
    const prev = labelIds;
    try {
      const labels = await ensureTodoLabels(
        clientId,
        allLabels.map((l) => [l.id, l.name] as const),
      );
      const todoLabels = Object.values(labels);
      const fresh = todoLabels.filter((l) => !allLabels.some((a) => a.id === l.id));
      if (fresh.length) setAllLabels((ls) => [...ls, ...fresh]);
      const change = todoLabelChange(labels, quadrant);
      const nextIds = applyLabelChange(labelIds, change);
      setLabelIds(nextIds);
      onLabelsChanged?.(thread.id, nextIds);
      await pushLabels(change);
      onConvertedToTodo?.(thread.id, todoLabels, change);
    } catch (err) {
      setLabelIds(prev);
      onLabelsChanged?.(thread.id, prev);
      toast({
        title: "Rangement dans la matrice échoué",
        description: err instanceof Error ? err.message : String(err),
        variant: "danger",
      });
    } finally {
      setConvertBusy(false);
    }
  };

  const openPicker = () => {
    if (triggerRef.current) setAnchorRect(triggerRef.current.getBoundingClientRect());
    setPickerOpen(true);
  };

  // Raccourci clavier global `l` → ouvre le sélecteur (sauf focus dans un champ).
  useEffect(() => {
    if (!enableShortcuts || !clientId) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "l" && e.key !== "L") return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      e.preventDefault();
      if (triggerRef.current) setAnchorRect(triggerRef.current.getBoundingClientRect());
      setPickerOpen(true);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [enableShortcuts, clientId]);

  const mutate = async (labelId: string, action: "add" | "remove") => {
    if (!clientId) return;
    const prev = labelIds;
    const nextIds =
      action === "add" ? [...labelIds, labelId] : labelIds.filter((id) => id !== labelId);
    setLabelIds(nextIds);
    // Propage la maj optimiste à la liste/groupe (comme étoile + non-lu) → la
    // ligne reflète le label sans rechargement.
    onLabelsChanged?.(thread.id, nextIds);
    try {
      await pushLabels(action === "add" ? { addLabelIds: [labelId] } : { removeLabelIds: [labelId] });
    } catch (err) {
      console.error(err);
      setLabelIds(prev);
      onLabelsChanged?.(thread.id, prev);
    }
  };

  // Crée un label Gmail puis l'applique au thread. Si un label du même nom
  // existe déjà (insensible à la casse), on l'applique au lieu d'en créer un
  // doublon (Gmail renverrait 409). Le label créé est injecté dans `allLabels`
  // pour que le badge s'affiche immédiatement.
  const createAndApply = async (rawName: string) => {
    if (!clientId) return;
    const name = rawName.trim();
    if (!name) return;
    const existing = allLabels.find((l) => l.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      await mutate(existing.id, "add");
      return;
    }
    try {
      const created = await createLabel(clientId, name);
      setAllLabels((prev) => [...prev, created]);
      onLabelCreated?.(created);
      await mutate(created.id, "add");
    } catch (err) {
      toast({
        title: "Création du label échouée",
        description: err instanceof Error ? err.message : String(err),
        variant: "danger",
      });
    }
  };

  // Change la couleur d'un label appliqué : maj optimiste de `allLabels` (le
  // badge se re-teinte aussitôt via `resolveUserLabels`) + PATCH Gmail, rollback
  // sur échec.
  const setLabelColor = async (labelId: string, color: GmailLabelColor) => {
    if (!clientId) return;
    const prev = allLabels;
    setAllLabels((ls) => ls.map((l) => (l.id === labelId ? { ...l, color } : l)));
    try {
      await updateLabel(clientId, labelId, { color });
    } catch (err) {
      console.error(err);
      setAllLabels(prev);
    }
  };

  // Étoile : toggle optimiste sur l'état local `labelIds` + appel Gmail (scope
  // modify), rollback sur échec. Notifie l'appelant pour resync de la ligne.
  const starred = labelIds.includes("STARRED");
  const onToggleStar = async () => {
    if (!clientId) return;
    const next = !starred;
    const prev = labelIds;
    const nextIds = next ? [...labelIds, "STARRED"] : labelIds.filter((id) => id !== "STARRED");
    setLabelIds(nextIds);
    onLabelsChanged?.(thread.id, nextIds);
    try {
      await pushLabels(next ? { addLabelIds: ["STARRED"] } : { removeLabelIds: ["STARRED"] });
    } catch (err) {
      console.error(err);
      setLabelIds(prev);
      onLabelsChanged?.(thread.id, prev);
    }
  };

  // Marquer non lu : ajoute UNREAD (optimiste) + appel Gmail. On arme la garde
  // anti-double pour que l'effet de marquage-lu ne re-marque pas lu aussitôt.
  const onMarkUnread = async () => {
    if (!clientId) return;
    readMarkedRef.current = thread.id;
    const prev = labelIds;
    const nextIds = labelIds.includes("UNREAD") ? labelIds : [...labelIds, "UNREAD"];
    setLabelIds(nextIds);
    onLabelsChanged?.(thread.id, nextIds);
    try {
      await pushLabels({ addLabelIds: ["UNREAD"] });
    } catch (err) {
      setLabelIds(prev);
      onLabelsChanged?.(thread.id, prev);
      toast({
        title: "Marquage non lu échoué",
        description: err instanceof Error ? err.message : String(err),
        variant: "danger",
      });
    }
  };

  // Handle impératif : la page (clavier) pilote le fil ouvert. Déclaré APRÈS les
  // callbacks qu'il expose (closures à jour), et AVANT le garde « fil vide » —
  // un hook ne doit jamais se trouver après un `return` conditionnel.
  const remind = (emails: string[]) => {
    chosenRef.current = "user";
    setReplyTo(emails);
    setReplyCc([]);
    setReplyBody((prev) =>
      prev.trim() ? prev : `Petite relance sur ce point : où en ${emails.length > 1 ? "êtes-vous" : "es-tu"} ?`,
    );
    focusComposer();
  };
  useImperativeHandle(
    ref,
    () => ({
      threadId: thread.id,
      remind,
      remindSilent: () => {
        const skip = onGatherStray?.emails ?? [];
        const emails = (ownTour?.missing ?? []).map((a) => a.email).filter((e) => !skip.includes(e.toLowerCase()));
        if (emails.length > 0) remind(emails);
      },
      loadDraft: (text: string) => {
        setReplyBody((prev) => (prev.trim() ? `${prev}\n\n${text}` : text));
        focusComposerText();
      },
      focusReply: replyToSender,
      replyAll: () => {
        applyReplyAll();
        focusComposer();
      },
      openLabelPicker: openPicker,
      toggleStar: () => void onToggleStar(),
      markUnread: () => void onMarkUnread(),
      forward: onForwardClick,
      fileTodo: (quadrant) => void convertToTodo(quadrant),
    }),
    // `openPicker` / `onForwardClick` / `onToggleStar` / `onMarkUnread` sont
    // recréés à chaque rendu : on ré-expose le handle à chaque rendu plutôt que
    // de figer des closures périmées (labelIds obsolètes → étoile qui « saute »).
  );

  if (!thread.messages.length) {
    return (
      <p className="text-sm" style={{ color: "var(--text-muted)" }}>
        Thread vide.
      </p>
    );
  }
  const subject = thread.messages[0]?.subject;
  const firstMsg = thread.messages[0]!;
  const self = (selfEmail ?? "").toLowerCase();
  // Pour l'enrichissement : dernier message du correspondant (pas « moi »).
  const correspondentMsg =
    (self
      ? [...thread.messages].reverse().find((m) => m.from.email.toLowerCase() !== self)
      : thread.messages[thread.messages.length - 1]) ?? null;

  const headerMsg = correspondentMsg ?? thread.messages[thread.messages.length - 1]!;
  // Fiche contact d'une adresse : son dernier message s'il en a écrit un (signature exploitable), sinon l'adresse seule.
  const contactFor = (addr: EmailAddress): EmailMessage =>
    [...thread.messages].reverse().find((m) => m.from.email.toLowerCase() === addr.email.toLowerCase()) ?? {
      ...headerMsg,
      from: addr,
      bodyText: "",
      bodyHtml: undefined,
      snippet: "",
    };
  const openAddrMenu = (e: React.MouseEvent, addr: EmailAddress) => {
    addrMenu.open(e, [
      {
        key: "copy",
        label: "Copier l'adresse",
        icon: <Copy size={14} />,
        onPress: () => void navigator.clipboard.writeText(addr.email),
      },
      {
        key: "contact",
        label: "Créer / compléter le contact",
        icon: <UserPlus size={14} />,
        onPress: () => setContactMsg(contactFor(addr)),
      },
    ]);
  };
  const addrGroups = [
    { label: "De", list: [headerMsg.from] },
    { label: "À", list: headerMsg.to },
    { label: "Cc", list: full.messages.find((m) => m.id === headerMsg.id)?.cc ?? [] },
  ].filter((g) => g.list.some((a) => a.email));

  return (
    // En pane (non-embed) : on remplit la hauteur du conteneur scrollable pour
    // que le composeur de réponse (spacer `flex-1` + sticky ci-dessous) soit
    // poussé EN BAS du panneau même quand le fil est court. En embed (bloc note)
    // : hauteur naturelle, pas de composeur.
    <div className={`flex flex-col gap-2${embedded || tunnel ? "" : " min-h-full"}`}>
      {/* En-tête (sujet + actions + labels) ÉPINGLÉ en haut du panneau dès md.
          Sur téléphone, l'en-tête entier mangerait un tiers de l'écran : il se
          dissout (`contents`) et seule la rangée d'actions reste épinglée.
          `-mx-4 px-4` = déborde le padding du conteneur scroll pour couvrir
          toute la largeur ; fond opaque + bordure bas pour que les messages
          passent DERRIÈRE. Pas en embed. */}
      <div
        className={`flex flex-col gap-1.5${
          embedded ? "" : ` -mx-4 border-b px-4 pb-1.5 ${tunnel ? "pt-5" : "pt-1"} max-md:contents md:sticky md:top-0 md:z-10`
        }`}
        style={
          embedded
            ? undefined
            : { background: "var(--surface-0, var(--background))", borderColor: "var(--border-subtle)" }
        }
      >
        {/* Sous md, le sujet prend toute la largeur (2 lignes) et les actions
            passent dessous : côte à côte, il ne restait que quelques lettres. */}
        <div
          className={`flex flex-col gap-1 md:flex-row md:items-start md:justify-between md:gap-3${
            embedded ? "" : " max-md:contents"
          }`}
        >
          <div className="flex min-w-0 items-center gap-1.5 md:flex-1">
            {onClose && !isMobile && (
              <Tooltip content="Fermer · Échap">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Fermer l'email"
                  className="-ml-1.5 h-8 min-h-8 w-8 min-w-8 shrink-0"
                  onPress={onClose}
                >
                  <X size={15} aria-hidden />
                </Button>
              </Tooltip>
            )}
            {annotation?.title || subject ? (
              <h2
                className={`line-clamp-2 min-w-0 flex-1 font-semibold ${tunnel ? "text-[19px] leading-tight tracking-[-0.015em] md:text-[22px]" : "text-base md:truncate"}${bottomSlot ? " max-md:sr-only" : ""}`}
                style={{ color: "var(--text-primary)" }}
              >
                {annotation?.title || subject}
              </h2>
            ) : (
              <span />
            )}
          </div>
          {/* Boutons DIRECTS : Todo, Fait, Reporter, Plus — le reste vit dans
              « Plus ». Popover (et non Dropdown) car plusieurs actions sont des
              composants self-contained à overlay propre, déplacés tels quels. */}
          {inBottomBar(
          <div
            className={
              bottomSlot
                ? // Les boutons du groupe de triage comptent comme frères pour un espacement régulier.
                  "flex items-center justify-around gap-1 px-3 py-1.5 [&>[role=group]]:contents [&_button]:h-10 [&_button]:min-h-10 [&_button]:min-w-10"
                : "flex shrink-0 items-center justify-end gap-1.5"
            }
          >
            {bottomSlot && clientId && replyParams.to && (
              <Tooltip content="Répondre (r)">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Répondre"
                  className="h-10 min-h-10 w-10 min-w-10"
                  onPress={replyToSender}
                >
                  <ArrowBendUpLeft size={20} aria-hidden />
                </Button>
              </Tooltip>
            )}
            {clientId && (
              <MailEisenhowerPicker
                onConvert={(q) => void convertToTodo(q)}
                isBusy={convertBusy}
                suggestedQuadrant={suggestedQuadrant}
                currentQuadrant={quadrantOfLabels(
                  labelIds,
                  resolveTodoLabelIds(allLabels.map((l) => [l.id, l.name] as const)),
                )}
              />
            )}
            {clientId && (
              <Tooltip content={`${starred ? "Retirer l'étoile" : "Mettre une étoile"} (${shortcutKey("star")})`}>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={starred ? "Retirer l'étoile" : "Mettre une étoile"}
                  aria-pressed={starred}
                  className="h-9"
                  onPress={() => void onToggleStar()}
                >
                  <Star
                    size={18}
                    weight={starred ? "fill" : "regular"}
                    style={{ color: starred ? "var(--text-primary)" : undefined }}
                    aria-hidden
                  />
                </Button>
              </Tooltip>
            )}
            {clientId && !tunnel && (
              <TriageBar clientId={clientId} threadId={thread.id} onTriaged={onTriaged} onTriage={onTriage} />
            )}
            {!embedded && (
              <Popover isOpen={moreOpen} onOpenChange={setMoreOpen}>
                <Tooltip content="Plus d'actions">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Plus d'actions"
                    className="h-9 min-h-9 w-9 min-w-9 shrink-0"
                  >
                    <DotsThreeVertical size={18} aria-hidden />
                  </Button>
                </Tooltip>
                <Popover.Content className="w-72 p-1">
                  <Popover.Dialog className="outline-none">
                    <div className="flex max-h-[70vh] flex-col gap-0.5 overflow-y-auto" onKeyDown={moveMenuFocus}>
                      <p className="sn-eyebrow sn-eyebrow--compact px-3 pb-0.5 pt-2" aria-hidden>Suivre</p>
                      {clientId && (
                        <Button
                          variant="ghost"
                          onPress={() => {
                            setMoreOpen(false);
                            void onMarkUnread();
                          }}
                          className={MENU_ROW}
                          aria-label="Marquer comme non lu"
                        >
                          <Envelope size={16} />
                          <span className="flex-1 text-left">Non lu</span>
                          <kbd className="text-xs max-md:hidden" style={{ color: "var(--text-muted)" }}>{shortcutKey("markUnread")}</kbd>
                        </Button>
                      )}
                      {clientId && (
                        <div className={MENU_COMPONENT_ROW}>
                          <FollowupButton
                            threadId={thread.id}
                            subject={thread.messages[0]?.subject ?? ""}
                            messageCount={thread.messages.length}
                            defaultDays={settings.gmail.followupDays ?? 3}
                            className={MENU_ROW}
                          />
                        </div>
                      )}
                      {selfEmail && (
                        <>
                          <p className="sn-eyebrow sn-eyebrow--compact px-3 pb-0.5 pt-2" aria-hidden>Pour toi seul</p>
                          <Button
                            variant="ghost"
                            className={MENU_ROW}
                            aria-label="Renommer l'objet pour toi"
                            onPress={() => {
                              setMoreOpen(false);
                              setAnnotationEditing("title");
                            }}
                          >
                            <PencilSimple size={16} />
                            <span className="flex-1 text-left">Renommer l'objet</span>
                          </Button>
                          <Button
                            variant="ghost"
                            className={MENU_ROW}
                            aria-label={annotation?.note ? "Modifier ta note privée" : "Ajouter une note privée"}
                            onPress={() => {
                              setMoreOpen(false);
                              setAnnotationEditing("note");
                            }}
                          >
                            <NotePencil size={16} />
                            <span className="flex-1 text-left">{annotation?.note ? "Modifier la note privée" : "Note privée"}</span>
                          </Button>
                        </>
                      )}
                      <p className="sn-eyebrow sn-eyebrow--compact px-3 pb-0.5 pt-2" aria-hidden>Capturer</p>
                      {onToTask && (
                        <Button
                          variant="ghost"
                          className={MENU_ROW}
                          aria-label="En tâche, puis ranger"
                          onPress={() => {
                            setMoreOpen(false);
                            onToTask();
                          }}
                        >
                          <ListChecks size={16} />
                          <span className="flex-1 text-left">En tâche, puis ranger</span>
                          <kbd className="text-xs max-md:hidden" style={{ color: "var(--text-muted)" }}>{shortcutKey("toTask")}</kbd>
                        </Button>
                      )}
                      {onCaptureNote && (
                        <Button
                          variant="ghost"
                          className={MENU_ROW}
                          aria-label="Capturer en note"
                          onPress={() => {
                            setMoreOpen(false);
                            onCaptureNote();
                          }}
                        >
                          <FilePlus size={16} />
                          <span>Capturer en note</span>
                        </Button>
                      )}
                      {onCaptureBase && (
                        <Button
                          variant="ghost"
                          className={MENU_ROW}
                          aria-label="Capturer dans une base"
                          onPress={() => {
                            setMoreOpen(false);
                            onCaptureBase();
                          }}
                        >
                          <Database size={16} />
                          <span>Capturer dans une base</span>
                        </Button>
                      )}
                      {correspondentMsg?.from.email && (
                        <Button
                          variant="ghost"
                          className={MENU_ROW}
                          aria-label="Créer ou compléter le contact"
                          onPress={() => {
                            // La modale vit hors du menu : ouverte dedans, le popover resterait par-dessus.
                            setMoreOpen(false);
                            setContactMsg(correspondentMsg);
                          }}
                        >
                          <UserPlus size={16} />
                          <span>Créer / compléter le contact</span>
                        </Button>
                      )}
                      {correspondentMsg?.from.email && onOpenAttachments && (
                        <Button
                          variant="ghost"
                          className={MENU_ROW}
                          onPress={() => {
                            setMoreOpen(false);
                            onOpenAttachments(correspondentMsg.from);
                          }}
                        >
                          <Paperclip size={16} />
                          <span>Pièces jointes de {correspondentMsg.from.name || correspondentMsg.from.email}</span>
                        </Button>
                      )}
                      <div className={MENU_COMPONENT_ROW}>
                        <EmailToEventButton message={firstMsg} />
                      </div>
                      {aiConfigured && (
                        <p className="sn-eyebrow sn-eyebrow--compact px-3 pb-0.5 pt-2" aria-hidden>IA</p>
                      )}
                      {aiConfigured && (
                        <Button
                          variant="ghost"
                          onPress={() => {
                            setMoreOpen(false);
                            onSummaryClick();
                          }}
                          isDisabled={summaryBusy}
                          className={MENU_ROW}
                          aria-label="Résumer le fil avec l'IA locale"
                        >
                          {summaryBusy ? <Spinner size="sm" /> : <Sparkle size={16} />}
                          <span>Résumer</span>
                        </Button>
                      )}
                      {aiConfigured && (
                        <div className={MENU_COMPONENT_ROW}>
                          <ExtractActionsButton thread={aiThread} />
                        </div>
                      )}
                      {clientId && aiConfigured && (
                        <Button
                          variant="ghost"
                          onPress={() => {
                            // La suggestion ouvre le bouton Todo de la barre directe.
                            setMoreOpen(false);
                            void runSuggestQuadrant();
                          }}
                          isDisabled={suggestBusy}
                          className={MENU_ROW}
                          aria-label="Suggérer un quadrant Eisenhower avec l'IA locale"
                        >
                          {suggestBusy ? <Spinner size="sm" /> : <Sparkle size={16} />}
                          <span>Suggérer quadrant</span>
                        </Button>
                      )}
                      <p className="sn-eyebrow sn-eyebrow--compact px-3 pb-0.5 pt-2" aria-hidden>Partager</p>
                      {onForward && (
                        <Button
                          variant="ghost"
                          onPress={() => {
                            setMoreOpen(false);
                            onForwardClick();
                          }}
                          className={MENU_ROW}
                          aria-label="Transférer le message"
                        >
                          <ArrowBendUpRight size={16} />
                          <span className="flex-1 text-left">Transférer</span>
                          <kbd className="text-xs max-md:hidden" style={{ color: "var(--text-muted)" }}>{shortcutKey("forward")}</kbd>
                        </Button>
                      )}
                      {shareEnabled && shareAccount && (
                        <Button
                          variant="ghost"
                          className={MENU_ROW}
                          aria-label="Partager par lien"
                          onPress={() => {
                            setMoreOpen(false);
                            setShareOpen(true);
                          }}
                        >
                          <ShareNetwork size={16} />
                          <span>Partager par lien</span>
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        className={MENU_ROW}
                        aria-label="Ouvrir le fil dans Gmail"
                        onPress={() => {
                          setMoreOpen(false);
                          window.open(buildGmailThreadUrl(thread.id), "_blank", "noopener");
                        }}
                      >
                        <ArrowSquareOut size={16} />
                        <span>Ouvrir dans Gmail</span>
                      </Button>
                      {clientId && (
                        <p className="sn-eyebrow sn-eyebrow--compact px-3 pb-0.5 pt-2" aria-hidden>Expéditeur</p>
                      )}
                      {clientId && correspondentMsg && (
                        <div className={MENU_COMPONENT_ROW}>
                          <UnsubscribeButton
                            message={correspondentMsg}
                            clientId={clientId}
                            className={MENU_ROW}
                            {...(onForward ? { onCompose: onForward } : {})}
                            onBlockAndArchive={() => {
                              blockSender(correspondentMsg.from.email);
                              triageFromMenu("archive");
                            }}
                          />
                        </div>
                      )}
                      {clientId && (
                        <Button
                          variant="ghost"
                          className={MENU_ROW}
                          aria-label="Ignorer ce fil"
                          onPress={() => {
                            setMoreOpen(false);
                            muteThread(thread.id);
                            triageFromMenu("archive");
                          }}
                        >
                          <SpeakerSlash size={16} />
                          <span className="flex-1 text-left">Ignorer ce fil</span>
                          <kbd className="text-xs max-md:hidden" style={{ color: "var(--text-muted)" }}>{shortcutKey("mute")}</kbd>
                        </Button>
                      )}
                      {clientId && correspondentMsg && (
                        <Button
                          variant="ghost"
                          className={MENU_ROW}
                          aria-label="Bloquer cet expéditeur"
                          onPress={() => {
                            setMoreOpen(false);
                            blockSender(correspondentMsg.from.email);
                            triageFromMenu("archive");
                          }}
                        >
                          <UserMinus size={16} />
                          <span>Bloquer l'expéditeur</span>
                        </Button>
                      )}
                    </div>
                  </Popover.Dialog>
                </Popover.Content>
              </Popover>
            )}
          </div>,
          )}
        </div>
        {/* En rédaction, l'en-tête se réduit à l'objet : la hauteur va au message lu. */}
        <EnrichContactFromEmail message={contactMsg} onClose={() => setContactMsg(null)} />
        <ContextMenu state={addrMenu.state} onClose={addrMenu.close} />
        {!embedded && addrGroups.length > 0 && !replyOpen && (
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 pl-0.5 text-xs" style={{ color: "var(--text-muted)" }}>
            {addrGroups.map((g) => (
              <span key={g.label} className="flex min-w-0 flex-wrap items-center gap-x-0.5">
                <span className="mr-0.5 shrink-0">{g.label}</span>
                {g.list.map((a) => (
                  <AddressChip key={a.email} address={a} onMenu={(e) => openAddrMenu(e, a)} />
                ))}
              </span>
            ))}
            {aliasLabels.length > 0 && (
              <span
                className="ml-auto min-w-0 truncate pl-2 font-mono text-[11px]"
                title="Adresse de réception"
              >
                reçu via {aliasLabels.map((l) => l.name).join(", ")}
              </span>
            )}
          </div>
        )}
        {!embedded && (
          <ShareDialog
            isOpen={shareOpen}
            onClose={() => setShareOpen(false)}
            kind="email"
            title={subject ?? ""}
            owned={emailShare}
            onStart={async () => {
              const share = await createShareResource("email", subject ?? "", emailSnapshot(thread));
              rememberEmailShare(share);
              return share;
            }}
            onStop={async () => {
              if (emailShare) await deleteShareResource(emailShare);
              rememberEmailShare(null);
              setShareOpen(false);
            }}
            onGone={() => rememberEmailShare(null)}
            note="Le fil est publié tel qu'il est maintenant, sans pièces jointes. Les réponses suivantes n'y apparaîtront pas."
          />
        )}
        <div className={`flex-wrap items-center gap-1.5 ${replyOpen ? "hidden" : "flex"}`}>
          {current.map((l) => (
            <span
              key={l.id}
              title={l.name}
              className="inline-flex h-5 items-center gap-1 rounded-full pl-2 text-[11px] font-medium"
              style={labelChipSoftStyle(l.color)}
            >
              <LabelMarker color={l.color} size={10} />
              {/* Clic sur le nom → menu couleur + style (enregistrés dans la couleur Gmail). */}
              <Button
                variant="ghost"
                size="sm"
                onPress={(e) =>
                  setColorEdit({
                    id: l.id,
                    color: l.color,
                    rect: (e.target as HTMLElement).getBoundingClientRect(),
                  })
                }
                aria-label={`Changer la couleur et le style du label ${l.name}`}
                className="-my-1.5 inline-flex h-8 min-h-8 max-w-[12rem] items-center bg-transparent p-0 font-medium hover:opacity-70"
                style={{ color: "inherit" }}
              >
                <span className="truncate">{l.name.replace(/^Supernote\//, "")}</span>
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onPress={() => void mutate(l.id, "remove")}
                aria-label={`Retirer le label ${l.name}`}
                /* Icône petite mais zone cliquable ≥32px (cible tactile) ; marge
                   négative pour ne pas gonfler la hauteur du badge. */
                className="-my-1.5 -ml-1 inline-flex h-8 min-h-8 w-7 min-w-7 shrink-0 items-center justify-center p-0 hover:opacity-70"
              >
                <X size={10} />
              </Button>
            </span>
          ))}
          <Tooltip content="Ajouter un label (l)">
            <Button
              ref={triggerRef}
              variant="ghost"
              size="icon"
              onPress={openPicker}
              aria-label="Ajouter un label (touche l)"
              className="flex h-5 min-h-5 w-auto min-w-0 items-center justify-center gap-1 rounded-full px-2 text-[11px] max-md:h-8 max-md:min-h-8"
              style={{ border: "1px dashed var(--border)", color: "var(--text-muted)" }}
            >
              <Plus size={11} weight="bold" />
              Label
            </Button>
          </Tooltip>
        </div>

      </div>

      {!embedded && selfEmail && (
        <ThreadAnnotations
          accountId={selfEmail}
          threadId={thread.id}
          subject={subject ?? ""}
          annotation={annotation}
          editing={annotationEditing}
          onEditingChange={setAnnotationEditing}
        />
      )}

      {!embedded && selfEmail && annotation && annotation.highlights.length > 0 && (
        <ThreadHighlights
          highlights={annotation.highlights}
          authorOf={(id) => {
            const m = thread.messages.find((x) => x.id === id);
            return m ? (classifyBubble(m.from.email, selfEmail) === "mine" ? "Moi" : m.from.name || m.from.email) : "";
          }}
          onJump={(id) => setMessageFocus((f) => ({ id, n: (f?.n ?? 0) + 1 }))}
          onRemove={(h) =>
            void saveAnnotation(selfEmail, thread.id, {
              highlights: annotation.highlights.filter((x) => x !== h),
            })
          }
        />
      )}

      {!embedded && topSlot}

      {aiConfigured && !embedded && (
        <div className="rounded-md border" style={{ borderColor: "var(--border-subtle)" }}>
          <div className="flex min-h-7 items-center gap-1.5 pl-2 pr-1">
            <Sparkle size={12} aria-hidden className="shrink-0" style={{ color: "var(--text-muted)" }} />
            <span className="shrink-0 font-mono text-[10.5px] uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
              Résumé IA
            </span>
            {!summaryOpen && listSummary && (
              <span className="min-w-0 flex-1 truncate text-[12.5px]" style={{ color: "var(--text-secondary)" }} title={listSummary}>
                {listSummary}
              </span>
            )}
            {(summaryOpen || !listSummary) && <span className="flex-1" aria-hidden />}
            {summaryOpen && summary !== null && !summaryBusy && (
              <Tooltip content="Régénérer le résumé">
                <Button
                  variant="ghost"
                  size="icon"
                  onPress={() => void runSummary()}
                  aria-label="Régénérer le résumé"
                  className="h-6 min-h-6 w-6 min-w-6"
                >
                  <ArrowsClockwise size={12} aria-hidden />
                </Button>
              </Tooltip>
            )}
            <Button
              variant="ghost"
              size="sm"
              onPress={onSummaryClick}
              isDisabled={summaryBusy}
              aria-expanded={summaryOpen}
              className="h-6 min-h-6 gap-1 px-1.5 text-[11.5px]"
              style={{ color: "var(--text-secondary)" }}
            >
              {summaryBusy ? (
                <Spinner size="sm" />
              ) : summaryOpen ? (
                <CaretUp size={11} aria-hidden />
              ) : summary !== null ? (
                <CaretRight size={11} aria-hidden />
              ) : null}
              {summaryOpen ? "Replier" : summary !== null ? "Afficher" : listSummary ? "Détailler" : "Générer"}
            </Button>
          </div>
          {summaryOpen && (
            <div className="border-t px-2.5 py-1.5" style={{ borderColor: "var(--border-subtle)" }}>
              {summaryBusy ? (
                <span className="text-[12.5px]" style={{ color: "var(--text-muted)" }}>
                  Génération du résumé…
                </span>
              ) : summaryError ? (
                <p role="alert" className="text-[12.5px]" style={{ color: "var(--danger)" }}>
                  Résumé impossible : {summaryError}
                </p>
              ) : (
                <p className="whitespace-pre-wrap break-words text-[13px]" style={{ color: "var(--text-secondary)" }}>
                  {summary ?? "Aucun résumé pour le moment."}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {tour && (
        // La relance part du fil de la demande : ailleurs, ses réponses échapperaient au compte.
        <TourDeTable
          tour={tour}
          elsewhere={onGatherStray?.emails}
          onRemind={!tour.threadId || tour.threadId === thread.id ? remind : onRemindElsewhere}
        >
          {onGatherStray && (
            <Button variant="outline" size="sm" onPress={onGatherStray.run}>
              Réunir {onGatherStray.count} réponse{onGatherStray.count > 1 ? "s" : ""} d'autres fils
            </Button>
          )}
        </TourDeTable>
      )}
      <ThreadTrunk
        messages={thread.messages}
        selfEmail={selfEmail}
        clientId={clientId}
        forwardNotes={(id) => forwardsById.get(id)?.map((f) => forwardLabel(f, selfEmail))}
        highlights={annotation?.highlights}
        onHighlight={!embedded && selfEmail ? addHighlight : undefined}
        focus={messageFocus}
        cold={cold}
      />

      {/* Sous le dernier message, près de la réponse : arrivé en différé, il ne décale pas la lecture. */}
      {!embedded && onOpenThread && clientId && (
        <RelatedThreads
          clientId={clientId}
          threadId={thread.id}
          subject={thread.messages[0]?.subject ?? ""}
          correspondent={correspondentMsg?.from}
          onOpenThread={onOpenThread}
        />
      )}

      <CommitmentsBanner
        thread={thread}
        accountId={selfEmail ?? ""}
        selfEmails={aiThread.selfEmails ?? []}
        onDraft={(text) => {
          setReplyBody(text);
          focusComposerText();
        }}
      />

      {/* Mode embed : pas de composeur inline (on ne répond pas depuis un bloc
          note) → lien direct vers le fil dans Gmail à la place. */}
      {embedded && (
        <div
          className="mt-1 flex justify-end border-t px-1 pt-2"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <a
            href={thread.messages[thread.messages.length - 1]?.webLink ?? firstMsg.webLink}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs"
            style={{ color: "var(--accent)", textDecoration: "none" }}
          >
            Ouvrir dans Gmail <ArrowSquareOut size={12} />
          </a>
        </div>
      )}

      {/* Pousse le composeur en bas du panneau quand le fil est court (absorbe
          l'espace restant) ; à 0 sur un fil long, où `sticky` prend le relais. */}
      {!embedded && clientId && replyParams.to && (
        <div className="min-h-0 flex-1" aria-hidden />
      )}

      {!embedded && clientId && replyParams.to && (
        <div
          ref={composerRef}
          className={
            replyOverlay
              ? "fixed inset-x-0 z-[var(--z-sticky)] flex flex-col border-t px-4 pb-2 pt-[calc(env(safe-area-inset-top)+0.5rem)]"
              : composerCollapsed
                ? "sticky bottom-0 -mx-4 border-t px-4 py-1"
                : "sticky bottom-0 mt-1 border-t px-1 pb-2 pt-2"
          }
          style={{ background: "var(--surface-1)", borderColor: "var(--border-subtle)", ...replyOverlay }}
        >
          {composerCollapsed ? (
            <div className="flex h-8 items-center gap-1" role="toolbar" aria-label="Répondre au fil">
              <ComposeAction label="Répondre" shortcut={shortcutKey("reply")} onPress={replyToSender}>
                <ArrowBendUpLeft size={14} aria-hidden />
              </ComposeAction>
              {(hasCc || !allCcKnown) && (
                <ComposeAction
                  label="Répondre à tous"
                  shortcut={shortcutKey("replyAll")}
                  onPress={() => {
                    applyReplyAll();
                    focusComposer();
                  }}
                >
                  <ArrowBendDoubleUpLeft size={14} aria-hidden />
                </ComposeAction>
              )}
              {onForward && (
                <ComposeAction label="Transférer" shortcut={shortcutKey("forward")} onPress={onForwardClick}>
                  <ArrowBendUpRight size={14} aria-hidden />
                </ComposeAction>
              )}
              {aiConfigured && onGenerateDrafts && (
                <ComposeAction
                  label="Brouillon IA"
                  shortcut={shortcutKey("aiDraft")}
                  isDisabled={draftsBusy}
                  onPress={onGenerateDrafts}
                >
                  {draftsBusy ? <Spinner size="sm" /> : <MagicWand size={14} aria-hidden />}
                </ComposeAction>
              )}
              {gridAvailable && (
                <Tooltip content="Répondre question par question (r)">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="ml-auto h-8 min-h-8 gap-1.5 px-2 text-[12.5px]"
                    style={{ color: "var(--text-secondary)" }}
                    onPress={replyToSender}
                  >
                    <ListChecks size={14} aria-hidden />
                    <span className="font-mono tabular-nums">{questions.length}</span>
                    {questions.length > 1 ? "questions" : "question"}
                  </Button>
                </Tooltip>
              )}
            </div>
          ) : (
          <>
          {quickRepliesShown && (
            <QuickRepliesRow
              items={quick.items}
              busy={quick.busy}
              onPick={pickQuickReply}
              onDismiss={quick.dismiss}
              altShortcuts
              className="mb-1.5"
            />
          )}
          {gridAvailable && !composerCompact && !replyOverlay && (
            <ReplyGrid
              ref={gridRef}
              questions={questions}
              body={replyBody}
              form={replyForm}
              slots={slots}
              onAnswer={answerQuestion}
              onDone={leaveGrid}
              onSend={() => void submitReply("send")}
              onDismiss={() => {
                setGridHidden(true);
                leaveGrid();
              }}
              isMobile={isMobile}
            />
          )}
          {gridAvailable && composerCompact && (
            <Button
              variant="ghost"
              size="sm"
              className="mb-1 h-9 min-h-9 w-full justify-start gap-2 px-2 text-xs"
              style={{ color: "var(--text-secondary)" }}
              onPress={focusComposer}
            >
              <ListChecks size={15} aria-hidden />
              Répondre aux <span className="font-mono tabular-nums">{questions.length}</span>
              {questions.length > 1 ? "questions" : "question"}
            </Button>
          )}
          {/* Desktop : la barre de format attend le premier mot, la hauteur reste au message lu. */}
          {!composerCompact && (isMobile || replyBody.trim() !== "") && <ComposerToolbar
            textareaRef={replyTaRef}
            value={replyBody}
            onChange={setReplyBody}
            trailing={
              <Button
                variant="ghost"
                size="icon"
                aria-label="Insérer une image dans la réponse"
                className="h-8 min-h-8 w-8 min-w-8"
                onPress={() => replyFileImageRef.current?.click()}
              >
                <ImageIcon size={15} aria-hidden />
              </Button>
            }
          />}
          {/* textarea natif justifié : composeur inline (envoi ⌘/Ctrl+↵).
              Auto-resize (cf. effet) → grandit avec le contenu, `min-height` =
              base confortable (~3 lignes) pour qu'on voie ce qu'on écrit. */}
          <div className={replyOverlay ? "relative flex min-h-0 flex-1 flex-col" : "relative"}>
            {snippets.open && (
              <SnippetPopup
                matches={snippets.matches}
                index={snippets.index}
                onPick={snippets.accept}
                placement={replyOverlay ? "bottom-2 left-2" : undefined}
              />
            )}
          <textarea
            ref={replyTaRef}
            value={replyBody}
            onChange={(e) => {
              setReplyBody(e.target.value);
            }}
            onKeyDown={(e) => {
              // La complétion de modèles passe en premier : quand la liste est
              // ouverte, ↵ insère au lieu d'envoyer.
              if (snippets.handleKeyDown(e)) return;
              // e.code : sur Mac, ⌥1 produit « ¡ » dans e.key.
              const quickIndex = e.altKey ? ["Digit1", "Digit2", "Digit3"].indexOf(e.code) : -1;
              if (quickRepliesShown && quick.items[quickIndex]) {
                e.preventDefault();
                pickQuickReply(quick.items[quickIndex]);
                return;
              }
              // ⌥P : suivre (ou non) la dernière promesse écrite.
              const lastPromise = promises[promises.length - 1];
              if (e.altKey && e.code === "KeyP" && lastPromise) {
                e.preventDefault();
                togglePromise(lastPromise.key);
                return;
              }
              if (e.key === "Escape" && !replyBody.trim() && replyAttachments.length === 0) {
                e.preventDefault();
                setReplyOpen(false);
                e.currentTarget.blur();
                return;
              }
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void submitReply("send");
              }
            }}
            onKeyUp={snippets.refresh}
            onClick={snippets.refresh}
            onFocus={() => {
              setReplyOpen(true);
              setReplyEngaged(true);
            }}
            onPointerDown={() => setReplyEngaged(true)}
            onBlur={snippets.close}
            onPaste={(e) => {
              // Coller une capture d'écran l'insère DANS la réponse.
              const files = Array.from(e.clipboardData?.files ?? []);
              if (files.length === 0) return;
              e.preventDefault();
              void insertInlineImages(files).then((handled) => {
                if (!handled) void onPickReplyFiles(e.clipboardData?.files ?? null);
              });
            }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              const files = Array.from(e.dataTransfer?.files ?? []);
              if (files.length === 0) return;
              e.preventDefault();
              const images = files.filter((f) => isInlineImage(f.type));
              const others = files.filter((f) => !isInlineImage(f.type));
              if (images.length) void insertInlineImages(images);
              if (others.length) {
                void filesToAttachments(others).then((added) =>
                  setReplyAttachments((prev) => [...prev, ...added]),
                );
              }
            }}
            placeholder={`Répondre à ${replyParams.to}…`}
            className={`w-full resize-none overflow-y-auto rounded-lg border px-3 py-2 text-sm outline-none${replyOverlay ? " flex-1" : ""}`}
            style={{
              minHeight: composerCompact ? "2.5rem" : "4.5rem",
              maxHeight: replyOverlay ? undefined : "45vh",
              borderColor: "var(--border-subtle)",
              background: "var(--surface-0, var(--background))",
              color: "var(--text-primary)",
            }}
          />
          </div>
          {!composerCompact && <PromiseStrip promises={promises} followed={followed} onToggle={togglePromise} />}
          {/* input file natif (exception justifiée : pas d'équivalent HeroUI). */}
          <input
            ref={replyFileRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              void onPickReplyFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <input
            ref={replyFileImageRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              void insertInlineImages(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          {replyNotice && (
            <div
              role="alert"
              className="mt-1.5 flex items-center gap-2 rounded-md py-1 pl-3 pr-1 text-xs"
              style={{
                background: `var(--color-${replyNotice.tone}-50)`,
                color: `var(--color-${replyNotice.tone}-700)`,
              }}
            >
              <WarningCircle size={13} weight="bold" aria-hidden />
              <span className="min-w-0 flex-1">{replyNotice.text}</span>
              <Button
                size="icon"
                variant="ghost"
                aria-label="Masquer le message"
                className="sn-hit h-6 min-h-6 w-6 min-w-6"
                onPress={() => setReplyNotice(null)}
              >
                <X size={11} />
              </Button>
            </div>
          )}
          {replyAttachments.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {replyAttachments.map((att, i) => (
                <span
                  key={`${att.filename}-${i}`}
                  className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs"
                  style={{
                    borderColor: "var(--border-subtle)",
                    backgroundColor: "var(--surface-2)",
                    color: "var(--text-primary)",
                  }}
                >
                  <Paperclip size={11} />
                  <span className="max-w-[200px] truncate">{attachmentLabel(att)}</span>
                  <Button
                    variant="ghost"
                    size="icon"
                    onPress={() => removeReplyAttachment(i)}
                    aria-label={`Retirer ${att.filename}`}
                    /* Icône petite mais zone cliquable ≥32px (cible tactile) ;
                       marge négative pour ne pas gonfler la hauteur du chip. */
                    className="-my-1.5 inline-flex h-8 min-h-8 w-8 min-w-8 shrink-0 items-center justify-center p-0"
                  >
                    <X size={11} />
                  </Button>
                </span>
              ))}
            </div>
          )}
          {!composerCompact && <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs" style={{ color: "var(--text-muted)" }}>
              {!replyFieldsOpen && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="sn-hit h-auto min-h-6 min-w-0 justify-start px-1 text-left text-xs font-normal"
                  style={{ color: "var(--text-muted)" }}
                  aria-label="Modifier l'expéditeur et les destinataires"
                  onPress={() => {
                    setReplyFieldsOpen(true);
                    requestAnimationFrame(() => document.getElementById(replyToId)?.focus());
                  }}
                >
                  <span className="truncate">
                    À : {replyTo.join(", ") || "—"}
                    {replyCc.length > 0 && ` · Cc : ${replyCc.join(", ")}`}
                  </span>
                </Button>
              )}
              {!allCcKnown && (
                <span role="status" className="flex shrink-0 items-center gap-1" style={{ color: "var(--color-warning-700)" }}>
                  {ccFailedId === thread.id ? (
                    <>
                      Copies non vérifiées
                      <Button
                        variant="ghost"
                        size="sm"
                        className="sn-hit h-6 min-h-6 px-1.5 text-xs"
                        onPress={() => void completeCc()}
                      >
                        Réessayer
                      </Button>
                    </>
                  ) : (
                    <>
                      <Spinner size="sm" />
                      Recherche des personnes en copie…
                    </>
                  )}
                </span>
              )}
              <span className="hidden shrink-0 md:inline">⌘/Ctrl+↵ pour envoyer</span>
            </div>
            {replyFieldsOpen && (
              <div className="flex basis-full flex-col">
                <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] py-0.5">
                  <span className="w-6 shrink-0 text-xs text-[var(--text-muted)]">De</span>
                  {fromChoices.length > 1 ? (
                    <Select
                      aria-label="Adresse d'envoi"
                      options={fromChoices.map((e) => ({ key: e, label: e }))}
                      selectedKey={replyFrom || fromChoices[0]}
                      onSelectionChange={(k) => setReplyFrom(k === fromChoices[0] ? "" : k)}
                      className="min-w-0 flex-1"
                      triggerClassName="h-8 border-0 bg-transparent px-0 font-mono text-xs shadow-none"
                    />
                  ) : (
                    <span className="font-mono text-xs" style={{ color: "var(--text-secondary)" }}>
                      {fromChoices[0]}
                    </span>
                  )}
                </div>
                <div className="sn-motion-colors flex items-start gap-2 border-b border-[var(--border-subtle)] focus-within:border-[var(--border-focus)]">
                  <label htmlFor={replyToId} className="w-6 shrink-0 pt-2 text-xs text-[var(--text-muted)]">
                    À
                  </label>
                  <ReplyCcField
                    id={replyToId}
                    messages={full.messages}
                    value={replyTo}
                    onChange={setReplyTo}
                    input={replyToInput}
                    onInputChange={setReplyToInput}
                  />
                </div>
                <div className="sn-motion-colors flex items-start gap-2 border-b border-[var(--border-subtle)] focus-within:border-[var(--border-focus)]">
                  <label htmlFor={replyCcId} className="w-6 shrink-0 pt-2 text-xs text-[var(--text-muted)]">
                    Cc
                  </label>
                <ReplyCcField
                  id={replyCcId}
                  messages={full.messages}
                  value={replyCc}
                  onChange={setReplyCc}
                  input={replyCcInput}
                  onInputChange={setReplyCcInput}
                />
                </div>
              </div>
            )}
            <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2 md:shrink-0">
              {aiConfigured && (
                <Tooltip content="Proposer plusieurs brouillons (IA locale)">
                  <Button
                    variant="ghost"
                    size="icon"
                    onPress={() => onGenerateDrafts?.()}
                    isDisabled={draftsBusy || replyBusy}
                    aria-label="Proposer plusieurs brouillons de réponse avec l'IA locale"
                  >
                    {draftsBusy ? <Spinner size="sm" /> : <MagicWand size={14} />}
                  </Button>
                </Tooltip>
              )}
              {replyAllPending && (
                <Button
                  variant="ghost"
                  size="sm"
                  onPress={applyReplyAll}
                  aria-label="Répondre à tous : ajouter tous les participants du fil"
                >
                  Répondre à tous
                </Button>
              )}
              <Tooltip content="Joindre des fichiers">
                <Button
                  variant="ghost"
                  size="icon"
                  onPress={() => replyFileRef.current?.click()}
                  aria-label="Joindre des fichiers"
                >
                  <Paperclip size={14} />
                </Button>
              </Tooltip>
              <Tooltip content="Citer le message précédent">
                <Button
                  variant="ghost"
                  size="icon"
                  onPress={insertQuote}
                  aria-label="Citer le message précédent"
                >
                  <Quotes size={14} />
                </Button>
              </Tooltip>
              <SendLaterButton
                iconOnly
                isDisabled={!replyBody.trim() || replyBusy}
                onPick={(sendAt) => void submitReply("send", sendAt)}
              />
              <Button
                variant="ghost"
                size="sm"
                className="flex items-center gap-1.5"
                onPress={() => void submitReply("draft")}
                isDisabled={(!replyBody.trim() && replyDraftFb.state === "idle") || replyBusy}
              >
                {replyDraftFb.state !== "idle" && (
                  <FeedbackIcon state={replyDraftFb.state} error={replyDraftFb.error} size={14} idle={null} />
                )}
                Brouillon
              </Button>
              <Button
                variant="primary"
                size="sm"
                className="flex items-center gap-1.5"
                onPress={() => void submitReply("send")}
                isDisabled={(!replyBody.trim() && replySendFb.state === "idle") || replyBusy}
              >
                <FeedbackIcon state={replySendFb.state} error={replySendFb.error} size={14} idle={<PaperPlaneTilt size={14} />} />
                Envoyer
              </Button>
            </div>
          </div>}
          </>
          )}
        </div>
      )}

      <LabelPicker
        open={pickerOpen}
        anchorRect={anchorRect}
        labels={addable}
        takenNames={takenNames}
        onPick={(id) => void mutate(id, "add")}
        onCreate={(name) => void createAndApply(name)}
        onClose={() => setPickerOpen(false)}
      />

      <ColorMenu
        open={colorEdit !== null}
        anchorRect={colorEdit?.rect ?? null}
        current={colorEdit?.color}
        onPick={(color) => {
          if (colorEdit) void setLabelColor(colorEdit.id, color);
        }}
        onClose={() => setColorEdit(null)}
      />
    </div>
  );
  },
);

function ComposeAction({
  label,
  shortcut,
  onPress,
  isDisabled,
  children,
}: {
  label: string;
  shortcut: string;
  onPress: () => void;
  isDisabled?: boolean;
  children: ReactNode;
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-label={`${label} (${shortcut})`}
      aria-keyshortcuts={shortcut}
      isDisabled={isDisabled}
      className="h-8 min-h-8 gap-1.5 px-2 text-[12.5px]"
      style={{ color: "var(--text-secondary)" }}
      onPress={onPress}
    >
      {children}
      <span>{label}</span>
      <kbd
        aria-hidden
        className="rounded-[3px] border px-1 font-mono text-[10px] leading-4"
        style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}
      >
        {shortcut}
      </kbd>
    </Button>
  );
}

/** Monté seulement une fois le Cc ouvert : les suggestions lisent les envoyés Gmail, inutile dans un fil embarqué. */
function ReplyCcField({
  messages,
  ...field
}: {
  messages: EmailMessage[];
  id: string;
  value: string[];
  onChange: (next: string[]) => void;
  input: string;
  onInputChange: (next: string) => void;
}) {
  const people = useMemo(() => messages.flatMap((m) => [m.from, ...m.to, ...(m.cc ?? [])]), [messages]);
  const suggestions = useRecipientSuggestions(people);
  return (
    <RecipientField
      {...field}
      suggestions={suggestions}
      dropUp
      inputClassName="h-8 rounded-none border-0 bg-transparent px-0 py-0 text-sm shadow-none focus:border-0 focus:ring-0 focus-visible:outline-none!"
    />
  );
}

/**
 * Sélecteur de label ancré (position fixe, même esprit que TagSelector) avec
 * navigation 100 % clavier : recherche au focus, flèches ↑/↓, Entrée applique,
 * Échap ferme. Clic-extérieur ferme aussi.
 */
function LabelPicker({
  open,
  anchorRect,
  labels,
  takenNames,
  onPick,
  onCreate,
  onClose,
}: {
  open: boolean;
  anchorRect: DOMRect | null;
  labels: GmailLabel[];
  /** Noms (minuscules) de TOUS les labels utilisateur → garde anti-doublon. */
  takenNames: Set<string>;
  onPick: (id: string) => void;
  onCreate: (name: string) => void;
  onClose: () => void;
}) {
  const popRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActive(0);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    const id = window.setTimeout(() => document.addEventListener("mousedown", onDown), 0);
    document.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const sorted = [...labels].sort((a, b) => a.name.localeCompare(b.name));
    return q ? sorted.filter((l) => l.name.toLowerCase().includes(q)) : sorted;
  }, [labels, query]);

  // Le nom tapé n'existe nulle part (ni appliqué, ni applicable) → on propose la
  // création. Insensible à la casse.
  const trimmed = query.trim();
  const canCreate = trimmed !== "" && !takenNames.has(trimmed.toLowerCase());

  useEffect(() => {
    setActive((a) => Math.min(a, Math.max(0, filtered.length - 1)));
  }, [filtered.length]);

  if (!open || !anchorRect) return null;

  const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(filtered.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const sel = filtered[active];
      if (sel) {
        onPick(sel.id);
        onClose();
      } else if (canCreate) {
        onCreate(trimmed);
        onClose();
      }
    }
  };

  const POP_W = 240;
  const POP_H = 300;
  const margin = 6;
  let left = anchorRect.left;
  let top = anchorRect.bottom + margin;
  if (left + POP_W > window.innerWidth - 8) left = Math.max(8, window.innerWidth - POP_W - 8);
  if (top + POP_H > window.innerHeight - 8) top = Math.max(8, anchorRect.top - POP_H - margin);

  return (
    <div
      ref={popRef}
      role="dialog"
      aria-label="Ajouter un label"
      className="fixed z-50 flex flex-col rounded-lg shadow-xl"
      style={{
        left,
        top,
        width: POP_W,
        maxHeight: POP_H,
        backgroundColor: "var(--surface-1)",
        border: "1px solid var(--border-subtle)",
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <div
        className="flex items-center gap-1.5 border-b px-2 py-1.5"
        style={{ borderColor: "var(--border-subtle)" }}
      >
        <MagnifyingGlass size={12} style={{ color: "var(--text-muted)" }} />
        <Input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onInputKeyDown}
          placeholder="Filtrer les labels…"
          className="flex-1 bg-transparent text-xs outline-none"
          style={{ color: "var(--text-primary)" }}
        />
      </div>

      <div className="flex-1 overflow-y-auto py-1">
        {filtered.length === 0 && !canCreate && (
          <p className="px-3 py-3 text-center text-xs" style={{ color: "var(--text-muted)" }}>
            {labels.length === 0 ? "Tous les labels sont appliqués." : "Aucun résultat."}
          </p>
        )}
        {filtered.map((l, i) => (
          <Button
            key={l.id}
            variant="ghost"
            onPress={() => {
              onPick(l.id);
              onClose();
            }}
            className="flex h-auto w-full items-center gap-1.5 px-2 py-1 text-left text-xs"
            style={{
              backgroundColor: i === active ? "var(--surface-2)" : "transparent",
              color: "var(--text-secondary)",
            }}
          >
            <Tag size={11} style={{ color: "var(--text-muted)" }} />
            <span className="flex-1 truncate">{l.name}</span>
            {i === active && <Check size={11} style={{ color: "var(--accent)" }} />}
          </Button>
        ))}
        {/* Création d'un nouveau label Gmail si le nom tapé n'existe pas. */}
        {canCreate && (
          <Button
            variant="ghost"
            onPress={() => {
              onCreate(trimmed);
              onClose();
            }}
            className="flex h-auto w-full items-center gap-1.5 px-2 py-1 text-left text-xs"
            style={{ color: "var(--accent)" }}
          >
            <Plus size={11} weight="bold" />
            <span className="flex-1 truncate">
              Créer «&nbsp;{trimmed}&nbsp;»
            </span>
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * Sélecteur couleur × style d'un label : une ligne par style, une colonne par teinte.
 * Même mécanique d'ancrage/fermeture que `LabelPicker` (position fixe clampée,
 * clic-extérieur + Échap ferment).
 */
function ColorMenu({
  open,
  anchorRect,
  current,
  onPick,
  onClose,
}: {
  open: boolean;
  anchorRect: DOMRect | null;
  current: GmailLabelColor | undefined;
  onPick: (color: GmailLabelColor) => void;
  onClose: () => void;
}) {
  const popRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    const id = window.setTimeout(() => document.addEventListener("mousedown", onDown), 0);
    document.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!open || !anchorRect) return null;

  const POP_W = 336;
  const POP_H = 156;
  const margin = 6;
  let left = anchorRect.left;
  let top = anchorRect.bottom + margin;
  if (left + POP_W > window.innerWidth - 8) left = Math.max(8, window.innerWidth - POP_W - 8);
  if (top + POP_H > window.innerHeight - 8) top = Math.max(8, anchorRect.top - POP_H - margin);

  return (
    <div
      ref={popRef}
      role="dialog"
      aria-label="Couleur du label"
      className="fixed z-50 rounded-lg p-2 shadow-xl"
      style={{
        left,
        top,
        width: POP_W,
        backgroundColor: "var(--surface-1)",
        border: "1px solid var(--border-subtle)",
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <LabelStyleGrid
        current={current}
        onPick={(color) => {
          onPick(color);
          onClose();
        }}
      />
    </div>
  );
}

// Alpha plutôt que luminosité fixe : la même teinte reste lisible en clair et en sombre.
function senderTint(key: string): { bg: string; border: string; ink: string } {
  const h = senderHue(key);
  return { bg: `hsl(${h} 70% 50% / 0.14)`, border: `hsl(${h} 70% 50% / 0.35)`, ink: `color-mix(in oklab, hsl(${h} 65% 48%) 70%, var(--text-primary))` };
}

const MAIL_FRAME_CSS = `
html, body { margin: 0; padding: 0; overflow: hidden; }
body { font-size: 14px; line-height: 1.5; overflow-wrap: break-word; }
#sn-root { transform-origin: 0 0; }
img { max-width: 100%; height: auto; }
pre { white-space: pre-wrap; word-break: break-word; }
blockquote { margin: 0.5em 0; padding-left: 0.75em; border-left: 2px solid rgb(128 128 128 / 0.4); }
::highlight(${MAIL_MARK}) { background-color: rgb(250 204 21 / 0.45); color: inherit; }
`;

/**
 * Corps HTML d'un mail, déjà sanitizé, dans une iframe sandboxée : son CSS reste
 * confiné, ses media queries voient la largeur réelle. Pas de `allow-scripts`, donc
 * `allow-same-origin` sert juste au parent à mesurer le document. Un gabarit plus
 * large que la place disponible est réduit à l'échelle (comme Gmail mobile) plutôt
 * que tronqué ; la hauteur suit le contenu, images comprises.
 */
function MailHtmlFrame({
  html,
  styles,
  templated,
  className,
  style,
  marks,
  onSelectText,
}: {
  html: string;
  styles: string;
  templated: boolean;
  className?: string;
  style?: React.CSSProperties;
  /** Passages surlignés, joints par \u0000 : une chaîne garde l'effet stable d'un rendu à l'autre. */
  marks?: string;
  onSelectText?: (text: string) => void;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(0);
  const [docVersion, setDocVersion] = useState(0);
  const onSelectRef = useRef(onSelectText);
  onSelectRef.current = onSelectText;
  const srcDoc = useMemo(
    () =>
      `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>${MAIL_FRAME_CSS}</style>${styles}</head><body><div id="sn-root" style="padding:0 12px">${html}</div></body></html>`,
    [html, styles],
  );

  useEffect(() => {
    const iframe = ref.current;
    if (!iframe) return;
    let cleanup = () => {};
    const setup = () => {
      cleanup();
      const doc = iframe.contentDocument;
      const root = doc?.getElementById("sn-root");
      if (!doc || !root) return;
      const cs = getComputedStyle(iframe);
      if (templated) {
        doc.documentElement.style.colorScheme = "light";
        doc.body.style.background = "#fff";
        doc.body.style.color = "#000";
      } else {
        // Mail simple : prend la typo et les couleurs de l'app. Même color-scheme que
        // la page, sinon Chrome peint l'iframe en blanc opaque.
        doc.documentElement.style.colorScheme = cs.colorScheme;
        doc.body.style.color = cs.color;
        doc.body.style.fontFamily = cs.fontFamily;
        const accent = cs.getPropertyValue("--accent").trim();
        if (accent) doc.head.insertAdjacentHTML("beforeend", `<style>a{color:${accent}}</style>`);
      }
      doc.body.style.fontFamily ||= cs.fontFamily;
      const fit = () => {
        root.style.width = "";
        root.style.transform = "";
        const avail = iframe.clientWidth;
        const natural = Math.max(root.scrollWidth, root.offsetWidth);
        const scale = natural > avail && avail > 0 ? avail / natural : 1;
        if (scale < 1) {
          root.style.width = `${natural}px`;
          root.style.transform = `scale(${scale})`;
        }
        setHeight(Math.ceil(root.offsetHeight * scale));
      };
      fit();
      const View = doc.defaultView?.ResizeObserver ?? ResizeObserver;
      const inner = new View(fit);
      inner.observe(root);
      const outer = new ResizeObserver(fit);
      outer.observe(iframe);
      doc.querySelectorAll("img").forEach((img) => img.addEventListener("load", fit));
      // Un clic dans le corps donne le focus à l'iframe : sans ce relais, ses frappes n'atteignent jamais les raccourcis de la page.
      const relayKey = (e: KeyboardEvent) => {
        const relayed = new KeyboardEvent("keydown", {
          key: e.key,
          code: e.code,
          shiftKey: e.shiftKey,
          ctrlKey: e.ctrlKey,
          altKey: e.altKey,
          metaKey: e.metaKey,
          repeat: e.repeat,
          bubbles: true,
          cancelable: true,
        });
        if (!iframe.dispatchEvent(relayed)) e.preventDefault();
      };
      doc.addEventListener("keydown", relayKey);
      const relaySelection = () => onSelectRef.current?.(selectionWithin(root, doc.getSelection()));
      doc.addEventListener("selectionchange", relaySelection);
      setDocVersion((v) => v + 1);
      cleanup = () => {
        inner.disconnect();
        outer.disconnect();
        doc.removeEventListener("keydown", relayKey);
        doc.removeEventListener("selectionchange", relaySelection);
      };
    };
    iframe.addEventListener("load", setup);
    if (iframe.contentDocument?.readyState === "complete") setup();
    return () => {
      iframe.removeEventListener("load", setup);
      cleanup();
    };
  }, [srcDoc, templated]);

  useEffect(() => {
    const doc = ref.current?.contentDocument;
    const root = doc?.getElementById("sn-root");
    if (!marks || !root) return undefined;
    return paintHighlights(doc?.defaultView, findTextRanges(root, marks.split("\u0000")));
  }, [marks, docVersion]);

  return (
    <iframe
      ref={ref}
      title="Contenu du message"
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      srcDoc={srcDoc}
      className={`block w-full border-0 ${className ?? ""}`}
      style={{ height, ...style }}
    />
  );
}

/** Adresse de l'en-tête : clic = copie, clic droit = menu (copier, fiche contact). */
function AddressChip({ address, onMenu }: { address: EmailAddress; onMenu: (e: React.MouseEvent) => void }) {
  const fb = useActionFeedback();
  return (
    // Clic droit pris sur l'enveloppe : le Button react-aria ne relaie pas onContextMenu.
    <span onContextMenu={onMenu} className="min-w-0 max-w-full">
      <Tooltip content={fb.state === "success" ? "Copiée" : (fb.error ?? `${address.name ? `${address.name} · ` : ""}clic : copier · clic droit : plus`)}>
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Copier ${address.email}`}
          className="sn-hit h-6 min-h-6 max-w-full gap-1 px-1 font-mono text-[11px] font-normal"
          style={{ color: "var(--text-secondary)" }}
          onPress={() => void fb.run(() => navigator.clipboard.writeText(address.email))}
        >
          <span className="truncate">{address.email}</span>
          {fb.state !== "idle" && <FeedbackIcon state={fb.state} error={fb.error} size={11} idle={null} />}
        </Button>
      </Tooltip>
    </span>
  );
}

function subscribeImageSenders(onChange: () => void): () => void {
  window.addEventListener(MAIL_IMAGE_SENDERS_EVENT, onChange);
  return () => window.removeEventListener(MAIL_IMAGE_SENDERS_EVENT, onChange);
}

const EMBER = "var(--sn-ember)";

/**
 * Fil en frise : un tronc vertical relie les messages, seuls le dernier et ceux
 * qu'on ouvre sont dépliés, les autres tiennent sur une ligne. Le dernier
 * message s'allume en braise quand la réponse t'attend (il n'est pas de toi).
 */
// Le snippet Gmail embarque la citation (« De : X <…> », « Le … a écrit : ») : l'aperçu replié s'arrête avant.
function stripQuotedTail(snippet: string): string {
  const cut = snippet.search(/\s(De|From)\s?:\s|\sLe .{4,60} a écrit\s?:|\sOn .{4,60} wrote:/);
  return cut > 0 ? snippet.slice(0, cut) : snippet;
}

function ThreadTrunk({
  messages,
  selfEmail,
  clientId,
  forwardNotes,
  highlights = [],
  onHighlight,
  focus,
  cold = false,
}: {
  messages: EmailMessage[];
  selfEmail: string | undefined;
  clientId: string;
  forwardNotes: (messageId: string) => Array<{ label: string; title: string }> | undefined;
  highlights?: readonly MailHighlight[];
  onHighlight?: (messageId: string, text: string) => void;
  /** Saut demandé vers un message (n change à chaque demande, même message compris). */
  focus?: { id: string; n: number } | null;
  cold?: boolean;
}) {
  const lastId = messages[messages.length - 1]?.id;
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(lastId ? [lastId] : []));
  const trunkRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (!focus) return;
    setOpen((prev) => (prev.has(focus.id) ? prev : new Set(prev).add(focus.id)));
    requestAnimationFrame(() =>
      trunkRef.current?.querySelector(`[data-message-id="${CSS.escape(focus.id)}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" }),
    );
  }, [focus]);
  const marksOf = (id: string) => highlights.filter((h) => h.messageId === id).map((h) => h.text).join("\u0000");
  // Fil rechargé (réponse envoyée, nouveau message) : le nouveau dernier s'ouvre.
  useEffect(() => {
    if (lastId) setOpen((prev) => (prev.has(lastId) ? prev : new Set(prev).add(lastId)));
  }, [lastId]);
  const closed = messages.filter((m) => !open.has(m.id)).length;
  const lastMine = messages.length > 0 && classifyBubble(messages[messages.length - 1]!.from.email, selfEmail) === "mine";
  const at = (m: EmailMessage | undefined) => new Date(m?.date ?? "").getTime();
  const span = spanLabel(at(messages[messages.length - 1]) - at(messages[0]));
  const idle = spanLabel(Date.now() - at(messages[messages.length - 1]));
  const people = new Set(messages.map((m) => m.from.email.toLowerCase())).size;

  return (
    <div className="flex flex-col">
      {/* Mesures du fil : depuis quand la balle attend, puis volume et durée. */}
      <div className="mb-2 flex flex-wrap items-end gap-x-4 gap-y-1 px-0.5">
        <span className="flex flex-col gap-[3px] font-mono leading-none tabular-nums" style={{ color: "var(--text-muted)" }}>
          <span className="text-[9px] uppercase tracking-[0.08em]">
            {lastMine ? "sans réponse depuis" : "attend ta réponse depuis"}
          </span>
          <span className="flex items-baseline gap-2 text-[11px]">
            <span
              className="inline-flex items-center gap-1 text-[15px] font-semibold"
              style={{ color: lastMine ? "var(--text-secondary)" : "var(--sn-ember-ink)" }}
            >
              {cold && <Snowflake size={12} weight="bold" className="sn-frost" aria-label="Froid" />}
              {idle || "—"}
            </span>
            {messages.length > 1 &&
              [`${messages.length} messages`, people > 1 && `${people} personnes`, span && `sur ${span}`]
                .filter(Boolean)
                .join(" · ")}
          </span>
        </span>
        {closed > 2 && (
          <Button
            variant="ghost"
            size="sm"
            className="-mb-1.5 ml-auto h-7 px-2 font-mono text-[11px]"
            style={{ color: "var(--text-muted)" }}
            onPress={() => setOpen(new Set(messages.map((m) => m.id)))}
          >
            {closed} repliés · tout déplier
          </Button>
        )}
      </div>
      <ol ref={trunkRef} className="flex flex-col">
        {messages.map((m, i) => {
          const kind = classifyBubble(m.from.email, selfEmail);
          const isLast = i === messages.length - 1;
          const hot = isLast && !lastMine;
          const isOpen = open.has(m.id);
          const toggle = () =>
            setOpen((prev) => {
              const next = new Set(prev);
              if (!next.delete(m.id)) next.add(m.id);
              return next;
            });
          const who = kind === "mine" ? "moi" : m.from.name || m.from.email;
          const prev = messages[i - 1];
          // Délai de réponse : seulement quand la parole change de camp.
          const reply =
            prev && (classifyBubble(prev.from.email, selfEmail) === "mine") !== (kind === "mine")
              ? spanLabel(at(m) - at(prev))
              : "";
          return (
            <li key={m.id} className="relative pb-2 pl-6" data-last-message={isLast || undefined} data-message-id={m.id}>
              {!isLast && (
                <span
                  aria-hidden
                  className="absolute bottom-0 left-[5px] top-5 w-px"
                  style={{ background: "var(--border)" }}
                />
              )}
              <Button
                variant="ghost"
                size="icon"
                aria-label={`${isOpen ? "Replier" : "Déplier"} le message de ${who}`}
                aria-expanded={isOpen}
                className="absolute -left-[10px] top-[2px] h-8 min-h-8 w-8 min-w-8 rounded-full bg-transparent p-0"
                onPress={toggle}
              >
                <span
                  aria-hidden
                  className="h-[11px] w-[11px] rounded-full"
                  style={
                    hot
                      ? { background: EMBER, boxShadow: `0 0 0 3px color-mix(in oklab, ${EMBER} 18%, transparent), 0 0 10px 1px color-mix(in oklab, ${EMBER} 60%, transparent)` }
                      : kind === "mine"
                        ? { background: "var(--surface-1)", boxShadow: "inset 0 0 0 1.5px var(--text-muted)" }
                        : { background: senderTint(m.from.email || m.from.name).ink, boxShadow: "0 0 0 3px var(--surface-1)" }
                  }
                />
              </Button>
              {hot && <span className="sr-only">À toi de répondre</span>}
              {isOpen ? (
                <MessageBubble
                  message={m}
                  kind={kind}
                  clientId={clientId}
                  forwardNotes={forwardNotes(m.id)}
                  onCollapse={toggle}
                  reply={reply}
                  marks={marksOf(m.id)}
                  onHighlight={onHighlight ? (text) => onHighlight(m.id, text) : undefined}
                />
              ) : (
                <Button
                  variant="ghost"
                  aria-label={`Déplier le message de ${who}`}
                  className="h-auto min-h-0 w-full justify-start gap-2 rounded-md px-2 py-1.5 text-left"
                  onPress={toggle}
                >
                  <span
                    className="max-w-[35%] shrink-0 truncate text-[12.5px] font-medium"
                    style={{ color: kind === "mine" ? "var(--text-secondary)" : senderTint(m.from.email || m.from.name).ink }}
                  >
                    {kind === "mine" ? "Moi" : m.from.name || m.from.email}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[12.5px]" style={{ color: "var(--text-muted)" }}>
                    {stripQuotedTail(m.snippet)}
                  </span>
                  {reply && (
                    <span
                      className="shrink-0 font-mono text-[10.5px] tabular-nums"
                      style={{ color: "var(--text-secondary)" }}
                      title={`Réponse en ${reply}`}
                    >
                      ↩ {reply} ·
                    </span>
                  )}
                  <span className="shrink-0 font-mono text-[11px] tabular-nums max-md:hidden" style={{ color: "var(--text-muted)" }}>
                    {formatMailDateTime(m.date ?? "")}
                  </span>
                  {/* Sur téléphone la date complète mangeait l'extrait : l'heure seule quand le jour ne change pas. */}
                  <span className="shrink-0 font-mono text-[11px] tabular-nums md:hidden" style={{ color: "var(--text-muted)" }}>
                    {i > 0 && new Date(m.date ?? "").toDateString() === new Date(messages[i - 1]?.date ?? "").toDateString()
                      ? new Date(m.date ?? "").toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
                      : formatMailDateTime(m.date ?? "")}
                  </span>
                </Button>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function MessageBubble({
  message,
  kind,
  clientId,
  forwardNotes,
  onCollapse,
  reply = "",
  marks = "",
  onHighlight,
}: {
  message: EmailMessage;
  kind: BubbleKind;
  clientId: string;
  forwardNotes?: Array<{ label: string; title: string }> | undefined;
  onCollapse?: () => void;
  /** Délai de réponse au message précédent (« 4 h »), vide s'il ne répond à personne. */
  reply?: string;
  /** Passages surlignés de ce message, joints par \u0000. */
  marks?: string;
  onHighlight?: (text: string) => void;
}) {
  // Dernière sélection dans ce message. Toucher le bouton efface la sélection avant le clic :
  // on la garde un instant pour qu'il sache encore quoi surligner.
  const [selected, setSelected] = useState("");
  const clearSelTimer = useRef<number | undefined>(undefined);
  const onSelectText = useCallback((text: string) => {
    window.clearTimeout(clearSelTimer.current);
    if (text) setSelected(text.slice(0, 500));
    else clearSelTimer.current = window.setTimeout(() => setSelected(""), 1500);
  }, []);
  useEffect(() => () => window.clearTimeout(clearSelTimer.current), []);
  const plainRef = useRef<HTMLParagraphElement>(null);
  const mine = kind === "mine";
  const internal = kind === "internal";
  const tint = mine ? null : senderTint(message.from.email || message.from.name);
  const files = message.attachments.filter((a) => !a.inline);
  const inlineImages = message.attachments.filter((a) => a.inline);
  const date = `${reply ? `↩ ${reply} · ` : ""}${formatMailDateTime(message.date ?? "")}`;
  const senderEmail = message.from.email.trim().toLowerCase();
  const senderTrusted = useSyncExternalStore(
    subscribeImageSenders,
    () => loadImageSenders().has(senderEmail),
    () => false,
  );
  const [showImagesOnce, setShowImagesOnce] = useState(false);
  const { settings } = useSettings();
  const allowRemoteImages = !(settings.gmail.blockRemoteImages ?? false) || senderTrusted || showImagesOnce;
  // Chemin HTML : sanitize PUIS sépare contenu neuf, signature et citation, ces deux
  // dernières repliées. Mémoïsé : la sanitization touche le DOM (template parse).
  const htmlParts = useMemo(() => {
    if (!message.bodyHtml) return null;
    const sanitized = sanitizeEmailHtml(message.bodyHtml, { allowRemoteImages });
    const { html, styles } = extractStyles(sanitized.html);
    const { body, quoted } = splitQuotedHtml(html);
    return { ...splitSignatureHtml(body), quoted, styles, templated: isTemplatedHtml(html), blockedImages: sanitized.blockedImages };
  }, [message.bodyHtml, allowRemoteImages]);
  // Chemin texte (fallback historique) : parse uniquement quand pas de HTML.
  const { body, quoted, signature } = useMemo(
    () => (htmlParts ? { body: "", quoted: "", signature: "" } : parseEmailBody(message.bodyText || message.snippet)),
    [htmlParts, message.bodyText, message.snippet],
  );
  useEffect(() => {
    if (htmlParts || !onHighlight) return undefined;
    const relay = () => onSelectText(selectionWithin(plainRef.current, document.getSelection()));
    document.addEventListener("selectionchange", relay);
    return () => document.removeEventListener("selectionchange", relay);
  }, [htmlParts, onHighlight, onSelectText]);
  useEffect(() => {
    if (htmlParts || !marks || !plainRef.current) return undefined;
    return paintHighlights(window, findTextRanges(plainRef.current, marks.split("\u0000")));
  }, [htmlParts, marks, body]);
  const copyFb = useActionFeedback();
  // Copie le contenu neuf (sans citation ni signature) ; en HTML, garde la mise en forme au collage.
  const copyMessage = () =>
    void copyFb.run(async () => {
      if (!htmlParts?.body) {
        await navigator.clipboard.writeText(body);
        return;
      }
      const plain = message.bodyText
        ? parseEmailBody(message.bodyText).body
        : (new DOMParser().parseFromString(htmlParts.body, "text/html").body.textContent ?? "");
      if (typeof ClipboardItem === "undefined") {
        await navigator.clipboard.writeText(plain);
        return;
      }
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([htmlParts.body], { type: "text/html" }),
          "text/plain": new Blob([plain], { type: "text/plain" }),
        }),
      ]);
    });
  const canCopy = Boolean(htmlParts?.body || body);
  const templated = htmlParts?.templated ?? false;
  return (
    <div className="flex">
      <div
        className="w-full min-w-0 overflow-hidden rounded-lg border px-3 py-2"
        style={{
          backgroundColor: templated ? "transparent" : tint ? tint.bg : "var(--accent-subtle)",
          borderColor: templated ? "var(--border-subtle)" : tint ? tint.border : "var(--border-subtle)",
          // Un mail mis en page garde son fond : la couleur de la personne passe par la tranche.
          ...(templated && tint && { borderLeft: `3px solid ${tint.ink}` }),
        }}
      >
        <div className="mb-1 flex items-baseline justify-between gap-3">
          <Button
            variant="ghost"
            aria-label={`Replier le message de ${mine ? "moi" : message.from.name || message.from.email}`}
            isDisabled={!onCollapse}
            onPress={onCollapse}
            className="-my-1 -ml-1 h-auto min-h-6 min-w-0 flex-1 justify-start gap-1.5 bg-transparent px-1 py-0.5 text-xs font-medium disabled:opacity-100"
            style={{ color: "var(--text-primary)" }}
          >
            {internal && (
              <span
                title="Collègue interne"
                aria-label="Collègue interne"
                className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: "var(--success)" }}
              />
            )}
            <span className="truncate" style={tint ? { color: tint.ink } : undefined}>
              {mine ? "Moi" : message.from.name || message.from.email}
            </span>
          </Button>
          <span className="flex shrink-0 items-center gap-1 font-mono text-[11px] tabular-nums" style={{ color: "var(--text-muted)" }}>
            {date}
            {selected && onHighlight && (
              <Tooltip content="Surligner la sélection, pour toi seul">
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label="Surligner la sélection"
                  className="sn-hit -my-1 h-6 min-h-6 gap-1 px-1.5 font-sans text-[11px]"
                  style={{ color: "var(--text-primary)" }}
                  onPress={() => {
                    onHighlight(selected);
                    setSelected("");
                  }}
                >
                  <HighlighterCircle size={13} aria-hidden />
                  Surligner
                </Button>
              </Tooltip>
            )}
            {canCopy && (
              <Tooltip content={copyFb.state === "success" ? "Copié" : (copyFb.error ?? "Copier le message")}>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Copier le message"
                  className="sn-hit -my-1 -mr-1.5 h-6 min-h-6 w-6 min-w-6"
                  onPress={copyMessage}
                >
                  <FeedbackIcon state={copyFb.state} error={copyFb.error} size={13} idle={<Copy size={13} />} />
                </Button>
              </Tooltip>
            )}
          </span>
        </div>

        {htmlParts ? (
          // La citation (historique) est séparée et repliée pour éviter les « blocs rémanents ».
          <>
            {htmlParts.blockedImages > 0 && (
              <div className="mb-1.5 flex items-center gap-1 text-xs" style={{ color: "var(--text-muted)" }}>
                <ImageIcon size={14} aria-hidden className="shrink-0" />
                <span className="min-w-0 truncate">Images masquées</span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 min-h-7 shrink-0 px-2 text-xs"
                  onPress={() => setShowImagesOnce(true)}
                >
                  Afficher
                </Button>
                {senderEmail && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 min-h-7 shrink-0 px-2 text-xs"
                    onPress={() => trustImageSender(senderEmail)}
                  >
                    Toujours
                  </Button>
                )}
              </div>
            )}
            {htmlParts.body && (
              <MailHtmlFrame
                html={htmlParts.body}
                styles={htmlParts.styles}
                templated={templated}
                marks={marks}
                onSelectText={onHighlight ? onSelectText : undefined}
                className={templated ? "-mx-3" : undefined}
                style={{ color: "var(--text-secondary)", ...(templated && { width: "calc(100% + 1.5rem)", maxWidth: "none" }) }}
              />
            )}
            {htmlParts.signature && (
              <CollapsibleHtml
                openLabel="··· Afficher la signature"
                closeLabel="Masquer la signature"
                html={htmlParts.signature}
                styles={htmlParts.styles}
              />
            )}
            {htmlParts.quoted && (
              <CollapsibleHtml
                openLabel="··· Afficher la citation"
                closeLabel="Masquer la citation"
                html={htmlParts.quoted}
                styles={htmlParts.styles}
              />
            )}
          </>
        ) : (
          <>
            {body && (
              <p ref={plainRef} className="whitespace-pre-wrap break-words text-sm leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                {body}
              </p>
            )}
            {!body && !quoted && !signature && (
              <p className="text-sm italic" style={{ color: "var(--text-muted)" }}>
                (message vide)
              </p>
            )}

            {signature && (
              <CollapsibleBlock openLabel="··· Afficher la signature" closeLabel="Masquer la signature" text={signature} />
            )}
            {quoted && (
              <CollapsibleBlock openLabel="··· Afficher la citation" closeLabel="Masquer la citation" text={quoted} />
            )}
          </>
        )}

        {files.length > 0 && clientId && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {files.map((att) => (
              <AttachmentChip key={att.attachmentId} attachment={att} clientId={clientId} />
            ))}
          </div>
        )}
        {inlineImages.length > 0 && clientId && (
          <Collapsible
            openLabel={`··· Afficher les images intégrées (${inlineImages.length})`}
            closeLabel="Masquer les images intégrées"
          >
            <div className="mt-1 flex flex-wrap gap-1.5">
              {inlineImages.map((att) => (
                <AttachmentChip key={att.attachmentId} attachment={att} clientId={clientId} />
              ))}
            </div>
          </Collapsible>
        )}

        {forwardNotes && forwardNotes.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1">
            {forwardNotes.map((note) => (
              <Badge key={note.title} size="sm" variant="default" title={note.title} className="max-w-full gap-1">
                <ArrowBendUpRight size={11} aria-hidden className="shrink-0" />
                <span className="truncate">{note.label}</span>
              </Badge>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Puce de pièce jointe : ouvre l'aperçu (qui porte Télécharger et Ranger dans le coffre). */
function AttachmentChip({
  attachment,
  clientId,
}: {
  attachment: EmailAttachment;
  clientId: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        onPress={() => setOpen(true)}
        aria-label={`Ouvrir ${attachment.filename}${attachment.size ? ` (${formatBytes(attachment.size)})` : ""}`}
        className="flex h-auto min-h-8 max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-xs"
        style={{
          border: "1px solid var(--border-subtle)",
          backgroundColor: "var(--surface-2, var(--surface-1))",
          color: "var(--text-secondary)",
        }}
      >
        <Paperclip size={13} className="shrink-0" style={{ color: "var(--text-muted)" }} />
        <span className="min-w-0 truncate">{attachment.filename}</span>
        {attachment.size > 0 && (
          <span className="shrink-0" style={{ color: "var(--text-muted)" }}>
            {formatBytes(attachment.size)}
          </span>
        )}
      </Button>
      {open && <AttachmentPreviewModal attachment={attachment} clientId={clientId} onClose={() => setOpen(false)} />}
    </>
  );
}

function Collapsible({
  openLabel,
  closeLabel,
  children,
}: {
  openLabel: string;
  closeLabel: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-1.5">
      <Button
        variant="ghost"
        size="sm"
        onPress={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="-my-1 h-8 min-h-8 bg-transparent px-0 text-xs font-normal hover:opacity-70"
        style={{ color: "var(--text-muted)" }}
      >
        {open ? closeLabel : openLabel}
      </Button>
      {open && children}
    </div>
  );
}

function CollapsibleBlock({ openLabel, closeLabel, text }: { openLabel: string; closeLabel: string; text: string }) {
  return (
    <Collapsible openLabel={openLabel} closeLabel={closeLabel}>
      <p
        className="mt-1 whitespace-pre-wrap break-words border-l pl-2 text-sm"
        style={{ color: "var(--text-muted)", borderColor: "var(--border-subtle)" }}
      >
        {text}
      </p>
    </Collapsible>
  );
}

/** `html` doit être DÉJÀ sanitizé (découpé après `sanitizeEmailHtml`). */
function CollapsibleHtml({
  openLabel,
  closeLabel,
  html,
  styles,
}: {
  openLabel: string;
  closeLabel: string;
  html: string;
  styles: string;
}) {
  return (
    <Collapsible openLabel={openLabel} closeLabel={closeLabel}>
      <div className="mt-1 border-l pl-2" style={{ borderColor: "var(--border-subtle)" }}>
        <MailHtmlFrame html={html} styles={styles} templated={false} style={{ color: "var(--text-muted)" }} />
      </div>
    </Collapsible>
  );
}
