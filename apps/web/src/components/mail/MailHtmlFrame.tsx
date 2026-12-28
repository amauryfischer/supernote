"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { findTextRanges, paintHighlights, selectionWithin, MAIL_MARK } from "@/lib/mail-highlight";

const MAIL_FRAME_CSS = `
html, body { margin: 0; padding: 0; overflow: hidden; }
body { font-size: 14px; line-height: 1.5; overflow-wrap: break-word; }
#sn-root { transform-origin: 0 0; box-sizing: border-box; }
img { max-width: 100%; height: auto; }
pre { white-space: pre-wrap; word-break: break-word; }
blockquote { margin: 0.5em 0; padding-left: 0.75em; border-left: 2px solid rgb(128 128 128 / 0.4); }
::highlight(${MAIL_MARK}) { background-color: rgb(250 204 21 / 0.45); color: inherit; }
`;

/** Sur carte blanche, seules valent les règles claires du mail : ses couleurs pour fond sombre y seraient illisibles. */
function keepLightRules(sheet: { media?: MediaList; cssRules: CSSRuleList }): void {
  if (sheet.media)
    sheet.media.mediaText = sheet.media.mediaText
      .replace(/\(\s*prefers-color-scheme\s*:\s*dark\s*\)/gi, "(max-width: 0px)")
      .replace(/\(\s*prefers-color-scheme\s*:\s*light\s*\)/gi, "(min-width: 0px)");
  for (const rule of sheet.cssRules) if ("cssRules" in rule) keepLightRules(rule as CSSGroupingRule);
}

/**
 * Corps HTML d'un mail, déjà sanitizé, dans une iframe sandboxée : son CSS reste
 * confiné, ses media queries voient la largeur réelle. Pas de `allow-scripts`, donc
 * `allow-same-origin` sert juste au parent à mesurer le document. Un gabarit plus
 * large que la place disponible est réduit à l'échelle (comme Gmail mobile) plutôt
 * que tronqué ; la hauteur suit le contenu, images comprises.
 */
export function MailHtmlFrame({
  html,
  styles,
  templated,
  className,
  style,
  marks,
  onSelectText,
}: {
  html: string;
  styles: string;
  templated: boolean;
  className?: string;
  style?: CSSProperties;
  /** Passages surlignés, joints par \u0000 : une chaîne garde l'effet stable d'un rendu à l'autre. */
  marks?: string;
  onSelectText?: (text: string) => void;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(0);
  const [docVersion, setDocVersion] = useState(0);
  const setUpDoc = useRef<Document | null>(null);
  const onSelectRef = useRef(onSelectText);
  onSelectRef.current = onSelectText;
  const srcDoc = useMemo(
    () =>
      `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>${MAIL_FRAME_CSS}</style>${styles}</head><body><div id="sn-root" style="padding:0 12px">${html}</div></body></html>`,
    [html, styles],
  );

  useEffect(() => {
    const iframe = ref.current;
    if (!iframe) return;
    let cleanup = () => {};
    const setup = () => {
      cleanup();
      const doc = iframe.contentDocument;
      const root = doc?.getElementById("sn-root");
      if (!doc || !root) return;
      setUpDoc.current = doc;
      doc.body.style.fontFamily = getComputedStyle(iframe).fontFamily;
      const linkInk = doc.head.appendChild(doc.createElement("style"));
      // Mail simple : prend les couleurs de l'app. Même color-scheme que la page, sinon Chrome
      // peint l'iframe en blanc opaque.
      const wearTheme = () => {
        const cs = getComputedStyle(iframe);
        doc.documentElement.style.colorScheme = cs.colorScheme;
        doc.documentElement.style.setProperty("--sn-ink", cs.color);
        doc.body.style.color = cs.color;
        linkInk.textContent = `a{color:${cs.getPropertyValue("--accent")}}`;
      };
      const theme = new MutationObserver(wearTheme);
      if (templated) {
        for (const sheet of doc.styleSheets) keepLightRules(sheet);
        doc.documentElement.style.colorScheme = "light";
        doc.body.style.background = "#fff";
        doc.body.style.color = "#000";
      } else {
        wearTheme();
        theme.observe(document.documentElement, { attributeFilter: ["data-theme"] });
      }
      const fit = () => {
        root.style.width = "";
        root.style.transform = "";
        const avail = iframe.clientWidth;
        // scrollWidth s'arrête au bord droit du contenu : on rend la marge droite du conteneur,
        // sinon le gabarit mis à l'échelle déborde d'autant et perd sa symétrie.
        const padRight = parseFloat(getComputedStyle(root).paddingRight) || 0;
        const natural = root.scrollWidth > root.offsetWidth ? root.scrollWidth + padRight : root.offsetWidth;
        const scale = natural > avail && avail > 0 ? avail / natural : 1;
        if (scale < 1) {
          root.style.width = `${natural}px`;
          root.style.transform = `scale(${scale})`;
        }
        setHeight(Math.ceil(root.offsetHeight * scale));
      };
      fit();
      const View = doc.defaultView?.ResizeObserver ?? ResizeObserver;
      const inner = new View(fit);
      inner.observe(root);
      const outer = new ResizeObserver(fit);
      outer.observe(iframe);
      doc.querySelectorAll("img").forEach((img) => img.addEventListener("load", fit));
      // Un clic dans le corps donne le focus à l'iframe : sans ce relais, ses frappes n'atteignent jamais les raccourcis de la page.
      const relayKey = (e: KeyboardEvent) => {
        const relayed = new KeyboardEvent("keydown", {
          key: e.key,
          code: e.code,
          shiftKey: e.shiftKey,
          ctrlKey: e.ctrlKey,
          altKey: e.altKey,
          metaKey: e.metaKey,
          repeat: e.repeat,
          bubbles: true,
          cancelable: true,
        });
        if (!iframe.dispatchEvent(relayed)) e.preventDefault();
      };
      doc.addEventListener("keydown", relayKey);
      const relaySelection = () => onSelectRef.current?.(selectionWithin(root, doc.getSelection()));
      doc.addEventListener("selectionchange", relaySelection);
      setDocVersion((v) => v + 1);
      cleanup = () => {
        theme.disconnect();
        inner.disconnect();
        outer.disconnect();
        doc.removeEventListener("keydown", relayKey);
        doc.removeEventListener("selectionchange", relaySelection);
      };
    };
    iframe.addEventListener("load", setup);
    if (iframe.contentDocument?.readyState === "complete") setup();
    // `load` attend toutes les images : un serveur lent laisserait le texte masqué.
    // Borné : remonté sur un document déjà chargé, aucun nouveau document ne viendra.
    const deadline = performance.now() + 5000;
    let frame = requestAnimationFrame(function whenParsed(now) {
      const doc = iframe.contentDocument;
      // Reconnu à son adresse : quand cet effet part tard, le document vide de départ est déjà remplacé.
      if (doc?.URL === "about:srcdoc" && doc !== setUpDoc.current && doc.readyState !== "loading") setup();
      else if (now < deadline) frame = requestAnimationFrame(whenParsed);
    });
    const stopWaiting = () => cancelAnimationFrame(frame);
    iframe.addEventListener("load", stopWaiting);
    return () => {
      stopWaiting();
      iframe.removeEventListener("load", stopWaiting);
      iframe.removeEventListener("load", setup);
      cleanup();
    };
  }, [srcDoc, templated]);

  useEffect(() => {
    const doc = ref.current?.contentDocument;
    const root = doc?.getElementById("sn-root");
    if (!marks || !root) return undefined;
    return paintHighlights(doc?.defaultView, findTextRanges(root, marks.split("\u0000")));
  }, [marks, docVersion]);

  return (
    <iframe
      ref={ref}
      title="Contenu du message"
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      srcDoc={srcDoc}
      className={`block w-full border-0 ${className ?? ""}`}
      style={{ height, ...style }}
    />
  );
}
