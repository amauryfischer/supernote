"use client";

import type { ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowSquareOut, ArrowsLeftRight, Buildings } from "@phosphor-icons/react";
import type { CalEventRow } from "@supernote/ipc";
import { Button, Skeleton } from "@supernote/ui";
import { FeedbackIcon, useActionFeedback } from "@/lib/action-feedback";
import { entityName } from "@/lib/contact-from-email";
import type { EntityRef } from "@/lib/dossier";
import type { EmailThread } from "@/lib/gmail";
import { meetingWhen } from "@/lib/mail-agenda";
import { shortcutKey } from "@/lib/mail-shortcuts";
import { shortName } from "@/lib/mail-tour";
import { linkClient, type LinkScope } from "@/lib/numerisk/client-links";
import type { ClientRef, ClientSheet, Quote } from "@/lib/numerisk/clients";
import { openClientPanel } from "@/lib/numerisk/panel";
import { NumeriskError, useNumerisk } from "@/lib/numerisk/session";
import { DASHED, Fine, IconTool, Offer, Section, Small, TopicTool } from "./parts";
import type { DossierClient } from "./useDossierClient";

const QUOTE: Record<string, string> = { draft: "brouillon", sent: "envoyé", read: "lu par le client" };
const euros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-[12px]" style={{ color: "var(--text-muted)" }}>{name}</dt>
      <dd className="grid min-w-0 gap-1.5">{children}</dd>
    </>
  );
}

function QuoteLine({ quote }: { quote: Quote }) {
  const at = quote.date ? new Date(`${quote.date}T12:00`) : null;
  const day = at?.toLocaleDateString("fr-FR", { day: "numeric", month: "short", ...(at.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
  return (
    <p>
      <b className="font-semibold tabular-nums">{euros.format(quote.montantHt)} HT</b> {quote.objet}
      <Small>
        {[QUOTE[quote.statut] ?? quote.statut, day && `du ${day}`].filter(Boolean).join(", ")}
        {quote.numero && <> · <span className="font-mono text-[11px]">{quote.numero}</span></>}
      </Small>
    </p>
  );
}

function ContactLine({ sheet, dossier, contact }: { sheet: ClientSheet; dossier: DossierClient; contact: EntityRef | null }) {
  const navigate = useNavigate();
  const known = sheet.contacts.find((c) => c.email && c.email === dossier.address);
  const name = known?.nom || (contact ? entityName(contact) : "");
  const phone = known?.telephone || (typeof contact?.fields["phone"] === "string" ? contact.fields["phone"] : "");
  if (!name && !phone) return null;
  return (
    <Fact name="Contact">
      <div className="flex items-start">
        <p className="min-w-0 flex-1">
          {name}
          {known?.fonction && <Small>{known.fonction}</Small>}
          {phone && (
            <a href={`tel:${phone.replace(/[^+\d]/g, "")}`} className="-my-[7px] flex min-h-8 w-fit items-center font-mono text-[11.5px] leading-[18px] hover:underline" style={{ color: "var(--text-secondary)" }}>
              {phone}
            </a>
          )}
        </p>
        {contact && <IconTool label={`Ouvrir la fiche de ${name}`} icon={<ArrowSquareOut size={14} aria-hidden />} onPress={() => navigate(`/contacts/${contact.id}`)} className="-mr-2 -mt-1.5" />}
      </div>
    </Fact>
  );
}

export function ClientSkeleton() {
  return (
    <section aria-busy="true" aria-label="Recherche du client" className="grid gap-2.5 border-t px-3.5 py-3" style={{ borderColor: "var(--border-subtle)" }}>
      {["62%", "84%", "100%", "74%"].map((width) => (
        <Skeleton key={width} className="h-3 rounded" style={{ width }} />
      ))}
    </section>
  );
}

export function ClientBlock({ thread, accountId, note, dossier, query, denied, planned, now, contact, onTopic }: {
  thread: EmailThread;
  accountId: string;
  note: boolean;
  dossier: DossierClient;
  query: { data: ClientSheet | undefined; error: unknown };
  /** Plus d'accès aux clients : la colonne le dit déjà en haut. */
  denied: boolean;
  planned: readonly CalEventRow[];
  now: number;
  contact: EntityRef | null;
  /** `null` : réunion qu'on ne peut pas modifier. */
  onTopic: (event: CalEventRow) => (() => void) | null;
}) {
  const navigate = useNavigate();
  const { status } = useNumerisk();
  const link = useActionFeedback();
  const { client, guess, several, address, person } = dossier;
  const open = () => openClientPanel({ accountId, thread, note, mode: "pick" });
  const attach = (scope: LinkScope, to: ClientRef) => {
    if (!link.isPending) void link.run(() => linkClient(accountId, { threadId: thread.id, address, current: dossier.link }, scope, to));
  };
  const failed = link.error && <Fine role="alert">Le rattachement n'a pas été gardé : {link.error}</Fine>;

  if (several.length > 0) {
    return (
      <Section title={several.length === 2 ? "Deux clients possibles" : `${several.length} clients possibles`}>
        {several.map((c) => (
          <Offer
            key={c.id}
            icon={<Buildings size={16} aria-hidden style={{ color: "var(--text-muted)" }} />}
            small={c.raison.startsWith("email") ? "son adresse est dans les contacts du client" : "même domaine que l'adresse"}
            action={
              <Button size="sm" variant="ghost" aria-label={`Choisir ${c.nom}`} className={DASHED} style={{ borderColor: "var(--border-strong)" }} onPress={() => attach("thread", c)}>
                Choisir
              </Button>
            }
          >
            {c.nom}
          </Offer>
        ))}
        {failed}
        <Button size="sm" variant="ghost" className="mt-1 px-2.5 text-[13px] max-md:h-10" onPress={open}>Un autre client</Button>
      </Section>
    );
  }
  if (!client) return null;

  const sheet = query.data;
  const gone = query.error instanceof NumeriskError && query.error.kind === "missing";
  const licence = sheet?.licence && (/^licence/i.test(sheet.licence) ? sheet.licence : `Licence ${sheet.licence}`);
  return (
    <section aria-label={`Client ${client.nom}`} className="border-t px-3.5 pb-3 pt-2.5" style={{ borderColor: "var(--border-subtle)" }}>
      <h2 className="flex min-h-7 items-center text-[15px] font-semibold leading-5 tracking-[-.01em]">
        <span className="min-w-0 flex-1">
          {sheet?.nom || client.nom}
          {guess && <span style={{ color: "var(--text-muted)" }}> ?</span>}
        </span>
        {!guess && <IconTool label="Changer de client" shortcut={shortcutKey("client")} icon={<ArrowsLeftRight size={16} aria-hidden />} onPress={open} className="-mr-2" />}
      </h2>
      {sheet && (sheet.phase || licence) && <p style={{ color: "var(--text-secondary)" }}>{[sheet.phase, licence].filter(Boolean).join(" · ")}</p>}
      {guess && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          <p className="basis-full" style={{ color: "var(--text-secondary)" }}>
            Proposé : même domaine que l'adresse.
          </p>
          <Button size="sm" variant="primary" className="px-2.5 text-[13px] max-md:h-10" onPress={() => attach("thread", guess)}>
            <FeedbackIcon state={link.state} error={link.error} size={14} idle={null} />
            Rattacher ce mail
          </Button>
          <Button size="sm" variant="ghost" className="px-2.5 text-[13px] max-md:h-10" onPress={open}>Un autre</Button>
          {address && person && (
            <Button size="sm" variant="outline" className="px-2.5 text-[13px] max-md:h-10" onPress={() => attach("address", guess)}>
              Tous les mails de {shortName(person)}
            </Button>
          )}
        </div>
      )}
      {failed}
      {!sheet && !denied && (status !== "connected" || Boolean(query.error)) && (
        <Fine>{gone ? "Ce client n'est plus dans Numérisk : choisis-en un autre." : status === "connected" ? "Fiche indisponible tant que Numérisk ne répond pas." : "Fiche indisponible tant que Numérisk n'est pas connecté."}</Fine>
      )}
      {!sheet && !denied && status === "connected" && !query.error && (
        <div aria-busy="true" className="mt-2 grid gap-2.5">
          <Skeleton className="h-3 w-4/5 rounded" />
          <Skeleton className="h-3 w-3/5 rounded" />
        </div>
      )}
      <dl className="mt-2.5 grid grid-cols-[60px_minmax(0,1fr)] gap-x-2.5 gap-y-2">
        {planned.length > 0 && (
          <Fact name="Agenda">
            {planned.slice(0, 2).map((e) => (
              <div key={e.id} className="flex items-start">
              <Button
                variant="ghost"
                size="sm"
                onPress={() => navigate(`/agenda?event=${encodeURIComponent(e.id)}&at=${e.startAt}`)}
                className="sn-hit -mx-1 h-auto min-h-0 min-w-0 flex-1 justify-start whitespace-normal rounded px-1 py-0 text-left text-[13px] font-normal leading-[19px] max-md:min-h-10"
                style={{ color: "var(--text-primary)" }}
              >
                <span>
                  {e.summary || "(sans titre)"}
                  <Small mono>{meetingWhen(e.startAt, now)}</Small>
                </span>
              </Button>
              <TopicTool onPress={onTopic(e)} />
              </div>
            ))}
          </Fact>
        )}
        {sheet && sheet.devis.length > 0 && (
          <Fact name="Devis">
            {sheet.devis.slice(0, 3).map((d, i) => <QuoteLine key={d.numero || i} quote={d} />)}
            {sheet.devis.length > 3 && <Small>et {sheet.devis.length - 3} de plus dans Numérisk</Small>}
          </Fact>
        )}
        {sheet && <ContactLine sheet={sheet} dossier={dossier} contact={contact} />}
        {sheet && sheet.referents.length + sheet.secondaires.length > 0 && (
          <Fact name="Suivi">
            <p>
              {(sheet.referents.length ? sheet.referents : sheet.secondaires).join(", ")}
              {sheet.referents.length > 0 && sheet.secondaires.length > 0 && <Small>avec {sheet.secondaires.join(", ")}</Small>}
            </p>
          </Fact>
        )}
      </dl>
    </section>
  );
}
