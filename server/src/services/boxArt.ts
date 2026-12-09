/**
 * Generated artwork for a Mystery Box NFT.
 *
 * The mints carry no on-chain metadata — `BoxState` is the record — so the
 * artwork is served by the API instead of an IPFS URI: an SVG built from the
 * box's own composition and seed. Each token symbol drifts on its own slow,
 * seeded path, so a box always looks like itself and no two boxes move alike.
 */
import type { BoxDto } from "./marketplace";

const SIZE = 512;
const CENTER = SIZE / 2;

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** HSL → `#rrggbb`; SVG 1.1 has no `hsl()` inside presentation attributes. */
function hex(hue: number, saturation: number, lightness: number): string {
  const h = ((hue % 360) + 360) % 360;
  const s = saturation / 100;
  const l = lightness / 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] =
    h < 60
      ? [c, x, 0]
      : h < 120
        ? [x, c, 0]
        : h < 180
          ? [0, c, x]
          : h < 240
            ? [0, x, c]
            : h < 300
              ? [x, 0, c]
              : [c, 0, x];
  const channel = (value: number) =>
    Math.round((value + m) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${channel(r!)}${channel(g!)}${channel(b!)}`;
}

/** Hex seed → bytes; an unreadable seed falls back to zeros (a steady art). */
function seedBytes(seed: string): Uint8Array {
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1) {
    bytes[i] = Number.parseInt(seed.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return bytes;
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Symbol length sets the type size: four chips of "USELESS" must still fit. */
function symbolSize(symbol: string): number {
  if (symbol.length <= 3) return 32;
  if (symbol.length <= 4) return 26;
  if (symbol.length <= 6) return 21;
  return 17;
}

/**
 * Demo baskets have no CoinGecko record, so the API's fallback symbol is a
 * truncated mint ("3ELE…LbD"). The readable prefix is enough on a chip.
 */
function ticker(symbol: string): string {
  return symbol.split("…")[0]!.slice(0, 10);
}

export function boxArtSvg(box: BoxDto): string {
  const seed = seedBytes(box.seed);
  const tokens = (box.tokens ?? []).slice(0, 4);
  const chips = tokens.length > 0
    ? tokens.map((token) => ({ label: ticker(token.symbol), weight: token.weightBps }))
    : [{ label: "BOX", weight: 10_000 }];
  // Weights are basis points on chain; a missing or zero weight falls back to an
  // even split so an old box still draws.
  const weightTotal = chips.reduce((sum, chip) => sum + chip.weight, 0) || 10_000;
  const count = chips.length;

  // Navy → steel, the app's own palette; the seed decides where in that range
  // the box sits, so boxes still differ without fighting the template.
  const hue = 205 + (seed[0]! % 45);
  const phase = (seed[1]! / 256) * Math.PI * 2;
  const crowd = count > 3;
  const ring = crowd ? 124 : 132;
  const base = crowd ? 58 : 68;

  // Area tracks the share, so a token bought with twice the SOL covers twice
  // the pixels. Capped by the gap between neighbouring chips so nothing
  // overlaps: a 70 % token next to a 10 % one still leaves daylight.
  const adjacent = 2 * ring * Math.sin(Math.PI / count);
  const maxRadius = Math.max(base * 0.7, (adjacent - 12) / 2);
  const radii = chips.map((chip) => {
    const share = chip.weight > 0 ? chip.weight / weightTotal : 1 / count;
    const scaled = base * Math.sqrt(share * count);
    return round(Math.min(maxRadius, Math.max(base * 0.5, scaled)));
  });

  const nodes = chips
    .map((chip, index) => {
      const chipRadius = radii[index]!;
      const angle = phase - Math.PI / 2 + (Math.PI * 2 * index) / count;
      const cx = round(CENTER + ring * Math.cos(angle));
      const cy = round(CENTER + ring * Math.sin(angle) * 0.88);
      const driftX = round(((seed[8 + index] ?? 0) % 29) - 14);
      const driftY = round(((seed[12 + index] ?? 0) % 29) - 14);
      const duration = round(11 + ((seed[16 + index] ?? 0) % 8));
      const begin = -round((seed[20 + index] ?? 0) % 11);
      const breathe = round(6 + ((seed[24 + index] ?? 0) % 5));
      const fontSize = Math.round(
        symbolSize(chip.label) * Math.min(1.25, Math.max(0.72, chipRadius / base)),
      );
      return `    <g transform="translate(${cx} ${cy})" opacity="0.95">
      <animateTransform attributeName="transform" type="translate" additive="sum"
        values="0 0; ${driftX} ${driftY}; 0 0" keyTimes="0;0.5;1"
        calcMode="spline" keySplines="0.42 0 0.58 1; 0.42 0 0.58 1"
        dur="${duration}s" begin="${begin}s" repeatCount="indefinite" />
      <animate attributeName="opacity" values="0.95;1;0.95" dur="${breathe}s"
        begin="${begin}s" repeatCount="indefinite" />
      <circle r="${chipRadius}" fill="#ffffff" fill-opacity="0.09"
        stroke="#ffffff" stroke-opacity="0.28" stroke-width="1.5" />
      <text text-anchor="middle" dominant-baseline="central"
        font-family="ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif"
        font-size="${fontSize}" font-weight="600" letter-spacing="0.5"
        fill="#ffffff">${escapeXml(chip.label)}</text>
    </g>`;
    })
    .join("\n");

  const label = chips.map((chip) => chip.label).join(" · ");
  const outerRing = round(ring + Math.max(...radii) + 22);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE} ${SIZE}" width="${SIZE}" height="${SIZE}" role="img" aria-label="Mystery box: ${escapeXml(label)}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${hex(hue, 30, 15)}" />
      <stop offset="1" stop-color="${hex(hue + 18, 42, 32)}" />
    </linearGradient>
    <radialGradient id="glow" cx="0.5" cy="0.32" r="0.62">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.22" />
      <stop offset="1" stop-color="#ffffff" stop-opacity="0" />
    </radialGradient>
  </defs>
  <rect width="${SIZE}" height="${SIZE}" fill="url(#bg)" />
  <rect width="${SIZE}" height="${SIZE}" fill="url(#glow)" />
  <circle cx="${CENTER}" cy="${CENTER}" r="${outerRing}" fill="none"
    stroke="#ffffff" stroke-opacity="0.08" stroke-width="1" stroke-dasharray="2 10" />
${nodes}
</svg>
`;
}
