import type { EmailThread } from "@/lib/gmail";

export interface PanelThread {
  accountId: string;
  threadId: string;
  subject: string;
}

export interface TicketPanelTarget {
  /** Mail à lier ; absent = nouveau ticket sans mail. */
  thread?: PanelThread;
  /** Autres mails du même geste (sélection, ligne de groupe) : liés au même ticket. */
  others?: readonly PanelThread[];
  /** Passage sélectionné : devient le titre (s'il est court) ou la description proposée. */
  selection?: string;
  /** Epic choisi d'avance (page Projets). */
  epic?: { id: string; key: string };
  /** `done` : curseur sur les tickets déjà liés, pour en terminer un. */
  mode?: "link" | "create" | "done";
}

export const TICKET_PANEL_EVENT = "supernote:ticket-panel";

export const openTicketPanel = (target: TicketPanelTarget) =>
  window.dispatchEvent(new CustomEvent<TicketPanelTarget>(TICKET_PANEL_EVENT, { detail: target }));

export interface ClientPanelTarget {
  accountId: string;
  thread: EmailThread;
  /** Note à soi : elle se rattache, mais ne se verse pas. */
  note: boolean;
  /** `pour` : verser le mail dans les Échanges ; sans client, on le choisit d'abord. */
  mode: "pick" | "pour";
}

export const CLIENT_PANEL_EVENT = "supernote:client-panel";

export const openClientPanel = (target: ClientPanelTarget) =>
  window.dispatchEvent(new CustomEvent<ClientPanelTarget>(CLIENT_PANEL_EVENT, { detail: target }));

export interface MeetingPanelTarget {
  accountId: string;
  thread: EmailThread;
  note: boolean;
  /** Réunion choisie d'avance (crayon à côté d'un rendez-vous). */
  eventId?: string;
}

export const MEETING_PANEL_EVENT = "supernote:meeting-panel";

export const openMeetingPanel = (target: MeetingPanelTarget) =>
  window.dispatchEvent(new CustomEvent<MeetingPanelTarget>(MEETING_PANEL_EVENT, { detail: target }));
