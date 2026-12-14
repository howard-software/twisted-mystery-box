import { useState } from "react";
import { Badge } from "../ui/Badge";
import type { BoxDto } from "../../lib/api";
import { boxVestedFraction } from "../../lib/boxValue";
import { categoryLabel, formatDuration, formatEur, initials } from "../../lib/format";
import { BoxCaseArt } from "./BoxCaseArt";

/**
 * The box on the detail page: the open case with its coins inside, each ringed
 * by how much of it has unlocked, and a chip per coin naming it, in the same
 * left-to-right order. There is no seal: the composition is public from mint.
 * Hovering a coin or its chip lifts that coin out of the case and lights both.
 */
export function SealedBoxVisual({ box }: { box: BoxDto }) {
  const tokens = (box.tokens ?? []).slice(0, 4);
  const [active, setActive] = useState<string | null>(null);

  return (
    <div className="sealed sealed--unsealed">
      <div className="row" style={{ gap: 8 }}>
        <Badge tone="unsealed">{Math.round(boxVestedFraction(box) * 100)}% unlocked</Badge>
        <Badge>{formatDuration(box.durationSecs)}</Badge>
      </div>

      <div className="sealed__case">
        <BoxCaseArt tokens={tokens} rings activeMint={active} onHover={setActive} />
      </div>

      {tokens.length > 0 ? (
        <ul className="coin-legend" aria-label="Tokens in this box">
          {tokens.map((token) => {
            const unlocked = Math.round(token.unlockedFraction * 100);
            return (
              <li
                key={token.mint}
                className={`coin-legend__item${token.mint === active ? " coin-legend__item--active" : ""}`}
                onPointerEnter={() => setActive(token.mint)}
                onPointerLeave={() => setActive(null)}
              >
                <span className="coin-legend__logo" aria-hidden>
                  {token.image ? <img src={token.image} alt="" /> : initials(token.symbol).slice(0, 3)}
                </span>
                <span className="coin-legend__text">
                  <span className="coin-legend__symbol">{token.symbol}</span>
                  <span className="coin-legend__meta mono">
                    {(token.weightBps / 100).toFixed(0)}% of box · {unlocked}% unlocked
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}

      <div style={{ textAlign: "center" }}>
        <div className="stat__label">funded with</div>
        <div className="mono" style={{ fontSize: 30, letterSpacing: "-0.03em" }}>
          {formatEur(Number(box.valueUsdCents) / 100)}
        </div>
        <div className="dim small" style={{ marginTop: 4 }}>
          {categoryLabel(box.categoryId)} · {box.tokens?.length ?? 0} tokens inside
        </div>
      </div>
    </div>
  );
}
