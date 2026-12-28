"use client";

import type { ReactNode } from "react";
import { PencilSimple } from "@phosphor-icons/react";
import { Button, Kbd, Tooltip } from "@supernote/ui";

export const ICON = { width: 16, height: 16, color: "var(--text-secondary)", flexShrink: 0 };

export function Section({ title, aside, children }: { title: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-t px-3.5 pb-3 pt-2.5 first:border-t-0" style={{ borderColor: "var(--border-subtle)" }}>
      <h3 className="flex min-h-7 items-center gap-2 text-[12.5px] font-semibold" style={{ color: "var(--text-secondary)" }}>
        {title}
        <span className="ml-auto flex items-center font-normal">{aside}</span>
      </h3>
      {children}
    </section>
  );
}

export function IconTool({ label, shortcut, icon, onPress, placement, isOn = false, className = "" }: {
  label: string;
  shortcut?: string;
  icon: ReactNode;
  onPress: () => void;
  placement?: "left";
  isOn?: boolean;
  className?: string;
}) {
  return (
    <Tooltip content={shortcut ? `${label} (${shortcut})` : label} {...(placement ? { placement } : {})}>
      <Button
        variant="ghost"
        size="icon"
        aria-label={label}
        onPress={onPress}
        className={`h-8 min-h-8 w-8 min-w-8 shrink-0 max-md:h-11 max-md:min-h-11 max-md:w-11 ${className}`}
        style={{ color: isOn ? "var(--text-primary)" : "var(--text-secondary)", background: isOn ? "var(--surface-2)" : undefined }}
      >
        {icon}
      </Button>
    </Tooltip>
  );
}

/** Crayon à côté d'un rendez-vous : y noter le sujet du mail sans quitter l'écran. */
export const TopicTool = ({ onPress }: { onPress: (() => void) | null }) =>
  onPress && <IconTool label="Y noter ce mail, ou modifier la réunion" icon={<PencilSimple size={14} aria-hidden />} onPress={onPress} className="-mr-2 -mt-1.5" />;

/** Bouton court d'une rangée de gestes ; le libellé entier est dans l'infobulle. */
export function QuickAction({ text, label, shortcut, icon, onPress }: { text: string; label: string; shortcut?: string; icon: ReactNode; onPress: () => void }) {
  return (
    <Tooltip content={shortcut ? `${label} (${shortcut})` : label}>
      <Button variant="ghost" size="sm" aria-label={`${text} : ${label}`} onPress={onPress}>
        {icon}
        {text}
      </Button>
    </Tooltip>
  );
}

/** Geste sur toute la largeur : icône, libellé, précision dessous. */
export function ActionRow({ icon, label, small, shortcut, onPress }: { icon: ReactNode; label: string; small?: ReactNode; shortcut?: string; onPress: () => void }) {
  return (
    <Button
      variant="ghost"
      onPress={onPress}
      className="-mx-2 h-auto min-h-9 w-[calc(100%+16px)] items-start justify-start gap-2 whitespace-normal rounded-md py-1.5 pl-[19px] pr-2 text-[13px] font-medium leading-[19px] max-md:min-h-11"
    >
      <span className="flex h-[19px] shrink-0 items-center [&>svg]:m-0">{icon}</span>
      <span className="min-w-0 flex-1 text-left" style={{ color: "var(--text-primary)" }}>
        {label}
        {small && <Small>{small}</Small>}
      </span>
      {shortcut && <Kbd className="h-[18px] min-h-0 min-w-[18px] justify-center px-1 py-0 max-md:hidden">{shortcut}</Kbd>}
    </Button>
  );
}

export function Small({ children, mono = false }: { children: ReactNode; mono?: boolean }) {
  return (
    <small className={`block font-normal leading-[17px] ${mono ? "font-mono text-[11.5px]" : "text-[12px]"}`} style={{ color: "var(--text-muted)" }}>
      {children}
    </small>
  );
}

export function Fine({ children, role }: { children: ReactNode; role?: "alert" | "status" }) {
  return (
    <p role={role} className="text-[12px] leading-4" style={{ color: role === "alert" ? "var(--color-danger)" : "var(--text-muted)" }}>
      {children}
    </p>
  );
}

/** Proposition à accepter d'un geste. */
export function Offer({ icon, children, small, action }: { icon: ReactNode; children: ReactNode; small: ReactNode; action: ReactNode }) {
  return (
    <div className="flex items-start gap-2 py-1.5 pl-[11px]">
      <span className="flex h-[19px] shrink-0 items-center">{icon}</span>
      <p className="min-w-0 flex-1">
        {children}
        <Small>{small}</Small>
      </p>
      {action}
    </div>
  );
}

export const DASHED = "h-8 min-h-8 shrink-0 border border-dashed px-2 text-[13px] font-medium max-md:h-10 max-md:min-h-10 max-md:px-3";
