import { describe, expect, test } from "bun:test";
import { mockLegAmount } from "./plannedBox";

/**
 * A €20 box of stablecoins showed 139,933.531 USDC per leg because the demo
 * mint amount was `lamports * 1000` with six decimals. Demo mints must be worth
 * the same dollars as the SOL leg they replace.
 */
describe("mockLegAmount", () => {
  test("prices a $1 stablecoin leg at its dollar value", () => {
    // 0.108 SOL × $61.80 = $6.67 → 6.67 USDC at 6 decimals.
    expect(mockLegAmount(108_000_000n, 61.8, 1, 6)).toBe(6_674_400n);
  });

  test("scales with the replaced token's price", () => {
    // The same $6.67 buys 0.0667 of a $100 token.
    expect(mockLegAmount(108_000_000n, 61.8, 100, 6)).toBe(66_744n);
  });

  test("falls back to $1 when the coin has no price", () => {
    expect(mockLegAmount(108_000_000n, 61.8, null, 6)).toBe(6_674_400n);
  });

  test("never mints zero units", () => {
    expect(mockLegAmount(1n, 61.8, 1, 6)).toBe(1n);
  });

  test("keeps six-figure counts out of reach for a 20 EUR box", () => {
    const leg = mockLegAmount(153_000_000n, 61.8, 1, 6);
    expect(Number(leg) / 1e6).toBeLessThan(100);
  });
});
