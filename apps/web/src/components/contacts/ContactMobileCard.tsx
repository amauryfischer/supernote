"use client";

import Link from "next/link";
import { Envelope, PencilSimple, Phone as PhoneIcon } from "@phosphor-icons/react";
import { Button } from "@supernote/ui";
import { useGmailConnected } from "@/hooks/useGmailConnected";
import type { Contact } from "./fixtures";
import { composeHref } from "./utils";

const ACTION_CLASS = "flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-md border px-2 text-sm font-medium";
const ACTION_STYLE = { borderColor: "var(--border)", color: "var(--text-primary)" };

/** Coordonnées et actions de la fiche sur téléphone, où la colonne d'édition est repliée. */
export function ContactMobileCard({ contact, onEdit }: { contact: Contact; onEdit: () => void }) {
  const gmailConnected = useGmailConnected();
  const coordinates = [
    ...contact.phones.map((p) => ({ ...p, href: `tel:${p.value}`, Icon: PhoneIcon })),
    ...contact.emails.map((e) => ({ ...e, href: composeHref(e.value, gmailConnected), Icon: Envelope })),
  ].filter((c) => c.value);
  const phone = contact.phones.find((p) => p.value);
  const email = contact.emails.find((e) => e.value);

  return (
    <div className="flex shrink-0 flex-col gap-1.5 border-b px-4 py-3" style={{ borderColor: "var(--border-subtle)" }}>
      <div className="flex gap-2">
        {phone && (
          <a href={`tel:${phone.value}`} className={ACTION_CLASS} style={ACTION_STYLE}>
            <PhoneIcon size={16} aria-hidden />
            Appeler
          </a>
        )}
        {email && (
          <Link href={composeHref(email.value, gmailConnected)} className={ACTION_CLASS} style={ACTION_STYLE}>
            <Envelope size={16} aria-hidden />
            Écrire
          </Link>
        )}
        <Button variant="outline" onPress={onEdit} className="h-10! flex-1! text-sm">
          <PencilSimple size={16} aria-hidden />
          Modifier
        </Button>
      </div>
      {coordinates.length > 0 && (
        <ul className="flex max-h-32 flex-col overflow-y-auto">
          {coordinates.map(({ href, value, label, Icon }, i) => (
            <li key={`${i}-${href}`}>
              <Link href={href} className="flex min-h-9 items-center gap-2 text-sm" style={{ color: "var(--text-primary)" }}>
                <Icon size={14} aria-hidden className="shrink-0" style={{ color: "var(--text-muted)" }} />
                <span className="min-w-0 flex-1 truncate">{value}</span>
                <span className="shrink-0 text-xs" style={{ color: "var(--text-muted)" }}>
                  {label}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
