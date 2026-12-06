/** Proves the category list survives CoinGecko being unreachable. */
process.env.COINGECKO_API_URL = "http://127.0.0.1:9";

const { loadMarketCache } = await import("../src/services/marketCache");
await loadMarketCache();
const { getCategories } = await import("../src/services/coingecko");

const categories = await getCategories();
console.log(
  `offline CoinGecko → ${categories.length} categories (source: ${categories[0]?.source})`,
);
console.log("first three:", categories.slice(0, 3).map((c) => c.id).join(", "));
