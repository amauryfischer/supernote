/** Description d'un événement Google (texte ou HTML) : la lire, et y ajouter un sujet sans toucher au reste. */

const HTML = /<\/?[a-z][^>]*>/i;
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " " };

export function plainDescription(raw: string): string {
  if (!HTML.test(raw)) return raw;
  return raw
    .replace(/<a\b[^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/gis, (_, href: string, text: string) => (text.replace(/<[^>]+>/g, "").trim() === href ? href : `${text} (${href})`))
    .replace(/<li\b[^>]*>/gi, "• ")
    .replace(/<br\s*\/?>|<\/(?:p|div|li|h\d|ul|ol)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, name: string) => ENTITIES[name]!)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Rejouable : un sujet déjà présent n'est pas ajouté deux fois. */
export function appendTopic(raw: string, topic: string): string {
  if (!topic.trim() || plainDescription(raw).includes(topic.trim())) return raw;
  if (!raw.trim()) return topic.trim();
  return HTML.test(raw) ? `${raw}<br><br>${escapeHtml(topic.trim()).replace(/\n/g, "<br>")}` : `${raw.trimEnd()}\n\n${topic.trim()}`;
}

export const mailTopic = (text: string, threadId: string): string =>
  [text.trim(), `${window.location.origin}/mail?thread=${encodeURIComponent(threadId)}`].filter(Boolean).join("\n");

/** Mails cités dans une description, avec la ligne qui les annonce. */
export function mailsIn(raw: string): { threadId: string; label: string }[] {
  const lines = plainDescription(raw).split("\n");
  const seen = new Map<string, string>();
  lines.forEach((line, i) => {
    for (const m of line.matchAll(/\/mail\?thread=([\w%-]+)/g)) {
      const threadId = decodeURIComponent(m[1]!);
      if (!seen.has(threadId)) seen.set(threadId, (lines[i - 1] ?? "").replace(/^[•\-\s]+/, "").trim());
    }
  });
  return [...seen].map(([threadId, label]) => ({ threadId, label }));
}

if (import.meta.env.DEV) {
  const topic = "• A < B\nhttps://x.fr/mail?thread=t1";
  console.assert(appendTopic("", topic) === topic && appendTopic(appendTopic("Ordre", topic), topic) === `Ordre\n\n${topic}`);
  const html = appendTopic('<b>Ordre</b><br><a href="https://y.fr">lien</a>', topic);
  console.assert(html.startsWith('<b>Ordre</b><br><a href="https://y.fr">lien</a><br><br>• A &lt; B') && appendTopic(html, topic) === html);
  console.assert(mailsIn(html).length === 1 && mailsIn(html)[0]!.label === "A < B" && plainDescription(html).includes("lien (https://y.fr)"));
}
