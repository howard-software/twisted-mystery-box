/**
 * Jupiter's verified token list, used to resolve mints without CoinGecko.
 *
 * CoinGecko's id → contract catalogue (`/coins/list?include_platform=true`) is a
 * 3.8 MB response with a hard free-tier quota; when it 429s, *no* category can
 * resolve a mint and every box collapses onto the static list. Jupiter's list
 * is free, already a dependency, and carries symbol, decimals, logo and price.
 *
 * One download builds two indexes: by symbol (the offline pools and the token
 * picker) and by mint. The mint index is the only safe lookup when the address
 * came from somewhere else — a symbol match can bind a different asset that
 * happens to share the ticker.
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
/** A failed fetch is retried soon; a successful index lives for `TTL_MS`. */
const RETRY_MS = 60_000;

let bySymbol: Map<string, JupiterToken> | null = null;
let byMint: Map<string, JupiterToken> | null = null;
/** When the current indexes go stale. */
let expiresAt = 0;
let inflight: Promise<void> | null = null;

function buildIndex(tokens: JupiterToken[]): void {
  const symbols = new Map<string, JupiterToken>();
  const mints = new Map<string, JupiterToken>();
  for (const token of tokens) {
    const key = token.symbol.toUpperCase();
    const existing = symbols.get(key);
    if (!existing || token.liquidity > existing.liquidity) symbols.set(key, token);
    mints.set(token.mint, token);
  }
  bySymbol = symbols;
  byMint = mints;
}

async function loadFromDisk(): Promise<JupiterToken[] | null> {
  if (!existsSync(file)) return null;
  try {
    const raw = JSON.parse(await readFile(file, "utf8")) as {
      savedAt: number;
      tokens: JupiterToken[];
    };
    if (Date.now() - raw.savedAt > TTL_MS) return null;
    return Array.isArray(raw.tokens) ? raw.tokens : null;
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

/** Loads once (disk, then Jupiter); concurrent callers share one attempt. */
async function ensureIndexed(): Promise<void> {
  if (bySymbol && byMint && Date.now() < expiresAt) return;
  if (inflight) return inflight;

  inflight = (async () => {
    const disk = await loadFromDisk();
    if (disk) {
      buildIndex(disk);
      expiresAt = Date.now() + TTL_MS;
      return;
    }
    try {
      const tokens = await fetchFromJupiter();
      buildIndex(tokens);
      expiresAt = Date.now() + TTL_MS;
      try {
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, JSON.stringify({ savedAt: Date.now(), tokens }));
      } catch {
        // cache is best effort
      }
      console.log(`[jupiter-tokens] indexed ${byMint?.size ?? 0} mints`);
    } catch (error) {
      // Empty, not null: "asked, nothing there" — and only for a minute, so a
      // later request can still succeed.
      buildIndex([]);
      expiresAt = Date.now() + RETRY_MS;
      console.warn(
        "[jupiter-tokens] unavailable:",
        error instanceof Error ? error.message : error,
      );
    } finally {
      inflight = null;
    }
  })();

  return inflight;
}

/** Symbol → best (most liquid) verified Jupiter token. Cached 12 h, on disk too. */
export async function getJupiterTokenIndex(): Promise<Map<string, JupiterToken>> {
  await ensureIndexed();
  return bySymbol ?? new Map();
}

/** Mint → verified Jupiter token, for enriching an address resolved elsewhere. */
export async function getJupiterMintIndex(): Promise<Map<string, JupiterToken>> {
  await ensureIndexed();
  return byMint ?? new Map();
}
