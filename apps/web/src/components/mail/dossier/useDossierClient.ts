import { useEffect, useMemo, useState } from "react";
import type { CalEventRow } from "@supernote/ipc";
import { useSettings } from "@/components/settings/SettingsContext";
import { isAutomatedAddress, isWebmailDomain } from "@/lib/contact-from-email";
import type { EmailAddress, EmailThread } from "@/lib/gmail";
import { useClientLink, type ClientLink } from "@/lib/numerisk/client-links";
import { correspondentOf, useClientsOfAddress, useClientSheet, useExchanges, type ClientRef, type ClientSheet, type FoundClient } from "@/lib/numerisk/clients";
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
  /** Adresse à qui un client peut rester attaché ; absente pour une note, un mail interne ou un envoi automatique. */
  address: string | null;
  link: ClientLink | null;
  client: ClientRef | null;
  /** Client proposé d'après l'adresse, que personne n'a confirmé. */
  guess: FoundClient | null;
  /** Plusieurs clients possibles : à la personne de choisir. */
  several: FoundClient[];
  settled: boolean;
  finding: boolean;
  error: unknown;
}

/** Le client d'un fil : rattaché à ce mail, sinon à l'interlocuteur, sinon proposé d'après son adresse. */
export function useDossierClient(thread: EmailThread | null, accountId: string, note: boolean): DossierClient {
  const self = useSelfAddresses();
  const { enabled, status } = useNumerisk();
  const settled = useSettled(thread?.id ?? null);
  const person = useMemo(() => (thread && !note ? correspondentOf(thread, self) : null), [thread, note, self]);
  const address = person && !isAutomatedAddress(person.email) ? person.email.toLowerCase() : null;
  const { ready, link: said } = useClientLink(accountId, thread?.id ?? null, address);
  const link = enabled ? said : null;
  const found = useClientsOfAddress(ready && !link ? address : null, settled);
  const list = !link && address && enabled ? (found.data ?? NONE) : NONE;
  const exact = list.filter((c) => c.raison.startsWith("email"));
  const guess = list.length === 1 ? list[0]! : exact.length === 1 ? exact[0]! : null;
  return {
    self,
    person,
    address,
    link,
    client: link ? link.client : guess,
    guess,
    several: guess ? NONE : list,
    settled,
    // Vrai dès l'ouverture du mail : la place du client est tenue au lieu de clignoter.
    finding: enabled && status === "connected" && address !== null && !link && !found.data && !found.error,
    error: address && !link ? found.error : null,
  };
}

/** Fiche et Échanges du client affiché. */
export function useClientData(dossier: DossierClient) {
  const id = dossier.client?.id ?? null;
  return { sheet: useClientSheet(id, dossier.settled), exchanges: useExchanges(id, dossier.settled) };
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
