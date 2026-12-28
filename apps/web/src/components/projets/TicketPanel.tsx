"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, LinkSimple, MagnifyingGlass, Plus, X } from "@phosphor-icons/react";
import { useNavigate } from "react-router-dom";
import { Button, Input, Kbd, Modal } from "@supernote/ui";
import { MOD_KEY, MobileSheet } from "@/components/shell";
import { useSettings } from "@/components/settings/SettingsContext";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useDebounce } from "@/hooks/useDebounce";
import { parseEmailBody } from "@/lib/email-quote";
import { ensureThread } from "@/lib/mail-sync";
import { linkTicket, useThreadLinks } from "@/lib/numerisk/links";
import { pendingSend } from "@/lib/numerisk/once";
import type { TicketPanelTarget } from "@/lib/numerisk/panel";
import { useMyTickets, useTicketSearch } from "@/lib/numerisk/queries";
import { useNumerisk } from "@/lib/numerisk/session";
import { matches, ticketKeys, withoutMentions } from "@/lib/numerisk/text";
import { ConnectNotice, StateIcon, TicketKey, errorText } from "./bits";
import { LinkedTicket } from "./LinkedTicket";
import { TicketForm } from "./TicketForm";
import { useCitedTickets } from "./useCitedTickets";

const LOCAL_SHOWN = 5;
const SHORT_SELECTION = 120;

interface Row {
  key: string;
  title: string;
  category: string;
  hint: string;
}

function useThreadText(target: TicketPanelTarget): string {
  const clientId = useSettings().settings.googleDrive.clientId.trim();
  const thread = target.thread;
  const { data } = useQuery({
    queryKey: ["numerisk-thread-text", thread?.accountId, thread?.threadId],
    queryFn: async () => {
      const t = await ensureThread(clientId, thread!.accountId, thread!.threadId);
      return t.messages.map((m) => parseEmailBody(m.bodyText || m.snippet).body);
    },
    enabled: Boolean(thread),
    networkMode: "always",
  });
  return data?.join("\n\n") ?? "";
}

function Body({ target, onClose }: { target: TicketPanelTarget; onClose: () => void }) {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const { status } = useNumerisk();
  const thread = target.thread;
  const threads = useMemo(() => (thread ? [thread, ...(target.others ?? [])] : []), [thread, target.others]);
  const linksOf = useThreadLinks(thread?.accountId ?? "");
  const linked = useMemo(() => {
    const all = threads.flatMap((t) => linksOf.get(t.threadId) ?? []);
    return all.filter((l, i) => all.findIndex((x) => x.key === l.key) === i);
  }, [threads, linksOf]);
  const text = useThreadText(target);
  const selection = target.selection?.trim() ?? "";
  const [creating, setCreating] = useState(
    () => !thread || target.mode === "create" || pendingSend(`ticket.${thread.threadId}`) !== null,
  );
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(target.mode === "done" ? -1 : 0);
  const [error, setError] = useState<string | null>(null);
  const [linking, setLinking] = useState<string | null>(null);
  const settled = useDebounce(query.trim(), 180);
  const mine = useMyTickets(Boolean(thread));
  const cited = useCitedTickets(`${thread?.subject ?? ""}\n${text}`);
  // Une clé ou une adresse collée se cherche telle quelle.
  const typedKey = ticketKeys(query.toUpperCase())[0];
  const search = useTicketSearch(typedKey ?? settled);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const toFinish = linked.find((l) => l.category !== "TERMINE");
  const focusDone = target.mode === "done" && toFinish !== undefined;

  const linkedKeys = useMemo(
    () => new Set(linked.filter((l) => threads.every((t) => linksOf.get(t.threadId)?.some((x) => x.key === l.key))).map((l) => l.key)),
    [linked, threads, linksOf],
  );
  const q = query.trim();
  // `y` vient terminer : rien n'est choisi d'avance, Entrée ne doit ni lier ni créer.
  const start = target.mode === "done" && !q ? -1 : 0;
  const rows = useMemo<Row[]>(() => {
    const own = (mine.data ?? []).map((t) => ({ key: t.key, title: t.title, category: t.category, hint: t.epicTitle }));
    const known = new Map(own.map((t) => [t.key, t]));
    const list = q
      ? [
          ...own.filter((t) => matches(`${t.key} ${t.title}`, typedKey ?? q)),
          ...(search.data ?? []).map((t) => known.get(t.key) ?? { ...t, category: "", hint: "" }),
        ]
      : [
          ...cited.map((t) => ({ key: t.key, title: t.title, category: t.category, hint: "cité dans ce mail" })),
          ...own.filter((t) => t.category !== "TERMINE").slice(0, LOCAL_SHOWN),
        ];
    const seen = new Set(linkedKeys);
    return list.filter((t) => !seen.has(t.key) && seen.add(t.key)).slice(0, 10);
  }, [q, typedKey, mine.data, search.data, cited, linkedKeys]);

  // Sans rien de tapé, la création suit les tickets cités par le mail ; une fois une recherche tapée, elle ferme la liste.
  const createAt = q ? rows.length : cited.filter((t) => !linkedKeys.has(t.key)).length;
  const count = rows.length + 1;
  const searching = q.length >= 2 && (settled !== q || search.isFetching);

  useEffect(() => setActive(start), [q, start]);
  useEffect(() => {
    listRef.current?.querySelector("[data-active]")?.scrollIntoView({ block: "nearest" });
  }, [active]);

  if (creating) {
    const short = selection.length > 0 && selection.length <= SHORT_SELECTION && !selection.includes("\n");
    return (
      <>
        {thread && (
          <div className="flex items-center gap-1 px-2 pt-2">
            <Button variant="ghost" size="sm" className="gap-1.5 px-2 text-[13px]" onPress={() => setCreating(false)}>
              <ArrowLeft size={14} aria-hidden />
              Lier un ticket existant
            </Button>
          </div>
        )}
        <div className="px-4 pt-2 empty:hidden"><ConnectNotice compact /></div>
        <TicketForm
          threads={threads}
          title={q || (short ? selection : (thread?.subject ?? ""))}
          typed={Boolean(q || short)}
          epic={target.epic}
          text={withoutMentions((!short && selection) || text).trim().slice(0, 8000)}
          onDone={(key) =>
            window.setTimeout(() => {
              onClose();
              if (!thread) navigate(`/projets?ticket=${key}`);
            }, 700)
          }
        />
      </>
    );
  }

  const link = async (row: Row, stay: boolean) => {
    if (linking || !thread) return;
    setLinking(row.key);
    setError(null);
    try {
      for (const t of threads) await linkTicket(t, { key: row.key, title: row.title, category: row.category });
      if (!stay) return onClose();
      setQuery("");
      inputRef.current?.focus();
    } catch (err) {
      setError(errorText(err));
    }
    setLinking(null);
  };

  const run = (index: number, stay = false) => {
    if (index === createAt) return setCreating(true);
    const row = rows[index > createAt ? index - 1 : index];
    if (row) void link(row, stay);
  };

  const rowClass = "h-auto min-h-11 w-full justify-start gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] font-normal md:min-h-9";
  const rowStyle = (i: number) => ({ background: !isMobile && i === active ? "var(--surface-2)" : "transparent" });
  const createRow = (
    <Button
      key="create"
      variant="ghost"
      data-active={active === createAt || undefined}
      className={rowClass}
      style={rowStyle(createAt)}
      isDisabled={status !== "connected"}
      onPress={() => setCreating(true)}
    >
      <Plus size={14} aria-hidden style={{ width: 14, height: 14, flexShrink: 0, color: "var(--text-muted)" }} />
      <span className="min-w-0 flex-1 truncate" style={{ color: "var(--text-primary)" }}>
        {q ? `Créer « ${q} »` : threads.length > 1 ? `Créer un ticket depuis ces ${threads.length} mails` : "Créer un ticket depuis ce mail"}
      </span>
    </Button>
  );
  const items = rows.map((row, n) => {
    const i = n >= createAt ? n + 1 : n;
    return (
      <Button
        key={row.key}
        variant="ghost"
        data-active={active === i || undefined}
        aria-label={`Lier ${row.key} : ${row.title}`}
        className={rowClass}
        style={rowStyle(i)}
        isDisabled={linking !== null}
        onPress={() => void link(row, false)}
      >
        <StateIcon category={row.category} />
        <TicketKey>{row.key}</TicketKey>
        <span className="min-w-0 flex-1 truncate" style={{ color: "var(--text-primary)" }}>{row.title}</span>
        {row.hint && <span className="max-md:hidden max-w-[35%] shrink-0 truncate text-[11.5px]" style={{ color: "var(--text-muted)" }}>{row.hint}</span>}
      </Button>
    );
  });

  return (
    <>
      <div className="flex items-center gap-1 border-b px-3 py-2" style={{ borderColor: "var(--border-subtle)" }}>
        <Input
          ref={inputRef}
          autoFocus={!isMobile && !focusDone}
          value={query}
          startContent={<MagnifyingGlass size={15} aria-hidden />}
          placeholder="Clé, adresse ou mots du ticket"
          aria-label="Chercher un ticket à lier"
          autoComplete="off"
          wrapperClassName="min-w-0 flex-1"
          className="border-transparent bg-transparent focus:border-transparent focus:ring-0 max-md:text-base"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => (e.key === "ArrowDown" ? (a + 1) % count : a <= 0 ? count - 1 : a - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (e.repeat) return;
              // Tant que la recherche court, « Créer » est seul dans la liste : Entrée partirait sur un doublon.
              if (searching && active === createAt) return;
              run(active, e.ctrlKey || e.metaKey);
            }
          }}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2" ref={listRef}>
        <div className="px-1 pb-2 empty:hidden"><ConnectNotice compact /></div>
        {linked.length > 0 && (
          <section aria-label="Tickets liés à ce mail" className="mb-2 border-b pb-2" style={{ borderColor: "var(--border-subtle)" }}>
            {linked.map((l) => (
              <LinkedTicket key={l.key} link={l} onLeave={onClose} autoFocusDone={focusDone && l === toFinish} />
            ))}
          </section>
        )}
        {target.mode === "done" && !toFinish && !q && (
          <p role="status" className="px-2.5 pb-1.5 text-[13px]" style={{ color: "var(--text-muted)" }}>
            {linked.length ? "Tout ce qui est lié ici est terminé." : "Aucun ticket lié à terminer."}
          </p>
        )}
        {items.slice(0, createAt)}
        {createRow}
        {items.slice(createAt)}
        <p role="status" className="px-2.5 pt-1.5 text-xs empty:hidden" style={{ color: error || search.error ? "var(--color-danger)" : "var(--text-muted)" }}>
          {error ?? (searching ? "Recherche dans Numérisk…" : search.error ? errorText(search.error) : q.length >= 2 && !rows.length && status === "connected" ? "Aucun ticket ne correspond." : "")}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-3 border-t px-4 py-2 text-xs max-md:hidden" style={{ borderColor: "var(--border-subtle)", color: "var(--text-muted)" }}>
        <span className="flex items-center gap-1"><Kbd>↑</Kbd><Kbd>↓</Kbd> choisir</span>
        <span className="flex items-center gap-1"><Kbd>↵</Kbd> lier</span>
        <span className="flex items-center gap-1"><Kbd>{MOD_KEY}</Kbd><Kbd>↵</Kbd> lier et continuer</span>
      </div>
    </>
  );
}

/** Panneau rapide : lier un mail à un ticket Numérisk, en créer un, ou terminer ceux qu'il porte. */
export function TicketPanel({ target, onClose }: { target: TicketPanelTarget; onClose: () => void }) {
  const isMobile = useIsMobile();
  useEffect(() => {
    // En capture : l'infobulle du bouton focalisé avalerait Échap, et le bouton resterait armé sous la touche suivante.
    const onKey = (e: KeyboardEvent) => {
      const at = document.activeElement;
      if (e.key !== "Escape" || at?.getAttribute("aria-expanded") === "true" || at?.closest("[data-mail-confirm]")) return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  const title = target.thread ? "Ticket Numérisk" : "Nouveau ticket Numérisk";
  const others = target.others?.length ?? 0;
  if (isMobile) {
    return (
      <MobileSheet isOpen onClose={onClose} title={title} size="lg">
        <div data-ticket-panel className="-m-4 flex h-[calc(100%+2rem)] flex-col">
          <Body target={target} onClose={onClose} />
        </div>
      </MobileSheet>
    );
  }
  return (
    <Modal isOpen onOpenChange={(open) => !open && onClose()} size="lg" className="max-w-xl overflow-hidden p-0">
      <div data-ticket-panel className="-mx-6 -my-4 flex max-h-[min(80vh,680px)] flex-col">
        <div className="flex min-w-0 items-center gap-2 px-4 pt-3">
          <LinkSimple size={15} aria-hidden className="shrink-0" style={{ color: "var(--text-muted)" }} />
          <h2 className="shrink-0 text-sm font-semibold" style={{ color: "var(--text-primary)" }}>{title}</h2>
          <span className="min-w-0 flex-1 truncate text-[12.5px]" style={{ color: "var(--text-muted)" }}>{others ? `${others + 1} mails · ` : ""}{target.thread?.subject}</span>
          <Button variant="ghost" size="icon" aria-label="Fermer" className="-mr-1.5 shrink-0" onPress={onClose}>
            <X size={14} aria-hidden />
          </Button>
        </div>
        <Body target={target} onClose={onClose} />
      </div>
    </Modal>
  );
}
