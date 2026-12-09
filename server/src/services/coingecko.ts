/**
 * CoinGecko client with a 10 minute cache and an offline-safe fallback.
 *
 * `docker compose up` must work on a plane, so any failure degrades to a static
 * Solana-ecosystem dataset instead of failing the request. Fallback responses
 * are marked with `source: "fallback"` so the UI can say so.
 */
import { address } from "@solana/kit";
import { TOKEN_2022_PROGRAM_ADDRESS, TOKEN_PROGRAM_ADDRESS } from "../../../shared/src/index";
import { config } from "../config";
import { rpc } from "../solana";
import { getJupiterMintIndex, getJupiterTokenIndex } from "./jupiterTokens";
import {
  getCachedCategory,
  getCategoryListSnapshot,
  getMintMapSnapshot,
  putCachedCategory,
  putCategoryListSnapshot,
  putMintMapSnapshot,
} from "./marketCache";

export interface CategoryDto {
  id: string;
  name: string;
  marketCap: number | null;
  marketCapChange24h: number | null;
  volume24h: number | null;
  top3Coins: string[];
  source: "coingecko" | "fallback";
}

export interface CoinDto {
  id: string;
  symbol: string;
  name: string;
  image: string | null;
  priceUsd: number | null;
  marketCap: number | null;
  priceChange24h: number | null;
  /** 24h traded volume, used by the liquidity selection strategy. */
  volume24h?: number | null;
  /**
   * Share of CoinGecko's community vote that expects the price to go up
   * (0–100), when anyone has voted. Only /coins/{id} returns it, so it is
   * filled lazily — never by the category list.
   */
  sentimentUp?: number | null;
  mint: string;
}

export interface TokenMeta {
  mint: string;
  symbol: string;
  name: string;
  image: string | null;
  priceUsd: number | null;
}

const FALLBACK_CATEGORIES: CategoryDto[] = [
  { id: "solana-ecosystem", name: "Solana Ecosystem", marketCap: null, marketCapChange24h: 0, volume24h: null, top3Coins: ["solana"], source: "fallback" },
  { id: "decentralized-finance-defi", name: "DeFi", marketCap: null, marketCapChange24h: 0, volume24h: null, top3Coins: [], source: "fallback" },
  { id: "meme-token", name: "Meme", marketCap: null, marketCapChange24h: 0, volume24h: null, top3Coins: [], source: "fallback" },
  { id: "gaming", name: "Gaming", marketCap: null, marketCapChange24h: 0, volume24h: null, top3Coins: [], source: "fallback" },
  { id: "artificial-intelligence", name: "AI & Big Data", marketCap: null, marketCapChange24h: 0, volume24h: null, top3Coins: [], source: "fallback" },
  { id: "liquid-staking-tokens", name: "Liquid Staking", marketCap: null, marketCapChange24h: 0, volume24h: null, top3Coins: [], source: "fallback" },
];

/** Well-known Solana mints, used when CoinGecko cannot be reached. */
export const FALLBACK_TOKENS: CoinDto[] = [
  { id: "solana", symbol: "SOL", name: "Wrapped SOL", image: null, priceUsd: null, marketCap: null, priceChange24h: null, mint: "So11111111111111111111111111111111111111112" },
  { id: "usd-coin", symbol: "USDC", name: "USD Coin", image: null, priceUsd: 1, marketCap: null, priceChange24h: 0, mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" },
  { id: "jupiter-exchange-solana", symbol: "JUP", name: "Jupiter", image: null, priceUsd: null, marketCap: null, priceChange24h: null, mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN" },
  { id: "bonk", symbol: "BONK", name: "Bonk", image: null, priceUsd: null, marketCap: null, priceChange24h: null, mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" },
  { id: "jito-staked-sol", symbol: "JitoSOL", name: "Jito Staked SOL", image: null, priceUsd: null, marketCap: null, priceChange24h: null, mint: "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn" },
  { id: "pyth-network", symbol: "PYTH", name: "Pyth Network", image: null, priceUsd: null, marketCap: null, priceChange24h: null, mint: "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3" },
  { id: "raydium", symbol: "RAY", name: "Raydium", image: null, priceUsd: null, marketCap: null, priceChange24h: null, mint: "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R" },
  { id: "jito-governance-token", symbol: "JTO", name: "Jito", image: null, priceUsd: null, marketCap: null, priceChange24h: null, mint: "jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL" },
];

/**
 * Offline pools, by category family. Only *symbols* are listed — the mint comes
 * from Jupiter's verified index, so nothing is invented when CoinGecko is
 * rate limited. Without this every category collapses onto one list.
 */
const FALLBACK_SYMBOLS: Array<[RegExp, string[]]> = [
  [/meme/, ["BONK", "WIF", "POPCAT", "FARTCOIN", "MEW", "GIGA", "TRUMP", "PENGU"]],
  [/stable/, ["USDC", "USDT", "PYUSD", "EURC", "USDG", "USDS"]],
  [/liquid-staking|staking/, ["JitoSOL", "mSOL", "bSOL", "hSOL", "INF", "JUPSOL", "dSOL", "BONKSOL", "laineSOL", "jupSOL"]],
  [/artificial-intelligence|ai-|-ai|machine/, ["RENDER", "GRASS", "IO", "NOS", "ALCH"]],
  [/gaming|metaverse|play-to-earn/, ["ATLAS", "POLIS", "PRIME", "GUN", "SHDW"]],
  [/decentralized-finance|defi|dex|exchange/, ["JUP", "RAY", "ORCA", "DRIFT", "PYTH", "MNDE"]],
  [/solana/, ["JUP", "JTO", "PYTH", "RAY", "JitoSOL", "BONK"]],
  [/layer-1|smart-contract|proof-of/, ["JUP", "BONK", "PYTH", "RAY"]],
];

function symbolsForCategory(categoryId: string): string[] | null {
  for (const [pattern, symbols] of FALLBACK_SYMBOLS) {
    if (pattern.test(categoryId)) return symbols;
  }
  return null;
}

const STATIC_PRICES: Record<string, { symbol: string; name: string }> = Object.fromEntries(
  FALLBACK_TOKENS.map((token) => [token.mint, { symbol: token.symbol, name: token.name }]),
);

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry<unknown>>();

function cacheGet<T>(key: string): T | undefined {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (hit.expiresAt <= Date.now()) {
    cache.delete(key);
    return undefined;
  }
  return hit.value as T;
}

function cacheSet<T>(key: string, value: T, ttlMs = config.coingeckoCacheMs): T {
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
  return value;
}

/** A "CG-" key can be a Demo *or* a Pro key; the host differs for Pro. */
let resolvedBaseUrl: string | null = null;

function baseUrl(): string {
  return resolvedBaseUrl ?? config.coingeckoBaseUrl;
}

function headers(): Record<string, string> {
  const result: Record<string, string> = { accept: "application/json" };
  if (config.coingeckoApiKey) {
    const header = baseUrl().includes("pro-api") ? "x-cg-pro-api-key" : "x-cg-demo-api-key";
    result[header] = config.coingeckoApiKey;
  }
  return result;
}

async function getJson<T>(path: string, params: Record<string, string> = {}): Promise<T> {
  const build = () => {
    const url = new URL(`${baseUrl()}${path}`);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    return url;
  };

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await fetch(build(), {
      headers: headers(),
      signal: AbortSignal.timeout(15_000),
    });
    if (response.ok) return (await response.json()) as T;

    const body = await response.text().catch(() => "");

    // Pro keys are refused on the public host: switch hosts and try again.
    if (body.includes("10010") && !baseUrl().includes("pro-api")) {
      const proBase = baseUrl().replace("api.coingecko.com", "pro-api.coingecko.com");
      if (proBase !== baseUrl()) {
        resolvedBaseUrl = proBase;
        console.warn(`[coingecko] Pro key detected, switching to ${proBase}`);
        continue;
      }
    }

    if (response.status === 429 && attempt === 0) {
      await new Promise((resolve) => setTimeout(resolve, 1200 + Math.random() * 800));
      continue;
    }

    throw new Error(
      `CoinGecko ${path} → ${response.status} ${body.slice(0, 160)}`,
    );
  }
  throw new Error(`CoinGecko ${path} → giving up`);
}

let warnedFallback = false;
function noteFallback(error: unknown): void {
  if (warnedFallback) return;
  warnedFallback = true;
  console.warn(
    `[coingecko] unreachable, serving fallback market data: ${
      error instanceof Error ? error.message : String(error)
    }`,
  );
}

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

export async function getCategories(): Promise<CategoryDto[]> {
  const cached = cacheGet<CategoryDto[]>("categories");
  if (cached) return cached;

  try {
    const raw = await getJson<
      Array<{
        id: string;
        name: string;
        market_cap?: number;
        market_cap_change_24h?: number;
        volume_24h?: number;
        top_3_coins?: string[];
      }>
    >("/coins/categories");

    const categories = raw
      .filter((category) => (category.market_cap ?? 0) > 0)
      .sort((a, b) => (b.market_cap ?? 0) - (a.market_cap ?? 0))
      .slice(0, 40)
      .map<CategoryDto>((category) => ({
        id: category.id,
        name: category.name,
        marketCap: category.market_cap ?? null,
        marketCapChange24h: category.market_cap_change_24h ?? null,
        volume24h: category.volume_24h ?? null,
        top3Coins: category.top_3_coins ?? [],
        source: "coingecko",
      }));

    void putCategoryListSnapshot(categories);
    return cacheSet("categories", categories);
  } catch (error) {
    noteFallback(error);

    // Replay the last full list before shrinking the page to six entries.
    const snapshot = await getCategoryListSnapshot();
    if (snapshot) {
      return cacheSet("categories", snapshot as CategoryDto[], 60_000);
    }

    // Short negative cache so we don't hammer a failing API.
    return cacheSet("categories", FALLBACK_CATEGORIES, 60_000);
  }
}

// ---------------------------------------------------------------------------
// Prices
// ---------------------------------------------------------------------------

export interface SolPrices {
  eur: number;
  usd: number;
  source: "coingecko" | "fallback";
}

const FALLBACK_SOL_PRICES: SolPrices = { eur: 150, usd: 165, source: "fallback" };

export async function getSolPrices(): Promise<SolPrices> {
  const cached = cacheGet<SolPrices>("sol-prices");
  if (cached) return cached;
  try {
    const raw = await getJson<Record<string, { eur?: number; usd?: number }>>("/simple/price", {
      ids: "solana",
      vs_currencies: "eur,usd",
    });
    const eur = raw.solana?.eur;
    const usd = raw.solana?.usd;
    if (!eur || !usd) throw new Error("missing SOL price");
    return cacheSet("sol-prices", { eur, usd, source: "coingecko" }, 60_000);
  } catch (error) {
    noteFallback(error);
    return cacheSet("sol-prices", FALLBACK_SOL_PRICES, 60_000);
  }
}

// ---------------------------------------------------------------------------
// Coins in a category
// ---------------------------------------------------------------------------

/**
 * CoinGecko's `/coins/markets` silently ignores `include_platform`, so contract
 * addresses have to be joined in from `/coins/list`. One request, cached for
 * half an hour, covers the whole catalogue.
 */
async function getSolanaMintMap(): Promise<Map<string, string>> {
  const cached = cacheGet<Map<string, string>>("platform-map");
  if (cached) return cached;

  const onDisk = await getMintMapSnapshot();
  if (onDisk) {
    const map = new Map(Object.entries(onDisk));
    return cacheSet("platform-map", map, 30 * 60 * 1000);
  }

  try {
    const raw = await getJson<Array<{ id: string; platforms?: Record<string, string> }>>(
      "/coins/list",
      { include_platform: "true" },
    );
    const map = new Map<string, string>();
    for (const coin of raw) {
      const mint = coin.platforms?.solana;
      if (mint) map.set(coin.id, mint);
    }
    if (map.size > 100) {
      void putMintMapSnapshot(Object.fromEntries(map));
    }
    return cacheSet("platform-map", map, 30 * 60 * 1000);
  } catch (error) {
    noteFallback(error);
    return cacheSet("platform-map", new Map(), 60_000);
  }
}

/** Program ids an SPL mint can be owned by; Token-2022 addresses are mints too. */
const MINT_PROGRAMS = new Set<string>([TOKEN_PROGRAM_ADDRESS, TOKEN_2022_PROGRAM_ADDRESS]);
/** RPC caps a single `getMultipleAccounts` call; 100 is the documented ceiling. */
const MAX_ACCOUNTS_PER_REQUEST = 100;

/**
 * Which of these addresses actually exist on the configured validator.
 *
 * CoinGecko's catalogue is not a liveness check — it keeps contracts of closed
 * mints — so a platform address is confirmed against the chain before the coin
 * is offered. One batched read answers for a whole category. A definite "no
 * such account" (or an account owned by something other than a token program)
 * drops the coin; a transport failure keeps it, because an unreachable RPC must
 * not empty every category.
 */
async function liveMints(mints: string[]): Promise<Set<string>> {
  const keep = new Set<string>();
  // One malformed catalogue value must not fail the batch and let the whole
  // chunk through, so addresses are validated before the call.
  const valid = mints.filter((mint) => {
    try {
      address(mint);
      return true;
    } catch {
      return false;
    }
  });

  for (let offset = 0; offset < valid.length; offset += MAX_ACCOUNTS_PER_REQUEST) {
    const chunk = valid.slice(offset, offset + MAX_ACCOUNTS_PER_REQUEST);
    try {
      const { value } = await rpc
        .getMultipleAccounts(chunk.map((mint) => address(mint)), { encoding: "base64" })
        .send();
      chunk.forEach((mint, index) => {
        const account = value[index];
        if (!account) return;
        if (!MINT_PROGRAMS.has(account.owner)) return;
        keep.add(mint);
      });
    } catch {
      for (const mint of chunk) keep.add(mint);
    }
  }
  return keep;
}

export async function getCoinsInCategory(categoryId: string): Promise<{
  coins: CoinDto[];
  source: "coingecko" | "fallback";
}> {
  const cached = cacheGet<{ coins: CoinDto[]; source: "coingecko" | "fallback" }>(
    `category:${categoryId}`,
  );
  if (cached) return cached;

  try {
    const raw = await getJson<
      Array<{
        id: string;
        symbol: string;
        name: string;
        image?: string;
        current_price?: number;
        market_cap?: number;
        total_volume?: number;
        price_change_percentage_24h?: number;
      }>
    >("/coins/markets", {
      vs_currency: "usd",
      category: categoryId,
      order: "market_cap_desc",
      per_page: "100",
      page: "1",
      sparkline: "false",
    });
    const [mints, jupiter] = await Promise.all([getSolanaMintMap(), getJupiterMintIndex()]);

    // Contract-only resolution: a coin survives when CoinGecko itself maps it
    // onto a Solana platform address. No ticker matching — a same-symbol token
    // on another chain would bind the wrong mint while keeping this coin's name
    // and price.
    const resolved = raw
      .map((coin) => {
        const mint = mints.get(coin.id);
        return mint && mint.length >= 32 ? { coin, mint } : null;
      })
      .filter((entry): entry is { coin: (typeof raw)[number]; mint: string } => entry !== null);

    // ...and that address has to be a live token account on this validator.
    const live = await liveMints(resolved.map((entry) => entry.mint));

    const coins = resolved
      .filter((entry) => live.has(entry.mint))
      .map<CoinDto>(({ coin, mint }) => {
        // Jupiter is enrichment only: same mint, never a symbol lookup.
        const jup = jupiter.get(mint);
        return {
          id: coin.id,
          symbol: coin.symbol.toUpperCase(),
          name: coin.name,
          image: coin.image ?? jup?.icon ?? null,
          priceUsd: coin.current_price ?? jup?.priceUsd ?? null,
          marketCap: coin.market_cap ?? null,
          priceChange24h: coin.price_change_percentage_24h ?? null,
          volume24h: coin.total_volume ?? null,
          mint,
        };
      });

    if (coins.length < 3) throw new Error(`category ${categoryId} only had ${coins.length} SPL tokens`);
    putCachedCategory(categoryId, coins);
    return cacheSet(`category:${categoryId}`, { coins, source: "coingecko" as const });
  } catch (error) {
    noteFallback(error);

    // Replay the last good snapshot for this category before degrading to the
    // shared static list, which would make every category look identical.
    const snapshot = getCachedCategory(categoryId);
    if (snapshot) {
      return cacheSet(`category:${categoryId}`, { coins: snapshot, source: "coingecko" as const }, 60_000);
    }

    const symbols = symbolsForCategory(categoryId);
    if (symbols) {
      const jupiter = await getJupiterTokenIndex();
      const coins = symbols
        .map((symbol) => jupiter.get(symbol))
        .filter((token): token is NonNullable<typeof token> => Boolean(token?.mint))
        .map<CoinDto>((token) => ({
          id: token.symbol.toLowerCase(),
          symbol: token.symbol.toUpperCase(),
          name: token.name,
          image: token.icon,
          priceUsd: token.priceUsd,
          marketCap: null,
          priceChange24h: null,
          mint: token.mint,
        }));
      if (coins.length >= 3) {
        return cacheSet(`category:${categoryId}`, { coins, source: "fallback" as const }, 60_000);
      }
    }

    const coins = FALLBACK_TOKENS.filter((token) => token.symbol !== "SOL");
    return cacheSet(`category:${categoryId}`, { coins, source: "fallback" as const }, 60_000);
  }
}

// ---------------------------------------------------------------------------
// Community sentiment
// ---------------------------------------------------------------------------

/** How many /coins/{id} lookups run at once; a burst trips the rate limit. */
const SENTIMENT_CONCURRENCY = 4;

/**
 * "Votes up" percent for a set of CoinGecko coin ids.
 *
 * `/coins/markets` and `/coins/categories` do not carry the sentiment fields —
 * only `/coins/{id}` does — so this costs one request per coin. Callers pass a
 * short list (the visible rows, or the head of a category), the answer is
 * cached for `coingeckoCacheMs`, and ids past `sentimentMaxCoins` are reported
 * as null rather than fetched.
 *
 * A null means "no vote recorded, or not looked up" — never an invented score.
 */
export async function getCommunitySentiment(
  ids: string[],
): Promise<Map<string, number | null>> {
  const result = new Map<string, number | null>();
  const missing: string[] = [];

  for (const id of new Set(ids.filter((value) => Boolean(value)))) {
    const cached = cacheGet<number | null>(`sentiment:${id}`);
    if (cached !== undefined) result.set(id, cached);
    else missing.push(id);
  }

  const wanted = missing.slice(0, config.sentimentMaxCoins);

  for (let index = 0; index < wanted.length; index += SENTIMENT_CONCURRENCY) {
    await Promise.all(
      wanted.slice(index, index + SENTIMENT_CONCURRENCY).map(async (id) => {
        try {
          const detail = await getJson<{ sentiment_votes_up_percentage?: number | null }>(
            `/coins/${encodeURIComponent(id)}`,
            {
              localization: "false",
              tickers: "false",
              market_data: "false",
              community_data: "false",
              developer_data: "false",
              sparkline: "false",
            },
          );
          const raw = detail.sentiment_votes_up_percentage;
          const value = typeof raw === "number" && Number.isFinite(raw) ? raw : null;
          cacheSet(`sentiment:${id}`, value, config.coingeckoCacheMs);
          result.set(id, value);
        } catch {
          // Unknown id, rate limit or offline: no vote rather than a guess.
          cacheSet(`sentiment:${id}`, null, 60_000);
          result.set(id, null);
        }
      }),
    );
  }

  for (const id of missing.slice(config.sentimentMaxCoins)) result.set(id, null);

  return result;
}

// ---------------------------------------------------------------------------
// Onchain liquidity sanity check (paid endpoint, best effort)
// ---------------------------------------------------------------------------

export async function filterByLiquidity(mints: string[]): Promise<Set<string>> {
  const key = `liquidity:${mints.slice().sort().join(",")}`;
  const cached = cacheGet<Set<string>>(key);
  if (cached) return cached;
  try {
    const raw = await getJson<{ data?: Array<{ id?: string }> }>(
      `/onchain/networks/solana/tokens/multi/${mints.join(",")}`,
    );
    const known = new Set(
      (raw.data ?? []).map((entry) => entry.id).filter((id): id is string => Boolean(id)),
    );
    return cacheSet(key, known, 5 * 60 * 1000);
  } catch {
    // Endpoint requires a paid plan. Treat every mint as acceptable.
    return cacheSet(key, new Set(mints), 5 * 60 * 1000);
  }
}

// ---------------------------------------------------------------------------
// Token metadata + prices
// ---------------------------------------------------------------------------

export async function getTokenPricesUsd(mints: string[]): Promise<Map<string, number>> {
  const prices = new Map<string, number>();
  const uncached = mints.filter((mint) => {
    const hit = cacheGet<number | null>(`price:${mint}`);
    if (hit === undefined) return true;
    if (hit !== null) prices.set(mint, hit);
    return false;
  });
  if (uncached.length === 0) return prices;

  try {
    const raw = await getJson<Record<string, { usd?: number }>>("/simple/token_price/solana", {
      contract_addresses: uncached.join(","),
      vs_currencies: "usd",
    });
    for (const mint of uncached) {
      const price = raw[mint.toLowerCase()]?.usd ?? raw[mint]?.usd ?? null;
      if (price !== null) prices.set(mint, price);
      cacheSet(`price:${mint}`, price, 60_000);
    }
  } catch (error) {
    noteFallback(error);
    for (const mint of uncached) cacheSet(`price:${mint}`, null, 30_000);
  }
  return prices;
}

export async function getTokenMeta(mints: string[]): Promise<Map<string, TokenMeta>> {
  const result = new Map<string, TokenMeta>();
  const unknown: string[] = [];

  for (const mint of mints) {
    const cached = cacheGet<TokenMeta>(`meta:${mint}`);
    if (cached) result.set(mint, cached);
    else unknown.push(mint);
  }

  if (unknown.length > 0) {
    const prices = await getTokenPricesUsd(unknown);
    await Promise.all(
      unknown.slice(0, 8).map(async (mint) => {
        const staticMeta = STATIC_PRICES[mint];
        let meta: TokenMeta = {
          mint,
          symbol: staticMeta?.symbol ?? `${mint.slice(0, 4)}…${mint.slice(-3)}`,
          name: staticMeta?.name ?? "Unknown SPL token",
          image: null,
          priceUsd: prices.get(mint) ?? null,
        };

        if (!staticMeta) {
          try {
            const detail = await getJson<{ symbol?: string; name?: string; image?: { small?: string } }>(
              `/coins/solana/contract/${mint}`,
            );
            if (detail.symbol) {
              meta = {
                ...meta,
                symbol: detail.symbol.toUpperCase(),
                name: detail.name ?? meta.name,
                image: detail.image?.small ?? null,
              };
            }
          } catch {
            // unchanged fallback metadata
          }
        }
        cacheSet(`meta:${mint}`, meta);
        result.set(mint, meta);
      }),
    );
  }

  return result;
}

/** Everything the create flow shows about one token, in euro and USD. */
export interface TokenProfile {
  mint: string;
  id: string | null;
  /** "contract" when CoinGecko tracks this exact mint, "symbol" when only the coin. */
  matchedBy: "contract" | "symbol";
  symbol: string;
  name: string;
  image: string | null;
  priceEur: number | null;
  priceUsd: number | null;
  marketCapEur: number | null;
  volume24hEur: number | null;
  rank: number | null;
  change1h: number | null;
  change24h: number | null;
  change7d: number | null;
  change30d: number | null;
  change1y: number | null;
  high24hEur: number | null;
  low24hEur: number | null;
  athEur: number | null;
  athChangePct: number | null;
  athDate: string | null;
  updatedAt: string | null;
}

type CoinDetail = {
  id?: string;
  symbol?: string;
  name?: string;
  image?: { small?: string; large?: string };
  market_cap_rank?: number | null;
  last_updated?: string;
  market_data?: {
    current_price?: Record<string, number | null>;
    market_cap?: Record<string, number | null>;
    total_volume?: Record<string, number | null>;
    price_change_percentage_1h_in_currency?: Record<string, number | null>;
    price_change_percentage_24h_in_currency?: Record<string, number | null>;
    price_change_percentage_7d_in_currency?: Record<string, number | null>;
    price_change_percentage_30d_in_currency?: Record<string, number | null>;
    price_change_percentage_1y_in_currency?: Record<string, number | null>;
    high_24h?: Record<string, number | null>;
    low_24h?: Record<string, number | null>;
    ath?: Record<string, number | null>;
    ath_change_percentage?: Record<string, number | null>;
    ath_date?: Record<string, string | null>;
  };
};

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * One CoinGecko coin object for a mint, trimmed to what the popover shows.
 * `contract` accepts a Solana mint directly, so no id lookup is needed.
 */
export async function getTokenProfile(
  mint: string,
  symbolHint?: string,
): Promise<TokenProfile | null> {
  const cached = cacheGet<TokenProfile>(`profile:${mint}`);
  if (cached) return cached;

  try {
    const detail = await getJson<CoinDetail>(`/coins/solana/contract/${mint}`, {
      localization: "false",
      tickers: "false",
      market_data: "true",
      community_data: "false",
      developer_data: "false",
      sparkline: "false",
    });
    return cacheSet(`profile:${mint}`, mapDetail(mint, detail, "contract"), 60_000);
  } catch (error) {
    // Many demo fixtures are placeholder mints whose symbol mirrors a real
    // coin. Fall back to that coin by symbol, and say so in the payload.
    const bySymbol = await profileBySymbol(mint, symbolHint);
    if (bySymbol) return bySymbol;
    noteFallback(error);
    return null;
  }
}

function mapDetail(mint: string, detail: CoinDetail, matchedBy: "contract" | "symbol"): TokenProfile {
  const data = detail.market_data ?? {};
  return {
    mint,
    id: detail.id ?? null,
    matchedBy,
    symbol: (detail.symbol ?? "").toUpperCase() || `${mint.slice(0, 4)}…${mint.slice(-3)}`,
    name: detail.name ?? "Unknown SPL token",
    image: detail.image?.small ?? detail.image?.large ?? null,
    priceEur: num(data.current_price?.eur),
    priceUsd: num(data.current_price?.usd),
    marketCapEur: num(data.market_cap?.eur),
    volume24hEur: num(data.total_volume?.eur),
    rank: num(detail.market_cap_rank),
    change1h: num(data.price_change_percentage_1h_in_currency?.eur),
    change24h: num(data.price_change_percentage_24h_in_currency?.eur),
    change7d: num(data.price_change_percentage_7d_in_currency?.eur),
    change30d: num(data.price_change_percentage_30d_in_currency?.eur),
    change1y: num(data.price_change_percentage_1y_in_currency?.eur),
    high24hEur: num(data.high_24h?.eur),
    low24hEur: num(data.low_24h?.eur),
    athEur: num(data.ath?.eur),
    athChangePct: num(data.ath_change_percentage?.eur),
    athDate: data.ath_date?.eur ?? null,
    updatedAt: detail.last_updated ?? null,
  };
}

/**
 * Look the token up by symbol when CoinGecko does not list the mint itself.
 * Only an exact ticker match counts; a near miss would put another coin's
 * numbers under this symbol.
 */
async function profileBySymbol(mint: string, symbolHint?: string): Promise<TokenProfile | null> {
  try {
    let symbol = symbolHint?.trim() || "";
    if (!symbol) {
      const meta = (await getTokenMeta([mint])).get(mint);
      symbol = meta?.symbol?.trim() ?? "";
    }
    // getTokenMeta's own fallback is a truncated mint, not a real ticker.
    if (!symbol || symbol.includes("…")) return null;

    const search = await getJson<{
      coins?: Array<{ id?: string; symbol?: string }>;
    }>("/search", { query: symbol });
    const match = (search.coins ?? []).find(
      (coin) => (coin.symbol ?? "").toLowerCase() === symbol.toLowerCase() && coin.id,
    );
    if (!match?.id) return null;

    const detail = await getJson<CoinDetail>(`/coins/${match.id}`, {
      localization: "false",
      tickers: "false",
      market_data: "true",
      community_data: "false",
      developer_data: "false",
      sparkline: "false",
    });
    return cacheSet(`profile:${mint}`, mapDetail(mint, detail, "symbol"), 60_000);
  } catch {
    return null;
  }
}

export function rememberTokenMeta(meta: TokenMeta): void {
  cacheSet(`meta:${meta.mint}`, meta);
}

export const _internals = { FALLBACK_CATEGORIES, FALLBACK_TOKENS };
