/** Proves the roll allowance: N distinct boxes, then locked. */
import { buildRandomPlannedBox } from "../src/services/plannedBox";

const wallet = "B1F3k2WK3KvpyzTwXLnuWEYh5LhQ8CYec7uMtxkLuAUF";
const seen = new Set<string>();

for (let attempt = 1; attempt <= 4; attempt += 1) {
  const box = await buildRandomPlannedBox(wallet, "meme-token", 3);
  const symbols = box.tokens.map((token) => token.symbol).join(" · ");
  const key = box.id;
  console.log(
    `roll ${attempt}: ${symbols.padEnd(46)} ${seen.has(key) ? "(same box)" : "(new)"}  rolls=${box.rolls}`,
  );
  seen.add(key);
}
