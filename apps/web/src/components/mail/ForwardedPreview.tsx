"use client";

import { useMemo } from "react";
import { ArrowBendUpRight, PencilSimple } from "@phosphor-icons/react";
import { Button } from "@supernote/ui";
import { useSettings } from "@/components/settings/SettingsContext";
import { isInlineImage, type PendingAttachment } from "@/lib/mail-attachments";
import { replaceCids, type ForwardedOriginal } from "@/lib/mail-forward";
import { extractStyles, isTemplatedHtml, loadImageSenders, sanitizeEmailHtml } from "@/lib/mail-html";
import { MailHtmlFrame } from "./MailHtmlFrame";

/** Original d'un transfert, tel qu'il partira, dans la même iframe sandboxée que la lecture. */
export function ForwardedPreview({
  original,
  attachments,
  onEdit,
}: {
  original: ForwardedOriginal;
  attachments: PendingAttachment[];
  onEdit: () => void;
}) {
  const { settings } = useSettings();
  const allowRemoteImages =
    !(settings.gmail.blockRemoteImages ?? false) || loadImageSenders().has(original.from.trim().toLowerCase());
  const { html, styles, blockedImages } = useMemo(() => {
    const clean = sanitizeEmailHtml(original.styles + original.html, { allowRemoteImages });
    const parts = extractStyles(clean.html);
    const images = new Map(
      attachments
        .filter((a) => a.contentId && isInlineImage(a.mimeType))
        .map((a) => [a.contentId, `data:${a.mimeType};base64,${a.base64}`]),
    );
    return { ...parts, html: replaceCids(parts.html, (id, ref) => images.get(id) ?? ref), blockedImages: clean.blockedImages };
  }, [original, attachments, allowRemoteImages]);

  return (
    <section aria-label="Message transféré" className="border-t border-[var(--border-subtle)] py-3">
      <div className="mb-2 flex flex-wrap items-center gap-x-2 text-xs text-[var(--text-muted)]">
        <ArrowBendUpRight size={13} aria-hidden />
        <span className="min-w-0 flex-1">
          Part avec ton message
          {blockedImages > 0 && " · images distantes masquées ici, mais transmises"}
        </span>
        <Button size="sm" variant="ghost" className="h-8 min-h-8 gap-1.5 px-2 text-xs" onPress={onEdit}>
          <PencilSimple size={13} aria-hidden />
          Modifier en texte
        </Button>
      </div>
      <MailHtmlFrame
        html={html}
        styles={styles}
        templated={isTemplatedHtml(original.html)}
        style={{ color: "var(--text-secondary)" }}
      />
    </section>
  );
}
