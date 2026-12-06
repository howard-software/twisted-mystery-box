/**
 * Jupiter's verified token list, used to resolve mints without CoinGecko.
 *
 * CoinGecko's id → contract catalogue (`/coins/list?include_platform=true`) is a
 * 3.8 MB response with a hard free-tier quota; when it 429s, *no* category can
 * resolve a mint and every basket collapses onto the static list. Jupiter's list
 * is free, already a dependency, and carries symbol, decimals, logo and price.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { config } from "../config";

export interface JupiterToken {
  mint: string;
  symbol: string;
  name: string;
  icon: string | null;
  decimals: number;
  priceUsd: number | null;
  liquidity: number;
}

const file = path.join(config.stateDir, "jupiter-tokens.json");
const TTL_MS = 12 * 60 * 60 * 1000;

let bySymbol: Map<string, JupiterToken> | null = null;
let loadedAt = 0;

async function loadFromDisk(): Promise<Map<string, JupiterToken> | null> {
  if (!existsSync(file)) return null;
  try {
    const raw = JSON.parse(await readFile(file, "utf8")) as {
      savedAt: number;
      tokens: JupiterToken[];
    };
    if (Date.now() - raw.savedAt > TTL_MS) return null;
    const map = new Map<string, JupiterToken>();
    for (const token of raw.tokens) {
      const key = token.symbol.toUpperCase();
      const existing = map.get(key);
      if (!existing || token.liquidity > existing.liquidity) map.set(key, token);
    }
    return map;
  } catch {
    return null;
  }
}

async function fetchFromJupiter(): Promise<JupiterToken[]> {
  const base = new URL(config.jupiterBaseUrl).origin;
  const response = await fetch(`${base}/tokens/v2/tag?query=verified`, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`Jupiter tokens → ${response.status}`);
  const raw = (await response.json()) as Array<{
    id: string;
    symbol: string;
    name: string;
    icon?: string;
    decimals: number;
    usdPrice?: number;
    liquidity?: number;
  }>;
  return raw
    .filter((token) => token.id && token.symbol)
    .map((token) => ({
      mint: token.id,
      symbol: token.symbol,
      name: token.name,
      icon: token.icon ?? null,
      decimals: token.decimals,
      priceUsd: typeof token.usdPrice === "number" ? token.usdPrice : null,
      liquidity: typeof token.liquidity === "number" ? token.liquidity : 0,
    }));
}

/** Symbol → best (most liquid) verified Jupiter token. Cached 12 h, on disk too. */
export async function getJupiterTokenIndex(): Promise<Map<string, JupiterToken>> {
  if (bySymbol && Date.now() - loadedAt < TTL_MS) return bySymbol;

  bySymbol = await loadFromDisk();
  if (bySymbol) {
    loadedAt = Date.now();
    return bySymbol;
  }

  try {
    const tokens = await fetchFromJupiter();
    const map = new Map<string, JupiterToken>();
    for (const token of tokens) {
      const key = token.symbol.toUpperCase();
      const existing = map.get(key);
      if (!existing || token.liquidity > existing.liquidity) map.set(key, token);
    }
    bySymbol = map;
    loadedAt = Date.now();
    try {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, JSON.stringify({ savedAt: Date.now(), tokens }));
    } catch {
      // cache is best effort
    }
    console.log(`[jupiter-tokens] indexed ${map.size} symbols`);
    return map;
  } catch (error) {
    console.warn(
      "[jupiter-tokens] unavailable:",
      error instanceof Error ? error.message : error,
    );
    bySymbol = new Map();
    loadedAt = Date.now();
    return bySymbol;
  }
}
