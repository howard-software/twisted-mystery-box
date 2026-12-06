/** Proves the roll allowance: N distinct baskets, then locked. */
import { buildRandomBasket } from "../src/services/basket";

const wallet = "B1F3k2WK3KvpyzTwXLnuWEYh5LhQ8CYec7uMtxkLuAUF";
const seen = new Set<string>();

for (let attempt = 1; attempt <= 4; attempt += 1) {
  const basket = await buildRandomBasket(wallet, "meme-token", 3);
  const symbols = basket.tokens.map((token) => token.symbol).join(" · ");
  const key = basket.id;
  console.log(
    `roll ${attempt}: ${symbols.padEnd(46)} ${seen.has(key) ? "(same basket)" : "(new)"}  rolls=${basket.rolls}`,
  );
  seen.add(key);
}
