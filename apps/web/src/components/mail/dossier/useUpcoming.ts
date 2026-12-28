import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CalCalendarRow, CalEventRow } from "@supernote/ipc";
import { useSettings } from "@/components/settings/SettingsContext";
import { addDays, startOfDay } from "@/lib/agenda/dates";
import { calListCalendars, calListEvents } from "@/lib/calendar-mirror";
import { calendarAccount, isCalendarConnected } from "@/lib/calendar-sync";
import { mirrorAvailable } from "@/lib/mail-mirror";

const AHEAD_DAYS = 60;
const NO_EVENTS: CalEventRow[] = [];
const NO_CALENDARS: CalCalendarRow[] = [];

/** Réunions à venir du miroir. La page mail relit la clé « calendar » à chaque changement (useAgendaData). */
export function useUpcoming(now: number) {
  const { settings } = useSettings();
  const accountId = calendarAccount(settings)?.accountId ?? "";
  const ready = !!accountId && isCalendarConnected() && mirrorAvailable();
  const from = startOfDay(now);
  const to = addDays(from, AHEAD_DAYS);
  const events = useQuery({
    queryKey: ["calendar", "events", accountId, from, to],
    queryFn: () => calListEvents(accountId, from, to),
    enabled: ready,
    placeholderData: (prev) => prev,
  });
  const calendars = useQuery({
    queryKey: ["calendar", "calendars", accountId],
    queryFn: () => calListCalendars(accountId),
    enabled: ready,
  });
  const upcoming = useMemo(
    () => (events.data ?? NO_EVENTS).filter((e) => e.endAt > now && e.status !== "cancelled").sort((a, b) => a.startAt - b.startAt),
    [events.data, now],
  );
  return { ready, accountId, events: upcoming, calendars: calendars.data ?? NO_CALENDARS, loading: ready && (events.isLoading || calendars.isLoading) };
}
