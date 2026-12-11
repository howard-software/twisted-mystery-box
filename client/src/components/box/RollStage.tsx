import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

export interface StageToken {
  symbol: string;
  image: string | null;
  weightBps: number;
}

/** Decoy tickers the strips spin through. Visual only: the roll is already decided. */
const DECOYS = [
  "SOL", "JUP", "BONK", "WIF", "RAY", "PYTH", "JTO", "ORCA", "RNDR", "HNT", "TNSR",
  "MEW", "W", "POPCAT", "KMNO", "DRIFT", "ZEUS", "MOBILE", "INF", "SAMO",
];

/** Tiles before the winner. Enough that each strip is still moving fast at the start. */
const LEAD_TILES = 34;
const TILE = 104;
const GAP = 10;
/**
 * All strips start together; each runs a little longer than the one above, so
 * they land top to bottom, one beat apart.
 */
const FIRST_SPIN_MS = 1900;
const LANDING_GAP_MS = 450;
const HOLD_MS = 1100;

type Tier = "lime" | "amber" | "cyan" | "violet" | "plain";
const DECOY_TIERS: Tier[] = ["plain", "plain", "plain", "cyan", "plain", "violet", "plain", "amber"];

/** The winner's colour comes from its weight: the heaviest share glows lime. */
function winnerTier(weightBps: number): Tier {
  if (weightBps >= 3500) return "lime";
  if (weightBps >= 2500) return "amber";
  return "cyan";
}

interface Tile {
  symbol: string;
  image: string | null;
  tier: Tier;
}

function buildStrip(token: StageToken, seed: number, extra: string[]): Tile[] {
  const pool = [...new Set([...extra, ...DECOYS])].filter((symbol) => symbol !== token.symbol);
  let state = (seed + 7) * 2654435761;
  const next = () => (state = (state * 1103515245 + 12345) >>> 0);
  const tiles: Tile[] = [];
  for (let i = 0; i < LEAD_TILES; i += 1) {
    tiles.push({ symbol: pool[next() % pool.length] ?? "?", image: null, tier: DECOY_TIERS[next() % DECOY_TIERS.length]! });
  }
  tiles.push({ symbol: token.symbol, image: token.image, tier: winnerTier(token.weightBps) });
  // A few after the winner so a strip never shows an empty edge when it stops.
  for (let i = 0; i < 6; i += 1) {
    tiles.push({ symbol: pool[next() % pool.length] ?? "?", image: null, tier: "plain" });
  }
  return tiles;
}

const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

/**
 * The roll, hyped: every token gets its own horizontal strip, all spinning at
 * once under one centre marker. They land top to bottom; each overshoots a
 * touch, snaps to centre and pops. Click, Skip or Escape ends it; reduced
 * motion skips it.
 */
export function RollStage({ tokens, onDone }: { tokens: StageToken[]; onDone: () => void }) {
  const [landed, setLanded] = useState<boolean[]>(() => tokens.map(() => false));
  const [leaving, setLeaving] = useState(false);
  const stripRefs = useRef<Array<HTMLDivElement | null>>([]);
  const windowRef = useRef<HTMLDivElement>(null);
  const finished = useRef(false);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  const symbols = useMemo(() => tokens.map((token) => token.symbol), [tokens]);
  const strips = useMemo(() => tokens.map((token, i) => buildStrip(token, i, symbols)), [tokens, symbols]);
  const landedCount = landed.filter(Boolean).length;

  const finish = () => {
    if (finished.current) return;
    finished.current = true;
    onDoneRef.current();
  };

  // Skip on Escape. Capture phase on window, so the modal underneath never sees
  // the key and stays open.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      event.preventDefault();
      finish();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      finish();
      return;
    }
    let cancelled = false;
    const stopped = () => cancelled || finished.current;

    const spinOne = async (i: number, centre: number) => {
      const strip = stripRefs.current[i];
      if (!strip) return;
      // Stop a little off-centre, then snap: the "will it, won't it" beat.
      const miss = (((i * 37 + 11) % 9) - 4) * (TILE * 0.08);
      const spin = strip.animate(
        [{ transform: "translateX(0)" }, { transform: `translateX(${-(centre + miss)}px)` }],
        {
          duration: FIRST_SPIN_MS + i * LANDING_GAP_MS,
          easing: "cubic-bezier(0.06, 0.62, 0.1, 1)",
          fill: "forwards",
        },
      );
      await spin.finished.catch(() => undefined);
      if (stopped()) return;
      const snap = strip.animate(
        [{ transform: `translateX(${-(centre + miss)}px)` }, { transform: `translateX(${-centre}px)` }],
        { duration: 260, easing: "cubic-bezier(0.34, 1.56, 0.64, 1)", fill: "forwards" },
      );
      await snap.finished.catch(() => undefined);
      if (stopped()) return;
      setLanded((current) => current.map((value, at) => (at === i ? true : value)));
    };

    const run = async () => {
      // Let the zoom-in start before the strips move.
      await wait(320);
      const frame = windowRef.current;
      if (!frame || stopped()) return;
      const centre = LEAD_TILES * (TILE + GAP) + TILE / 2 - frame.clientWidth / 2;
      await Promise.all(tokens.map((_, i) => spinOne(i, centre)));
      if (stopped()) return;
      await wait(HOLD_MS);
      if (stopped()) return;
      setLeaving(true);
      await wait(320);
      finish();
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [tokens]);

  return createPortal(
    <div
      className={`roll-stage${leaving ? " roll-stage--leaving" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label="Revealing your tokens"
      onClick={finish}
    >
      <div className="roll-stage__panel">
        <div className="roll-stage__count">
          {landedCount < tokens.length ? `Rolling ${tokens.length} tokens…` : "Your box"}
        </div>

        <div className="roll-stage__window" ref={windowRef}>
          <div className="roll-stage__marker" aria-hidden />
          {strips.map((strip, row) => (
            <div key={row} className={`roll-stage__lane${landed[row] ? " roll-stage__lane--landed" : ""}`}>
              <div
                className="roll-stage__strip"
                ref={(node) => {
                  stripRefs.current[row] = node;
                }}
                aria-hidden
              >
                {strip.map((tile, at) => (
                  <div
                    key={at}
                    className={`roll-tile roll-tile--${tile.tier}${landed[row] && at === LEAD_TILES ? " roll-tile--won" : ""}`}
                    style={{ width: TILE, marginRight: GAP }}
                  >
                    <span className="roll-tile__coin">
                      {tile.image ? <img src={tile.image} alt="" /> : tile.symbol.slice(0, 4)}
                    </span>
                    <span className="roll-tile__symbol">{tile.symbol}</span>
                  </div>
                ))}
              </div>
              {landed[row] ? (
                <span className="roll-stage__burst" aria-hidden>
                  {Array.from({ length: 10 }, (_, spark) => (
                    <span key={spark} style={{ ["--a" as string]: `${spark * 36}deg` }} />
                  ))}
                </span>
              ) : null}
            </div>
          ))}
          <div className="roll-stage__fade roll-stage__fade--left" aria-hidden />
          <div className="roll-stage__fade roll-stage__fade--right" aria-hidden />
        </div>

        {/* Winners collect here as each lane lands. */}
        <div className="roll-stage__results" aria-live="polite">
          {tokens.map((token, i) => (
            <span key={i} className={`roll-result${landed[i] ? " roll-result--in" : ""}`}>
              {landed[i] ? (
                <>
                  <strong>{token.symbol}</strong>
                  <span className="mono">{(token.weightBps / 100).toFixed(0)}%</span>
                </>
              ) : (
                <span className="dim">?</span>
              )}
            </span>
          ))}
        </div>
      </div>

      <button
        type="button"
        className="btn btn--ghost btn--sm roll-stage__skip"
        onClick={(event) => {
          event.stopPropagation();
          finish();
        }}
      >
        Skip
      </button>
    </div>,
    document.body,
  );
}
