/**
 * CoinGecko community vote for one token, drawn as a 0–100 bar with a marked
 * midpoint.
 *
 * The vote is the "will the price go up?" poll on the coin's CoinGecko page, so
 * a bar has to read against the 50 % line: 70 % is mildly bullish, not "70 %
 * confident". A null means nobody voted (or the server did not look the coin
 * up), and it renders as a dash rather than a neutral-looking half bar.
 */
export function SentimentBar({ up, symbol }: { up: number | null; symbol: string }) {
  if (up === null || !Number.isFinite(up)) {
    return (
      <span className="sentiment sentiment--empty" title="community sentiment unavailable">
        —
      </span>
    );
  }

  const value = Math.round(up);
  const clamp = Math.min(100, Math.max(0, up));
  const bullish = value >= 50;

  return (
    <span
      className="sentiment"
      role="img"
      aria-label={`${symbol} community sentiment: ${value} percent expect the price to go up`}
      title={`${value}% of CoinGecko community votes expect ${symbol} to go up`}
    >
      <span className="sentiment__track" aria-hidden>
        <span
          className={`sentiment__fill sentiment__fill--${bullish ? "up" : "down"}`}
          style={{ width: `${clamp}%` }}
        />
        <i className="sentiment__mid" />
      </span>
      <span className={`sentiment__value ${bullish ? "up" : "down"}`}>{value}%</span>
    </span>
  );
}
