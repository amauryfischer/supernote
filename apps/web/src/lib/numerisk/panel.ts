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
