const COLUMNS_KEY = "supernote.mail.columns";

/** Volet « Dossier » déplié, choisi sur cet appareil. */
export function isDossierOpen(): boolean {
  try {
    return (JSON.parse(window.localStorage.getItem(COLUMNS_KEY) ?? "{}") as { dossier?: boolean } | null)?.dossier !== false;
  } catch {
    return true;
  }
}

export function setDossierOpen(dossier: boolean): void {
  try {
    window.localStorage.setItem(COLUMNS_KEY, JSON.stringify({ dossier }));
  } catch {
    /* préférence valable pour la session */
  }
}
