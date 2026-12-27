const LAYOUT_KEY = "supernote.mail.layout";
const WAITING_KEY = "supernote.mail.waiting";
const COLUMNS_KEY = "supernote.mail.columns";

function readFlag(key: string, value: string): boolean {
  try {
    return window.localStorage.getItem(key) === value;
  } catch {
    return false;
  }
}

function writeFlag(key: string, value: string, on: boolean): void {
  try {
    if (on) window.localStorage.setItem(key, value);
    else window.localStorage.removeItem(key);
  } catch {
    /* préférence valable pour la session */
  }
}

/** « Ancien affichage » de /mail, choisi sur cet appareil. */
export const isLegacyMail = () => readFlag(LAYOUT_KEY, "legacy");
export const setLegacyMail = (on: boolean) => writeFlag(LAYOUT_KEY, "legacy", on);

/** Les mails « à toi » en tête de liste plutôt qu'à leur date. */
export const isWaitingFirst = () => readFlag(WAITING_KEY, "first");
export const setWaitingFirst = (on: boolean) => writeFlag(WAITING_KEY, "first", on);

/** Colonnes dépliées de l'écran mail. */
export interface MailColumns {
  list: boolean;
  dossier: boolean;
}

export function loadMailColumns(): MailColumns {
  try {
    const stored = JSON.parse(window.localStorage.getItem(COLUMNS_KEY) ?? "{}") as Partial<MailColumns> | null;
    return { list: stored?.list !== false, dossier: stored?.dossier !== false };
  } catch {
    return { list: true, dossier: true };
  }
}

export function saveMailColumns(columns: MailColumns): void {
  try {
    window.localStorage.setItem(COLUMNS_KEY, JSON.stringify(columns));
  } catch {
    /* préférence valable pour la session */
  }
}
