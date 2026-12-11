import { useMemo } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { elapsedForVested, vestedAmount } from "@shared";
import type { BoxTokenDto } from "../../lib/api";
import { formatEurPrice, formatUnits } from "../../lib/format";
import { tokenEntryPriceEur } from "../../lib/boxValue";
import { useEurPerUsd } from "../../lib/fx";

/* Series palette for the dark theme: cyan, amber, lavender, pink, blue, lime. Literal values: recharts sets SVG attributes, which cannot read CSS variables. */
const COLORS = ["#56d0c6", "#f2b84b", "#a98bff", "#e07fbf", "#6fa8ff", "#c5f24a"];
/** Curve samples across the window; each segment needs a few to show its knee. */
const STEPS = 40;

/**
 * One chart per token, in that token's own units. A shared axis cannot hold
 * tokens whose unit counts differ by orders of magnitude, so each curve gets its
 * own scale; the current euro price sits under its chart.
 *
 * The shapes are recomputed here from the box seed, exactly as `claim_vested`
 * does on chain. Price is deliberately absent from the curve: a token's unlock
 * path is fixed when the box is minted, whereas its euro value moves with the
 * market.
 *
 * A harvested token gets a second, dashed curve starting at the harvest: it
 * tracks the units unlocked since that claim, i.e. what the next harvest pays.
 */
export function TokenUnlockCharts({
  tokens,
  seed,
  durationSecs,
  progress,
  fundedEur,
}: {
  tokens: BoxTokenDto[];
  /** 32-byte box seed; every token's curve derives from it plus its index. */
  seed: Uint8Array;
  durationSecs: number;
  progress: number;
  /** Euro the box was funded with, used to price tokens with no market quote. */
  fundedEur: number;
}) {
  const eurPerUsd = useEurPerUsd();
  const series = useMemo(
    () =>
      tokens.map((token, index) => {
        const decimals = token.decimals;
        const total = BigInt(token.totalAmount);
        const claimed = BigInt(token.claimedAmount);
        const divisor = 10 ** decimals;

        // A harvest sets claimed = vested(t), so invert the curve to recover the
        // moment it happened. Fully harvested tokens have nothing left to show.
        const harvestElapsed =
          claimed > 0n && claimed < total
            ? elapsedForVested(total, claimed, durationSecs, seed, index)
            : null;
        const harvestT =
          harvestElapsed !== null && durationSecs > 0
            ? (Number(harvestElapsed) / durationSecs) * 100
            : null;

        // The uniform grid, plus the exact harvest point so the dashed curve
        // starts on the marker rather than at the next sample.
        const times: number[] = [];
        for (let step = 0; step <= STEPS; step += 1) times.push((step / STEPS) * 100);
        if (harvestT !== null) times.push(harvestT);
        times.sort((a, b) => a - b);
        const uniqueTimes = times.filter((t, i) => i === 0 || t !== times[i - 1]);

        const points = uniqueTimes.map((t) => {
          const elapsed = BigInt(Math.round((durationSecs * t) / 100));
          const vested = vestedAmount(total, elapsed, durationSecs, seed, index);
          return {
            t,
            /** Units unlocked at this point in the window. */
            unlocked: Number(vested) / divisor,
            /** Units unlocked since the last harvest; null before it. */
            sinceHarvest:
              harvestT === null || t < harvestT
                ? null
                : Number(vested > claimed ? vested - claimed : 0n) / divisor,
          };
        });

        return {
          mint: token.mint,
          /** Unique SVG gradient id — mints are unique, but keep it attribute-safe. */
          gradientId: `elapsed-${index}`,
          symbol: token.symbol,
          priceUsd: token.priceUsd,
          /** What the leg paid per unit — the only price a demo token has. */
          entryPriceEur: tokenEntryPriceEur(fundedEur, token),
          color: COLORS[index % COLORS.length]!,
          units: Number(total) / divisor,
          harvestT,
          points,
        };
      }),
    [tokens, seed, durationSecs, fundedEur],
  );

  const now = Math.round(progress * 100);

  if (series.length === 0) {
    return <div className="empty">This box holds no tokens.</div>;
  }

  return (
    <div>
      <div className="chart-grid">
        {series.map((token) => (
          <div className="chart-cell" key={token.mint}>
            <div className="chart-cell__head">
              <span className="chart-legend__swatch" style={{ background: token.color }} />
              <span className="chart-cell__symbol">{token.symbol}</span>
              <span className="dim tiny mono">{formatUnits(token.units)} total</span>
            </div>
            <div className="chart chart--small">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={token.points}
                  margin={{ top: 8, right: 12, bottom: 0, left: 0 }}
                >
                  <defs>
                    {/* Fades in toward the now-line, so elapsed time reads as a
                        trail rather than a flat block. */}
                    <linearGradient id={token.gradientId} x1="0" y1="0" x2="1" y2="0">
                      <stop offset="0%" stopColor={token.color} stopOpacity={0.02} />
                      <stop offset="100%" stopColor={token.color} stopOpacity={0.18} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="rgba(238,243,236,0.07)" vertical={false} />
                  <XAxis
                    dataKey="t"
                    type="number"
                    domain={[0, 100]}
                    tickFormatter={(value: number) => `${value}%`}
                    stroke="rgba(238,243,236,0.14)"
                    tick={{ fill: "#808a82", fontSize: 10 }}
                    tickLine={false}
                  />
                  <YAxis
                    domain={[0, "auto"]}
                    stroke="rgba(238,243,236,0.14)"
                    tick={{ fill: "#808a82", fontSize: 10 }}
                    tickLine={false}
                    width={64}
                    tickFormatter={(value: number) => formatUnits(value, { compact: true })}
                  />
                  <Tooltip
                    contentStyle={{
                      background: "#171e18",
                      border: "1px solid #2b372e",
                      color: "#eef3ec",
                      borderRadius: 8,
                      fontSize: 12,
                      boxShadow: "0 18px 40px -24px rgba(0, 0, 0, 0.9)",
                    }}
                    labelFormatter={(value) => `${value}% of the window`}
                    formatter={(value, name) => [formatUnits(Number(value ?? 0)), String(name)]}
                  />
                  <ReferenceArea
                    x1={0}
                    x2={now}
                    fill={`url(#${token.gradientId})`}
                    stroke="none"
                  />
                  <ReferenceLine x={now} stroke="rgba(238,243,236,0.35)" strokeDasharray="4 4" />
                  <Line
                    type="linear"
                    dataKey="unlocked"
                    name={token.symbol}
                    stroke={token.color}
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                  />
                  {token.harvestT !== null ? (
                    <Line
                      type="linear"
                      dataKey="sinceHarvest"
                      name={`${token.symbol} since harvest`}
                      stroke={token.color}
                      strokeWidth={1.5}
                      strokeDasharray="4 3"
                      strokeOpacity={0.8}
                      dot={false}
                      connectNulls={false}
                      isAnimationActive={false}
                    />
                  ) : null}
                </LineChart>
              </ResponsiveContainer>
            </div>
            <p className="tiny dim chart-cell__price">
              {token.priceUsd !== null
                ? `${formatEurPrice(token.priceUsd * eurPerUsd)} per token`
                : token.entryPriceEur !== null
                  ? `${formatEurPrice(token.entryPriceEur)} per token · at mint`
                  : "No price"}
              {token.harvestT !== null ? ` · harvested at ${Math.round(token.harvestT)}%` : ""}
            </p>
          </div>
        ))}
      </div>
      <p className="tiny dim" style={{ marginTop: 10 }}>
        Each chart is one token's seeded unlock curve, in token units. The dashed curve starts at
        the last harvest and shows the units unlocked since. Prices are today's spot; a demo token
        has no market, so it shows the price its leg was bought at.
      </p>
    </div>
  );
}
