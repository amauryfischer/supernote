"use client";

import type { ReactNode } from "react";
import { Button } from "@supernote/ui";
import { Tray } from "@phosphor-icons/react";
import { shortcutKey } from "@/lib/mail-shortcuts";
import { DossierFlyout } from "./DossierColumn";
import type { MailColumnsState } from "./useMailColumns";
import type { MailFilter } from "./useMailFilters";

/** Écran mail sur ordinateur : filtres sur toute la largeur, puis liste, conversation, dossier. */
export function DossierLayout({ columns, filterBar, list, side, wide, toolbar, reader, dossier, rail, drafts, today }: {
  columns: MailColumnsState;
  filterBar: ReactNode;
  list: ReactNode;
  /** Groupe ouvert à côté d'une vue large. */
  side: ReactNode;
  /** Vue qui prend la place de la conversation tant qu'aucun fil n'est ouvert (Todo, sections…). */
  wide: boolean;
  toolbar: ReactNode;
  /** Fil ouvert, ou `null`. */
  reader: ReactNode;
  dossier: ReactNode;
  rail: ReactNode;
  drafts: ReactNode;
  today: ReactNode;
}) {
  const { widths, floating, listOpen, dossierOpen } = columns;
  const line = { borderColor: "var(--border)" };
  return (
    <div ref={columns.boxRef} className="flex h-full flex-col overflow-hidden">
      {filterBar}
      <div className="relative flex min-h-0 flex-1">
        {wide ? (
          <>
            <div className="min-w-0 flex-1 overflow-hidden">{list}</div>
            {side && <div className="min-w-0 flex-1 overflow-hidden border-l" style={line}>{side}</div>}
          </>
        ) : (
          <>
            {listOpen && (
              <section aria-label="Boîte mail" className="shrink-0 overflow-hidden border-r" style={{ width: widths.list, ...line }}>
                {side || list}
              </section>
            )}
            <section aria-label="Conversation" className="flex min-w-0 flex-1 flex-col overflow-hidden">
              {reader ? (
                <>
                  {toolbar}
                  <div className="min-h-0 flex-1">{reader}</div>
                </>
              ) : floating ? (
                <div className="h-full overflow-y-auto">{today}</div>
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-[13px]" style={{ color: "var(--text-muted)" }}>
                  <Tray size={26} aria-hidden />
                  <p>
                    Choisis un mail, ou parcours la liste avec {shortcutKey("next")} et {shortcutKey("prev")}.
                  </p>
                </div>
              )}
            </section>
          </>
        )}
        {drafts ? (
          <aside aria-label="Brouillons IA" className={`shrink-0 border-l ${floating ? "absolute inset-y-0 right-0 z-20" : ""}`} style={{ width: widths.dossier, background: "var(--surface-1)", ...line }}>
            {drafts}
          </aside>
        ) : floating ? (
          reader && dossierOpen && <DossierFlyout width={widths.dossier} onClose={columns.closeDossier}>{dossier}</DossierFlyout>
        ) : dossierOpen ? (
          <aside aria-label={reader ? "Dossier" : "Aujourd'hui"} className="shrink-0 overflow-y-auto overflow-x-hidden border-l" style={{ width: widths.dossier, background: "var(--surface-1)", ...line }}>
            {dossier}
          </aside>
        ) : (
          rail
        )}
      </div>
    </div>
  );
}

const EMPTY: Record<string, string> = {
  me: "Personne n'attend de réponse de ta part.",
  them: "Tu n'attends de réponse de personne.",
  unread: "Tout est lu.",
  star: "Aucune étoile. Touche t sur un mail pour en poser une.",
};

export function FilterEmpty({ filter, onLeave }: { filter: MailFilter; onLeave: () => void }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-14 text-center text-[13px]" style={{ color: "var(--text-secondary)" }}>
      <p>{EMPTY[filter] ?? "Plus aucun mail sous ce label."}</p>
      <Button variant="outline" size="sm" className="max-md:min-h-10" onPress={onLeave}>
        Revenir à la boîte
      </Button>
    </div>
  );
}
