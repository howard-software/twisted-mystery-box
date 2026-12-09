import { Badge } from "../ui/Badge";
import { CardBody, CardFooter, CardHeader, Card } from "../ui/Card";
import type { BoxDto } from "../../lib/api";
import { useSolPrice } from "../../hooks/useSolPrice";
import { boxFundedValueEur, boxValueEur } from "../../lib/boxValue";
import { useEurPerUsd } from "../../lib/fx";
import {
  categoryLabel,
  formatDuration,
  formatEur,
  formatSol,
  initials,
  shortenAddress,
  timeAgo,
} from "../../lib/format";

/** Marketplace grid tile. Contents are public, so every box lists its tokens. */
export function MysteryBoxCard({ box, onOpen }: { box: BoxDto; onOpen: (box: BoxDto) => void }) {
  const { price: solPrice } = useSolPrice();
  const eurPerUsd = useEurPerUsd();
  const funded = boxFundedValueEur(box);
  const value = boxValueEur(box, eurPerUsd);
  const harvested = value < funded - 0.005;
  const label = categoryLabel(box.categoryId);
  const progress = Math.round(box.unlockProgress * 100);
  // Amber around the half-way mark, red while barely started, green otherwise.
  const progressTone = progress < 10 ? "down" : progress >= 40 && progress <= 60 ? "warn" : "up";

  return (
    <Card
      interactive
      role="button"
      tabIndex={0}
      onClick={() => onOpen(box)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen(box);
        }
      }}
      aria-label={`${box.name ?? label}, ${progress}% unlocked`}
    >
      <CardHeader
        title={box.name ?? label}
        subtitle={
          <span style={{ fontSize: 11 }}>
            {label} · <span className="mono">{shortenAddress(box.nftMint, 4)}</span>
          </span>
        }
        action={
          <Badge tone={progressTone}>
            {progress}% unlocked
          </Badge>
        }
      />
      <CardBody className="stack" style={{ gap: 12 }}>
        <div className="row row--between">
          <div>
            <div className="stat__label">Current value</div>
            <div className="row" style={{ gap: 8, alignItems: "baseline" }}>
              <span className="mono" style={{ fontSize: 22 }}>
                {formatEur(value)}
              </span>
              {harvested ? (
                <s className="mono dim" style={{ fontSize: 13 }} title="value when minted">
                  {formatEur(funded)}
                </s>
              ) : null}
            </div>
            {harvested ? null : (
              <div className="dim tiny">funded with {formatEur(funded)}</div>
            )}
          </div>
          <div style={{ textAlign: "right" }}>
            <div className="stat__label">Duration</div>
            <div className="mono" style={{ fontSize: 15 }}>
              {formatDuration(box.durationSecs)}
            </div>
          </div>
        </div>

        <div className="stack" style={{ gap: 6 }}>
          {(box.tokens ?? []).slice(0, 4).map((token) => (
            <div key={token.mint} className="row row--between" style={{ fontSize: 12.5 }}>
              <span className="row" style={{ gap: 8 }}>
                <span
                  className="token-row__avatar"
                  style={{ width: 20, height: 20, fontSize: 8 }}
                  aria-hidden
                >
                  {initials(token.symbol)}
                </span>
                <span>{token.symbol}</span>
              </span>
              <span className="mono tiny" style={{ color: "var(--lime)" }}>
                {Math.round(token.unlockedFraction * 100)}% unlocked
              </span>
            </div>
          ))}
          <div className="token-row__bar" aria-label={`${progress}% of duration elapsed`}>
            <span style={{ width: `${progress}%` }} />
          </div>
        </div>
      </CardBody>
      <CardFooter>
        <span className="dim tiny">
          {box.bids.length > 0
            ? `${box.bids.length} bid${box.bids.length === 1 ? "" : "s"} · top ${
                solPrice
                  ? `€${((Number(box.highestBidLamports) / 1e9) * solPrice.eur).toFixed(2)}`
                  : formatSol(box.highestBidLamports, 3)
              }`
            : "no bids yet"}
        </span>
        <span className="dim tiny">
          {box.startTs > 0 ? `minted ${timeAgo(box.startTs)}` : `by ${shortenAddress(box.owner, 4)}`}
        </span>
      </CardFooter>
    </Card>
  );
}
