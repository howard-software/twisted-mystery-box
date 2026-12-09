/** Typed client for the Twisted Mystery Box API. */

/**
 * Base for API calls. Empty means "same origin", which is how a deployed demo
 * serves the API behind the edge proxy; the paths below already start with
 * `/api`, so no prefix is added here.
 */
const API_URL = ((import.meta.env.VITE_API_URL as string | undefined) ?? "http://localhost:3001").trim();

/**
 * Animated artwork for a box NFT: an SVG this API generates from the box's own
 * tokens and seed, so it needs no IPFS pin or on-chain metadata.
 */
export function boxArtUrl(nftMint: string): string {
  return `${API_URL}/api/boxes/${encodeURIComponent(nftMint)}/image.svg`;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function request<T>(path: string, init: RequestInit = {}, token?: string | null): Promise<T> {
  const headers: Record<string, string> = {
    accept: "application/json",
    ...(init.body ? { "content-type": "application/json" } : {}),
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };

  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, { ...init, headers });
  } catch {
    throw new ApiError(`Cannot reach the API at ${API_URL || "this origin"}`, 0);
  }

  const text = await response.text();
  const payload = text ? (JSON.parse(text) as unknown) : null;

  if (!response.ok) {
    const message =
      payload && typeof payload === "object" && "error" in payload
        ? String((payload as { error: unknown }).error)
        : `Request failed (${response.status})`;
    // A 401 on a request that carried a session means the token is stale: the
    // server mints a fresh per-boot secret when JWT_SECRET is unset, so a
    // restart invalidates every stored session. Announce it so the auth store
    // can drop the token and show the sign-in gate again.
    if (response.status === 401 && token && typeof window !== "undefined") {
      window.dispatchEvent(new Event("tmb:unauthorized"));
    }
    throw new ApiError(message, response.status);
  }
  return payload as T;
}

export interface Category {
  id: string;
  name: string;
  marketCap: number | null;
  marketCapChange24h: number | null;
  volume24h: number | null;
  top3Coins: string[];
  source: "coingecko" | "fallback";
}

export interface BidDto {
  address: string;
  bidder: string;
  amountLamports: string;
  amountSol: number;
  createdSlot: string;
  createdAt: number | null;
}

export interface BoxTokenDto {
  mint: string;
  symbol: string;
  name: string;
  image: string | null;
  decimals: number;
  totalAmount: string;
  claimedAmount: string;
  claimableNow: string;
  /** Share of the box this token was bought with, in basis points. */
  weightBps: number;
  priceUsd: number | null;
  valueUsd: number | null;
  progress: number;
  unlockedFraction: number;
  lockedFraction: number;
}

export interface BoxDto {
  nftMint: string;
  boxAddress: string;
  owner: string;
  /** Name from the create form; null for boxes minted before names existed. */
  name: string | null;
  categoryId: string;
  durationSecs: number;
  startTs: number;
  valueUsdCents: string;
  initialValueUsd: number;
  currentValueUsd: number | null;
  unlockProgress: number;
  /** Hex seed behind every token's schedule; the chart rebuilds them from it. */
  seed: string;
  bids: BidDto[];
  highestBidLamports: string;
  tokens?: BoxTokenDto[];
  addressBook: Record<string, string>;
}

export interface PlannedBoxTokenDto {
  mint: string;
  symbol: string;
  name: string;
  image: string | null;
  decimals: number;
  weightBps: number;
  inputLamports: string;
  amount: string;
  priceUsd: number | null;
}

export interface PlannedBoxDto {
  id: string;
  categoryId: string;
  eurAmount: number;
  provider: "jupiter" | "mock";
  source: "coingecko" | "fallback";
  strategy: BoxStrategy;
  solPriceEur: number;
  solPriceUsd: number;
  totalLamports: string;
  valueUsdCents: string;
  expiresAt: number;
  /** Distinct boxes left in the current 5-minute window. */
  rerollsLeft?: number;
  rerollLimit?: number;
  tokens: PlannedBoxTokenDto[];
}

export interface PrepareResponse {
  /** Sign and send in order — the last one mints the box. */
  transactions: string[];
  transaction: string;
  nftMint: string;
  boxAddress: string;
  box: PlannedBoxDto;
  provider: "jupiter" | "mock";
  expiresAt: number;
}

export type BoxStrategy = "random" | "liquidity" | "market-cap" | "sentiment" | "custom";

export interface WireInstructionDto {
  programAddress: string;
  accounts: Array<{ address: string; role: number }>;
  data: string;
}

export interface BoxPlanResponse {
  nftMint: string;
  provider: "jupiter" | "mock";
  box: PlannedBoxDto;
  tokens: Array<{ mint: string; amount: string; decimals: number }>;
  legs: Array<{ instructions: WireInstructionDto[]; mintSecret?: number[] }>;
  /** Hex seed the per-token vesting schedules derive from. */
  seed: string;
  expiresAt: number;
}

export interface AppConfig {
  programId: string;
  backendAuthority: string;
  rpcUrl: string;
  cluster: string;
  swapProvider: "auto" | "jupiter" | "mock";
  devTools: boolean;
  /** POST /api/dev/airdrop is available (browser wallets need it to sign). */
  faucet: boolean;
  siwsDomain: string;
  limits: { minTokens: number; maxTokens: number; maxEur: number };
}

export interface TokenProfile {
  mint: string;
  id: string | null;
  /** "contract": CoinGecko tracks this mint; "symbol": matched by ticker only. */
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

export interface TokenSearchResult {
  mint: string;
  symbol: string;
  name: string;
  image: string | null;
  decimals: number;
  priceUsd: number | null;
  liquidity: number;
}

export interface CategoryToken {
  mint: string;
  symbol: string;
  name: string;
  image: string | null;
  priceUsd: number | null;
  marketCap: number | null;
  priceChange24h: number | null;
  /**
   * CoinGecko community "price up?" vote, 0–100. Null when nobody has voted or
   * the server did not look this coin up — never a default 50.
   */
  sentimentUp: number | null;
}

export const api = {
  config: () => request<AppConfig>("/api/config"),
  tokens: (mints: string[]) =>
    request<{
      tokens: Array<{
        mint: string;
        symbol: string;
        name: string;
        image: string | null;
        priceUsd: number | null;
      }>;
    }>(`/api/tokens?mints=${encodeURIComponent(mints.join(","))}`),
  categories: () => request<{ categories: Category[] }>("/api/categories"),
  tokenProfile: (mint: string, symbol?: string) =>
    request<{ profile: TokenProfile }>(
      `/api/tokens/${mint}/profile${symbol ? `?symbol=${encodeURIComponent(symbol)}` : ""}`,
    ),
  searchTokens: (query: string, limit = 24) =>
    request<{ total: number; tokens: TokenSearchResult[] }>(
      `/api/tokens/search?q=${encodeURIComponent(query)}&limit=${limit}`,
    ),
  categoryTokens: (id: string, limit = 12) =>
    request<{ categoryId: string; source: string; total: number; tokens: CategoryToken[] }>(
      `/api/categories/${encodeURIComponent(id)}/tokens?limit=${limit}`,
    ),
  solPrice: () => request<{ eur: number; usd: number; source: string }>("/api/prices/sol"),
  nonce: (wallet: string) =>
    request<{ nonce: string; message: string; expiresAt: number }>(
      `/api/auth/nonce?wallet=${encodeURIComponent(wallet)}`,
    ),
  verify: (body: { address: string; message: string; signature: string }) =>
    request<{ token: string; expiresAt: number; wallet: string }>("/api/auth/verify", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  me: (token: string) =>
    request<{ wallet: string; balanceLamports: string }>("/api/auth/me", {}, token),
  /** Priced box + swap legs; the browser assembles the transaction. */
  plan: (
    body: {
      name: string;
      categoryId: string;
      eurAmount: number;
      durationSecs: number;
      nftMint: string;
      strategy?: BoxStrategy;
      /** Hand-picked tokens for a custom box, 3–4 `{ mint, eur }` entries. */
      tokens?: Array<{ mint: string; eur: number }>;
    },
    token: string,
  ) => request<BoxPlanResponse>("/api/boxes/plan", { method: "POST", body: JSON.stringify(body) }, token),
  /** The single create_box transaction, backend-signed, for the client's mint. */
  finalize: (body: { nftMint: string }, token: string) =>
    request<{ transaction: string; nftMint: string }>(
      "/api/boxes/finalize",
      { method: "POST", body: JSON.stringify(body) },
      token,
    ),
  prepare: (
    body: {
      categoryId: string;
      eurAmount: number;
      durationSecs: number;
      strategy?: BoxStrategy;
    },
    token: string,
  ) =>
    request<PrepareResponse>(
      "/api/boxes/prepare",
      { method: "POST", body: JSON.stringify(body) },
      token,
    ),
  marketplace: () => request<{ boxes: BoxDto[]; fetchedAt: string }>("/api/marketplace"),
  box: (nftMint: string) => request<BoxDto>(`/api/boxes/${encodeURIComponent(nftMint)}`),
  airdrop: (address: string, sol = 10) =>
    request<{ signature: string | null }>("/api/dev/airdrop", {
      method: "POST",
      body: JSON.stringify({ address, sol }),
    }),
  timeTravel: (seconds: number) =>
    request<{ ok: boolean; seconds: number; unixTimestamp: number }>("/api/dev/time-travel", {
      method: "POST",
      body: JSON.stringify({ seconds }),
    }),
};

export { API_URL };
