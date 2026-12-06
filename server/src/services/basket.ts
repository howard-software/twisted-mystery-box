/**
 * Randomised basket construction.
 *
 * A basket is the outcome of "give me €X of <CoinGecko category>": 3–4 liquid
 * SPL tokens with weights summing to 100 %, each backed by a Jupiter quote so
 * the swap the user signs is the one we priced.
 *
 * The 5 minute cache is the anti-reroll mechanism: asking twice for the same
 * (wallet, category, amount) returns the basket you were already quoted.
 */
import { address, type KeyPairSigner } from "@solana/kit";
import { fetchMint } from "@solana-program/token";
import { config } from "../config";
import { generateKeypair } from "../keys";
import { rpc } from "../solana";
import { TOKEN_PROGRAM_ADDRESS } from "../../../shared/src/index";
import {
  FALLBACK_TOKENS,
  getCoinsInCategory,
  getSolPrices,
  getTokenMeta,
  rememberTokenMeta,
  type CoinDto,
} from "./coingecko";
import { getQuote, type JupiterQuote } from "./jupiter";
import {
  pickWithStrategy,
  weightsForStrategy,
  type BasketStrategy,
} from "./strategies";

export interface BasketToken {
  mint: string;
  symbol: string;
  name: string;
  image: string | null;
  decimals: number;
  /** Share of the basket, in basis points (sums to 10 000). */
  weightBps: number;
  /** SOL routed into this leg. */
  inputLamports: bigint;
  /** Amount escrowed by `create_box` (Jupiter's minimum out, or the demo mint). */
  amount: bigint;
  priceUsd: number | null;
  /** Demo mint keypair (64-byte secret, mock provider only). */
  demoMintSecret?: number[];
  /** Raw Jupiter quote, kept in memory to build the swap instructions. */
  jupiterQuote?: JupiterQuote;
}

export interface Basket {
  id: string;
  wallet: string;
  categoryId: string;
  eurAmount: number;
  totalLamports: bigint;
  valueUsdCents: bigint;
  solPriceEur: number;
  solPriceUsd: number;
  provider: "jupiter" | "mock";
  source: "coingecko" | "fallback";
  /** How the tokens and weights were chosen. */
  strategy: BasketStrategy;
  tokens: BasketToken[];
  createdAt: number;
  expiresAt: number;
  /** How many baskets this key has produced inside the current window. */
  rolls: number;
}

const baskets = new Map<string, Basket>();
const LAMPORTS_PER_SOL = 1_000_000_000n;

export function basketKey(
  wallet: string,
  categoryId: string,
  eurAmount: number,
  strategy: BasketStrategy = "random",
): string {
  return `${wallet}:${categoryId}:${eurAmount}:${strategy}`;
}

function prune(now = Date.now()): void {
  for (const [key, basket] of baskets) {
    if (basket.expiresAt <= now) baskets.delete(key);
  }
}

function randomInt(max: number): number {
  const buffer = new Uint32Array(1);
  crypto.getRandomValues(buffer);
  return buffer[0]! % max;
}

function shuffle<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

/** N weights in basis points that sum to exactly 10 000. */
function randomWeights(count: number): number[] {
  const raw = Array.from({ length: count }, () => 20 + randomInt(60));
  const total = raw.reduce((sum, value) => sum + value, 0);
  const weights = raw.map((value) => Math.max(1, Math.floor((value * 10_000) / total)));
  const drift = 10_000 - weights.reduce((sum, value) => sum + value, 0);
  weights[weights.length - 1] = weights[weights.length - 1]! + drift;
  return weights;
}

function splitLamports(total: bigint, weights: number[]): bigint[] {
  const splits = weights.map((weight) => (total * BigInt(weight)) / 10_000n);
  const assigned = splits.reduce((sum, value) => sum + value, 0n);
  splits[splits.length - 1] = splits[splits.length - 1]! + (total - assigned);
  return splits;
}

async function mintDecimals(mint: string): Promise<number | null> {
  try {
    const account = await fetchMint(rpc, address(mint));
    return account.data.decimals;
  } catch {
    return null;
  }
}

const STABLECOINS = new Set(["USDC", "USDT", "DAI", "FDUSD", "PYUSD", "USDS", "UXD", "USDG"]);

/**
 * Pick candidate coins: de-duplicated, SOL excluded, and stablecoins avoided
 * *unless* the category is itself stablecoin-shaped — a "Stablecoins" box has to
 * be able to contain stablecoins, otherwise its pool empties and the static
 * fallback answers instead.
 */
/** The eligible pool for a category — filtered, never ordered or sliced. */
async function pickCoins(
  categoryId: string,
  count: number,
): Promise<{ pool: CoinDto[]; source: "coingecko" | "fallback" }> {
  const { coins, source } = await getCoinsInCategory(categoryId);
  const seen = new Set<string>();

  const unique = coins.filter((coin) => {
    if (coin.symbol === "SOL" || coin.symbol === "WSOL") return false;
    if (seen.has(coin.mint)) return false;
    seen.add(coin.mint);
    return true;
  });

  const withoutStables = unique.filter((coin) => !STABLECOINS.has(coin.symbol));
  const pool = withoutStables.length >= count ? [...withoutStables] : [...unique];

  if (pool.length < count) {
    const avoidStables = withoutStables.length >= count;
    for (const token of FALLBACK_TOKENS) {
      if (pool.length >= count) break;
      if (token.symbol === "SOL" || seen.has(token.mint)) continue;
      if (avoidStables && STABLECOINS.has(token.symbol)) continue;
      seen.add(token.mint);
      pool.push(token);
    }
  }

  // The on-chain vault uses the classic SPL program for every transfer, so a
  // Token-2022 mint would fail at ATA creation. Keep the pool to classic SPL.
  const classic = await classicOnly(pool);
  const finalPool = classic.length >= count ? classic : [...classic, ...pool.filter((c) => !classic.includes(c))];

  return { pool: finalPool, source };
}

/** True when the mint is owned by the classic SPL token program. */
async function isClassicSpl(mint: string): Promise<boolean> {
  try {
    const { value } = await rpc.getAccountInfo(address(mint)).send();
    return Boolean(value && value.owner === TOKEN_PROGRAM_ADDRESS);
  } catch {
    return false;
  }
}

async function classicOnly(coins: CoinDto[]): Promise<CoinDto[]> {
  const flags = await Promise.all(coins.map((coin) => isClassicSpl(coin.mint)));
  return coins.filter((_, index) => flags[index]);
}

interface JupiterLeg {
  coin: CoinDto;
  quote: JupiterQuote;
  decimals: number;
  amount: bigint;
}

async function buildJupiterLegs(coins: CoinDto[], splits: bigint[]): Promise<JupiterLeg[]> {
  const legs: JupiterLeg[] = [];
  for (const [index, coin] of coins.entries()) {
    const inputLamports = splits[index]!;
    const quote = await getQuote(coin.mint, inputLamports);
    const decimals = await mintDecimals(coin.mint);
    if (decimals === null) throw new Error(`mint ${coin.mint} not readable`);
    const amount = BigInt(quote.otherAmountThreshold ?? quote.outAmount);
    if (amount <= 0n) throw new Error(`quote for ${coin.symbol} produced no output`);
    legs.push({ coin, quote, decimals, amount });
  }
  return legs;
}

/**
 * Size of a demo mint, in base units.
 *
 * A demo token stands in for the coin it replaces, so it is worth the same
 * dollars as the SOL leg that was swapped for it: €6.67 of a $1 stablecoin is
 * 6.67 tokens, not the six figures that `lamports * 1000` produced.
 */
export function mockLegAmount(
  legLamports: bigint,
  solPriceUsd: number,
  unitPriceUsd: number | null,
  decimals: number,
): bigint {
  const legUsd = (Number(legLamports) / 1e9) * (Number.isFinite(solPriceUsd) ? solPriceUsd : 0);
  const price = unitPriceUsd && unitPriceUsd > 0 ? unitPriceUsd : 1;
  const raw = Math.round((legUsd / price) * 10 ** decimals);
  return BigInt(Number.isFinite(raw) ? Math.max(1, raw) : 1);
}

async function buildMockLegs(
  coins: CoinDto[],
  splits: bigint[],
  solPriceUsd: number,
): Promise<
  Array<{ coin: CoinDto; mint: KeyPairSigner; secretKey: Uint8Array; decimals: number; amount: bigint }>
> {
  const legs = [];
  for (const [index, coin] of coins.entries()) {
    const { signer, secretKey } = await generateKeypair();
    const decimals = 6;
    const amount = mockLegAmount(splits[index]!, solPriceUsd, coin.priceUsd, decimals);
    legs.push({ coin, mint: signer, secretKey, decimals, amount });
  }
  return legs;
}

export async function buildRandomBasket(
  wallet: string,
  categoryId: string,
  eurAmount: number,
  strategy: BasketStrategy = "random",
): Promise<Basket> {
  prune();
  const key = basketKey(wallet, categoryId, eurAmount, strategy);
  const cached = baskets.get(key);
  const windowOpen = Boolean(cached && cached.expiresAt > Date.now());

  // Re-rolling is allowed, but only a bounded number of times inside the
  // window — otherwise prepare is a free slot machine.
  if (windowOpen && cached && cached.rolls >= config.basketRerollLimit) return cached;
  const rolls = (windowOpen && cached ? cached.rolls : 0) + 1;

  const { eur: solEur, usd: solUsd } = await getSolPrices();
  const totalLamports = BigInt(Math.floor((eurAmount / solEur) * 1e9));
  if (totalLamports < 1_000_000n) {
    throw new Error(`€${eurAmount} is below the minimum box value on this network`);
  }

  const tokenCount = config.basketTokenRange[0] + randomInt(2);
  const { pool, source } = await pickCoins(categoryId, tokenCount);
  const coins = pickWithStrategy(pool, tokenCount, strategy);
  if (coins.length < 3) throw new Error(`not enough liquid tokens in category ${categoryId}`);

  const weights = weightsForStrategy(coins, strategy, randomWeights);
  const splits = splitLamports(totalLamports, weights);

  let provider: "jupiter" | "mock" = "jupiter";
  let tokens: BasketToken[] = [];

  if (config.swapProvider !== "mock") {
    try {
      const legs = await buildJupiterLegs(coins, splits);
      tokens = legs.map((leg, index) => ({
        mint: leg.coin.mint,
        symbol: leg.coin.symbol,
        name: leg.coin.name,
        image: leg.coin.image,
        decimals: leg.decimals,
        weightBps: weights[index]!,
        inputLamports: splits[index]!,
        amount: leg.amount,
        priceUsd: leg.coin.priceUsd,
        jupiterQuote: leg.quote,
      }));
    } catch (error) {
      if (config.swapProvider === "jupiter") throw error;
      console.warn(
        `[basket] Jupiter unavailable, falling back to demo tokens: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  if (tokens.length === 0) {
    provider = "mock";
    const legs = await buildMockLegs(coins, splits, solUsd);
    tokens = legs.map((leg, index) => ({
      mint: leg.mint.address,
      symbol: leg.coin.symbol,
      name: `${leg.coin.name} (demo)`,
      image: leg.coin.image,
      decimals: leg.decimals,
      weightBps: weights[index]!,
      inputLamports: splits[index]!,
      amount: leg.amount,
      priceUsd: null,
      demoMintSecret: Array.from(leg.secretKey),
    }));
  }

  const basket: Basket = {
    id: crypto.randomUUID(),
    wallet,
    categoryId,
    eurAmount,
    totalLamports,
    valueUsdCents: BigInt(Math.round(eurAmount * 100)),
    solPriceEur: solEur,
    solPriceUsd: solUsd,
    provider,
    source,
    strategy,
    tokens,
    createdAt: Date.now(),
    expiresAt: Date.now() + config.basketCacheMs,
    rolls,
  };

  // Populate the metadata cache so the marketplace can price these mints.
  for (const token of tokens) {
    rememberTokenMeta({
      mint: token.mint,
      symbol: token.symbol,
      name: token.name,
      image: token.image,
      priceUsd: token.priceUsd,
    });
  }

  baskets.set(key, basket);
  return basket;
}

/** Tokens the user picked by hand, with the euro they want behind each. */
export interface CustomSelection {
  mint: string;
  eur: number;
}

/**
 * A hand-built basket: same pricing, splits and swap plumbing as a themed box,
 * but the tokens and their shares come from the client instead of a strategy.
 *
 * The on-chain vault moves classic SPL only, so a Token-2022 mint is rejected
 * here rather than failing later inside `create_box`.
 */
export async function buildCustomBasket(
  wallet: string,
  selections: CustomSelection[],
): Promise<Basket> {
  if (selections.length < 3 || selections.length > 4) {
    throw new Error("a custom box holds 3 or 4 tokens");
  }
  if (new Set(selections.map((entry) => entry.mint)).size !== selections.length) {
    throw new Error("each token can only appear once");
  }
  const eurAmount = selections.reduce((sum, entry) => sum + entry.eur, 0);
  if (!Number.isFinite(eurAmount) || eurAmount <= 0) {
    throw new Error("each token needs a euro amount above zero");
  }

  const { eur: solEur, usd: solUsd } = await getSolPrices();
  const totalLamports = BigInt(Math.floor((eurAmount / solEur) * 1e9));
  if (totalLamports < 1_000_000n) {
    throw new Error(`€${eurAmount} is below the minimum box value on this network`);
  }

  const meta = await getTokenMeta(selections.map((entry) => entry.mint));
  const coins: CoinDto[] = [];
  for (const selection of selections) {
    const info = meta.get(selection.mint);
    if (!info) throw new Error(`mint ${selection.mint} could not be read`);
    if (!(await isClassicSpl(selection.mint))) {
      throw new Error(`${info.symbol} is a Token-2022 mint; box vaults accept classic SPL only`);
    }
    coins.push({
      id: selection.mint,
      symbol: info.symbol,
      name: info.name,
      image: info.image,
      priceUsd: info.priceUsd,
      marketCap: null,
      priceChange24h: null,
      mint: selection.mint,
    });
  }

  // Euro per token → basis points, with the rounding drift on the last leg.
  const rawWeights = selections.map((entry) => (entry.eur / eurAmount) * 10_000);
  const weights = rawWeights.map((weight) => Math.max(1, Math.floor(weight)));
  weights[weights.length - 1] = weights[weights.length - 1]! + (10_000 - weights.reduce((a, b) => a + b, 0));

  const splits = splitLamports(totalLamports, weights);

  let provider: "jupiter" | "mock" = "jupiter";
  let tokens: BasketToken[] = [];

  if (config.swapProvider !== "mock") {
    try {
      const legs = await buildJupiterLegs(coins, splits);
      tokens = legs.map((leg, index) => ({
        mint: leg.coin.mint,
        symbol: leg.coin.symbol,
        name: leg.coin.name,
        image: leg.coin.image,
        decimals: leg.decimals,
        weightBps: weights[index]!,
        inputLamports: splits[index]!,
        amount: leg.amount,
        priceUsd: leg.coin.priceUsd,
        jupiterQuote: leg.quote,
      }));
    } catch (error) {
      if (config.swapProvider === "jupiter") throw error;
      console.warn(
        `[basket] Jupiter unavailable for the custom box, using demo tokens: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  if (tokens.length === 0) {
    provider = "mock";
    const legs = await buildMockLegs(coins, splits, solUsd);
    tokens = legs.map((leg, index) => ({
      mint: leg.mint.address,
      symbol: leg.coin.symbol,
      name: `${leg.coin.name} (demo)`,
      image: leg.coin.image,
      decimals: leg.decimals,
      weightBps: weights[index]!,
      inputLamports: splits[index]!,
      amount: leg.amount,
      priceUsd: null,
      demoMintSecret: Array.from(leg.secretKey),
    }));
  }

  const basket: Basket = {
    id: crypto.randomUUID(),
    wallet,
    categoryId: "custom",
    eurAmount,
    totalLamports,
    valueUsdCents: BigInt(Math.round(eurAmount * 100)),
    solPriceEur: solEur,
    solPriceUsd: solUsd,
    provider,
    source: "coingecko",
    strategy: "custom",
    tokens,
    createdAt: Date.now(),
    expiresAt: Date.now() + config.basketCacheMs,
    rolls: 0,
  };

  for (const token of tokens) {
    rememberTokenMeta({
      mint: token.mint,
      symbol: token.symbol,
      name: token.name,
      image: token.image,
      priceUsd: token.priceUsd,
    });
  }

  return basket;
}

export function getBasket(wallet: string, categoryId: string, eurAmount: number): Basket | null {
  const basket = baskets.get(basketKey(wallet, categoryId, eurAmount));
  if (!basket) return null;
  return basket.expiresAt > Date.now() ? basket : null;
}

export function rememberBasket(basket: Basket): void {
  baskets.set(basketKey(basket.wallet, basket.categoryId, basket.eurAmount), basket);
}

export async function toPublicBasket(basket: Basket) {
  const meta = await getTokenMeta(basket.tokens.map((token) => token.mint));
  return {
    id: basket.id,
    categoryId: basket.categoryId,
    eurAmount: basket.eurAmount,
    provider: basket.provider,
    source: basket.source,
    strategy: basket.strategy,
    solPriceEur: basket.solPriceEur,
    solPriceUsd: basket.solPriceUsd,
    totalLamports: basket.totalLamports.toString(),
    valueUsdCents: basket.valueUsdCents.toString(),
    expiresAt: basket.expiresAt,
    rerollsLeft: Math.max(0, config.basketRerollLimit - basket.rolls),
    rerollLimit: config.basketRerollLimit,
    tokens: basket.tokens.map((token) => ({
      mint: token.mint,
      symbol: meta.get(token.mint)?.symbol ?? token.symbol,
      name: meta.get(token.mint)?.name ?? token.name,
      image: meta.get(token.mint)?.image ?? token.image,
      decimals: token.decimals,
      weightBps: token.weightBps,
      inputLamports: token.inputLamports.toString(),
      amount: token.amount.toString(),
      priceUsd: token.priceUsd,
    })),
  };
}
