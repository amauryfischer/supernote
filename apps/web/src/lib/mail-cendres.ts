/**
 * mail-cendres — un fil laissé mourir au feu de camp reçoit le label Gmail « Cendres »
 * et GARDE `INBOX` : il reste visible partout (Gmail, Shortwave), comme les labels Todo/….
 */

import { createLabel, listLabels } from "./gmail";

export const CENDRES_LABEL_NAME = "Cendres";

type LabelPairs = Iterable<readonly [string, string]>;

// Gmail tient les noms de label pour uniques sans égard à la casse.
export function resolveCendresLabelId(labels: LabelPairs): string | null {
  for (const [id, name] of labels) if (name.toLowerCase() === CENDRES_LABEL_NAME.toLowerCase()) return id;
  return null;
}

/** La liste locale peut être périmée : on relit Gmail avant de créer, sinon `createLabel` prendrait un 409. */
export async function ensureCendresLabel(clientId: string, known: LabelPairs): Promise<string> {
  const local = resolveCendresLabelId(known);
  if (local) return local;
  const remote = resolveCendresLabelId((await listLabels(clientId)).map((l) => [l.id, l.name] as const));
  return remote ?? (await createLabel(clientId, CENDRES_LABEL_NAME)).id;
}

export function cendresOps(labelId: string, ash: boolean): { addLabelIds: string[]; removeLabelIds: string[] } {
  return ash ? { addLabelIds: [labelId], removeLabelIds: [] } : { addLabelIds: [], removeLabelIds: [labelId] };
}

console.assert(cendresOps("L", true).removeLabelIds.length === 0 && !cendresOps("L", false).addLabelIds.includes("INBOX"));
console.assert(resolveCendresLabelId([["a", "Todo/1 Faire"], ["b", "cendres"]]) === "b" && resolveCendresLabelId([]) === null);
