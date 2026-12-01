"use client";

import { useEffect, useState } from "react";
import { CaretRight, Folder, FolderPlus, HardDrive, Users, UsersThree, type Icon } from "@phosphor-icons/react";
import { Button, Input, Modal } from "@supernote/ui";
import { useIsMobile } from "@/hooks/useIsMobile";
import { createFolder, listChildFolders, listSharedDrives, listSharedWithMeFolders } from "@/lib/drive-sync/drive-api";

interface Crumb {
  id: string;
  name: string;
  /** Drive partagé qui contient le dossier. */
  driveId?: string;
}

interface DriveFolderBrowserProps {
  clientId: string;
  isOpen: boolean;
  onClose: () => void;
  /** Renvoie la raison d'un refus, affichée dans la fenêtre restée ouverte. */
  onPick: (folder: { id: string; path: string; driveId?: string }) => string | null;
  title?: string;
}

const PLACES: Crumb = { id: "places", name: "Drive" };
const SHARED_WITH_ME = "sharedWithMe";

async function listPlaces(clientId: string): Promise<Crumb[]> {
  // Un échec ici ne doit pas fermer l'accès à Mon Drive.
  const drives = await listSharedDrives(clientId).catch((err: unknown) => {
    console.warn("[drive-sync] Drives partagés indisponibles", err);
    return [];
  });
  return [
    { id: "root", name: "Mon Drive" },
    { id: SHARED_WITH_ME, name: "Partagés avec moi" },
    ...drives.map((d) => ({ ...d, driveId: d.id })),
  ];
}

const iconFor = (c: Crumb): Icon =>
  c.id === "root" ? HardDrive : c.id === SHARED_WITH_ME ? Users : c.id === c.driveId ? UsersThree : Folder;

/** Choix d'un dossier Drive (Mon Drive, partagés avec moi, Drives partagés), à la main : ni clé API ni script Google Picker, et ça marche sur mobile. */
export function DriveFolderBrowser({ clientId, isOpen, onClose, onPick, title = "Dossier Drive" }: DriveFolderBrowserProps) {
  const isMobile = useIsMobile();
  const [trail, setTrail] = useState<Crumb[]>([PLACES]);
  const [children, setChildren] = useState<Crumb[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const current = trail[trail.length - 1] ?? PLACES;
  const isVirtual = current.id === PLACES.id || current.id === SHARED_WITH_ME;

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setChildren(null);
    setError(null);
    const load =
      current.id === PLACES.id
        ? listPlaces(clientId)
        : current.id === SHARED_WITH_ME
          ? listSharedWithMeFolders(clientId)
          : listChildFolders(clientId, current.id, current.driveId);
    load
      .then((folders) => !cancelled && setChildren(folders))
      .catch((err: unknown) => !cancelled && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      cancelled = true;
    };
  }, [clientId, current.id, current.driveId, isOpen]);

  const create = async () => {
    const name = newName.trim();
    if (!name) return;
    try {
      const id = await createFolder(clientId, name, current.id);
      setNewName("");
      setTrail((t) => [...t, { id, name, driveId: current.driveId }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const path = trail.slice(1).map((c) => c.name).join(" / ");
  const pick = () => {
    const refused = onPick({ id: current.id, path, driveId: current.driveId });
    if (refused) setError(refused);
  };

  return (
    <Modal
      isOpen={isOpen}
      onOpenChange={(open) => !open && onClose()}
      title={title}
      size={isMobile ? "full" : "md"}
      footer={
        <div className="flex w-full items-center justify-end gap-2">
          <Button variant="ghost" size="sm" onPress={onClose}>Annuler</Button>
          {/* Une racine entière (Mon Drive, Drive partagé) ferait de chaque .md et de chaque Doc une note, toutes les 5 min. */}
          <Button size="sm" isDisabled={trail.length < 3} onPress={pick}>Choisir « {current.name} »</Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <nav aria-label="Chemin" className="flex flex-wrap items-center gap-0.5 text-sm">
          {trail.map((c, i) => (
            <span key={c.id} className="flex items-center gap-0.5">
              {i > 0 && <CaretRight size={12} style={{ color: "var(--text-muted)" }} aria-hidden />}
              <Button variant="ghost" size="sm" className="h-8 px-1.5" onPress={() => setTrail((t) => t.slice(0, i + 1))}>
                {c.name}
              </Button>
            </span>
          ))}
        </nav>

        <div className="max-h-[50vh] overflow-y-auto rounded-lg" style={{ backgroundColor: "var(--surface-2)" }}>
          {error ? (
            <p className="p-3 text-sm" style={{ color: "var(--color-danger)" }}>{error}</p>
          ) : !children ? (
            <p className="p-3 text-sm" style={{ color: "var(--text-muted)" }}>Chargement…</p>
          ) : !children.length ? (
            <p className="p-3 text-sm" style={{ color: "var(--text-muted)" }}>Aucun sous-dossier.</p>
          ) : (
            children.map((c) => {
              const ItemIcon = iconFor(c);
              return (
                <Button
                  key={c.id}
                  variant="ghost"
                  className="flex h-10 w-full items-center justify-start gap-2 rounded-none px-3"
                  onPress={() => setTrail((t) => [...t, { ...c, driveId: c.driveId ?? current.driveId }])}
                >
                  <ItemIcon size={16} aria-hidden />
                  <span className="truncate">{c.name}</span>
                </Button>
              );
            })
          )}
        </div>

        {!isVirtual && (
          <div className="flex items-center gap-2">
            <Input
              placeholder="Nouveau dossier ici"
              aria-label="Nom du nouveau dossier"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void create()}
              className="flex-1 text-sm"
            />
            <Button variant="outline" size="sm" className="flex items-center gap-1.5" onPress={() => void create()} isDisabled={!newName.trim()}>
              <FolderPlus size={14} /> Créer
            </Button>
          </div>
        )}
      </div>
    </Modal>
  );
}
