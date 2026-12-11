import { Badge } from "../ui/Badge";
import { Icon } from "../ui/Icon";
import type { BoxDto } from "../../lib/api";
import { useSolPrice } from "../../hooks/useSolPrice";
import { boxFundedValueEur, boxValueEur, boxVestedFraction } from "../../lib/boxValue";
import { useEurPerUsd } from "../../lib/fx";
import { demoBoxArt } from "../../lib/demoArt";
import {
  categoryLabel,
  formatDuration,
  formatEur,
  formatSol,
  initials,
  shortenAddress,
  timeAgo,
} from "../../lib/format";

/**
 * "Unlocked" counts what has already left the box, so the colour scale runs the
 * other way from a progress bar: a freshly minted box is green (nothing gone
 * yet), a fully vested one is red (empty), amber in between.
 */
function unlockTone(percent: number): "up" | "warn" | "down" {
  if (percent >= 75) return "down";
  if (percent <= 25) return "up";
  return "warn";
}

const UNLOCK_COLOR: Record<"up" | "warn" | "down", string> = {
  up: "var(--green)",
  warn: "var(--amber)",
  down: "var(--red)",
};

/**
 * Marketplace grid tile. Contents are public, so every box lists its tokens.
 * The whole tile opens the box on click; keyboard and screen-reader users get
 * the "View box" button, so there is no button nested inside a button.
 */
export function MysteryBoxCard({ box, onOpen }: { box: BoxDto; onOpen: (box: BoxDto) => void }) {
  const { price: solPrice } = useSolPrice();
  const eurPerUsd = useEurPerUsd();
  const funded = boxFundedValueEur(box);
  const value = boxValueEur(box, eurPerUsd);
  const harvested = value < funded - 0.005;
  const label = categoryLabel(box.categoryId);
  const title = box.name ?? label;
  const progress = Math.round(box.unlockProgress * 100);
  // What the curves have released, weighted by value — not the share of time.
  const unlocked = Math.round(boxVestedFraction(box) * 100);
  const progressTone = unlockTone(unlocked);

  return (
    <article className="box-card" onClick={() => onOpen(box)}>
      <div className="box-card__media">
        <img src={demoBoxArt(box.nftMint)} alt="" width={400} height={260} loading="lazy" />
        <span className="box-card__tag">
          <Badge tone={progressTone}>{unlocked}% unlocked</Badge>
        </span>
      </div>

      <div className="box-card__body">
        <div>
          <div className="box-card__eyebrow">{label}</div>
          <h3 className="box-card__title">{title}</h3>
          <div className="box-card__mint mono">{shortenAddress(box.nftMint, 4)}</div>
        </div>

        <div className="row row--between" style={{ alignItems: "flex-start" }}>
          <div>
            <div className="stat__label">Current value</div>
            <div className="row" style={{ gap: 6, alignItems: "baseline", flexWrap: "wrap" }}>
              <span className="mono box-card__value">{formatEur(value)}</span>
              {harvested ? (
                <s className="mono dim tiny" title="value when minted">
                  {formatEur(funded)}
                </s>
              ) : null}
            </div>
            {harvested ? null : <div className="dim tiny">funded with {formatEur(funded)}</div>}
          </div>
          <div style={{ textAlign: "right" }}>
            <div className="stat__label">Duration</div>
            <div className="mono small">{formatDuration(box.durationSecs)}</div>
          </div>
        </div>

        <div className="stack" style={{ gap: 5 }}>
          {(box.tokens ?? []).slice(0, 4).map((token) => {
            const tokenUnlocked = Math.round(token.unlockedFraction * 100);
            return (
              <div key={token.mint} className="row row--between" style={{ fontSize: 12.5 }}>
                <span className="row" style={{ gap: 7 }}>
                  <span
                    className="token-row__avatar"
                    style={{ width: 18, height: 18, fontSize: 7.5 }}
                    aria-hidden
                  >
                    {initials(token.symbol).slice(0, 3)}
                  </span>
                  <span>{token.symbol}</span>
                </span>
                <span className="mono tiny" style={{ color: UNLOCK_COLOR[unlockTone(tokenUnlocked)] }}>
                  {tokenUnlocked}%
                </span>
              </div>
            );
          })}
          <div
            className={`token-row__bar token-row__bar--${progressTone}`}
            role="img"
            aria-label={`${progress}% of duration elapsed`}
          >
            <span style={{ width: `${progress}%` }} />
          </div>
        </div>

        <div className="row row--between tiny dim">
          <span>
            {box.bids.length > 0
              ? `${box.bids.length} bid${box.bids.length === 1 ? "" : "s"} · top ${
                  solPrice
                    ? `€${((Number(box.highestBidLamports) / 1e9) * solPrice.eur).toFixed(2)}`
                    : formatSol(box.highestBidLamports, 3)
                }`
              : "no bids yet"}
          </span>
          <span>
            {box.startTs > 0 ? `minted ${timeAgo(box.startTs)}` : `by ${shortenAddress(box.owner, 4)}`}
          </span>
        </div>
      </div>

      <div className="box-card__foot">
        <button
          type="button"
          className="btn btn--secondary btn--sm btn--block"
          onClick={(event) => {
            event.stopPropagation();
            onOpen(box);
          }}
          aria-label={`View ${title}, ${unlocked}% unlocked`}
        >
          View box <Icon name="arrowRight" size={14} />
        </button>
      </div>
    </article>
  );
}
