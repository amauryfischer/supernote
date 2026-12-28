"use client";

import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { CalendarBlank, Prohibit, Tray } from "@phosphor-icons/react";
import { Input } from "@supernote/ui";
import { mineTitled, useQuickTicket } from "@/lib/numerisk/actions";
import type { TicketItem } from "@/lib/numerisk/api";
import { useBoard, useMyTickets } from "@/lib/numerisk/queries";
import { ConnectNotice, Freshness, dayIn, isoDay } from "./bits";
import { Pill } from "./chrome";
import { PriorityIcon, SignalIcon } from "./epicCells";
import { AddButton, PHONE_TITLE, phoneField } from "./EpicPage";
import { Choose, DateField, FIELD, Labeled } from "./fields";
import { Kanban } from "./Kanban";
import { PickField } from "./PickField";
import { Failure, Loading } from "./states";

const isOpen = (t: TicketItem) => t.category !== "TERMINE";
const ICON = { size: 14, "aria-hidden": true, style: { width: 14, height: 14, flexShrink: 0 } } as const;

const QUICK: readonly { id: string; label: string; one: string; icon: ReactNode; alert?: boolean; test: (t: TicketItem, today: string) => boolean }[] = [
  { id: "ouverts", label: "ouverts", one: "ouvert", icon: <Tray {...ICON} />, test: isOpen },
  { id: "critiques", label: "critiques", one: "critique", icon: <PriorityIcon priority="CRITIQUE" />, test: (t) => isOpen(t) && t.priority === "CRITIQUE" },
  { id: "bloques", label: "bloqués", one: "bloqué", icon: <Prohibit {...ICON} />, test: (t) => isOpen(t) && t.blockedBy.length > 0 },
  { id: "retard", label: "en retard", one: "en retard", icon: <SignalIcon signal="TICKET_EN_RETARD" tone="var(--color-danger)" />, test: (t, today) => isOpen(t) && Boolean(t.dueDate) && t.dueDate < today },
  { id: "semaine", label: "à échéance sous 7 jours", one: "à échéance sous 7 jours", icon: <CalendarBlank {...ICON} />, test: (t, today) => isOpen(t) && t.dueDate >= today && t.dueDate <= dayIn(7) },
];

/** Mes tickets de /admin/projets. */
export function MyTickets({ hrefOf }: { hrefOf: (key: string) => string }) {
  const query = useMyTickets();
  const [active, setActive] = useState("");
  const today = isoDay(new Date());
  const tickets = query.data;
  const shown = useMemo(() => {
    const quick = QUICK.find((q) => q.id === active);
    return (tickets ?? []).filter((t) => !quick || quick.test(t, today));
  }, [tickets, active, today]);
  return (
    <div className="flex min-h-full flex-col" style={{ background: "var(--surface-1)" }}>
      <h1 className="sr-only">Mes tickets</h1>
      <div className="flex min-h-11 items-center gap-3 border-b px-4 py-2 md:px-6" style={{ borderColor: "var(--border)", background: "var(--surface-0)" }}>
        <div role="group" aria-label="Filtres rapides" className="flex min-w-0 flex-1 gap-2 max-md:-ml-4 max-md:overflow-x-auto max-md:pl-4 max-md:[scrollbar-width:none] md:flex-wrap">
          {tickets && QUICK.map((q) => {
            const n = tickets.filter((t) => q.test(t, today)).length;
            return (
              <span key={q.id} className="flex shrink-0 items-center gap-2">
                {q.id === "retard" && <span aria-hidden className="h-5 w-px" style={{ background: "var(--border)" }} />}
                <Pill round icon={q.icon} count={n} label={n > 1 ? q.label : q.one} active={active === q.id} onPress={() => setActive(active === q.id ? "" : q.id)} />
              </span>
            );
          })}
        </div>
        <Freshness query={query} />
      </div>
      <div className="flex flex-col gap-5 px-4 py-5 md:px-6">
        <ConnectNotice />
        <PersonalForm />
        {tickets?.length ? (
          <Kanban tickets={shown} hrefOf={(t) => hrefOf(t.key)} />
        ) : tickets ? (
          <p className="text-sm" style={{ color: "var(--text-secondary)" }}>Aucun ticket ne vous est assigné.</p>
        ) : query.isFetching ? (
          <Loading />
        ) : (
          query.error && <Failure error={query.error} />
        )}
      </div>
    </div>
  );
}

/** Ticket pour soi : dans un projet, sinon dans le « Hors projet » d'un pôle. */
function PersonalForm() {
  const board = useBoard().data;
  const quick = useQuickTicket("rapide.moi");
  const [poleId, setPole] = useState("");
  const [epicId, setEpic] = useState("");
  const [dueDate, setDue] = useState("");
  const { title } = quick;
  const epics = useMemo(
    () =>
      (board?.epics ?? [])
        .filter((e) => e.status !== "TERMINE" && e.status !== "ABANDONNE" && e.title !== "Hors projet")
        // Prestations après les projets.
        .sort((a, b) => Number(a.key.startsWith("PRE-")) - Number(b.key.startsWith("PRE-")) || a.title.localeCompare(b.title, "fr")),
    [board],
  );
  // Sans l'identité, le ticket partirait sans responsable et n'apparaîtrait pas ici.
  if (!board?.me) return null;
  const me = board.me;
  const poles = board.poles.filter((p) => p.code !== "PRE");
  const epic = epics.find((e) => e.id === epicId);
  const own = epic ? board.poles.find((p) => epic.key.startsWith(`${p.code}-`))?.id ?? "" : poleId;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void quick.create({ ...(epic ? { epicId: epic.id } : { poleId }), assigneeId: me.id, dueDate, priority: "NORMALE" }, epic?.key ?? poleId, mineTitled);
  };
  return (
    <form aria-label="Nouveau ticket" className="flex flex-wrap items-end gap-2" onSubmit={submit}>
      <Labeled label="Nouveau ticket" className={`w-72 max-w-full ${PHONE_TITLE}`}>
        <Input aria-label="Nouveau ticket" placeholder="Ce que je dois faire…" value={title} maxLength={300} autoComplete="off" className={FIELD} onChange={(e) => quick.change(e.target.value)} />
      </Labeled>
      <Labeled label="Pôle" className={`w-48 ${phoneField(title)}`}>
        <Choose label="Pôle" placeholder="Choisir" options={(epic ? board.poles : poles).map((p) => ({ id: p.id, label: p.name }))} value={own} isDisabled={Boolean(epic)} onChange={setPole} />
      </Labeled>
      <div className={`w-96 max-w-full ${phoneField(title, true)}`}>
        <PickField floating label="Projet ou prestation" placeholder="Aucun" options={epics.map((e) => ({ id: e.id, label: e.title, hint: e.key }))} value={epicId} onChange={setEpic} />
      </div>
      <Labeled label="Échéance" className={`w-36 ${phoneField(title)}`}>
        <DateField label="Échéance" value={dueDate} onChange={setDue} />
      </Labeled>
      <AddButton quick={quick} isDisabled={!epic && !poleId} />
      {quick.error && <p role="alert" className="w-full text-xs max-md:order-2" style={{ color: "var(--color-danger)" }}>{quick.error}</p>}
    </form>
  );
}
