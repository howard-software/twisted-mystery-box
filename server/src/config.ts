/** Environment surface. Every value has a working local default. */
function env(name: string, fallback: string): string {
  const value = process.env[name];
  return value === undefined || value === "" ? fallback : value;
}

function envNumber(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) ? value : fallback;
}

export type SwapProvider = "auto" | "jupiter" | "mock";

function swapProvider(): SwapProvider {
  const raw = env("SWAP_PROVIDER", "auto").toLowerCase();
  return raw === "jupiter" || raw === "mock" ? raw : "auto";
}

export const config = {
  port: envNumber("PORT", 3001),
  host: env("HOST", "0.0.0.0"),

  rpcUrl: env("RPC_URL", "http://127.0.0.1:8899"),
  rpcSubscriptionsUrl: env("RPC_WS_URL", ""),

  /** Written by the anchor-deployer service. */
  programSharedPath: env("PROGRAM_SHARED_PATH", "/shared/program.json"),
  backendKeyPath: env("BACKEND_KEY_PATH", "/shared/backend-authority.json"),
  stateDir: env("SERVER_STATE_DIR", "/shared"),

  /** Empty means "mint a random secret at boot"; see auth/siws.ts. */
  jwtSecret: env("JWT_SECRET", ""),
  jwtTtlSeconds: envNumber("JWT_TTL_SECONDS", 12 * 60 * 60),
  siwsDomain: env("SIWS_DOMAIN", "twisted-mystery-box.local"),
  siwsUri: env("SIWS_URI", "http://localhost:5173"),

  coingeckoBaseUrl: env("COINGECKO_API_URL", "https://api.coingecko.com/api/v3"),
  coingeckoApiKey: env("COINGECKO_API_KEY", ""),
  coingeckoCacheMs: envNumber("COINGECKO_CACHE_MS", 10 * 60 * 1000),
  coingeckoWarmIntervalMs: envNumber("COINGECKO_WARM_INTERVAL_MS", 12_000),
  /**
   * How many coins one sentiment pass may look up. CoinGecko has no batch vote
   * endpoint, so this is a request budget, not a page size.
   */
  sentimentMaxCoins: envNumber("SENTIMENT_MAX_COINS", 12),

  jupiterBaseUrl: env("JUPITER_API_URL", "https://lite-api.jup.ag/swap/v1"),
  jupiterApiKey: env("JUPITER_API_KEY", ""),
  jupiterSlippageBps: envNumber("JUPITER_SLIPPAGE_BPS", 100),
  // Leaves room in the 64-address message limit for the create_box accounts.
  jupiterMaxAccounts: envNumber("JUPITER_MAX_ACCOUNTS", 40),

  swapProvider: swapProvider(),
  boxCacheMs: envNumber("BOX_CACHE_MS", 5 * 60 * 1000),
  /** Distinct boxes allowed per wallet/category/amount before it locks. */
  boxRerollLimit: envNumber("BOX_REROLL_LIMIT", 2),
  boxTokenRange: [3, 4] as const,
  maxEur: envNumber("MAX_EUR", 100),

  testUserSecret: env("TEST_USER_SECRET", ""),
  testUserAirdropSol: envNumber("TEST_USER_AIRDROP_SOL", 50),
  /**
   * Hosted demo clock: move the chain forward on a timer, because a PaaS has no
   * crontab for `deploy/demo-tick.sh`. Opt-in — a chain that drifts from the
   * wall clock is only correct on this throwaway validator.
   */
  demoClockEnabled: env("DEMO_CLOCK_ENABLED", "false") === "true",
  demoClockSeconds: envNumber("DEMO_CLOCK_SECONDS", 24 * 60 * 60),
  demoClockIntervalMs: envNumber("DEMO_CLOCK_INTERVAL_MS", 60 * 1000),
  /** 0 = never stop; otherwise the loop halts after N advances (script's TICKS). */
  demoClockTicks: envNumber("DEMO_CLOCK_TICKS", 0),
  /** Opt-in: /api/dev/* can hand out a private key, so anything but "true" is off. */
  devToolsEnabled: env("DEV_TOOLS", "false") === "true",
  /**
   * The faucet is the one dev route a hosted demo wants: it lets a visitor
   * create a browser wallet and fund it. It can only mint SOL on this
   * validator and is capped at 10 SOL per call.
   */
  faucetEnabled: env("FAUCET_ENABLED", "false") === "true",
  corsOrigin: env("CORS_ORIGIN", "http://localhost:5173,http://127.0.0.1:5173"),
} as const;

export function requireJupiterKey(): boolean {
  return config.jupiterApiKey.length > 0;
}
