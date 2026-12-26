"use client";

import { HandArrowDown } from "@phosphor-icons/react";
import { Button, Tooltip } from "@supernote/ui";
import { FeedbackIcon, useActionFeedback } from "@/lib/action-feedback";
import { closeCommitment } from "@/lib/mail-commitments";

/** « On me doit » tenu : l'engagement sort des rappels. */
export function ReceivedButton({ accountId, threadId, commitmentKey }: { accountId: string; threadId: string; commitmentKey: string }) {
  const fb = useActionFeedback();
  return (
    <Tooltip content={fb.error ?? "Reçu"}>
      <Button
        variant="ghost"
        size="icon"
        isIconOnly
        aria-label="Marquer comme reçu"
        className="min-h-8 min-w-8 shrink-0"
        onPress={() => void fb.run(() => closeCommitment(accountId, threadId, commitmentKey))}
      >
        <FeedbackIcon state={fb.state} error={fb.error} size={16} idle={<HandArrowDown size={16} aria-hidden />} />
      </Button>
    </Tooltip>
  );
}
