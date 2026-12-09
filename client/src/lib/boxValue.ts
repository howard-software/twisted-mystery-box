import type { BoxDto, BoxTokenDto } from "./api";

/** Euro the box was funded with — already euro on the wire despite the name. */
export function boxFundedValueEur(box: BoxDto): number {
  return box.initialValueUsd;
}

/** Whole units of one box token, as the chain stores them (base units). */
function uiAmount(raw: string, decimals: number): number {
  return Number(raw) / 10 ** decimals;
}

/**
 * Share of the basket still sitting in the vault (0..1).
 *
 * `claim_vested` moves tokens out and records them in `claimed_amount`, so the
 * vault holds `total - claimed`. Every token in a box shares one schedule and
 * is claimed in the same instruction, which makes the per-token fractions equal
 * apart from integer rounding — the mean is the box-level answer.
 */
function remainingFraction(tokens: BoxTokenDto[]): number {
  if (tokens.length === 0) return 1;
  const fractions = tokens.map((token) => {
    const total = uiAmount(token.totalAmount, token.decimals);
    const claimed = uiAmount(token.claimedAmount, token.decimals);
    if (total <= 0) return 0;
    return Math.min(1, Math.max(0, 1 - claimed / total));
  });
  return fractions.reduce((sum, value) => sum + value, 0) / fractions.length;
}

/**
 * What is still in the box, in euro.
 *
 * Harvested tokens are gone from the vault, so they must not be counted: a
 * priced basket is valued per leg from the amounts that remain. Mock baskets
 * mint demo tokens CoinGecko has never heard of, so there is no price to apply;
 * those fall back to the funded euro pro-rated by the share still escrowed.
 *
 * `initialValueUsd` needs no conversion despite its name: the API copies it
 * from the on-chain `value_usd_cents`, which the basket builder fills with the
 * euro amount the buyer typed. `currentValueUsd` and `priceUsd` are real
 * dollars and convert at `eurPerUsd`.
 */
export function boxValueEur(box: BoxDto, eurPerUsd: number): number {
  const tokens = box.tokens ?? [];

  if (tokens.length === 0) {
    return box.currentValueUsd != null ? box.currentValueUsd * eurPerUsd : box.initialValueUsd;
  }

  if (tokens.every((token) => token.priceUsd != null)) {
    return (
      tokens.reduce((sum, token) => {
        const total = uiAmount(token.totalAmount, token.decimals);
        const claimed = uiAmount(token.claimedAmount, token.decimals);
        return sum + Math.max(0, total - claimed) * (token.priceUsd ?? 0);
      }, 0) * eurPerUsd
    );
  }

  return box.initialValueUsd * remainingFraction(tokens);
}
