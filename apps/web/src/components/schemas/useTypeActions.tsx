"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ConfirmModal } from "@/components/shell";
import { trpc } from "@/lib/trpc/client";

/**
 * Dupliquer et supprimer un type, pour l'aperçu de /schemas (desktop) et
 * l'éditeur de schéma (seul écran du type sur mobile).
 */
export function useTypeActions(typeId: string, typeName: string, onDeleted?: () => void) {
  const router = useRouter();
  const utils = trpc.useUtils();
  const { data: ipcTypes } = trpc.schemas.list.useQuery({ search: undefined });
  const { data: countData } = trpc.entities.count.useQuery({ typeId }, { retry: false });
  const count = countData?.count;
  const ipcType = ipcTypes?.find((t) => t.id === typeId);
  const referrer = ipcTypes?.find(
    (t) => t.id !== typeId && t.fields.some((f) => f.type === "relation" && f.targetTypeId === typeId),
  );

  // Porté par l'id : l'aperçu change de type sans se remonter, un message ne doit pas suivre.
  const [notice, setNotice] = useState<{ typeId: string; text: string } | null>(null);
  const say = (text: string) => setNotice({ typeId, text });
  const [confirmFor, setConfirmFor] = useState<string | null>(null);
  const createSchema = trpc.schemas.create.useMutation();
  const updateSchema = trpc.schemas.update.useMutation();
  const deleteSchema = trpc.schemas.delete.useMutation();

  const duplicate = async () => {
    if (!ipcType || !ipcTypes) return;
    setNotice(null);
    const taken = new Set(ipcTypes.map((t) => t.name));
    let suffix = " (copie)";
    for (let i = 2; taken.has(ipcType.name + suffix); i++) suffix = ` (copie ${i})`;
    let createdId: string | undefined;
    try {
      const created = await createSchema.mutateAsync({
        name: ipcType.name + suffix,
        plural: ipcType.plural + suffix,
        icon: ipcType.icon ?? undefined,
        color: ipcType.color ?? undefined,
      });
      createdId = created.id;
      // CreateSchemaInput n'accepte pas de champs avec id : ils passent par update.
      await updateSchema.mutateAsync({ id: created.id, fields: ipcType.fields });
      await utils.schemas.list.invalidate();
      router.push(`/schemas/${created.id}`);
    } catch {
      // Pas de copie à moitié faite : un type sans champs resterait dans la liste.
      if (createdId) await deleteSchema.mutateAsync({ id: createdId }).catch(() => undefined);
      await utils.schemas.list.invalidate();
      say("Duplication impossible.");
    }
  };

  const askDelete = () => {
    // Inconnu = protégé : un type livré avec l'app est référencé par son id partout.
    if (!ipcType || ipcType.isSystem) {
      say("Ce type est livré avec Supernote : il ne se supprime pas.");
    } else if (count === undefined) {
      say("Le nombre d'entités n'est pas encore connu : réessayez dans un instant.");
    } else if (count > 0) {
      say(
        count > 1
          ? `Ce type contient ${count} entités : supprimez-les d'abord depuis la base.`
          : "Ce type contient 1 entité : supprimez-la d'abord depuis la base.",
      );
    } else if (referrer) {
      say(`Un champ du type « ${referrer.name} » pointe vers ce type : retirez-le d'abord.`);
    } else {
      setNotice(null);
      setConfirmFor(typeId);
    }
  };

  const doDelete = async () => {
    setConfirmFor(null);
    try {
      await deleteSchema.mutateAsync({ id: typeId });
      await utils.schemas.list.invalidate();
      onDeleted?.();
    } catch {
      say("Suppression impossible : des entités utilisent encore ce type.");
    }
  };

  return {
    count,
    ipcTypes,
    notice: notice?.typeId === typeId ? notice.text : null,
    duplicate,
    askDelete,
    canDuplicate: Boolean(ipcType) && !createSchema.isPending && !updateSchema.isPending,
    isDeleting: deleteSchema.isPending,
    confirmModal: (
      <ConfirmModal
        open={confirmFor === typeId}
        title={`Supprimer le type « ${typeName} » ?`}
        description="Ses champs et ses vues enregistrées sont supprimés avec lui. Il ne contient aucune entité."
        confirmLabel="Supprimer"
        destructive
        onConfirm={() => void doDelete()}
        onCancel={() => setConfirmFor(null)}
      />
    ),
  };
}
