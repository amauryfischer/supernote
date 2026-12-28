/** Nouveau message à cette adresse : brouillon dans Supernote, sinon l'application mail de l'appareil. */
export function composeHref(email: string, gmailConnected: boolean): string {
  return gmailConnected ? `/mail?compose=1&to=${encodeURIComponent(email)}` : `mailto:${email}`;
}

/** Deterministic hue from a string (for avatar background). */
export function nameToHue(name: string): number {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  return Math.abs(hash) % 360;
}

const nameWords = (text: string) =>
  text.split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, "")).filter(Boolean);

/** Initiales (2 signes au plus) ; ni la ponctuation ni une précision entre parenthèses n'en font partie. */
export function getInitials(name: string): string {
  const bare = nameWords(name.replace(/\([^)]*\)?/g, " "));
  const words = bare.length ? bare : nameWords(name);
  if (words.length < 2) return (words[0] ?? name.trim()).slice(0, 2).toUpperCase();
  return (words[0]![0]! + words.at(-1)![0]!).toUpperCase();
}

/** Avatar background style using oklch deterministic color. */
export function avatarStyle(name: string): { backgroundColor: string; color: string } {
  const hue = nameToHue(name);
  return {
    backgroundColor: `oklch(0.80 0.12 ${hue})`,
    color: `oklch(0.25 0.08 ${hue})`,
  };
}

/** Relative birthday string (e.g. "dans 3 mois", "dans 5 jours"). */
export function relativeBirthday(birthday: string | undefined, today = new Date()): string | null {
  if (!birthday) return null;
  const [, month, day] = birthday.split("-").map(Number);
  if (!month || !day) return null;

  const thisYear = new Date(today.getFullYear(), month - 1, day);
  const nextYear = new Date(today.getFullYear() + 1, month - 1, day);
  const next = thisYear < today ? nextYear : thisYear;

  const diff = Math.round((next.getTime() - today.getTime()) / 86_400_000);
  if (diff === 0) return "aujourd'hui !";
  if (diff === 1) return "demain";
  if (diff <= 7) return `dans ${diff} jours`;
  if (diff <= 30) return `dans ${Math.round(diff / 7)} sem.`;
  if (diff <= 60) return "dans 1 mois";
  const months = Math.round(diff / 30);
  return `dans ${months} mois`;
}

/** True if birthday is within 7 days. */
export function isBirthdaySoon(birthday: string | undefined, today = new Date()): boolean {
  if (!birthday) return false;
  const [, month, day] = birthday.split("-").map(Number);
  if (!month || !day) return false;
  const thisYear = new Date(today.getFullYear(), month - 1, day);
  const nextYear = new Date(today.getFullYear() + 1, month - 1, day);
  const next = thisYear < today ? nextYear : thisYear;
  const diff = Math.round((next.getTime() - today.getTime()) / 86_400_000);
  return diff <= 7;
}

/** Format a date string to locale (FR). */
export function formatDate(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString("fr-FR", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
