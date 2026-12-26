import type { AppSettings, GmailSettings, IaSettings, NotificationSettings } from "./types";

export const DEFAULT_SETTINGS: AppSettings = {
  general: {
    language: "fr",
    dateFormat: "DD/MM/YYYY",
  },
  ia: {
    ollamaModel: "gemma4:e4b",
  },
  editorShortcuts: {},
  notifications: {
    osNotifications: true,
    sounds: false,
    pushSubscribed: true,
    pushDefaultApplied: true,
  },
  googleDrive: {
    clientId: "",
    connectedEmail: "",
    driveRootFolderId: "",
  },
  gmail: {
    connectedEmail: "",
    aliases: [],
    signature: "",
    // Envoi immédiat : la fenêtre de 8 s rendait chaque réponse pénible.
    undoSendSeconds: 0,
    undoSendZeroApplied: true,
    followupDays: 3,
    autoLabel: false,
    // Unanimité par défaut : un tag faux fait SORTIR le fil de la boîte.
    autoLabelConfidence: "strict",
    listSummary: false,
    blockRemoteImages: false,
  },
};

// SettingsProvider persiste tout l'objet au montage : un ancien défaut s'est figé dans le localStorage et masquerait le défaut courant.
const RETIRED_DEFAULT_MODELS = new Set(["llama3.2", "qwen3.5:9b", "qwen3.5:4b"]);

export function migrateIa(ia: IaSettings): IaSettings {
  return RETIRED_DEFAULT_MODELS.has(ia.ollamaModel)
    ? { ...ia, ollamaModel: DEFAULT_SETTINGS.ia.ollamaModel }
    : ia;
}

// Une seule fois par appareil : le push est passé à "voulu" par défaut après coup, un appareil déjà installé a `pushDefaultApplied` absent (brut, avant fusion avec les défauts) et doit rattraper `pushSubscribed: true`.
export function migrateNotifications(
  n: NotificationSettings,
  rawPushDefaultApplied: boolean,
): NotificationSettings {
  return rawPushDefaultApplied
    ? n
    : { ...n, pushSubscribed: true, pushDefaultApplied: true };
}

// Une seule fois par appareil : un 8 stocké est l'ancien défaut, pas un choix — il passe à 0 ; toute autre valeur est gardée.
export function migrateGmail(g: GmailSettings, rawUndoSendZeroApplied: boolean): GmailSettings {
  if (rawUndoSendZeroApplied) return g;
  return { ...g, undoSendSeconds: g.undoSendSeconds === 8 ? 0 : g.undoSendSeconds, undoSendZeroApplied: true };
}
