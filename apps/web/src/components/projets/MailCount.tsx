import { EnvelopeSimple } from "@phosphor-icons/react";

/** Mails de Supernote liés au ticket ou à l'epic. */
export function MailCount({ n }: { n: number | undefined }) {
  if (!n) return null;
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5 text-[11.5px] tabular-nums" style={{ color: "var(--text-muted)" }} title={n > 1 ? `${n} mails liés` : "1 mail lié"}>
      <EnvelopeSimple size={13} aria-hidden style={{ width: 13, height: 13 }} />
      {n}
    </span>
  );
}
