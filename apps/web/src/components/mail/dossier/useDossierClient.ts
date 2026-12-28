import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { CalEventRow } from "@supernote/ipc";
import { useSettings } from "@/components/settings/SettingsContext";
import { isWebmailDomain } from "@/lib/contact-from-email";
import type { EmailAddress, EmailThread } from "@/lib/gmail";
import { useClientLink, type ClientLink } from "@/lib/numerisk/client-links";
import { correspondentOf, forgetClients, isDenied, mayAsk, useClientsOfAddress, useClientSheet, useExchanges, type ClientRef, type ClientSheet, type FoundClient } from "@/lib/numerisk/clients";
import { useNumerisk } from "@/lib/numerisk/session";

const NONE: FoundClient[] = [];

/** Vrai quand on s'est posé sur ce fil : traverser la boîte avec `j` ne demande rien à Numérisk. */
export function useSettled(id: string | null, ms = 400): boolean {
  const [seen, setSeen] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setSeen(id), ms);
    return () => clearTimeout(t);
  }, [id, ms]);
  return id !== null && seen === id;
}

export function useSelfAddresses(): string[] {
  const { connectedEmail, aliases } = useSettings().settings.gmail;
  return useMemo(() => [connectedEmail, ...aliases].filter(Boolean), [connectedEmail, aliases]);
}

export interface DossierClient {
  self: string[];
  person: EmailAddress | null;
  /** Adresse à qui un client peut rester attaché ; absente pour une note ou un mail interne. */
  address: string | null;
  link: ClientLink | null;
  client: ClientRef | null;
  /** Client proposé d'après le seul domaine de l'adresse, que personne n'a confirmé. */
  guess: FoundClient | null;
  /** Plusieurs clients possibles : à la personne de choisir. */
  several: FoundClient[];
  settled: boolean;
  finding: boolean;
  error: unknown;
}

/** Le client confirmé, le seul chez qui on écrit. */
export const sureClient = (dossier: DossierClient): ClientRef | null => (dossier.guess ? null : dossier.client);

/** Le client d'un fil : rattaché à ce mail, sinon à l'interlocuteur, sinon celui dont il est un contact, sinon proposé d'après son domaine. */
export function useDossierClient(thread: EmailThread | null, accountId: string, note: boolean): DossierClient {
  const self = useSelfAddresses();
  const { enabled, status } = useNumerisk();
  const settled = useSettled(thread?.id ?? null);
  const person = useMemo(() => (thread && !note ? correspondentOf(thread, self) : null), [thread, note, self]);
  const address = person ? person.email.toLowerCase() : null;
  const { ready, link: said } = useClientLink(accountId, thread?.id ?? null, address);
  const link = enabled ? said : null;
  const found = useClientsOfAddress(ready && !link ? address : null, settled);
  const list = !link && address && enabled && !isDenied(found.error) ? (found.data ?? NONE) : NONE;
  const exact = list.filter((c) => c.raison.startsWith("email"));
  const match = exact.length === 1 ? exact[0]! : list.length === 1 ? list[0]! : null;
  return {
    self,
    person,
    address,
    link,
    client: link ? link.client : match,
    guess: exact.length === 1 ? null : match,
    several: match ? NONE : list,
    settled,
    // Vrai dès l'ouverture du mail : la place du client est tenue au lieu de clignoter.
    finding: enabled && status === "connected" && address !== null && mayAsk(address) && !link && !found.data && !found.error,
    error: address && !link ? found.error : null,
  };
}

/** Fiche et Échanges du client affiché ; rien de gardé ne se montre quand l'accès aux clients est retiré. */
export function useClientData(dossier: DossierClient) {
  const id = dossier.client?.id ?? null;
  const sheet = useClientSheet(id, dossier.settled);
  const exchanges = useExchanges(id, dossier.settled);
  const queries = useQueryClient();
  const errors = [dossier.error, sheet.error, exchanges.error];
  const denied = errors.some(isDenied);
  useEffect(() => {
    if (denied) forgetClients(queries);
  }, [denied, queries]);
  return {
    denied,
    error: errors.find(isDenied) ?? errors.find(Boolean),
    at: sheet.data ? sheet.dataUpdatedAt : 0,
    sheet: { data: denied ? undefined : sheet.data, error: sheet.error },
    exchanges: { data: denied ? undefined : exchanges.data, error: exchanges.error },
  };
}

/** Rendez-vous à venir avec les personnes du fil, les contacts du client ou son domaine. */
export function eventsWith(events: readonly CalEventRow[], now: number, thread: EmailThread, dossier: DossierClient, sheet: ClientSheet | undefined): CalEventRow[] {
  const known = new Set([...thread.messages.flatMap((m) => [m.from, ...m.to]).map((a) => a.email.toLowerCase()), ...(sheet?.contacts ?? []).map((c) => c.email)]);
  known.delete("");
  const domain = dossier.client && dossier.address ? dossier.address.split("@")[1]! : "";
  const near = (email: string) => known.has(email) || (domain !== "" && !isWebmailDomain(domain) && email.endsWith(`@${domain}`));
  return events
    .filter((e) => e.endAt > now && e.attendees.some((a) => !a.self && near(a.email.toLowerCase())))
    .sort((a, b) => a.startAt - b.startAt);
}
