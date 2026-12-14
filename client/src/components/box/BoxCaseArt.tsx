import type { CSSProperties } from "react";
import type { BoxTokenDto } from "../../lib/api";
import { initials } from "../../lib/format";

/** The open case, cropped from the 1080² render to its own bounds (802×788). */
export const CASE_ART = "/case/case-open.webp";

/**
 * Top edge of the case's front wall, as [x, y] in percent of the cropped image,
 * traced from the render where the green interior meets the grey wall. The
 * perspective makes it dip in the middle and climb to the right.
 *
 * It does two jobs: everything below it is the front layer drawn over the
 * logos, and each logo's height comes from it. A new render means a new trace.
 */
const RIM: ReadonlyArray<readonly [number, number]> = [
  [0, 57.6],
  [21.9, 57.4],
  [36.9, 58.8],
  [59.4, 56.6],
  [66.8, 56.0],
  [79.3, 53.9],
  [88.0, 54.2],
  [100, 54.4],
];

const FRONT_CLIP = `polygon(${RIM.map(([x, y]) => `${x}% ${y}%`).join(", ")}, 100% 100%, 0% 100%)`;

/** Rim height at `x`, interpolated between traced points. */
function rimAt(x: number): number {
  for (let i = 1; i < RIM.length; i += 1) {
    const [x0, y0] = RIM[i - 1]!;
    const [x1, y1] = RIM[i]!;
    if (x <= x1) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  }
  return RIM[RIM.length - 1]![1];
}

/** Logo diameter, in percent of the case width. */
const LOGO = 17;
/** Logo centres across the opening; the middle ones sit a little higher. */
const SLOTS: Record<number, ReadonlyArray<{ x: number; lift: number }>> = {
  1: [{ x: 57, lift: 3 }],
  2: [{ x: 46, lift: 2 }, { x: 68, lift: 3 }],
  3: [{ x: 38, lift: 1 }, { x: 58, lift: 4 }, { x: 77, lift: 2 }],
  4: [{ x: 33, lift: 0.5 }, { x: 49, lift: 4 }, { x: 65, lift: 3.5 }, { x: 80, lift: 1 }],
};

/** A small tilt per token, so a box always lands the same way and no two alike. */
function tilt(mint: string): number {
  let hash = 0;
  for (let i = 0; i < mint.length; i += 1) hash = (hash * 31 + mint.charCodeAt(i)) >>> 0;
  return (hash % 17) - 8;
}

function slotStyle(slot: { x: number; lift: number }, mint: string): CSSProperties {
  // The case is wider than tall (802 / 788), so a width-percent size is
  // a little taller in height-percent.
  const height = LOGO * (802 / 788);
  // About a quarter of each logo hides behind the front wall.
  const centerY = rimAt(slot.x) - height * 0.25 - slot.lift;
  return {
    left: `${slot.x - LOGO / 2}%`,
    top: `${centerY - height / 2}%`,
    width: `${LOGO}%`,
    // A variable, not a transform, so hover lifts compose with the tilt.
    ["--tilt" as string]: `${tilt(mint)}deg`,
  };
}

/**
 * The open case with the box's own token logos inside it, on the marketplace
 * card and the box page. The case is drawn twice, the second copy clipped to
 * the front wall and stacked above the logos, so they read as sitting in it.
 *
 * With `rings`, each coin's border fills with how much of that token has
 * unlocked, so the case doubles as a vesting readout.
 */
export function BoxCaseArt({
  tokens,
  rings = false,
  activeMint = null,
  onHover,
}: {
  tokens: BoxTokenDto[];
  rings?: boolean;
  /** The coin lifted out of the case, e.g. while its legend chip is hovered. */
  activeMint?: string | null;
  /** Makes the coins hoverable; called with null when the pointer leaves. */
  onHover?: (mint: string | null) => void;
}) {
  const shown = tokens.slice(0, 4);
  const slots = SLOTS[shown.length] ?? [];

  return (
    <div className="case-art" aria-hidden>
      <div className="case-art__case">
        <img className="case-art__layer" src={CASE_ART} alt="" loading="lazy" />
        {shown.map((token, index) => (
          <span
            key={token.mint}
            className={[
              "case-art__coin",
              rings ? "case-art__coin--ring" : "",
              token.mint === activeMint ? "case-art__coin--active" : "",
            ].join(" ")}
            style={{
              ...slotStyle(slots[index]!, token.mint),
              ["--unlocked" as string]: Math.min(1, Math.max(0, token.unlockedFraction)),
              ["--i" as string]: index,
            }}
            onPointerEnter={onHover ? () => onHover(token.mint) : undefined}
            onPointerLeave={onHover ? () => onHover(null) : undefined}
          >
            <span className="case-art__face">
              {token.image ? (
                <img src={token.image} alt="" loading="lazy" />
              ) : (
                <span className="case-art__initials">{initials(token.symbol).slice(0, 3)}</span>
              )}
            </span>
          </span>
        ))}
        <img
          className="case-art__layer"
          src={CASE_ART}
          alt=""
          loading="lazy"
          style={{ clipPath: FRONT_CLIP }}
        />
      </div>
    </div>
  );
}
