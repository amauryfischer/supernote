/**
 * Dossier des pièces jointes d'une note : `<dossier de la note>/_attachments/`.
 *
 * Créé automatiquement au collage/dépôt d'un fichier (cf. vault-file-adapter).
 * C'est un dossier technique : il n'a rien à faire dans l'arborescence des
 * notes ni dans les destinations de déplacement.
 */

export const ATTACHMENTS_DIR = "_attachments";

/** Vrai si le chemin EST le dossier de pièces jointes ou vit dedans. */
export function isAttachmentPath(path: string): boolean {
  if (!path) return false;
  return (
    path === ATTACHMENTS_DIR ||
    path.startsWith(`${ATTACHMENTS_DIR}/`) ||
    path.endsWith(`/${ATTACHMENTS_DIR}`) ||
    path.includes(`/${ATTACHMENTS_DIR}/`)
  );
}

/**
 * Pièce jointe (PDF, Office, image déposée…) dont la ligne ET les octets suivent
 * la synchro en ligne. Exclus : pointeurs Google (propres à chaque appareil, la
 * synchro Drive les recrée et suffixerait un doublon), images de note
 * (`_attachments/`, transportées par l'éditeur) et montages (autre salon).
 */
export function isSyncedAttachment(filePath: string, fields: Record<string, unknown> | undefined): boolean {
  return (
    typeof fields?.["attachmentFile"] === "string" &&
    !/\.(md|markdown|gdoc|gsheet|gslides)$/i.test(filePath) &&
    !isAttachmentPath(filePath) &&
    !filePath.startsWith("@mounts/")
  );
}

/** Empreinte SHA-256 en hexadécimal, partagée par le worker et le thread principal. */
export async function sha256Hex(bytes: ArrayBuffer | Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Clé serveur des octets d'une pièce jointe : par contenu, pas par chemin. Un
 * fichier remplacé sous le même nom ne ressert jamais l'ancienne version, et un
 * renommage n'a rien à renvoyer. `@` : hors de l'espace des chemins du coffre.
 */
export function attachmentBlobKey(hash: string): string {
  return `@sha256/${hash}`;
}
