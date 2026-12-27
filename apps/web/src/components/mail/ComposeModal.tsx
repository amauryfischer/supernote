"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { MAIL_SENT_EVENT } from "@/lib/mail-outgoing";
import {
  ModalBackdrop,
  ModalContainer,
  ModalDialog,
  ModalHeading,
  Button,
  Input,
  Textarea,
  Tooltip,
} from "@supernote/ui";
import {
  Gear,
  X,
  Paperclip,
  PaperPlaneTilt,
  Image as ImageIcon,
  FloppyDisk,
  UsersThree,
  FileArrowUp,
  WarningCircle,
} from "@phosphor-icons/react";
import { useActionFeedback, FeedbackIcon } from "@/lib/action-feedback";
import { useKeyboardOpen } from "@/hooks/useKeyboardOpen";
import { applyTemplate, type MailTemplate } from "@/lib/mail-templates";
import { dedupeEmails, parseRecipientInput } from "@/lib/mail-recipients";
import { useCreateDraft } from "@/components/notes/useCreateDraft";
import { useDeferredSend } from "./useDeferredSend";
import { useSettings } from "@/components/settings/SettingsContext";
import { ComposerToolbar } from "./ComposerToolbar";
import { ForwardedPreview } from "./ForwardedPreview";
import { FromSelect } from "./FromSelect";
import { SendLaterButton } from "./SendLaterButton";
import { useSnippetAutocomplete, SnippetPopup } from "./SnippetAutocomplete";
import { firstName } from "@/lib/mail-snippets";
import { markdownToHtml, hasMarkup } from "@/lib/mail-markdown";
import { presendWarnings } from "@/lib/mail-presend";
import { withSignature } from "@/lib/mail-signature";
import { forwardDocument, type ForwardedOriginal, type ForwardThread } from "@/lib/mail-forward";
import {
  loadAutoDraft,
  saveAutoDraft,
  clearAutoDraft,
  forwardDraftKey,
  recipientDraftKey,
  COMPOSE_DRAFT_KEY,
} from "@/lib/mail-draft-store";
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
import { formatBytes, listSentRecipients, rankRecipients, type EmailAddress } from "@/lib/gmail";
import { useContactsSource } from "@/components/contacts/useContactsSource";
import { useMailTemplates } from "./useMailTemplates";
import { TemplatePicker } from "./TemplatePicker";
import { TemplateManager } from "./TemplateManager";
import { OrgRecipientPicker } from "./OrgRecipientPicker";

const SUCCESS_BEFORE_CLOSE_MS = 600;

export interface ComposeRestore {
  from?: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  body: string;
  attachments: PendingAttachment[];
  thread?: ForwardThread;
  forwarded?: ForwardedOriginal;
  originalInBody?: boolean;
  /** Brouillon enregistré d'où venait le message : l'édition y reprend. */
  draftKey: string;
}

/**
 * Composeur plein écran. Deux issues : « Créer le brouillon » (ouvre le
 * brouillon dans Gmail) ou « Envoyer » (⚠️ IRRÉVERSIBLE : part immédiatement,
 * destinataire requis).
 */
export function ComposeModal({
  isOpen,
  onClose,
  initialTo = "",
  initialSubject = "",
  initialBody = "",
  thread,
  initialAttachments,
  missingAttachments,
  forwarded,
  correspondents = [],
  restore,
  onSendCancelled,
}: {
  isOpen: boolean;
  onClose: () => void;
  initialTo?: string;
  initialSubject?: string;
  initialBody?: string;
  /** Transfert : part dans le fil d'origine, qui garde la trace du transfert. */
  thread?: ForwardThread | undefined;
  /** Transfert : fichiers du message d'origine, déjà chargés. */
  initialAttachments?: PendingAttachment[] | undefined;
  /** Transfert : fichiers d'origine qui n'ont pas pu être chargés, à dire avant l'envoi. */
  missingAttachments?: string[] | undefined;
  /** Transfert d'un mail HTML : l'original part entier sous le texte écrit. */
  forwarded?: ForwardedOriginal | undefined;
  /** Expéditeurs déjà vus (liste mail chargée), proposés en autocomplétion. */
  correspondents?: EmailAddress[];
  /** Message rendu à l'édition après « Annuler l'envoi », pièces jointes comprises. */
  restore?: ComposeRestore | undefined;
  onSendCancelled?: (restore: ComposeRestore) => void;
}) {
  const { settings } = useSettings();
  const signature = settings.gmail.signature ?? "";
  // Un message pré-rempli (transfert, fiche contact, désabonnement) a son propre brouillon : le « Nouveau message » en cours reste intact.
  const draftKey =
    restore?.draftKey ??
    (thread
      ? forwardDraftKey(thread)
      : initialTo || initialSubject || initialBody
        ? recipientDraftKey(parseRecipientInput(initialTo), initialSubject)
        : COMPOSE_DRAFT_KEY);
  const startBody = withSignature(initialBody, signature);
  const { createDraft } = useCreateDraft();
  const { scheduleSend, undoSeconds } = useDeferredSend();
  const { templates, upsert, remove } = useMailTemplates();

  const fromChoices = dedupeEmails([settings.gmail.connectedEmail, ...settings.gmail.aliases]);
  const [wantedFrom, setFrom] = useState("");
  // Alias retiré des réglages depuis : retour au compte connecté, comme affiché.
  const from = fromChoices.includes(wantedFrom) ? wantedFrom : "";
  const [recipients, setRecipients] = useState<string[]>(() => parseRecipientInput(initialTo));
  const [toInput, setToInput] = useState("");
  const [ccList, setCcList] = useState<string[]>([]);
  const [ccInput, setCcInput] = useState("");
  const [bccList, setBccList] = useState<string[]>([]);
  const [bccInput, setBccInput] = useState("");
  const [ccOpen, setCcOpen] = useState(false);
  // Sans fenêtre d'annulation, le premier appui sur Envoyer arme, le second part.
  const [confirmArmed, setConfirmArmed] = useState(false);
  const [presendArmed, setPresendArmed] = useState(false);
  const presendNotice = useRef<string | null>(null);
  const [subject, setSubject] = useState(initialSubject);
  const [body, setBody] = useState(initialBody);
  const draftFb = useActionFeedback();
  const sendFb = useActionFeedback();
  // « success » bloque aussi : la coche reste visible avant la fermeture, sans double envoi.
  const busy = draftFb.state === "pending" || draftFb.state === "success" || sendFb.state === "pending" || sendFb.state === "success";
  const [notice, setNotice] = useState<{ tone: "danger" | "warning"; text: string } | null>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const [managerOpen, setManagerOpen] = useState(false);
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  // Original recopié dans le corps pour être retouché : il ne part plus en HTML.
  const [originalInBody, setOriginalInBody] = useState(false);
  const original = originalInBody ? undefined : forwarded;
  const missingText = missingAttachments?.length
    ? `Pièces du message d'origine non reprises : ${missingAttachments.join(", ")}. Le transfert partirait sans elles.`
    : null;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const [restored, setRestored] = useState(false);
  const [orgOpen, setOrgOpen] = useState(false);
  const toFieldId = useId();
  const subjectFieldId = useId();
  const ccFieldId = useId();
  const bccFieldId = useId();
  // Clavier ouvert, la zone de geste iOS est sous le clavier : sa marge serait perdue.
  const keyboardOpen = useKeyboardOpen();

  // Ouverture : on restaure le brouillon auto-sauvegardé de ce message s'il y en
  // a un. Sinon champs neufs, avec la signature déjà en place.
  useEffect(() => {
    if (!isOpen) return;
    const draft = restore ? null : loadAutoDraft(draftKey);
    setFrom((restore ?? draft)?.from ?? "");
    setOriginalInBody((restore ?? draft)?.originalInBody ?? false);
    if (restore) {
      setRecipients(restore.to);
      setCcList(restore.cc);
      setBccList(restore.bcc);
      setCcOpen(restore.cc.length + restore.bcc.length > 0);
      setSubject(restore.subject);
      setBody(restore.body);
      setAttachments(restore.attachments);
      setRestored(false);
    } else if (draft) {
      setRecipients(draft.to ?? []);
      setCcList(draft.cc ?? []);
      setBccList(draft.bcc ?? []);
      setCcOpen(Boolean(draft.cc?.length || draft.bcc?.length));
      setSubject(draft.subject ?? "");
      setBody(draft.body);
      setAttachments(initialAttachments ?? []);
      setRestored(true);
    } else {
      setRecipients(parseRecipientInput(initialTo));
      setCcList([]);
      setBccList([]);
      setCcOpen(false);
      setSubject(initialSubject);
      setBody(startBody);
      setAttachments(initialAttachments ?? []);
      setRestored(false);
    }
    setToInput("");
    setCcInput("");
    setBccInput("");
    setOrgOpen(false);
    const tooBig = !restore && initialAttachments && exceedsAttachmentLimit(initialAttachments);
    const warning = missingText ?? (tooBig ? overLimitText(initialAttachments) : null);
    setNotice(warning ? { tone: "warning", text: warning } : null);
  }, [isOpen, restore, initialTo, initialSubject, initialBody, initialAttachments, signature, draftKey]);

  // Sauvegarde automatique pendant la frappe : fermer la fenêtre ou recharger
  // l'onglet ne perd plus le message en cours. Débattue pour ne pas écrire à
  // chaque caractère.
  useEffect(() => {
    // Pendant l'envoi, une sauvegarde en attente recréerait le brouillon qu'on vient de purger.
    if (!isOpen || busy) return undefined;
    const untouched =
      !from &&
      subject === initialSubject &&
      body === startBody &&
      recipients.join() === parseRecipientInput(initialTo).join() &&
      ccList.length + bccList.length === 0;
    const id = setTimeout(() => {
      if (untouched) {
        clearAutoDraft(draftKey);
        return;
      }
      saveAutoDraft({
        key: draftKey,
        subject,
        body,
        to: recipients,
        cc: ccList,
        bcc: bccList,
        from,
        ...(originalInBody ? { originalInBody } : {}),
      });
    }, 500);
    return () => clearTimeout(id);
  }, [isOpen, busy, subject, body, recipients, ccList, bccList, from, originalInBody, draftKey, initialTo, initialSubject, startBody]);

  useEffect(() => {
    setConfirmArmed(false);
    setPresendArmed(false);
    setNotice((n) => (n && n.text === presendNotice.current ? null : n));
  }, [isOpen, recipients, toInput, ccList, ccInput, bccList, bccInput, subject, body, attachments]);

  // Sous un long transfert, l'avertissement s'ouvrait hors écran et le 2e appui confirmait un texte jamais lu.
  useEffect(() => {
    if (notice || confirmArmed) noticeRef.current?.scrollIntoView({ block: "center" });
  }, [notice, confirmArmed]);

  // Inclut une adresse tapée mais non encore validée (pas de perte silencieuse).
  const pendingRecipients = () => ({
    to: dedupeEmails([...recipients, ...parseRecipientInput(toInput)]),
    cc: dedupeEmails([...ccList, ...parseRecipientInput(ccInput)]),
    bcc: dedupeEmails([...bccList, ...parseRecipientInput(bccInput)]),
  });

  /**
   * Corps prêt à partir, signature ajoutée si elle manque. Part HTML seulement
   * s'il y a de la mise en forme, une image inline ou un original transféré : un
   * message simple part en texte.
   */
  const finalContent = (): { body: string; html?: string } => {
    const typed = withSignature(body, signature);
    if (original) return { body: `${typed}\n\n${original.text}`, html: forwardDocument(markdownToHtml(typed), original) };
    return hasMarkup(typed) || attachments.some(shownInBody) ? { body: typed, html: markdownToHtml(typed) } : { body: typed };
  };

  // Une image inline que le corps ne montre plus serait invisible chez le destinataire : elle part en pièce jointe.
  const shownInBody = (a: PendingAttachment) => Boolean(a.contentId && (original || body.includes(`cid:${a.contentId}`)));
  const outgoingFiles = () => toOutgoing(attachments.map((a) => (shownInBody(a) ? a : { ...a, contentId: undefined })));

  const editOriginal = () => {
    if (!original) return;
    setBody((prev) => (prev.trim() ? `${prev}\n\n${original.text}` : original.text));
    setOriginalInBody(true);
  };

  /**
   * Insère une image DANS le corps : pièce jointe `inline` (Content-ID) +
   * référence Markdown `![nom](cid:…)` à la position du curseur. Le message
   * part alors en multipart/related et l'image s'affiche dans le mail.
   */
  const insertInlineImages = useCallback(async (files: File[]) => {
    const images = files.filter((f) => isInlineImage(f.type));
    if (images.length === 0) return false;
    const added = await Promise.all(images.map((f) => imageToInlineAttachment(f)));
    setAttachments((prev) => [...prev, ...added]);
    setBody((prev) => {
      const refs = added.map((a) => `![${a.filename}](cid:${a.contentId})`).join("\n");
      return prev.trim() ? `${prev}\n\n${refs}\n` : `${refs}\n`;
    });
    return true;
  }, []);

  const onPickFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    try {
      const added = await filesToAttachments(Array.from(fileList));
      setAttachments((prev) => {
        const next = [...prev, ...added];
        if (exceedsAttachmentLimit(next)) {
          setNotice({
            tone: "warning",
            text: overLimitText(next),
          });
        }
        return next;
      });
    } catch (err) {
      setNotice({ tone: "danger", text: `Lecture du fichier échouée : ${errorText(err)}` });
    }
  };
  const removeAttachment = (index: number) => {
    setAttachments((prev) => prev.filter((_, i) => i !== index));
  };

  const allSuggestions = useRecipientSuggestions(correspondents);
  const addRecipients = (emails: string[]) => {
    setRecipients((prev) => dedupeEmails([...prev, ...emails]));
  };

  const insert = (t: MailTemplate) => {
    const next = applyTemplate({ subject, body }, t);
    setSubject(next.subject);
    setBody(next.body);
  };

  // Modèles à la frappe (`;raccourci`). Les variables sont alimentées par le
  // premier destinataire et l'objet déjà saisis.
  const snippetContext = useMemo(() => {
    const first = recipients[0] ?? "";
    return {
      prenom: firstName(undefined, first),
      nom: first,
      email: first,
      objet: subject,
      moi: signature.split("\n")[0]?.trim() ?? "",
    };
  }, [recipients, subject, signature]);

  const snippets = useSnippetAutocomplete({
    templates,
    value: body,
    onChange: setBody,
    textareaRef: bodyRef,
    context: snippetContext,
  });

  const submitDraft = async () => {
    if (!subject.trim() && !body.trim()) {
      setNotice({ tone: "danger", text: "Objet ou corps requis." });
      return;
    }
    const { to: allTo, cc, bcc } = pendingRecipients();
    setNotice(null);
    const url = await draftFb.run(
      async () => {
        const res = await createDraft({
          ...(from ? { from } : {}),
          to: allTo.length ? allTo : undefined,
          ...(cc.length ? { cc } : {}),
          ...(bcc.length ? { bcc } : {}),
          subject,
          ...finalContent(),
          ...thread,
          attachments: attachments.length ? outgoingFiles() : undefined,
        });
        return res.url;
      },
      (message) => setNotice({ tone: "danger", text: `Échec du brouillon : ${message}` }),
    );
    if (!url) return;
    clearAutoDraft(draftKey);
    window.open(url, "_blank", "noopener,noreferrer");
    await new Promise((resolve) => setTimeout(resolve, SUCCESS_BEFORE_CLOSE_MS));
    onClose();
  };

  // ⚠️ Envoi IRRÉVERSIBLE : le mail part immédiatement. Destinataire requis
  // (contrairement au brouillon, optionnel).
  const submitSend = async (sendAt?: number) => {
    const { to: allTo, cc, bcc } = pendingRecipients();
    if (allTo.length === 0) {
      setNotice({ tone: "danger", text: "Ajoute au moins un destinataire pour envoyer." });
      document.getElementById(toFieldId)?.focus();
      return;
    }
    if (!subject.trim() && !body.trim()) {
      setNotice({ tone: "danger", text: "Objet ou corps requis." });
      return;
    }
    if (!presendArmed) {
      const warnings = [...(missingText ? [missingText] : []), ...presendWarnings({
        text: body,
        attachmentCount: attachments.length,
        recipients: [...allTo, ...cc, ...bcc],
        people: allSuggestions,
        selfEmails: [settings.gmail.connectedEmail, ...settings.gmail.aliases],
      })];
      if (warnings.length > 0) {
        setPresendArmed(true);
        presendNotice.current = `${warnings.join(" ")} Appuie de nouveau sur Envoyer pour confirmer.`;
        setNotice({ tone: "warning", text: presendNotice.current });
        return;
      }
    }
    // Sans fenêtre d'annulation ni date d'envoi, rien ne rattrape un envoi : on confirme.
    if (undoSeconds <= 0 && sendAt === undefined && !confirmArmed) {
      setConfirmArmed(true);
      return;
    }
    setNotice(null);
    const result = await sendFb.run(
      () =>
        scheduleSend(
          {
            kind: thread ? "reply" : "message",
            ...thread,
            ...(from ? { from } : {}),
            to: allTo,
            ...(cc.length ? { cc } : {}),
            ...(bcc.length ? { bcc } : {}),
            subject,
            ...finalContent(),
            ...(attachments.length ? { attachments: outgoingFiles() } : {}),
          },
          {
            ...(sendAt !== undefined ? { sendAt } : {}),
            onCancel: () => {
              // Texte aussi sur disque : si /mail a été quitté, rouvrir ce message le retrouve.
              saveAutoDraft({ key: draftKey, subject, body, to: allTo, cc, bcc, from, ...(originalInBody ? { originalInBody } : {}) });
              onSendCancelled?.({ from, to: allTo, cc, bcc, subject, body, attachments, draftKey, ...(thread ? { thread } : {}), ...(forwarded ? { forwarded, originalInBody } : {}) });
            },
          },
        ),
      (message) => setNotice({ tone: "danger", text: `Échec de l'envoi : ${message}` }),
    );
    if (!result) return;
    clearAutoDraft(draftKey);
    await new Promise((resolve) => setTimeout(resolve, SUCCESS_BEFORE_CLOSE_MS));
    onClose();
  };

  const fieldRow =
    "flex gap-3 border-b border-[var(--border-subtle)] py-1 md:py-2 transition-colors focus-within:border-[var(--border-focus)]";
  const fieldLabel = "w-12 shrink-0 text-sm text-[var(--text-muted)]";
  const bareInput =
    "h-8 rounded-none border-0 bg-transparent px-0 py-0 shadow-none focus:border-0 focus:ring-0 focus-visible:outline-none! [&::-webkit-calendar-picker-indicator]:opacity-0!";

  return (
    <>
      {/* Pas de ModalRoot (DialogTrigger) pour une modale pilotée : cf. Modal.tsx de @supernote/ui. */}
      <ModalBackdrop
        isOpen={isOpen}
        onOpenChange={(o) => {
          if (!o) onClose();
        }}
        isDismissable={false}
        className="fixed inset-0 z-[var(--z-overlay)]"
      >
          {/* ⚠️ pas de h-dvh sous md : dvh ignore le clavier virtuel, la hauteur native HeroUI (--visual-viewport-height) le suit. */}
          <ModalContainer size="full" className="fixed inset-0 z-[var(--z-modal)] flex w-full p-0 md:h-dvh">
            <ModalDialog className="flex h-full w-full max-w-none flex-col rounded-none border-0 bg-[var(--surface-1)] p-0 text-[var(--text-primary)] shadow-none">
              <div
                className="contents"
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !e.nativeEvent.isComposing && !busy) {
                    e.preventDefault();
                    void submitSend();
                  }
                }}
              >
              <header className="box-content flex h-14 shrink-0 items-center gap-1.5 border-b border-[var(--border-subtle)] px-2 pt-[env(safe-area-inset-top)] md:px-4">
                <Tooltip content="Fermer (Échap)">
                  <Button variant="ghost" isIconOnly aria-label="Fermer" onPress={onClose}>
                    <X size={18} />
                  </Button>
                </Tooltip>
                <ModalHeading className="min-w-0 flex-1 truncate text-base font-semibold">
                  {thread ? "Transférer" : "Nouveau message"}
                </ModalHeading>
                <Tooltip content="Créer le brouillon dans Gmail">
                  <Button
                    variant="ghost"
                    isIconOnly
                    aria-label="Créer le brouillon dans Gmail"
                    isDisabled={busy}
                    onPress={() => void submitDraft()}
                  >
                    <FeedbackIcon state={draftFb.state} error={draftFb.error} size={18} idle={<FileArrowUp size={18} />} />
                  </Button>
                </Tooltip>
                <SendLaterButton
                  iconOnly
                  isDisabled={busy}
                  onPick={(sendAt) => void submitSend(sendAt)}
                />
                <Tooltip content="Envoyer (Ctrl / ⌘ + Entrée)">
                <Button
                  variant="primary"
                  className="ml-1 flex items-center gap-1.5"
                  isDisabled={busy || (recipients.length === 0 && !toInput.trim())}
                  onPress={() => void submitSend()}
                >
                  <FeedbackIcon state={sendFb.state} error={sendFb.error} idle={<PaperPlaneTilt size={15} />} />
                  {confirmArmed ? "Confirmer l'envoi" : "Envoyer"}
                  <kbd aria-hidden className="hidden rounded-[3px] px-1 font-mono text-[10px] leading-4 opacity-70 md:inline" style={{ boxShadow: "inset 0 0 0 1px currentColor" }}>
                    ⌘↵
                  </kbd>
                </Button>
                </Tooltip>
              </header>

              <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
                <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 md:px-8">
                  {restored && (
                    <div
                      className="mt-4 flex items-center gap-2 rounded-md py-1 pl-3 pr-1 text-xs"
                      style={{ background: "var(--accent-subtle)", color: "var(--accent)" }}
                    >
                      <FloppyDisk size={13} aria-hidden />
                      Brouillon restauré depuis ta dernière saisie.
                      <Button
                        size="sm"
                        variant="ghost"
                        className="ml-auto h-7 min-h-7 px-2 text-xs"
                        onPress={() => {
                          clearAutoDraft(draftKey);
                          setFrom("");
                          setRecipients(parseRecipientInput(initialTo));
                          setCcList([]);
                          setBccList([]);
                          setSubject(initialSubject);
                          setBody(startBody);
                          setOriginalInBody(false);
                          setRestored(false);
                        }}
                      >
                        Repartir de zéro
                      </Button>
                    </div>
                  )}

                  <div ref={noticeRef}>
                  {notice && (
                    <div
                      role="alert"
                      className="mt-4 flex items-center gap-2 rounded-md py-1 pl-3 pr-1 text-xs"
                      style={{
                        background: `var(--color-${notice.tone}-50)`,
                        color: `var(--color-${notice.tone}-700)`,
                      }}
                    >
                      <WarningCircle size={13} weight="bold" aria-hidden />
                      <span className="min-w-0 flex-1">{notice.text}</span>
                      <Button
                        size="sm"
                        variant="ghost"
                        isIconOnly
                        aria-label="Masquer le message"
                        className="sn-hit h-6 min-h-6 w-6 min-w-6"
                        onPress={() => setNotice(null)}
                      >
                        <X size={11} />
                      </Button>
                    </div>
                  )}

                  {confirmArmed && (
                    <div
                      role="alert"
                      className="mt-4 flex items-center gap-2 rounded-md px-3 py-1.5 text-xs"
                      style={{ background: "var(--color-warning-50)", color: "var(--color-warning-700)" }}
                    >
                      <WarningCircle size={13} weight="bold" aria-hidden />
                      Envoi immédiat, sans annulation possible : appuie de nouveau sur Envoyer.
                    </div>
                  )}
                  </div>

                  {fromChoices.length > 1 && (
                    <div className={`${fieldRow} items-center`}>
                      <span className={fieldLabel}>De</span>
                      <FromSelect choices={fromChoices} value={from} onChange={setFrom} />
                    </div>
                  )}

                  <div className={`${fieldRow} items-start`}>
                    <label htmlFor={toFieldId} className={`${fieldLabel} pt-1.5`}>
                      À
                    </label>
                    <RecipientField
                      id={toFieldId}
                      autoFocus
                      value={recipients}
                      onChange={setRecipients}
                      input={toInput}
                      onInputChange={setToInput}
                      suggestions={allSuggestions}
                      inputClassName={bareInput}
                      placeholder="Nom ou adresse, Entrée pour valider"
                    />
                    {!ccOpen && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="px-2 text-sm text-[var(--text-muted)]"
                        onPress={() => {
                          setCcOpen(true);
                          requestAnimationFrame(() => document.getElementById(ccFieldId)?.focus());
                        }}
                      >
                        Cc Cci
                      </Button>
                    )}
                    <Tooltip content="Envoyer à une organisation">
                      <Button
                        size="sm"
                        variant="ghost"
                        isIconOnly
                        aria-label="Envoyer à une organisation"
                        aria-pressed={orgOpen}
                        onPress={() => setOrgOpen((o) => !o)}
                      >
                        <UsersThree size={16} />
                      </Button>
                    </Tooltip>
                  </div>
                  {orgOpen && (
                    <div className="border-b border-[var(--border-subtle)] py-2 md:pl-[3.75rem]">
                      <OrgRecipientPicker onAdd={addRecipients} />
                    </div>
                  )}

                  {ccOpen &&
                    ([
                      [ccFieldId, "Cc", ccList, setCcList, ccInput, setCcInput],
                      [bccFieldId, "Cci", bccList, setBccList, bccInput, setBccInput],
                    ] as const).map(([id, label, list, setList, input, setInput]) => (
                      <div key={id} className={`${fieldRow} items-start`}>
                        <label htmlFor={id} className={`${fieldLabel} pt-1.5`}>
                          {label}
                        </label>
                        <RecipientField
                          id={id}
                          value={list}
                          onChange={setList}
                          input={input}
                          onInputChange={setInput}
                          suggestions={allSuggestions}
                          inputClassName={bareInput}
                        />
                      </div>
                    ))}

                  <div className={`${fieldRow} items-center`}>
                    <label htmlFor={subjectFieldId} className={fieldLabel}>
                      Objet
                    </label>
                    <div className="min-w-0 flex-1">
                      <Input
                        id={subjectFieldId}
                        value={subject}
                        className={`${bareInput} text-base font-medium`}
                        onChange={(e) => setSubject(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="relative flex min-h-40 flex-1 flex-col py-3 md:min-h-64 md:py-5 [&>div]:flex-1">
                    {snippets.open && (
                      <SnippetPopup matches={snippets.matches} index={snippets.index} onPick={snippets.accept} />
                    )}
                    <Textarea
                      ref={bodyRef}
                      aria-label="Message"
                      value={body}
                      className="flex-1 resize-none rounded-none border-0 bg-transparent p-0 text-[15px] leading-7 shadow-none focus:border-0 focus:ring-0"
                      onChange={(e) => setBody(e.target.value)}
                      onKeyDown={(e) => snippets.handleKeyDown(e)}
                      onKeyUp={snippets.refresh}
                      onClick={snippets.refresh}
                      onBlur={snippets.close}
                      placeholder="Votre message…  **gras**, _italique_, - liste"
                      onPaste={(e) => {
                        // Une capture d'écran collée va DANS le message, pas en pièce jointe.
                        const files = Array.from(e.clipboardData?.files ?? []);
                        if (files.length === 0) return;
                        void insertInlineImages(files).then((handled) => {
                          if (!handled) void onPickFiles(e.clipboardData?.files ?? null);
                        });
                        e.preventDefault();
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
                            setAttachments((prev) => [...prev, ...added]),
                          );
                        }
                      }}
                    />
                  </div>

                  {original && <ForwardedPreview original={original} attachments={attachments} onEdit={editOriginal} />}

                  {attachments.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 border-t border-[var(--border-subtle)] py-3">
                      {attachments.map((att, i) => (
                        <Pill
                          key={`${att.filename}-${i}`}
                          icon={<Paperclip size={12} aria-hidden />}
                          label={attachmentLabel(att)}
                          removeLabel={`Retirer ${att.filename}`}
                          onRemove={() => removeAttachment(i)}
                        />
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <footer
                className={`shrink-0 border-t border-[var(--border-subtle)] ${keyboardOpen ? "" : "pb-[env(safe-area-inset-bottom)]"}`}
              >
                <div className="mx-auto flex h-12 w-full max-w-3xl items-center gap-0.5 overflow-x-auto px-2 md:px-6">
                  <div className="shrink-0">
                    <ComposerToolbar
                      textareaRef={bodyRef}
                      value={body}
                      onChange={setBody}
                      trailing={
                        <Tooltip content="Insérer une image">
                          <Button
                            size="sm"
                            variant="ghost"
                            isIconOnly
                            aria-label="Insérer une image dans le message"
                            className="h-8 min-h-8 w-8 min-w-8"
                            onPress={() => imageInputRef.current?.click()}
                          >
                            <ImageIcon size={15} aria-hidden />
                          </Button>
                        </Tooltip>
                      }
                    />
                  </div>
                  <span aria-hidden className="mx-1.5 h-5 w-px shrink-0 bg-[var(--border-subtle)]" />
                  <Tooltip content="Joindre un fichier">
                    <Button
                      size="sm"
                      variant="ghost"
                      isIconOnly
                      aria-label="Joindre un fichier"
                      className="h-8 min-h-8 w-8 min-w-8 shrink-0"
                      onPress={() => fileInputRef.current?.click()}
                    >
                      <Paperclip size={15} aria-hidden />
                    </Button>
                  </Tooltip>
                  <div className="shrink-0">
                    <TemplatePicker templates={templates} onInsert={insert} />
                  </div>
                  <Tooltip content="Gérer les modèles">
                    <Button
                      size="sm"
                      variant="ghost"
                      isIconOnly
                      aria-label="Gérer les modèles"
                      className="h-8 min-h-8 w-8 min-w-8 shrink-0"
                      onPress={() => setManagerOpen(true)}
                    >
                      <Gear size={15} aria-hidden />
                    </Button>
                  </Tooltip>
                  {attachments.length > 0 && (
                    <span className="ml-auto shrink-0 pl-3 text-xs tabular-nums text-[var(--text-muted)]">
                      {attachments.length} PJ · {formatBytes(totalAttachmentsSize(attachments))}
                    </span>
                  )}
                </div>
              </footer>

              {/* inputs file natifs pilotés par ref.click() : pas d'équivalent HeroUI. */}
              <input
                ref={imageInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  void insertInlineImages(Array.from(e.target.files ?? []));
                  e.target.value = "";
                }}
              />
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  void onPickFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              </div>
            </ModalDialog>
          </ModalContainer>
        </ModalBackdrop>

      <TemplateManager
        isOpen={managerOpen}
        onClose={() => setManagerOpen(false)}
        templates={templates}
        onUpsert={upsert}
        onRemove={remove}
      />
    </>
  );
}

/** Destinataires en pastilles + saisie avec autocomplétion (À, Cc, Cci). */
export function RecipientField({
  id,
  value,
  onChange,
  input,
  onInputChange,
  suggestions,
  inputClassName,
  placeholder,
  dropUp,
  autoFocus,
}: {
  id: string;
  value: string[];
  onChange: (next: string[]) => void;
  input: string;
  onInputChange: (next: string) => void;
  suggestions: EmailAddress[];
  inputClassName: string;
  placeholder?: string;
  /** Liste au-dessus du champ : le composeur de réponse est collé en bas du panneau. */
  dropUp?: boolean;
  autoFocus?: boolean;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const matches = useMemo(
    () => (open ? matchRecipients(suggestions, input, value) : []),
    [open, suggestions, input, value],
  );
  const add = (emails: string[]) => onChange(dedupeEmails([...value, ...emails]));
  const pick = (email: string) => {
    add([email]);
    onInputChange("");
    setActive(0);
  };
  /** Valide la saisie manuelle courante (Entrée, virgule, sortie du champ). */
  const commit = () => {
    const parsed = parseRecipientInput(input);
    if (parsed.length) add(parsed);
    onInputChange("");
  };

  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
      {value.map((r) => (
        <Pill key={r} label={r} removeLabel={`Retirer ${r}`} onRemove={() => onChange(value.filter((x) => x !== r))} />
      ))}
      <div className="relative min-w-24 flex-1">
        <Input
          id={id}
          type="email"
          autoFocus={autoFocus}
          value={input}
          role="combobox"
          aria-expanded={matches.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={matches.length ? `${listId}-${active}` : undefined}
          autoComplete="off"
          className={inputClassName}
          onChange={(e) => {
            onInputChange(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.metaKey || e.ctrlKey) return;
            const picked = matches[active];
            if (matches.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
              e.preventDefault();
              const step = e.key === "ArrowDown" ? 1 : -1;
              setActive((i) => (i + step + matches.length) % matches.length);
            } else if (picked && (e.key === "Enter" || e.key === "Tab")) {
              e.preventDefault();
              pick(picked.email);
            } else if (matches.length && e.key === "Escape") {
              // Ferme la liste sans fermer le composeur.
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
            } else if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              commit();
            } else if (e.key === "Backspace" && !input && value.length) {
              onChange(value.slice(0, -1));
            }
          }}
          onBlur={() => {
            setOpen(false);
            commit();
          }}
          placeholder={value.length ? "" : placeholder}
        />
        {matches.length > 0 && (
          <div
            id={listId}
            role="listbox"
            aria-label="Suggestions de destinataires"
            className={`absolute left-0 z-20 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--surface-1)] py-1 shadow-lg ${dropUp ? "bottom-full mb-1" : "top-full mt-1"}`}
          >
            {matches.map((m, i) => (
              <div
                key={m.email}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                // mousedown : garder le focus dans le champ, sinon le blur valide la saisie partielle.
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(m.email);
                }}
                onMouseEnter={() => setActive(i)}
                className={`flex min-h-10 cursor-pointer flex-col justify-center px-3 py-1 ${i === active ? "bg-[var(--surface-2)]" : ""}`}
              >
                <span className="truncate text-sm text-[var(--text-primary)]">{m.name || m.email}</span>
                {m.name && <span className="truncate text-xs text-[var(--text-muted)]">{m.email}</span>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function overLimitText(attachments: PendingAttachment[]): string {
  return `Pièces jointes : ${formatBytes(totalAttachmentsSize(attachments))} au total, au-delà de ${formatBytes(MAX_ATTACHMENTS_BYTES)} l'envoi Gmail risque d'échouer.`;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function Pill({
  label,
  removeLabel,
  onRemove,
  icon,
}: {
  label: string;
  removeLabel: string;
  onRemove: () => void;
  icon?: React.ReactNode;
}) {
  return (
    <span className="inline-flex h-7 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-2)] pl-2.5 pr-0.5 text-xs text-[var(--text-primary)]">
      {icon}
      <span className="max-w-[220px] truncate">{label}</span>
      <Button
        size="sm"
        variant="ghost"
        isIconOnly
        onPress={onRemove}
        aria-label={removeLabel}
        className="sn-hit h-6 min-h-6 w-6 min-w-6 shrink-0 rounded-full p-0"
      >
        <X size={11} />
      </Button>
    </span>
  );
}

// Une seule tentative par session, même en échec : rejouer sur un refus de quota l'entretiendrait.
let sentRecipientsCache: Promise<EmailAddress[]> | null = null;

// Gardé par id de message : une relecture ne lit que les envois inconnus, à 20 unités de quota pièce.
const SENT_RECIPIENTS_KEY = "supernote.mail.sentRecipients";
const SENT_RECIPIENTS_TTL_MS = 24 * 3_600_000;

interface SentRecipientsCache {
  account: string;
  at: number;
  byMessage: Record<string, EmailAddress[]>;
}

function readSentRecipients(account: string): SentRecipientsCache | null {
  try {
    const c = JSON.parse(localStorage.getItem(SENT_RECIPIENTS_KEY) ?? "null") as Partial<SentRecipientsCache> | null;
    return c?.account === account && c.byMessage ? { account, at: c.at ?? 0, byMessage: c.byMessage } : null;
  } catch {
    return null;
  }
}

function writeSentRecipients(cache: SentRecipientsCache): void {
  try {
    localStorage.setItem(SENT_RECIPIENTS_KEY, JSON.stringify(cache));
  } catch {
    /* pas de cache : relu à la prochaine ouverture */
  }
}

async function loadSentRecipients(clientId: string, account: string): Promise<EmailAddress[]> {
  const cached = readSentRecipients(account);
  if (cached && Date.now() - cached.at < SENT_RECIPIENTS_TTL_MS) return rankRecipients(cached.byMessage);
  const byMessage = await listSentRecipients(clientId, 50, cached?.byMessage ?? {});
  // Une liste vide est un échec (quota, hors ligne) : la figer 24 h priverait d'autocomplétion.
  if (Object.keys(byMessage).length > 0) writeSentRecipients({ account, at: Date.now(), byMessage });
  return rankRecipients(byMessage);
}

// Un envoi peut révéler un nouveau destinataire : la prochaine ouverture relit les envois récents.
if (typeof window !== "undefined") {
  window.addEventListener(MAIL_SENT_EVENT, () => {
    try {
      const c = JSON.parse(localStorage.getItem(SENT_RECIPIENTS_KEY) ?? "null") as SentRecipientsCache | null;
      if (c) writeSentRecipients({ ...c, at: 0 });
    } catch {
      /* rien à périmer */
    }
  });
}

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Destinataires habituels (envoyés, par fréquence) + contacts du coffre + expéditeurs connus + mes adresses. */
export function useRecipientSuggestions(correspondents: EmailAddress[]): EmailAddress[] {
  const { settings } = useSettings();
  const { contacts } = useContactsSource();
  const clientId = settings.googleDrive.clientId.trim();
  // Le relevé d'avant sert tout de suite : la relecture, en priorité basse, peut attendre une minute.
  const [sent, setSent] = useState<EmailAddress[]>(() =>
    rankRecipients(readSentRecipients(settings.gmail.connectedEmail)?.byMessage ?? {}),
  );
  useEffect(() => {
    if (!clientId) return undefined;
    let alive = true;
    sentRecipientsCache ??= loadSentRecipients(clientId, settings.gmail.connectedEmail).catch(() => []);
    void sentRecipientsCache.then((list) => {
      if (alive && list.length > 0) setSent(list);
    });
    return () => {
      alive = false;
    };
  }, [clientId]);

  return useMemo(() => {
    const byEmail = new Map<string, EmailAddress>();
    const add = (email: string, name: string) => {
      const key = email.trim().toLowerCase();
      if (key.includes("@") && !byEmail.has(key)) byEmail.set(key, { email: key, name: name.toLowerCase() === key ? "" : name });
    };
    for (const c of sent) add(c.email, c.name);
    for (const c of contacts) for (const e of c.emails) add(e.value, c.name);
    for (const c of correspondents) add(c.email, c.name);
    for (const a of [settings.gmail.connectedEmail, ...settings.gmail.aliases]) if (a) add(a, "Moi");
    return [...byEmail.values()];
  }, [sent, contacts, correspondents, settings.gmail.connectedEmail, settings.gmail.aliases]);
}

const MAX_SUGGESTIONS = 6;

function matchRecipients(all: EmailAddress[], query: string, exclude: string[]): EmailAddress[] {
  const q = fold(query.trim());
  if (!q) return [];
  const taken = new Set(exclude.map((e) => e.toLowerCase()));
  const hits = all.filter((a) => !taken.has(a.email) && (a.email.includes(q) || fold(a.name).includes(q)));
  // Début d'adresse ou de mot du nom d'abord : « amau » doit sortir amaury@ avant lamaurice@.
  const starts = (a: EmailAddress) => a.email.startsWith(q) || fold(a.name).split(/\s+/).some((w) => w.startsWith(q));
  return [...hits.filter(starts), ...hits.filter((a) => !starts(a))].slice(0, MAX_SUGGESTIONS);
}
