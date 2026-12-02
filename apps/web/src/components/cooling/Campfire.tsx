import type { CSSProperties } from "react";

// Trajectoires fixes (pas de Math.random au rendu) : les braises gardent la même danse d'un rendu à l'autre.
const SPARKS = Array.from({ length: 16 }, (_, i) => ({
  x: ((i * 37) % 90) - 45,
  d: 2.1 + ((i * 13) % 10) / 6,
  delay: ((i * 29) % 26) / 10,
}));

/** Le foyer du feu de camp : bûches, flammes vivantes, braises qui montent. `flare` = le feu reprend quand on y jette quelque chose. */
export function Campfire({ flare = false, width = 132 }: { flare?: boolean; width?: number }) {
  return (
    <div className="sn-campfire" data-flare={flare || undefined} style={{ width }} aria-hidden>
      <div className="sn-campfire-glow" />
      {SPARKS.map((s, i) => (
        <span
          key={i}
          className="sn-spark"
          style={{ "--x": `${s.x}px`, "--d": `${s.d}s`, "--delay": `${s.delay}s` } as CSSProperties}
        />
      ))}
      <svg viewBox="0 0 120 110">
        <ellipse cx="60" cy="102" rx="44" ry="6" fill="oklch(0.12 0.01 50)" />
        <g className="sn-flame sn-flame--outer">
          <path d="M60 14C74 38 90 54 83 78C79 92 69 99 60 99C51 99 41 92 37 78C30 56 47 40 60 14Z" fill="oklch(0.66 0.19 42)" />
        </g>
        <g className="sn-flame sn-flame--mid">
          <path d="M60 36C70 52 79 64 74 81C71 91 66 96 60 96C54 96 49 91 46 81C42 66 51 54 60 36Z" fill="oklch(0.77 0.17 62)" />
        </g>
        <g className="sn-flame sn-flame--core">
          <path d="M60 58C66 68 70 75 67 85C65 91 63 93 60 93C57 93 55 91 53 85C51 76 55 68 60 58Z" fill="oklch(0.93 0.09 90)" />
        </g>
        <rect x="22" y="88" width="76" height="11" rx="5.5" fill="oklch(0.36 0.05 48)" transform="rotate(-14 60 94)" />
        <rect x="22" y="88" width="76" height="11" rx="5.5" fill="oklch(0.3 0.045 45)" transform="rotate(14 60 94)" />
        <circle cx="31" cy="99" r="2" fill="oklch(0.75 0.16 50)" />
        <circle cx="88" cy="98" r="1.6" fill="oklch(0.7 0.16 45)" />
      </svg>
    </div>
  );
}
