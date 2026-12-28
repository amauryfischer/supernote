/** Couleurs de texte d'un mail ordinaire : lesquelles valent de l'encre, et comment garder lisibles celles qui distinguent. */

export type Rgb = readonly [number, number, number];

export const NO_COLOR = new Set(["", "inherit", "initial", "unset", "revert", "currentcolor"]);

/** Luminances des fonds teintés les moins favorables, toutes personnes confondues (`.sn-voice[data-open]`, globals.css). */
const TINT_LIGHT = 0.871;
const TINT_DARK = 0.0169;
const READABLE = 4.5;

export function channels(color: string): [number, number, number, number] | null {
  const [r, g, b, a = 1] = /^rgba?\(([^)]+)\)$/.exec(color)?.[1]!.split(/[\s,/]+/).map(Number) ?? [];
  return r === undefined || g === undefined || b === undefined ? null : [r, g, b, a];
}

/** Noir ou gris foncé : l'encre de l'app peut le remplacer sans rien perdre. */
export function isDarkInk(color: string): boolean {
  const c = color.toLowerCase();
  if (NO_COLOR.has(c) || c === "black" || c === "windowtext" || c === "canvastext") return true;
  const v = channels(c);
  if (!v) return false;
  const rgb = v.slice(0, 3);
  return v[3] >= 0.6 && Math.max(...rgb) <= 102 && Math.max(...rgb) - Math.min(...rgb) <= 24;
}

let pen: CanvasRenderingContext2D | null | undefined;
const UNREAD = "#010203";

/** Couleur opaque, quelle que soit son écriture (`red`, `rgb()`, `hsl()`) ; `null` si translucide ou illisible. */
export function rgbOf(color: string): Rgb | null {
  pen ??= document.createElement("canvas").getContext("2d");
  if (!pen) return null;
  pen.fillStyle = UNREAD;
  pen.fillStyle = color;
  const hex = String(pen.fillStyle);
  if (hex === UNREAD || !/^#[0-9a-f]{6}$/.test(hex)) return null;
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((c) => (c <= 10 ? c / 3294.6 : ((c / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

function toHsl([r, g, b]: Rgb): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 510;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, d / 255 / (1 - Math.abs(2 * l - 1)), l];
}

function fromHsl(h: number, s: number, l: number): Rgb {
  const channel = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [channel(0), channel(8), channel(4)];
}

/** Bleu ou gris-bleu foncé des thèmes Office (#1F497D, #002060, #44546A) : l'encre par défaut de bien des Outlook. */
export function isOfficeInk(rgb: Rgb): boolean {
  const [h] = toHsl(rgb);
  return rgb[2] === Math.max(...rgb) && rgb[2] <= 160 && h >= 195 && h <= 245 && contrast(luminance(rgb), 1) >= 7;
}

/**
 * Même teinte, clarté réglée pour rester lisible sur le fond teinté, en clair et en sombre. `null` si l'auteur
 * l'écrivait pour un autre fond (blanc, jaune pâle) ou si elle finirait en blanc ou en noir.
 */
export function readableInk(rgb: Rgb): string | null {
  if (contrast(luminance(rgb), 1) < 1.5) return null;
  const [h, s, start] = toHsl(rgb);
  const fit = (ground: number, step: number): string | null => {
    for (let l = start; l >= 0.12 && l <= 0.88; l += step) {
      const c = fromHsl(h, s, l);
      if (contrast(luminance(c), ground) >= READABLE) return `rgb(${c.join(", ")})`;
    }
    return null;
  };
  const light = fit(TINT_LIGHT, -0.01);
  const dark = fit(TINT_DARK, 0.01);
  return light && dark && `light-dark(${light}, ${dark})`;
}
