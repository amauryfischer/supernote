"use client";

import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { EnvelopeSimple, Flag, Handshake, Key, NotePencil, Users, type Icon } from "@phosphor-icons/react";
import { Button, Skeleton, Textarea } from "@supernote/ui";
import { FeedbackIcon, useActionFeedback } from "@/lib/action-feedback";
import { NOTE_MAX, noteSlot, refreshExchanges, sendNote, type ClientRef, type Exchange } from "@/lib/numerisk/clients";
import { loadText, saveText } from "@/lib/numerisk/draft";
import { usePendingSend } from "@/lib/numerisk/once";
import { useNumerisk } from "@/lib/numerisk/session";
import { Fine, ICON, Section, Small } from "./parts";

const KINDS: Record<string, Icon> = { note: NotePencil, email: EnvelopeSimple, meeting: Users, phase: Flag, opportunity: Handshake, licence: Key };
const SHORT = 3;

function dayOf(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const text = d.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function Entry({ entry, whole }: { entry: Exchange; whole: boolean }) {
  const KindIcon = KINDS[entry.kind] ?? NotePencil;
  return (
    <li className="flex gap-2.5 py-1.5">
      <KindIcon aria-hidden className="mt-0.5" style={{ ...ICON, width: 15, height: 15 }} />
      <div className="min-w-0 flex-1">
        <Small>{[dayOf(entry.at), entry.author].filter(Boolean).join(" · ")}</Small>
        <p className={`whitespace-pre-line [overflow-wrap:anywhere] ${whole ? "" : "line-clamp-5"}`}>{entry.body}</p>
        {entry.snippet && (
          <p className={`whitespace-pre-line text-[12px] leading-[17px] [overflow-wrap:anywhere] ${whole ? "" : "line-clamp-2"}`} style={{ color: "var(--text-secondary)" }}>
            {entry.snippet}
          </p>
        )}
      </div>
    </li>
  );
}

function NoteField({ client }: { client: ClientRef }) {
  const queries = useQueryClient();
  const { status } = useNumerisk();
  const draft = noteSlot(client.id);
  const [text, setText] = useState(() => loadText(draft));
  const send = useActionFeedback();
  const since = useRef(Date.now());
  const [error, setError] = useState<string | null>(null);
  const [missed, setMissed] = useState<string[]>([]);
  const waiting = usePendingSend(draft);
  const change = (value: string) => {
    setText(value);
    setError(null);
    setMissed([]);
    saveText(draft, value);
  };
  const submit = () => {
    const body = text.trim();
    if (!body || send.isPending || status !== "connected") return;
    void send.run(async () => {
      setError(null);
      const failed = await sendNote(client.id, body, since.current);
      since.current = Date.now();
      change("");
      setMissed(failed);
      void refreshExchanges(queries, client.id);
    }, setError);
  };
  const sure = waiting?.text === text.trim() && !send.isPending;
  return (
    <>
      <div className="flex items-start gap-1.5">
        <Textarea
          aria-label={`Écrire dans les Échanges de ${client.nom}, visibles de toute l'équipe`}
          placeholder="Écrire à l'équipe"
          value={text}
          rows={1}
          maxLength={NOTE_MAX}
          readOnly={send.isPending}
          wrapperClassName="min-w-0 flex-1"
          className="field-sizing-content max-h-52 min-h-8 resize-none px-2.5 py-[5px] text-[13px] leading-5 max-md:min-h-10 max-md:py-2 max-md:text-base"
          onChange={(e) => change(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <Button size="sm" variant="outline" className="shrink-0 px-2.5 text-[13px] max-md:h-10" isDisabled={!text.trim() || send.isPending || status !== "connected"} onPress={submit}>
          <FeedbackIcon state={send.state} error={send.error} size={14} idle={null} />
          {sure ? "Vérifier" : "Ajouter"}
        </Button>
      </div>
      <div className="mt-1 flex flex-col gap-1">
        <Fine>
          Copiée aussi dans Sellsy et Coda.
          {text.length > NOTE_MAX - 200 && ` ${text.length} signes sur ${NOTE_MAX}.`}
        </Fine>
        {error && <Fine role="alert">{error} Ton texte est gardé.</Fine>}
        {!error && sure && <Fine role="status">Cette note est partie sans réponse. Vérifier regarde si elle est arrivée avant de la renvoyer.</Fine>}
        {missed.length > 0 && <Fine role="status">Note ajoutée, mais pas copiée dans {missed.join(" ni ")}.</Fine>}
      </div>
    </>
  );
}

/** Fil d'équipe d'un client. Une note ne s'écrit que chez un client confirmé. */
export function Exchanges({ client, sure, query }: {
  client: ClientRef;
  sure: boolean;
  query: { data: { total: number; items: Exchange[] } | undefined; error: unknown };
}) {
  const { status } = useNumerisk();
  const [all, setAll] = useState(false);
  const items = query.data?.items ?? [];
  const total = query.data?.total ?? 0;
  const shown = all ? items : items.slice(0, SHORT);
  const long = shown.some((e) => e.body.length + e.snippet.length > 260);
  return (
    <Section title="Échanges" aside={<span className="text-[12px]" style={{ color: "var(--text-muted)" }}>visibles de toute l'équipe</span>}>
      {sure && <NoteField client={client} />}
      {query.data ? (
        items.length ? (
          <>
            <ul className="mt-1">
              {shown.map((e) => <Entry key={e.id} entry={e} whole={all} />)}
            </ul>
            {!all && (items.length > SHORT || long) && (
              <Button size="sm" variant="ghost" className="-ml-2.5 px-2.5 text-[13px] max-md:h-10" onPress={() => setAll(true)}>
                {items.length > SHORT ? `Voir les ${items.length}` : "Tout lire"}
              </Button>
            )}
            {all && total > items.length && <Fine>Les {items.length} plus récents sur {total}. La suite est dans Numérisk.</Fine>}
          </>
        ) : (
          <div className="mt-2">
            <Fine>Aucun échange pour l'instant. Une note ou un mail versé ouvre l'historique.</Fine>
          </div>
        )
      ) : query.error || status !== "connected" ? (
        <div className="mt-2">
          <Fine>Échanges indisponibles tant que Numérisk {status === "connected" ? "ne répond pas" : "n'est pas connecté"}.</Fine>
        </div>
      ) : (
        <div aria-busy="true" className="mt-3 grid gap-2.5">
          <Skeleton className="h-3 w-1/2 rounded" />
          <Skeleton className="h-3 w-4/5 rounded" />
        </div>
      )}
    </Section>
  );
}
