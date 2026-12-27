"use client";

/**
 * SendLaterButton — « envoyer plus tard » : programme le départ d'un message.
 *
 * Réutilise la fenêtre d'échéances du report (mêmes repères temporels, même
 * date libre) avec ses propres propositions : l'utilisateur n'a pas deux
 * grammaires de dates à apprendre.
 *
 * Limite affichée dans la fenêtre : l'envoi part de cet appareil, app ouverte à
 * l'écran. Le serveur ne garde pas le contenu des messages, il ne peut pas
 * poster à notre place.
 */

import { useState } from "react";
import { Tooltip, Button } from "@supernote/ui";
import { Clock } from "@phosphor-icons/react";
import { SnoozeMenu } from "./SnoozeMenu";
import {
  laterToday,
  tonight,
  tomorrowMorning,
  nextMonday,
  type SnoozePreset,
} from "@/lib/mail-triage";

/** Échéances d'envoi différé (formulées côté « départ », pas côté « retour »). */
const SEND_LATER_PRESETS: readonly SnoozePreset[] = [
  { id: "later", label: "Dans 3 heures", computeUntil: laterToday },
  { id: "tonight", label: "Ce soir (18 h)", computeUntil: tonight },
  { id: "tomorrow", label: "Demain matin (8 h)", computeUntil: tomorrowMorning },
  { id: "monday", label: "Lundi matin (8 h)", computeUntil: nextMonday },
];

export const SEND_LATER_NOTE =
  "Part à l'heure dite si Supernote est ouvert à l'écran sur cet appareil, sinon à sa prochaine ouverture ici.";

export function SendLaterButton({
  onPick,
  isDisabled = false,
  /** Rendu compact (icône seule) pour la barre de réponse. */
  iconOnly = false,
}: {
  onPick: (sendAt: number) => void;
  isDisabled?: boolean;
  iconOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Tooltip content="Envoyer plus tard">
        <Button
          variant="ghost"
          size={iconOnly ? "icon" : "sm"}
          isDisabled={isDisabled}
          aria-label="Envoyer plus tard"
          onPress={() => setOpen(true)}
        >
          <Clock size={iconOnly ? 14 : 15} aria-hidden />
          {!iconOnly && "Plus tard"}
        </Button>
      </Tooltip>
      <SnoozeMenu
        isOpen={open}
        onClose={() => setOpen(false)}
        onPick={onPick}
        title="Envoyer plus tard"
        presets={SEND_LATER_PRESETS}
        confirmLabel="Programmer"
        note={<p className="text-xs" style={{ color: "var(--text-muted)" }}>{SEND_LATER_NOTE}</p>}
      />
    </>
  );
}
