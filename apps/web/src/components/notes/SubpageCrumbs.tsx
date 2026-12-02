"use client";

import { Fragment } from "react";
import Link from "next/link";
import { CaretRight } from "@phosphor-icons/react";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useNoteAncestors, type SubpageAncestor } from "./useSubpages";

const MOBILE_MAX_ANCESTORS = 3;

export function SubpageCrumbs({ parentId }: { parentId: string | null }) {
  const ancestors = useNoteAncestors(parentId);
  const isMobile = useIsMobile();
  if (ancestors.length === 0) return null;

  const collapsed = isMobile && ancestors.length > MOBILE_MAX_ANCESTORS;
  const hidden = collapsed ? ancestors.slice(1, -1) : [];
  const shown: Array<SubpageAncestor | "gap"> = collapsed
    ? [ancestors[0]!, "gap", ancestors[ancestors.length - 1]!]
    : ancestors;

  return shown.map((a) => (
    <Fragment key={a === "gap" ? "gap" : a.id}>
      <CaretRight size={11} weight="bold" aria-hidden style={{ opacity: 0.4 }} />
      {a === "gap" ? (
        <span
          role="img"
          aria-label={`Pages masquées : ${hidden.map((h) => h.title).join(", ")}`}
          title={hidden.map((h) => h.title).join(" › ")}
          className="inline-flex min-h-8 items-center px-1 md:min-h-0"
        >
          …
        </span>
      ) : (
        <Link
          href={`/notes/${a.id}?folder=${encodeURIComponent(a.folderPath)}`}
          className="inline-flex min-h-8 max-w-[10rem] items-center rounded px-1 py-0.5 transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)] md:min-h-0 md:max-w-[16rem]"
        >
          <span className="truncate">{a.title}</span>
        </Link>
      )}
    </Fragment>
  ));
}
