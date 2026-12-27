"use client";

/**
 * useMailList — état + chargement de la LISTE d'emails (pane gauche).
 *
 * Regroupe ce qui était dispersé dans `app/mail/page.tsx` : items cumulés,
 * overlay de regroupement, labels, pagination, états de chargement, et les deux
 * chemins de lecture :
 *
 *  - MIRROR (inbox + coffre ouvert) : affichage instantané depuis le mirror
 *    local, puis reconciliation Gmail en tâche de fond et relecture ;
 *  - LIVE (recherche libre / mode limité) : `threads.list` Gmail paginé.
 *
 * La page garde la sélection (fil/groupe ouvert) : `onResetSelection` est appelé
 * au début d'un chargement pour que la page la purge elle-même.
 */

import { useCallback, useRef, useState } from "react";
import {
  getInboxCounts,
  listThreadSummariesPage,
  listLabels,
  type GmailLabel,
  type GmailLabelColor,
  type ThreadListItem,
} from "@/lib/gmail";
import {
  mirrorAvailable,
  mirrorListThreads,
  mirrorListLabels,
  mirrorSearchThreads,
  MAIL_SYNC_PROGRESS_EVENT,
} from "@/lib/mail-mirror";
import { isEmptyQuery, parseMailQuery } from "@/lib/mail-search";
import { syncMailbox, prefetchThreadBodies, PREFETCH_THREAD_COUNT } from "@/lib/mail-sync";
import { buildMailOverlay, type OverlayRow } from "@/lib/mail-overlay";

/** Requête Gmail par défaut (la boîte de réception = le flux « à gérer »). */
export const DEFAULT_MAIL_QUERY = "in:inbox";

/** Nombre de fils chargés par page (chargement initial + pagination). */
export const MAIL_PAGE_SIZE = 50;
/** Recherche et boîtes : ~40 unités de quota par fil, 25 fils tiennent dans un écran. */
const SEARCH_PAGE_SIZE = 25;

export interface UseMailListOptions {
  clientId: string;
  /** Compte Gmail connecté = clé de scoping du mirror. */
  accountId: string;
  /** Adresses « à moi » (exclues du regroupement par expéditeur). */
  selfAddresses: string[];
  /** Filtre d'onglet appliqué avant le regroupement (inbox / groupe / todo). */
  computeVisible: (items: ThreadListItem[]) => ThreadListItem[];
  /** Labels de l'onglet actif qui ne forment pas de groupe (cf. `buildMailOverlay`). */
  flatLabelIds: () => ReadonlySet<string>;
  /** Appelé au début d'un chargement : la page purge sa sélection. */
  onResetSelection: () => void;
}

export interface MailListApi {
  rows: OverlayRow[];
  setRows: React.Dispatch<React.SetStateAction<OverlayRow[]>>;
  cumItems: ThreadListItem[];
  setCumItems: React.Dispatch<React.SetStateAction<ThreadListItem[]>>;
  labelNames: Map<string, string>;
  labelColors: Map<string, GmailLabelColor>;
  listLoading: boolean;
  listError: string | null;
  setListError: (e: string | null) => void;
  nextPageToken: string | undefined;
  moreLoading: boolean;
  loadList: (q: string) => Promise<void>;
  /**
   * Resynchronise la boîte en tâche de fond (mirror uniquement) sans toucher à
   * la sélection ni afficher de squelette. No-op hors mirror.
   */
  refresh: () => Promise<void>;
  /** Relit le mirror local sans appeler Gmail. No-op (`[]`) hors mirror. */
  rereadMirror: () => Promise<ThreadListItem[]>;
  /** Fils en boîte côté Gmail quand le mirror n'en a copié qu'une partie (constat du dernier sync) ; sinon null. */
  truncatedTotal: number | null;
  loadMore: (q: string) => Promise<void>;
  /** Reconstruit l'overlay depuis un jeu d'items (filtre d'onglet appliqué). */
  rebuild: (items: ThreadListItem[]) => OverlayRow[];
  /**
   * Recherche INSTANTANÉE dans le mirror local (frappe au kilomètre). Renvoie
   * le nombre de fils trouvés, ou `null` si le mirror n'est pas disponible
   * ou ne sait pas évaluer la requête (l'appelant retombe alors sur la
   * recherche Gmail à la validation), `undefined` si une autre l'a remplacée.
   */
  searchLocal: (rawQuery: string) => Promise<number | null | undefined>;
  /**
   * Enregistre un label fraîchement créé (classement automatique) dans la table
   * locale, pour que les lignes l'affichent sans attendre le prochain sync.
   */
  addLabel: (label: GmailLabel) => void;
  removeLabel: (id: string) => void;
}

// Chaque relecture du miroir recrée toutes les lignes : on garde celles d'avant quand rien n'a changé,
// sinon les lignes mémoïsées se redessinent toutes à chaque ouverture de fil.
const jsonCache = new WeakMap<object, string>();
function jsonOf(o: object): string {
  let s = jsonCache.get(o);
  if (s === undefined) jsonCache.set(o, (s = JSON.stringify(o)));
  return s;
}

function keepUnchanged<T extends object>(prev: T[], next: T[], keyOf: (t: T) => string): T[] {
  if (next === prev || prev.length === 0) return next;
  const before = new Map(prev.map((t) => [keyOf(t), t]));
  let same = next.length === prev.length;
  const out = next.map((t, i) => {
    const old = before.get(keyOf(t));
    const kept = old !== undefined && jsonOf(old) === jsonOf(t) ? old : t;
    if (kept !== prev[i]) same = false;
    return kept;
  });
  return same ? prev : out;
}

const rowKeyOf = (r: OverlayRow) => (r.kind === "single" ? `t:${r.item.id}` : r.key);

function keepMap<V>(prev: Map<string, V>, next: Map<string, V>): Map<string, V> {
  if (prev.size !== next.size) return next;
  for (const [k, v] of next) if (!prev.has(k) || JSON.stringify(prev.get(k)) !== JSON.stringify(v)) return next;
  return prev;
}

export function useMailList({
  clientId,
  accountId,
  selfAddresses,
  computeVisible,
  flatLabelIds,
  onResetSelection,
}: UseMailListOptions): MailListApi {
  const [rows, setRowsRaw] = useState<OverlayRow[]>([]);
  const setRows = useCallback<React.Dispatch<React.SetStateAction<OverlayRow[]>>>(
    (next) => setRowsRaw((prev) => keepUnchanged(prev, typeof next === "function" ? next(prev) : next, rowKeyOf)),
    [],
  );
  const [cumItems, setCumItems] = useState<ThreadListItem[]>([]);
  const [labelNames, setLabelNames] = useState<Map<string, string>>(new Map());
  const [labelColors, setLabelColors] = useState<Map<string, GmailLabelColor>>(new Map());
  const [nextPageToken, setNextPageToken] = useState<string | undefined>(undefined);
  const [moreLoading, setMoreLoading] = useState(false);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [truncatedTotal, setTruncatedTotal] = useState<number | null>(null);
  // Anti-course : une réponse réseau plus lente qu'un souhait plus récent est
  // ignorée (jeton croissant par chargement).
  const loadReqRef = useRef(0);
  const localReqRef = useRef(0);

  const rebuild = useCallback(
    (items: ThreadListItem[]) =>
      buildMailOverlay(computeVisible(items), labelNames, selfAddresses, flatLabelIds()),
    [computeVisible, flatLabelIds, labelNames, selfAddresses],
  );

  const applyListData = useCallback(
    (items: ThreadListItem[], labels: GmailLabel[], nextToken: string | undefined) => {
      const names = new Map(labels.map((l) => [l.id, l.name]));
      setLabelNames((prev) => keepMap(prev, names));
      const colors = new Map(labels.flatMap((l) => (l.color ? [[l.id, l.color] as const] : [])));
      setLabelColors((prev) => keepMap(prev, colors));
      setCumItems(items);
      setNextPageToken(nextToken);
      setRows(buildMailOverlay(computeVisible(items), names, selfAddresses, flatLabelIds()));
    },
    [selfAddresses, computeVisible, flatLabelIds],
  );

  // Sync Gmail → mirror puis relecture ; `reqId` écarte une réponse dépassée.
  const syncAndReread = useCallback(
    async (reqId: number) => {
      const reread = async () => {
        const [items, labels] = await Promise.all([
          mirrorListThreads(accountId, { labelId: "INBOX", limit: 500 }),
          mirrorListLabels(accountId),
        ]);
        if (reqId !== loadReqRef.current) return null;
        applyListData(items, labels, undefined);
        return items;
      };
      // Une grosse passe s'étale pour tenir le quota : montrer les fils à mesure.
      const onProgress = () => {
        if (reqId !== loadReqRef.current) return;
        void reread()
          .then((items) => {
            if (items && items.length > 0) setListLoading(false);
          })
          .catch(() => undefined);
      };
      window.addEventListener(MAIL_SYNC_PROGRESS_EVENT, onProgress);
      try {
        await syncMailbox(clientId, accountId);
      } finally {
        window.removeEventListener(MAIL_SYNC_PROGRESS_EVENT, onProgress);
      }
      if (reqId !== loadReqRef.current) return;
      const items = await reread();
      if (!items) return;
      setListError(null);
      void prefetchThreadBodies(clientId, accountId, items.slice(0, PREFETCH_THREAD_COUNT).map((it) => it.id)).catch(
        (err) => console.warn("[mail] préchargement des corps échoué", err),
      );
      void getInboxCounts(clientId)
        .then((c) => {
          if (reqId === loadReqRef.current) {
            setTruncatedTotal(c.threadsTotal > items.length ? c.threadsTotal : null);
          }
        })
        .catch(() => {
          /* indicateur de troncature best-effort */
        });
    },
    [clientId, accountId, applyListData],
  );

  const fetchPage = useCallback(
    async (q: string, pageToken?: string) =>
      listThreadSummariesPage(clientId, q, {
        maxResults: q === DEFAULT_MAIL_QUERY ? MAIL_PAGE_SIZE : SEARCH_PAGE_SIZE,
        ...(pageToken ? { pageToken } : {}),
        known:
          mirrorAvailable() && accountId
            ? new Map((await mirrorListThreads(accountId, { limit: 500 }).catch(() => [])).map((it) => [it.id, it]))
            : undefined,
      }),
    [clientId, accountId],
  );

  const loadList = useCallback(
    async (q: string) => {
      const reqId = ++loadReqRef.current;
      ++localReqRef.current;
      setListError(null);
      onResetSelection();

      const canMirror = q === DEFAULT_MAIL_QUERY && mirrorAvailable() && !!accountId;
      if (!canMirror) setTruncatedTotal(null);

      if (canMirror) {
        // 1) Affichage immédiat depuis le mirror (inbox zero ⇒ liste courte).
        try {
          const [items, labels] = await Promise.all([
            mirrorListThreads(accountId, { labelId: "INBOX", limit: 500 }),
            mirrorListLabels(accountId),
          ]);
          if (reqId !== loadReqRef.current) return;
          if (items.length > 0) {
            applyListData(items, labels, undefined);
            setListLoading(false);
          } else {
            setListLoading(true); // mirror vide → on attend le 1er sync
          }
        } catch {
          setListLoading(true); // mirror illisible → le sync reconstruit
        }
        // 2) Reconciliation en arrière-plan puis relecture du mirror.
        void syncAndReread(reqId)
          .catch(async (err) => {
            if (reqId !== loadReqRef.current) return;
            // Le salon a pu remplir le mirror pendant la synchro échouée (l'événement
            // de réception est ignoré tant qu'un chargement tourne) : on le relit avant d'afficher l'erreur.
            const late = await Promise.all([
              mirrorListThreads(accountId, { labelId: "INBOX", limit: 500 }),
              mirrorListLabels(accountId),
            ]).catch(() => null);
            if (reqId !== loadReqRef.current) return;
            if (late && late[0].length > 0) {
              applyListData(late[0], late[1], undefined);
              return;
            }
            setRows((rs) => {
              // Mirror vide ET sync échoué → on remonte l'erreur ; sinon on
              // garde l'affichage mirror (offline-friendly).
              if (rs.length === 0) setListError(err instanceof Error ? err.message : String(err));
              return rs;
            });
          })
          .finally(() => {
            if (reqId === loadReqRef.current) setListLoading(false);
          });
        return;
      }

      // Fallback live (recherche libre, ou pas de worker / mode limité).
      setListLoading(true);
      try {
        const [page, labels] = await Promise.all([
          fetchPage(q),
          listLabels(clientId).catch(() => [] as GmailLabel[]),
        ]);
        if (reqId !== loadReqRef.current) return;
        applyListData(page.items, labels, page.nextPageToken);
      } catch (err) {
        if (reqId !== loadReqRef.current) return;
        setListError(err instanceof Error ? err.message : String(err));
      } finally {
        if (reqId === loadReqRef.current) setListLoading(false);
      }
    },
    [clientId, accountId, applyListData, onResetSelection, syncAndReread, fetchPage],
  );

  const refresh = useCallback(async () => {
    if (!mirrorAvailable() || !accountId) return;
    await syncAndReread(++loadReqRef.current).catch(() => {
      /* hors ligne ou jeton absent : on garde l'affichage courant */
    });
  }, [accountId, syncAndReread]);

  const rereadMirror = useCallback(async (): Promise<ThreadListItem[]> => {
    if (!mirrorAvailable() || !accountId) return [];
    // Sans prendre un nouveau jeton : le salon arrive pendant une synchro, dont la relecture finale doit passer.
    const reqId = loadReqRef.current;
    const [items, labels] = await Promise.all([
      mirrorListThreads(accountId, { labelId: "INBOX", limit: 500 }),
      mirrorListLabels(accountId),
    ]);
    if (reqId !== loadReqRef.current) return [];
    applyListData(items, labels, undefined);
    setListError(null);
    return items;
  }, [accountId, applyListData]);

  // Page suivante : APPEND aux items cumulés puis RECONSTRUCTION de l'overlay sur
  // l'ensemble (sinon le regroupement serait calculé page par page, donc faux).
  // Déduplication par id (Gmail peut renvoyer un fil déjà vu en bord de page).
  const loadMore = useCallback(
    async (q: string) => {
      if (!nextPageToken || moreLoading) return;
      setMoreLoading(true);
      setListError(null);
      try {
        const page = await fetchPage(q, nextPageToken);
        setCumItems((prev) => {
          const seen = new Set(prev.map((it) => it.id));
          const merged = [...prev, ...page.items.filter((it) => !seen.has(it.id))];
          setRows(buildMailOverlay(computeVisible(merged), labelNames, selfAddresses, flatLabelIds()));
          return merged;
        });
        setNextPageToken(page.nextPageToken);
      } catch (err) {
        setListError(err instanceof Error ? err.message : String(err));
      } finally {
        setMoreLoading(false);
      }
    },
    [fetchPage, nextPageToken, moreLoading, labelNames, selfAddresses, computeVisible, flatLabelIds],
  );

  // Recherche locale : filtres analysés côté client, `label:` résolu en ids via
  // la table des labels déjà chargée. Les résultats REMPLACENT les lignes sans
  // toucher à `cumItems` — quitter la recherche restaure la boîte sans refetch.
  const searchLocal = useCallback(
    async (rawQuery: string): Promise<number | null | undefined> => {
      const reqId = ++localReqRef.current;
      const parsed = parseMailQuery(rawQuery);
      if (!mirrorAvailable() || !accountId || parsed.gmailOnly || isEmptyQuery(rawQuery)) return null;
      // Une relecture de fond encore en vol écraserait les résultats de recherche.
      ++loadReqRef.current;
      const nameToId = new Map<string, string>();
      for (const [id, name] of labelNames) nameToId.set(name.toLowerCase(), id);
      const labelIds = parsed.label.map((n) => nameToId.get(n) ?? n);
      try {
        const items = await mirrorSearchThreads(accountId, {
          terms: parsed.terms,
          from: parsed.from,
          to: parsed.to,
          subject: parsed.subject,
          labelIds,
          ...(parsed.isUnread ? { isUnread: true } : {}),
          ...(parsed.isRead ? { isRead: true } : {}),
          ...(parsed.isStarred ? { isStarred: true } : {}),
          ...(parsed.hasAttachment ? { hasAttachment: true } : {}),
          ...(parsed.after !== undefined ? { after: parsed.after } : {}),
          ...(parsed.before !== undefined ? { before: parsed.before } : {}),
          limit: 200,
        });
        if (reqId !== localReqRef.current) return undefined;
        // Pas de `computeVisible` ici : une recherche doit trouver AUSSI ce qui
        // est routé dans un groupe ou converti en tâche — sinon on cherche dans
        // une boîte amputée sans le dire.
        setRows(buildMailOverlay(items, labelNames, selfAddresses));
        setNextPageToken(undefined);
        setListError(null);
        setListLoading(false);
        return items.length;
      } catch {
        return reqId === localReqRef.current ? null : undefined;
      }
    },
    [accountId, labelNames, selfAddresses],
  );

  const addLabel = useCallback((label: GmailLabel) => {
    setLabelNames((prev) => {
      if (prev.get(label.id) === label.name) return prev;
      const next = new Map(prev);
      next.set(label.id, label.name);
      return next;
    });
    if (label.color) {
      setLabelColors((prev) => {
        const next = new Map(prev);
        next.set(label.id, label.color!);
        return next;
      });
    }
  }, []);

  const removeLabel = useCallback((id: string) => {
    const without = <T,>(prev: Map<string, T>) => {
      if (!prev.has(id)) return prev;
      const next = new Map(prev);
      next.delete(id);
      return next;
    };
    setLabelNames(without);
    setLabelColors(without);
  }, []);

  return {
    rows,
    setRows,
    cumItems,
    setCumItems,
    labelNames,
    labelColors,
    listLoading,
    listError,
    setListError,
    nextPageToken,
    moreLoading,
    loadList,
    refresh,
    rereadMirror,
    truncatedTotal,
    loadMore,
    rebuild,
    searchLocal,
    addLabel,
    removeLabel,
  };
}
