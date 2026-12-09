/**
 * PlannedBox selection strategies.
 *
 * `random` is the mystery-box default: uniform shuffle, random weights.
 * The other three are the index methodologies people actually use — pick by
 * liquidity, market cap or community sentiment, weight by that metric (√volume
 * and √market cap; distance above the 50 % neutral line for sentiment) and cap
 * any one name.
 */
import type { CoinDto } from "./coingecko";

export type BoxStrategy = "random" | "liquidity" | "market-cap" | "sentiment" | "custom";

export const BOX_STRATEGIES: BoxStrategy[] = ["random", "liquidity", "market-cap", "sentiment"];

export function parseStrategy(value: unknown): BoxStrategy {
  return BOX_STRATEGIES.includes(value as BoxStrategy)
    ? (value as BoxStrategy)
    : "random";
}

/** Cryptographically random float in [0, 1). */
function randomFloat(): number {
  const buffer = new Uint32Array(1);
  crypto.getRandomValues(buffer);
  return buffer[0]! / 2 ** 32;
}

function shuffle<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(randomFloat() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

/**
 * Efraimidis–Spirakis weighted sampling without replacement: give each item the
 * key `u^(1/w)` and keep the largest k. Weight w is how many times likelier the
 * item is to appear than a weight-1 item.
 */
function weightedSample(coins: CoinDto[], count: number, weightOf: (coin: CoinDto) => number): CoinDto[] {
  return coins
    .map((coin) => ({
      coin,
      key: Math.pow(randomFloat(), 1 / Math.max(weightOf(coin), 1e-9)),
    }))
    .sort((a, b) => b.key - a.key)
    .slice(0, count)
    .map((entry) => entry.coin);
}

/**
 * Conviction above the neutral 50 % line.
 *
 * The vote is a 0–100 percentage with no vote count attached, so the raw number
 * says little on its own and √up is almost flat. Distance from neutral is the
 * only honest signal in it. Floored at 1 so a coin the community dislikes is
 * unlikely but never impossible.
 */
export function sentimentWeight(coin: CoinDto): number {
  const up = coin.sentimentUp;
  if (up === null || up === undefined || !Number.isFinite(up)) return 1;
  return Math.max(up - 50, 1);
}

/** Always 3–4 tokens, never more than the pool. */
export function pickWithStrategy(
  coins: CoinDto[],
  count: number,
  strategy: BoxStrategy,
): CoinDto[] {
  if (strategy === "random") return shuffle(coins).slice(0, count);

  if (strategy === "market-cap") {
    // Deterministic: the largest names in the category, largest first.
    return [...coins]
      .sort((a, b) => (b.marketCap ?? 0) - (a.marketCap ?? 0))
      .slice(0, count);
  }

  if (strategy === "sentiment") {
    // A weighted draw, not a top-N slice: a sentiment box should still feel
    // like a roll, and every name in the pool stays reachable.
    return weightedSample(coins, count, sentimentWeight);
  }

  // Liquidity: surprising, but never a token whose route would fail.
  return weightedSample(coins, count, (coin) => coin.volume24h ?? coin.marketCap ?? 1);
}

/**
 * Normalises raw scores into basis points summing to 10 000, with no single
 * name above `capBps` (excess is redistributed pro rata).
 */
export function cappedWeights(raw: number[], capBps = 4_000): number[] {
  const n = raw.length;
  if (n === 0) return [];
  if (n === 1) return [10_000];

  const scores = raw.map((value) => Math.max(value, 1e-9));
  const total = scores.reduce((sum, value) => sum + value, 0);
  let weights = scores.map((value) => (value / total) * 10_000);

  const fixed = new Array<boolean>(n).fill(false);
  for (let pass = 0; pass < n; pass += 1) {
    const over = weights.findIndex((weight, index) => !fixed[index] && weight > capBps);
    if (over === -1) break;
    fixed[over] = true;
    weights[over] = capBps;

    const freeIndexes = weights.map((_, index) => index).filter((index) => !fixed[index]);
    if (freeIndexes.length === 0) break;
    const remaining = 10_000 - capBps * fixed.filter(Boolean).length;
    const freeTotal = freeIndexes.reduce((sum, index) => sum + scores[index]!, 0);
    for (const index of freeIndexes) {
      weights[index] = (scores[index]! / freeTotal) * remaining;
    }
  }

  // Integer basis points, with the rounding drift absorbed by the last leg.
  const bps = weights.map((weight) => Math.max(1, Math.floor(weight)));
  const drift = 10_000 - bps.reduce((sum, value) => sum + value, 0);
  bps[bps.length - 1] = bps[bps.length - 1]! + drift;
  return bps;
}

/** Weights for the chosen strategy; `random` keeps the original dice roll. */
export function weightsForStrategy(
  coins: CoinDto[],
  strategy: BoxStrategy,
  randomWeights: (count: number) => number[],
): number[] {
  if (strategy === "random") return randomWeights(coins.length);
  if (strategy === "market-cap") {
    return cappedWeights(coins.map((coin) => Math.sqrt(coin.marketCap ?? 1)));
  }
  if (strategy === "sentiment") {
    return cappedWeights(coins.map(sentimentWeight));
  }
  return cappedWeights(coins.map((coin) => Math.sqrt(coin.volume24h ?? coin.marketCap ?? 1)));
}
