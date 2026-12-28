"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Buildings, Check, DownloadSimple, MagnifyingGlass, Prohibit } from "@phosphor-icons/react";
import { Button, Input, Kbd, Textarea } from "@supernote/ui";
import { ConnectNotice, errorText } from "@/components/projets/bits";
import { PanelFrame } from "@/components/projets/PanelFrame";
import { PickField } from "@/components/projets/PickField";
import { MOD_KEY } from "@/components/shell";
import { useDebounce } from "@/hooks/useDebounce";
import { useIsMobile } from "@/hooks/useIsMobile";
import { FeedbackIcon, useActionFeedback } from "@/lib/action-feedback";
import { parseEmailBody } from "@/lib/email-quote";
import { draftsKnown } from "@/lib/gmail";
import { shortName } from "@/lib/mail-tour";
import { linkClient, type LinkScope } from "@/lib/numerisk/client-links";
import {
  EXTRACT_MAX,
  bareId,
  cut,
  isInternal,
  pourHead,
  pourMail,
  pourSlot,
  refreshExchanges,
  sizeOf,
  useClientSearch,
  useExchanges,
  whyNotPour,
  type ClientRef,
} from "@/lib/numerisk/clients";
import { usePendingSend } from "@/lib/numerisk/once";
import { CLIENT_PANEL_EVENT, type ClientPanelTarget } from "@/lib/numerisk/panel";
import { useNumerisk } from "@/lib/numerisk/session";
import { Fine } from "./parts";
import { pourTarget, pourable } from "./pour-target";
import { useDossierClient, type DossierClient } from "./useDossierClient";

/** Un nom long passe à la ligne : la fenêtre fait 360 px au téléphone. */
const AIM = "h-auto min-h-8 max-w-full whitespace-normal px-2.5 py-1 text-left text-[13px] max-md:min-h-10";

/** Monté une fois : la colonne peut être repliée quand le panneau s'ouvre au clavier. */
export function ClientPanelHost() {
  const [target, setTarget] = useState<ClientPanelTarget | null>(null);
  useEffect(() => {
    const open = (e: Event) => setTarget((e as CustomEvent<ClientPanelTarget>).detail);
    window.addEventListener(CLIENT_PANEL_EVENT, open);
    return () => window.removeEventListener(CLIENT_PANEL_EVENT, open);
  }, []);
  return target && <ClientPanel key={`${target.thread.id}:${target.mode}`} target={target} onClose={() => setTarget(null)} />;
}

function ClientPanel({ target, onClose }: { target: ClientPanelTarget; onClose: () => void }) {
  const { accountId, thread, note, mode } = target;
  const dossier = useDossierClient(thread, accountId, note);
  const { status } = useNumerisk();
  const pour = mode === "pour";
  const linked = pour ? (dossier.link?.client ?? null) : null;
  // Figé à l'ouverture : un rattachement corrigé ailleurs ne doit pas changer le client sous le doigt.
  const [client, setClient] = useState(linked);
  if (!client && linked) setClient(linked);
  // Client choisi ici : un second Entrée ne doit pas verser avant que l'aperçu soit lu.
  const [picked, setPicked] = useState(false);
  return (
    <PanelFrame
      title={!pour ? "Client du mail" : client ? "Verser dans les Échanges" : "Verser chez quel client ?"}
      icon={pour ? <DownloadSimple size={15} aria-hidden className="shrink-0" style={{ color: "var(--text-muted)" }} /> : <Buildings size={15} aria-hidden className="shrink-0" style={{ color: "var(--text-muted)" }} />}
      subtitle={thread.messages[0]?.subject ?? ""}
      onClose={onClose}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-4 pt-3 text-[13px]">
        {status !== "connected" && <ConnectNotice />}
        {pour && note ? (
          <p>Une note à toi-même ne se verse pas dans les Échanges d'un client.</p>
        ) : pour && !pourable(thread, dossier.self).length ? (
          <p>{draftsKnown(thread) ? "Ce brouillon n'est pas parti : il n'y a rien à verser." : "Gmail n'a pas encore dit lesquels de ces messages sont partis. Rouvre le mail dans un moment."}</p>
        ) : client ? (
          <PourForm target={target} client={client} linked={linked} onAim={setClient} dossier={dossier} picked={picked} onClose={onClose} />
        ) : (
          <Picker target={target} dossier={dossier} onPick={pour ? () => setPicked(true) : undefined} onDone={pour ? undefined : onClose} />
        )}
      </div>
    </PanelFrame>
  );
}

function Picker({ target, dossier, onPick, onDone }: {
  target: ClientPanelTarget;
  dossier: DossierClient;
  /** Avant l'écriture : l'aperçu peut s'afficher avant qu'elle rende la main. */
  onPick: (() => void) | undefined;
  onDone: (() => void) | undefined;
}) {
  const { address, person, link, guess, several } = dossier;
  const [query, setQuery] = useState("");
  const q = useDebounce(query.trim(), 250);
  const search = useClientSearch(q);
  const [chosen, setChosen] = useState<LinkScope | null>(null);
  const scope: LinkScope = address ? (chosen ?? link?.scope ?? "thread") : "thread";
  const [active, setActive] = useState(0);
  const save = useActionFeedback();
  const searching = query.trim().length >= 2;
  const fresh = searching && q === query.trim() && !search.isPlaceholderData;
  const options: (ClientRef & { type?: string })[] = searching ? (search.data?.clients ?? []) : guess ? [guess] : several;
  const pick = (client: ClientRef | null) => {
    if (save.isPending) return;
    void save.run(async () => {
      onPick?.();
      await linkClient(target.accountId, { threadId: target.thread.id, address, current: link }, scope, client);
      onDone?.();
    });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, Math.min(options.length - 1, a + (e.key === "ArrowDown" ? 1 : -1))));
    } else if (e.key === "Enter") {
      e.preventDefault();
      // Tant que la réponse à ce qui est tapé n'est pas là, Entrée prendrait un client d'avant.
      const hit = options[active];
      if (hit && (fresh || !searching)) pick(hit);
    }
  };
  return (
    <>
      <Input
        autoFocus
        aria-label="Chercher un client"
        placeholder="Nom de la commune ou de l'intercommunalité"
        value={query}
        maxLength={80}
        startContent={<MagnifyingGlass size={14} aria-hidden />}
        className="max-md:min-h-11 max-md:text-base"
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
      />
      {address && person && (
        <div role="group" aria-label="Rattacher" className="flex gap-0.5 rounded-[var(--radius-md)] p-0.5" style={{ background: "var(--surface-2)" }}>
          {([["thread", "Ce mail seulement"], ["address", `Toujours pour ${shortName(person)}`]] as const).map(([key, label]) => (
            <Button
              key={key}
              variant="ghost"
              aria-pressed={scope === key}
              className="h-10 min-h-10 min-w-0 flex-1 px-1 text-[12.5px] md:h-8 md:min-h-8"
              style={scope === key ? { background: "var(--surface-1)", color: "var(--text-primary)", boxShadow: "var(--shadow-sm)" } : { color: "var(--text-muted)" }}
              onPress={() => setChosen(key)}
            >
              <span className="truncate">{label}</span>
            </Button>
          ))}
        </div>
      )}
      <div className="flex flex-col" aria-busy={searching && search.isFetching}>
        {options.map((c, i) => (
          <Button
            key={c.id}
            variant="ghost"
            onPress={() => pick(c)}
            className="h-auto min-h-9 w-full justify-start gap-2 whitespace-normal rounded-md px-2 py-1 text-left text-[13px] font-medium max-md:min-h-11"
            style={i === active ? { background: "var(--surface-2)" } : undefined}
          >
            <Buildings aria-hidden style={{ width: 15, height: 15, color: "var(--text-muted)" }} />
            <span className="min-w-0 flex-1">{c.nom}</span>
            {link?.client?.id === c.id && <Check aria-label="Client actuel" style={{ width: 14, height: 14 }} />}
            <span className="shrink-0 text-[12px] font-normal" style={{ color: "var(--text-muted)" }}>
              {searching ? (c.type === "interco" ? "intercommunalité" : "commune") : "proposé d'après l'adresse"}
            </span>
          </Button>
        ))}
        {searching && search.error ? (
          <div className="flex items-center gap-2 px-2 py-1">
            <span role="alert" className="min-w-0 flex-1" style={{ color: "var(--color-danger)" }}>{errorText(search.error)}</span>
            <Button size="sm" variant="ghost" className="max-md:h-10" onPress={() => void search.refetch()}>Réessayer</Button>
          </div>
        ) : searching && fresh && search.data && !options.length ? (
          <p className="px-2 py-1" style={{ color: "var(--text-muted)" }}>Aucun client de ce nom dans Numérisk.</p>
        ) : searching && !options.length && search.isFetching ? (
          <p className="px-2 py-1" style={{ color: "var(--text-muted)" }}>Recherche…</p>
        ) : null}
        {searching && (search.data?.total ?? 0) > options.length && <p className="px-2 py-1 text-[12px]" style={{ color: "var(--text-muted)" }}>Les {options.length} premiers sur {search.data?.total}. Précise le nom.</p>}
        {onDone && (link ? link.client !== null : guess !== null || several.length > 0) && (
          <Button variant="ghost" onPress={() => pick(null)} className="h-9 min-h-9 w-full justify-start gap-2 rounded-md px-2 text-[13px] font-normal max-md:h-11 max-md:min-h-11" style={{ color: "var(--text-secondary)" }}>
            <Prohibit aria-hidden style={{ width: 15, height: 15 }} />
            Aucun client
          </Button>
        )}
      </div>
      {save.error && <Fine role="alert">Le rattachement n'a pas été gardé : {save.error}</Fine>}
    </>
  );
}

function PourForm({ target, client, linked, onAim, dossier, picked, onClose }: {
  target: ClientPanelTarget;
  client: ClientRef;
  /** Client rattaché maintenant, qui peut avoir changé depuis l'ouverture. */
  linked: ClientRef | null;
  onAim: (client: ClientRef) => void;
  dossier: DossierClient;
  picked: boolean;
  onClose: () => void;
}) {
  const queries = useQueryClient();
  const { status } = useNumerisk();
  const { thread } = target;
  const { self } = dossier;
  const isMobile = useIsMobile();
  const exchanges = useExchanges(client.id, true);
  const poured = useMemo(() => new Set((exchanges.data?.items ?? []).map((e) => e.messageId).filter(Boolean)), [exchanges.data]);
  const [id, setId] = useState(() => pourTarget(thread, self, poured).message?.id ?? "");
  const messages = pourable(thread, self);
  const message = messages.find((m) => m.id === id);
  const [kept, setKept] = useState<string | null>(null);
  const moved = linked?.id !== client.id && kept !== (linked?.id ?? "");
  const [edits, setEdits] = useState<Record<string, string>>({});
  const whole = useMemo(() => (message ? parseEmailBody(message.bodyText).body.trim() || message.snippet : ""), [message]);
  const [done, setDone] = useState<Record<string, "new" | "old">>({});
  const [error, setError] = useState<string | null>(null);
  const send = useActionFeedback();
  const since = useRef(Date.now());
  const slot = message ? pourSlot(client.id, message) : "";
  const waiting = usePendingSend(slot);
  if (!message) return null;

  const head = pourHead(message, self);
  const text = edits[id] ?? cut(whole, EXTRACT_MAX);
  const extra = sizeOf(text.trim()) - EXTRACT_MAX;
  const blocked = whyNotPour(message);
  const pair = `${client.id}:${id}`;
  const there = done[pair] ?? (poured.has(bareId(head.message_id)) ? "old" : null);
  const files = message.attachments.filter((a) => !a.inline).map((a) => a.filename);
  const submit = () => {
    if (send.isPending || blocked || there || moved || extra > 0 || status !== "connected") return;
    void send.run(async () => {
      setError(null);
      const already = await pourMail(client.id, slot, head, text.trim(), since.current);
      setDone((d) => ({ ...d, [pair]: already ? "old" : "new" }));
      void refreshExchanges(queries, client.id);
    }, setError);
  };
  const rows: [string, string][] = [
    ["Chez", client.nom],
    [head.sens === "recu" ? "Reçu de" : "Envoyé par", head.expediteur_nom && head.expediteur_nom !== head.expediteur_email ? `${head.expediteur_nom} <${head.expediteur_email}>` : head.expediteur_email],
    ["Date", head.date ? new Date(head.date).toLocaleString("fr-FR", { dateStyle: "full", timeStyle: "short" }) : "inconnue"],
    ["Objet", head.objet || "(sans objet)"],
    ["Pièces jointes", files.length ? `${files.join(", ")} : ${files.length > 1 ? "elles restent" : "elle reste"} dans ta boîte, Numérisk ne ${files.length > 1 ? "les" : "la"} prend pas.` : "Aucune."],
  ];
  return (
    <>
      {messages.length > 1 && (
        <PickField
          label="Message à verser"
          required
          placeholder="Choisir un message"
          value={id}
          onChange={(next) => {
            if (send.isPending) return;
            setId(next);
            setError(null);
          }}
          options={[...messages].reverse().map((m) => ({
            id: m.id,
            label: `${isInternal(m.from.email, self) ? "Envoyé, " : ""}${m.from.name || m.from.email}, ${m.date ? new Date(m.date).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "sans date"}`,
            ...(done[`${client.id}:${m.id}`] || poured.has(bareId(m.messageId ?? "")) ? { hint: "déjà versé" } : {}),
          }))}
        />
      )}
      <dl className="grid grid-cols-[92px_minmax(0,1fr)] gap-x-3 gap-y-1.5">
        {rows.map(([name, value]) => (
          <div key={name} className="contents">
            <dt style={{ color: "var(--text-muted)" }}>{name}</dt>
            <dd className="[overflow-wrap:anywhere]">{value}</dd>
          </div>
        ))}
      </dl>
      {there ? (
        <p role="status" className="flex items-center gap-2 font-medium">
          <Check size={15} weight="bold" aria-hidden style={{ color: "var(--color-success)" }} />
          {there === "new" ? `Versé dans les Échanges de ${client.nom}.` : `Déjà dans les Échanges de ${client.nom} : rien n'est parti en double.`}
        </p>
      ) : blocked ? (
        <Fine role="alert">{blocked}</Fine>
      ) : (
        <div className="flex flex-col gap-1">
          <Textarea
            aria-label="Texte versé"
            autoFocus={picked && !isMobile}
            value={text}
            readOnly={send.isPending}
            rows={9}
            className="min-h-32 text-[13px] leading-5 max-md:text-base"
            onChange={(e) => setEdits((d) => ({ ...d, [id]: e.target.value }))}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              if (e.ctrlKey || e.metaKey) submit();
              // Entrée encore tenue depuis le choix du client : elle ajouterait des lignes vides en tête.
              else if (!e.repeat) return;
              e.preventDefault();
            }}
          />
          <Fine>
            {!text.trim()
              ? "Sans texte : seuls l'objet, la date et l'expéditeur partiront."
              : extra > 0
                ? `${extra} signe${extra > 1 ? "s" : ""} de trop : Numérisk en prend ${EXTRACT_MAX}.`
                : `${sizeOf(text)} signes sur ${EXTRACT_MAX}, à retoucher ou couper avant l'envoi.${edits[id] === undefined && sizeOf(whole) > EXTRACT_MAX ? ` Le mail en compte ${sizeOf(whole)} : la fin ne part pas.` : ""} Citations et signature déjà retirées.`}
          </Fine>
        </div>
      )}
      {moved && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border px-2.5 py-2" style={{ borderColor: "var(--border-strong)", background: "var(--surface-0)" }}>
          <p className="basis-full">
            {linked ? `Ce mail est maintenant rattaché à ${linked.nom}.` : `Ce mail n'est plus rattaché à ${client.nom}.`} Cette fenêtre vise toujours {client.nom}.
          </p>
          {linked && (
            <Button
              size="sm"
              variant="outline"
              className={AIM}
              isDisabled={send.isPending}
              onPress={() => {
                onAim(linked);
                setError(null);
              }}
            >
              Viser {linked.nom}
            </Button>
          )}
          {!there && <Button size="sm" variant="ghost" className={AIM} isDisabled={send.isPending} onPress={() => setKept(linked?.id ?? "")}>Garder {client.nom}</Button>}
        </div>
      )}
      {error && !there && <Fine role="alert">{error}</Fine>}
      {waiting && !there && !send.isPending && <Fine role="status">Un envoi de ce mail est resté sans réponse. Verser vérifie d'abord s'il est arrivé.</Fine>}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="min-w-0 flex-1 text-[12px]" style={{ color: "var(--text-muted)" }}>{there ? "" : "Toute l'équipe le lira. Ta boîte ne change pas."}</span>
        {there || blocked ? (
          <Button key="close" autoFocus variant="secondary" className="max-md:h-11" onPress={onClose}>Fermer</Button>
        ) : (
          <Button key="send" autoFocus={!picked} variant="primary" className="max-md:h-11" isDisabled={status !== "connected" || moved || extra > 0} onPress={submit}>
            <FeedbackIcon state={send.state} error={send.error} size={14} idle={<DownloadSimple size={14} aria-hidden />} />
            Verser
            <span className="flex max-md:hidden"><Kbd>{MOD_KEY}</Kbd><Kbd>↵</Kbd></span>
          </Button>
        )}
      </div>
    </>
  );
}
