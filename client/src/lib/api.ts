/** Typed client for the Twisted Mystery Box API. */

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? "http://localhost:3001";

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
    throw new ApiError(`Cannot reach the API at ${API_URL}`, 0);
  }

  const text = await response.text();
  const payload = text ? (JSON.parse(text) as unknown) : null;

  if (!response.ok) {
    const message =
      payload && typeof payload === "object" && "error" in payload
        ? String((payload as { error: unknown }).error)
        : `Request failed (${response.status})`;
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
  bids: BidDto[];
  highestBidLamports: string;
  tokens?: BoxTokenDto[];
  addressBook: Record<string, string>;
}

export interface BasketTokenDto {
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

export interface BasketDto {
  id: string;
  categoryId: string;
  eurAmount: number;
  provider: "jupiter" | "mock";
  source: "coingecko" | "fallback";
  strategy: BasketStrategy;
  solPriceEur: number;
  solPriceUsd: number;
  totalLamports: string;
  valueUsdCents: string;
  expiresAt: number;
  /** Distinct baskets left in the current 5-minute window. */
  rerollsLeft?: number;
  rerollLimit?: number;
  tokens: BasketTokenDto[];
}

export interface PrepareResponse {
  /** Sign and send in order — the last one mints the box. */
  transactions: string[];
  transaction: string;
  nftMint: string;
  boxAddress: string;
  basket: BasketDto;
  provider: "jupiter" | "mock";
  expiresAt: number;
}

export type BasketStrategy = "random" | "liquidity" | "market-cap" | "custom";

export interface WireInstructionDto {
  programAddress: string;
  accounts: Array<{ address: string; role: number }>;
  data: string;
}

export interface BoxPlanResponse {
  nftMint: string;
  provider: "jupiter" | "mock";
  basket: BasketDto;
  tokens: Array<{ mint: string; amount: string; decimals: number }>;
  legs: Array<{ instructions: WireInstructionDto[]; mintSecret?: number[] }>;
  expiresAt: number;
}

export interface AppConfig {
  programId: string;
  backendAuthority: string;
  rpcUrl: string;
  cluster: string;
  swapProvider: "auto" | "jupiter" | "mock";
  devTools: boolean;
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
  /** Priced basket + swap legs; the browser assembles the transaction. */
  plan: (
    body: {
      name: string;
      categoryId: string;
      eurAmount: number;
      durationSecs: number;
      nftMint: string;
      strategy?: BasketStrategy;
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
      strategy?: BasketStrategy;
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
