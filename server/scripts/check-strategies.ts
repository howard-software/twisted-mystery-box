/** Shows what each selection strategy produces for the same category. */
import { buildRandomPlannedBox } from "../src/services/plannedBox";

const category = process.argv[2] ?? "meme-token";

for (const strategy of ["random", "liquidity", "market-cap", "sentiment"] as const) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const wallet = `strategy-${strategy}-${attempt}`;
    const box = await buildRandomPlannedBox(wallet, category, 5, strategy);
    const rows = box.tokens
      .map((token) => `${token.symbol} ${(token.weightBps / 100).toFixed(0)}%`)
      .join(" · ");
    console.log(`${strategy.padEnd(11)} ${rows}`);
  }
  console.log("");
}
