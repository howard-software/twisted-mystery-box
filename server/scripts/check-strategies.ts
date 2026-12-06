/** Shows what each selection strategy produces for the same category. */
import { buildRandomBasket } from "../src/services/basket";

const category = process.argv[2] ?? "meme-token";

for (const strategy of ["random", "liquidity", "market-cap"] as const) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const wallet = `strategy-${strategy}-${attempt}`;
    const basket = await buildRandomBasket(wallet, category, 5, strategy);
    const rows = basket.tokens
      .map((token) => `${token.symbol} ${(token.weightBps / 100).toFixed(0)}%`)
      .join(" · ");
    console.log(`${strategy.padEnd(11)} ${rows}`);
  }
  console.log("");
}
