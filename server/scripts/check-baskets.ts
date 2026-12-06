/** Prints the basket each category rolls, to prove categories differ. */
import { buildRandomBasket } from "../src/services/basket";

const categories = process.argv.slice(2).length
  ? process.argv.slice(2)
  : [
  "solana-ecosystem",
  "meme-token",
  "artificial-intelligence",
  "gaming",
  "liquid-staking-tokens",
    "stablecoins",
  ];

const wallet = "B1F3k2WK3KvpyzTwXLnuWEYh5LhQ8CYec7uMtxkLuAUF";

for (const category of categories) {
  try {
    // Vary the amount so the 5-minute anti-reroll cache never answers.
    const basket = await buildRandomBasket(wallet, category, 1 + Math.random() * 4);
    console.log(
      `${category.padEnd(26)} ${basket.provider.padEnd(8)} ${basket.source.padEnd(9)} ${basket.tokens
        .map((token) => token.symbol)
        .join(" · ")}`,
    );
  } catch (error) {
    console.log(`${category.padEnd(26)} FAILED     ${error instanceof Error ? error.message : error}`);
  }
}
