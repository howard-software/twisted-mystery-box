import { Badge } from "../ui/Badge";
import type { BoxTokenDto } from "../../lib/api";
import { formatAmount, formatEurFromUsd, initials } from "../../lib/format";
import { useEurPerUsd } from "../../lib/fx";

/** Per-token breakdown of the box, with the unlock bar per token. */
export function TokenAllocationList({ tokens }: { tokens: BoxTokenDto[] }) {
  const eurPerUsd = useEurPerUsd();
  if (tokens.length === 0) {
    return <div className="empty">This box holds no tokens.</div>;
  }

  return (
    <div className="token-list">
      {tokens.map((token) => {
        const unlocked = Math.round(token.unlockedFraction * 100);
        return (
          <div className="token-row" key={token.mint}>
            <span className="token-row__avatar" aria-hidden>
              {token.image ? <img src={token.image} alt="" /> : initials(token.symbol)}
            </span>

            <div style={{ minWidth: 0 }}>
              <div className="row row--between" style={{ gap: 8 }}>
                <span className="token-row__symbol">{token.symbol}</span>
                <span className="dim tiny" style={{ whiteSpace: "nowrap" }}>
                  linear
                </span>
              </div>
              <div className="token-row__bar" aria-label={`${token.symbol} ${unlocked}% unlocked`}>
                <span style={{ width: `${unlocked}%` }} />
              </div>
              <div className="row row--between" style={{ marginTop: 5 }}>
                <span className="dim tiny">{unlocked}% unlocked</span>
                <span className="dim tiny">
                  {formatAmount(token.claimableNow, token.decimals, 3)} claimable
                </span>
              </div>
            </div>

            <div className="token-row__amount">
              <div>{formatAmount(token.totalAmount, token.decimals, 3)}</div>
              <div className="dim tiny">{formatEurFromUsd(token.valueUsd, eurPerUsd)}</div>
              {token.priceUsd !== null ? (
                <Badge tone="up" >{formatEurFromUsd(token.priceUsd, eurPerUsd)}</Badge>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}
