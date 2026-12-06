import { useMemo } from "react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { BoxTokenDto } from "../../lib/api";
import { formatEur } from "../../lib/format";

const COLORS = ["#c6ff4f", "#a78bfa", "#4fd1ff", "#ff6ec7", "#ffd166", "#7ef0a2"];

/**
 * One line per token, in euro. Every token unlocks linearly from the same
 * clock, but each holds a different share of the box — so the lines spread out
 * and land on their final values when the window closes.
 */
export function OverlaidVestingChart({
  tokens,
  boxEur,
  progress,
}: {
  tokens: BoxTokenDto[];
  boxEur: number;
  progress: number;
}) {
  const series = useMemo(() => {
    if (tokens.length === 0) return { data: [] as Array<Record<string, number>>, finals: [] };

    // Share of the box. Priced tokens use their market value; demo tokens (the
    // mock provider mints them with no price) fall back to their whole units,
    // which still differ per leg and keep the lines apart.
    const priced = tokens.map((token) => token.valueUsd ?? 0);
    const pricedTotal = priced.reduce((sum, value) => sum + value, 0);
    const units = tokens.map(
      (token) => Number(token.totalAmount) / 10 ** token.decimals,
    );
    const unitsTotal = units.reduce((sum, value) => sum + value, 0);
    const shares = tokens.map((_, index) =>
      pricedTotal > 0
        ? (priced[index] ?? 0) / pricedTotal
        : unitsTotal > 0
          ? (units[index] ?? 0) / unitsTotal
          : 1 / tokens.length,
    );

    const finals = tokens.map((token, index) => ({
      symbol: token.symbol,
      eur: shares[index]! * boxEur,
      color: COLORS[index % COLORS.length]!,
    }));

    const data: Array<Record<string, number>> = [];
    for (let step = 0; step <= 100; step += 5) {
      const row: Record<string, number> = { t: step };
      for (const entry of finals) row[entry.symbol] = (entry.eur * step) / 100;
      data.push(row);
    }
    return { data, finals };
  }, [tokens, boxEur]);

  const now = Math.round(progress * 100);

  return (
    <div>
      <div className="chart">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={series.data} margin={{ top: 12, right: 16, bottom: 4, left: -4 }}>
            <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
            <XAxis
              dataKey="t"
              type="number"
              domain={[0, 100]}
              tickFormatter={(value: number) => `${value}%`}
              stroke="rgba(255,255,255,0.25)"
              tick={{ fill: "#a29dba", fontSize: 11 }}
              tickLine={false}
            />
            <YAxis
              stroke="rgba(255,255,255,0.25)"
              tick={{ fill: "#a29dba", fontSize: 11 }}
              tickLine={false}
              width={58}
              tickFormatter={(value: number) => formatEur(value)}
            />
            <Tooltip
              contentStyle={{
                background: "#141121",
                border: "1px solid rgba(255,255,255,0.14)",
                borderRadius: 12,
                fontSize: 12,
              }}
              labelFormatter={(value) => `${value}% of the window`}
              formatter={(value, name) => [formatEur(Number(value ?? 0)), String(name)]}
            />
            <ReferenceLine x={now} stroke="rgba(255,255,255,0.5)" strokeDasharray="4 4" />
            <Legend wrapperStyle={{ fontSize: 11 }} iconType="plainline" />
            {series.finals.map((entry) => (
              <Line
                key={entry.symbol}
                type="linear"
                dataKey={entry.symbol}
                name={entry.symbol}
                stroke={entry.color}
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="tiny dim" style={{ marginTop: 8 }}>
        Each line is what that token releases, in euro. At {now}% elapsed, every token has
        released {now}% of its share.
      </p>
    </div>
  );
}
