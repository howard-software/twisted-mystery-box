/**
 * Twisted Mystery Box API.
 *
 * Stateless by design: the only server-side state is a set of short-lived
 * caches (boxes, SIWS nonces, price data). All box, escrow and bid state
 * lives on-chain in the Anchor program.
 */
import { Hono } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { address, getBase58Decoder, signBytes } from "@solana/kit";
import { buildChallenge, issueToken, readSession, SiwsError, verifyChallenge } from "./auth/siws";
import {
  ensureFunded,
  loadTestWallet,
  printTestWalletBanner,
} from "./bootstrap/testWallet";
import { config } from "./config";
import { getBackendSigner, getDeployment, loadDeployment } from "./deployment";
import { airdropSol, getSolBalance, rpc, signAndSend, sleep } from "./solana";
import { prepareBox } from "./services/boxes";
import { buildBoxPlan, finalizeBoxPlan } from "./services/boxPlan";
import { parseStrategy } from "./services/strategies";
import { dropPlan, getPlan } from "./services/plans";
import { cleanBoxName, setBoxName } from "./services/boxNames";
import { getJupiterTokenIndex } from "./services/jupiterTokens";
import { getTokenProfile } from "./services/coingecko";
import {
  getCategories,
  getCoinsInCategory,
  getCommunitySentiment,
  getSolPrices,
  getTokenMeta,
} from "./services/coingecko";
import { getCachedCategory, loadMarketCache } from "./services/marketCache";
import { getBox, listBoxes } from "./services/marketplace";
import { boxArtSvg } from "./services/boxArt";

const app = new Hono();

/**
 * `CORS_ORIGIN` is a comma-separated allowlist. "*" stays supported because the
 * local demo is often opened from a LAN address, but the default is the Vite
 * dev origin only: this API signs as the backend authority.
 */
const corsOrigin: string | string[] =
  config.corsOrigin.trim() === "*"
    ? "*"
    : config.corsOrigin
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean);

app.use(
  "*",
  cors({
    origin: corsOrigin,
    allowHeaders: ["Content-Type", "Authorization"],
    allowMethods: ["GET", "POST", "OPTIONS"],
    maxAge: 86400,
  }),
);

app.onError((error, c) => {
  if (error instanceof HTTPException) {
    return c.json({ error: error.message }, error.status);
  }
  console.error("[api]", error);
  return c.json({ error: error instanceof Error ? error.message : "internal error" }, 500);
});

async function requireWallet(c: {
  req: { header: (name: string) => string | undefined };
}): Promise<string> {
  const wallet = await readSession(c.req.header("Authorization"));
  if (!wallet) throw new HTTPException(401, { message: "sign in with your Solana wallet first" });
  return wallet;
}

// ---------------------------------------------------------------------------
// Meta
// ---------------------------------------------------------------------------

app.get("/api/health", (c) =>
  c.json({ ok: true, uptime: process.uptime(), provider: config.swapProvider }),
);

app.get("/api/config", (c) => {
  const deployment = getDeployment();
  return c.json({
    programId: deployment.programId,
    backendAuthority: deployment.backendAuthority,
    rpcUrl: config.rpcUrl,
    cluster: "localnet",
    swapProvider: config.swapProvider,
    devTools: config.devToolsEnabled,
    siwsDomain: config.siwsDomain,
    limits: {
      minTokens: config.boxTokenRange[0],
      maxTokens: config.boxTokenRange[1],
      maxEur: config.maxEur,
    },
  });
});

// ---------------------------------------------------------------------------
// SIWS auth
// ---------------------------------------------------------------------------

app.get("/api/auth/nonce", (c) => {
  const wallet = c.req.query("wallet");
  if (!wallet) throw new HTTPException(400, { message: "wallet query parameter is required" });
  try {
    address(wallet);
  } catch {
    throw new HTTPException(400, { message: "wallet is not a valid Solana address" });
  }
  return c.json(buildChallenge(address(wallet)));
});

app.post("/api/auth/verify", async (c) => {
  const body = (await c.req.json()) as {
    address?: string;
    message?: string;
    signature?: string;
  };
  if (!body.address || !body.message || !body.signature) {
    throw new HTTPException(400, { message: "address, message and signature are required" });
  }
  try {
    address(body.address);
    await verifyChallenge(address(body.address), body.message, body.signature);
  } catch (error) {
    if (error instanceof SiwsError) throw new HTTPException(401, { message: error.message });
    throw new HTTPException(401, {
      message: error instanceof Error ? error.message : "signature verification failed",
    });
  }
  const session = await issueToken(address(body.address));
  return c.json({ ...session, wallet: body.address });
});

app.get("/api/auth/me", async (c) => {
  const wallet = await requireWallet(c);
  const balance = await getSolBalance(address(wallet));
  return c.json({ wallet, balanceLamports: balance.toString() });
});

// ---------------------------------------------------------------------------
// Market data
// ---------------------------------------------------------------------------

app.get("/api/categories", async (c) => c.json({ categories: await getCategories() }));

app.get("/api/prices/sol", async (c) => c.json(await getSolPrices()));

/** What is actually tradable inside a category — shown in the create modal. */
app.get("/api/categories/:id/tokens", async (c) => {
  const categoryId = c.req.param("id");
  // The modal can expand the list to the whole category, so the cap is a
  // sanity bound rather than a page size.
  const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 12), 1), 200);
  const { coins, source } = await getCoinsInCategory(categoryId);
  const visible = coins.slice(0, limit);

  // Community sentiment costs one request per coin and only exists for coins
  // CoinGecko itself lists, so only the head of the list is looked up. Fallback
  // coins carry a synthesised id, and a stray match would show another coin's
  // vote, so they get no sentiment at all.
  const sentiment =
    source === "coingecko"
      ? await getCommunitySentiment(
          visible.slice(0, config.sentimentMaxCoins).map((coin) => coin.id),
        )
      : new Map<string, number | null>();

  return c.json({
    categoryId,
    source,
    total: coins.length,
    tokens: visible.map((coin) => ({
      mint: coin.mint,
      symbol: coin.symbol,
      name: coin.name,
      image: coin.image,
      priceUsd: coin.priceUsd,
      marketCap: coin.marketCap,
      priceChange24h: coin.priceChange24h,
      sentimentUp: sentiment.get(coin.id) ?? null,
    })),
  });
});

/**
 * Token picker for hand-built boxes: substring search over the cached Jupiter
 * list (symbol or name), biggest liquidity first. An empty query returns the
 * most liquid tokens, which is a useful starting list.
 */
app.get("/api/tokens/search", async (c) => {
  const query = (c.req.query("q") ?? "").trim().toLowerCase();
  const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 24) || 24, 1), 60);
  const index = await getJupiterTokenIndex();
  // Native SOL is the funding side of every box, never one of its legs.
  const all = [...index.values()].filter(
    (token) => token.mint !== "So11111111111111111111111111111111111111112",
  );
  const matches = query
    ? all.filter(
        (token) =>
          token.symbol.toLowerCase().includes(query) ||
          token.name.toLowerCase().includes(query) ||
          token.mint === query,
      )
    : all;
  const tokens = [...matches]
    .sort((a, b) => b.liquidity - a.liquidity)
    .slice(0, limit)
    .map((token) => ({
      mint: token.mint,
      symbol: token.symbol,
      name: token.name,
      image: token.icon,
      decimals: token.decimals,
      priceUsd: token.priceUsd,
      liquidity: token.liquidity,
    }));
  return c.json({ total: matches.length, tokens });
});

/**
 * CoinGecko detail for one mint, in euro: the panel opened by clicking a token
 * while creating a box. Unknown mints (demo tokens, fresh mints) 404 here.
 */
app.get("/api/tokens/:mint/profile", async (c) => {
  const mint = c.req.param("mint");
  try {
    address(mint);
  } catch {
    throw new HTTPException(400, { message: "invalid mint" });
  }
  // The caller knows which ticker it is showing; that is the only hint
  // CoinGecko gets when it does not track the mint itself.
  const hint = (c.req.query("symbol") ?? "").trim();
  const profile = await getTokenProfile(
    mint,
    /^[A-Za-z0-9._-]{1,20}$/.test(hint) ? hint : undefined,
  );
  if (!profile) {
    throw new HTTPException(404, { message: "CoinGecko has no listing for this token" });
  }
  return c.json({ profile });
});

app.get("/api/tokens", async (c) => {
  const mints = (c.req.query("mints") ?? "")
    .split(",")
    .map((mint) => mint.trim())
    .filter(Boolean)
    .slice(0, 25);
  if (mints.length === 0) return c.json({ tokens: [] });
  const meta = await getTokenMeta(mints);
  return c.json({ tokens: [...meta.values()] });
});

// ---------------------------------------------------------------------------
// Boxes
// ---------------------------------------------------------------------------

app.post("/api/boxes/prepare", async (c) => {
  const wallet = await requireWallet(c);
  const body = (await c.req.json()) as {
    categoryId?: string;
    eurAmount?: number;
    durationSecs?: number;
    strategy?: string;
  };

  const categoryId = body.categoryId?.trim();
  const eurAmount = Number(body.eurAmount);
  const durationSecs = Number(body.durationSecs ?? 7 * 24 * 60 * 60);

  if (!categoryId) throw new HTTPException(400, { message: "categoryId is required" });
  if (!Number.isFinite(eurAmount) || eurAmount <= 0) {
    throw new HTTPException(400, { message: "eurAmount must be a positive number" });
  }
  if (eurAmount > config.maxEur) {
    throw new HTTPException(400, { message: `eurAmount cannot exceed €${config.maxEur}` });
  }
  if (!Number.isFinite(durationSecs) || durationSecs < 60) {
    throw new HTTPException(400, { message: "duration must be at least 60 seconds" });
  }

  const result = await prepareBox({
    wallet: address(wallet),
    categoryId,
    eurAmount,
    durationSecs: Math.floor(durationSecs),
    strategy: parseStrategy(body.strategy),
  });
  return c.json(result);
});

/**
 * The client assembles the create transaction. This hands it the swap legs for
 * a box the server has priced, and records the plan it will co-sign.
 */
app.post("/api/boxes/plan", async (c) => {
  const wallet = await requireWallet(c);
  const body = (await c.req.json()) as {
    name?: string;
    categoryId?: string;
    eurAmount?: number;
    durationSecs?: number;
    nftMint?: string;
    strategy?: string;
    /** Hand-picked tokens: `{ mint, eur }` per leg, 3–4 of them. */
    tokens?: Array<{ mint?: string; eur?: number }>;
  };

  const name = cleanBoxName(body.name);
  if (!name) throw new HTTPException(400, { message: "name is required (1–48 characters)" });

  const durationSecs = Number(body.durationSecs ?? 7 * 24 * 60 * 60);
  if (!Number.isFinite(durationSecs) || durationSecs < 60) {
    throw new HTTPException(400, { message: "duration must be at least 60 seconds" });
  }
  if (!body.nftMint) throw new HTTPException(400, { message: "nftMint is required" });
  address(body.nftMint);

  // A custom box declares its own tokens instead of a category.
  const custom = Array.isArray(body.tokens) && body.tokens.length > 0 ? body.tokens : null;
  if (custom) {
    if (custom.length < 3 || custom.length > 4) {
      throw new HTTPException(400, { message: "a custom box holds 3 or 4 tokens" });
    }
    const selections = custom.map((entry) => {
      const mint = String(entry.mint ?? "").trim();
      try {
        address(mint);
      } catch {
        throw new HTTPException(400, { message: `invalid mint: ${mint || "(empty)"}` });
      }
      const eur = Number(entry.eur);
      if (!Number.isFinite(eur) || eur <= 0) {
        throw new HTTPException(400, { message: "each token needs a euro amount above zero" });
      }
      return { mint, eur: Math.round(eur * 100) / 100 };
    });
    if (new Set(selections.map((entry) => entry.mint)).size !== selections.length) {
      throw new HTTPException(400, { message: "each token can only appear once" });
    }
    const total = selections.reduce((sum, entry) => sum + entry.eur, 0);
    if (total > config.maxEur) {
      throw new HTTPException(400, { message: `a box cannot exceed €${config.maxEur}` });
    }
    const plan = await buildBoxPlan({
      wallet: address(wallet),
      name,
      categoryId: "custom",
      eurAmount: total,
      durationSecs: Math.floor(durationSecs),
      nftMint: address(body.nftMint),
      tokens: selections,
    });
    return c.json(plan);
  }

  const categoryId = body.categoryId?.trim();
  const eurAmount = Number(body.eurAmount);
  if (!categoryId) throw new HTTPException(400, { message: "categoryId is required" });
  if (!Number.isFinite(eurAmount) || eurAmount <= 0 || eurAmount > config.maxEur) {
    throw new HTTPException(400, { message: `eurAmount must be between 0 and ${config.maxEur}` });
  }

  const plan = await buildBoxPlan({
    wallet: address(wallet),
    name,
    categoryId,
    eurAmount,
    durationSecs: Math.floor(durationSecs),
    nftMint: address(body.nftMint),
    strategy: parseStrategy(body.strategy),
  });
  return c.json(plan);
});

/**
 * The browser has already created the token accounts; this returns the single
 * `create_box` transaction for the mint it generated, pre-signed by the
 * backend. The client adds the mint and wallet signatures and sends it.
 */
app.post("/api/boxes/finalize", async (c) => {
  const wallet = await requireWallet(c);
  const body = (await c.req.json()) as { nftMint?: string };
  if (!body.nftMint) throw new HTTPException(400, { message: "nftMint is required" });

  const plan = getPlan(body.nftMint);
  if (!plan || plan.wallet !== wallet) {
    throw new HTTPException(400, { message: "no plan for this box — request a plan first" });
  }

  const transaction = await finalizeBoxPlan(plan);
  setBoxName(plan.nftMint, plan.name);
  dropPlan(body.nftMint);
  return c.json({ transaction, nftMint: body.nftMint, name: plan.name });
});

app.get("/api/marketplace", async (c) => {
  const boxes = await listBoxes();
  return c.json({ boxes, fetchedAt: new Date().toISOString() });
});

app.get("/api/boxes/:nftMint", async (c) => {
  const box = await getBox(c.req.param("nftMint"));
  if (!box) throw new HTTPException(404, { message: "box not found" });
  return c.json(box);
});

/**
 * The box NFT's artwork. Mints carry no metadata, so the picture is generated
 * from the box's own tokens and seed and served here — an animated SVG that
 * browsers animate inside `<img>`.
 */
app.get("/api/boxes/:nftMint/image.svg", async (c) => {
  const box = await getBox(c.req.param("nftMint"));
  if (!box) throw new HTTPException(404, { message: "box not found" });
  return c.body(boxArtSvg(box), 200, {
    "content-type": "image/svg+xml; charset=utf-8",
    "cache-control": "public, max-age=300",
  });
});

// ---------------------------------------------------------------------------
// Local dev helpers (Surfpool cheatcodes, proxied so the browser never needs
// direct RPC access)
// ---------------------------------------------------------------------------

/**
 * DEV ONLY — hands the browser the seeded test wallet so the app can be driven
 * without a wallet extension (Solflare and friends refuse to sign against a
 * local validator). Gated on DEV_TOOLS; never enabled in a production build.
 */
app.get("/api/dev/signer", async (c) => {
  if (!config.devToolsEnabled) throw new HTTPException(404, { message: "not found" });

  const wallet = await loadTestWallet();
  const balance = await getSolBalance(wallet.signer.address);
  if (balance < 5_000_000_000n) {
    await airdropSol(wallet.signer.address, 10);
  }

  return c.json({
    address: wallet.signer.address,
    secretKey: Array.from(wallet.secretKey),
  });
});

app.post("/api/dev/airdrop", async (c) => {
  if (!config.devToolsEnabled) throw new HTTPException(403, { message: "dev tools are disabled" });
  const body = (await c.req.json()) as { address?: string; sol?: number };
  if (!body.address) throw new HTTPException(400, { message: "address is required" });
  const sol = Math.min(Math.max(Number(body.sol ?? 10), 1), 100);
  const signature = await airdropSol(address(body.address), sol);
  return c.json({ signature, sol });
});

/**
 * Advances Surfpool's clock so vesting curves can be demonstrated in seconds
 * instead of days. Uses the `surfnet_timeTravel` cheatcode.
 */
app.post("/api/dev/time-travel", async (c) => {
  if (!config.devToolsEnabled) throw new HTTPException(403, { message: "dev tools are disabled" });
  const body = (await c.req.json().catch(() => ({}))) as { seconds?: number };
  const seconds = Math.floor(Number(body.seconds ?? 24 * 60 * 60));
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new HTTPException(400, { message: "seconds must be a positive number" });
  }

  // Base the jump on the *chain* clock, not the wall clock: after a previous
  // time travel the two diverge and Surfpool refuses to travel backwards.
  const clockAccount = await rpc
    .getAccountInfo(address("SysvarC1ock11111111111111111111111111111111"), {
      encoding: "base64",
    })
    .send();
  let chainNow = Math.floor(Date.now() / 1000);
  if (clockAccount.value) {
    const raw = atob(clockAccount.value.data[0]);
    const bytes = Uint8Array.from(raw, (char) => char.charCodeAt(0));
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length >= 40) chainNow = Number(view.getBigUint64(32, true));
  }
  const target = (chainNow + seconds) * 1000;
  const attempt = async (params: Record<string, unknown>) => {
    const response = await fetch(config.rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "surfnet_timeTravel",
        params: [params],
      }),
    });
    return (await response.json()) as { result?: unknown; error?: { message?: string } };
  };

  // Surfpool 1.9 accepts `absoluteTimestamp`; older builds used `unixTimestamp`.
  let result = await attempt({ absoluteTimestamp: target });
  if (result.error) result = await attempt({ unixTimestamp: target });
  if (result.error) {
    throw new HTTPException(501, {
      message: `surfnet_timeTravel is unavailable: ${result.error.message ?? "unknown error"}`,
    });
  }

  // Let the runtime settle on the new clock.
  await sleep(500);
  return c.json({ ok: true, seconds, timestamp: target });
});

// ---------------------------------------------------------------------------
// Startup
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  await loadMarketCache();
  console.log("[boot] loading deployment from", config.programSharedPath);
  const deployment = await loadDeployment();
  console.log(
    `[boot] program ${deployment.programId} · backend authority ${deployment.backendAuthority}`,
  );

  const wallet = await loadTestWallet();
  const balance = await ensureFunded(wallet);
  printTestWalletBanner(wallet, balance);

  if (config.swapProvider !== "mock") {
    console.log(`[boot] swap provider: ${config.swapProvider} (${config.jupiterBaseUrl})`);
  } else {
    console.log("[boot] swap provider: mock (demo SPL tokens, no external calls)");
  }

  // The backend authority pays for and signs `fulfill_unseal`, so it needs SOL.
  const backend = getBackendSigner();
  const backendBalance = await getSolBalance(backend.address);
  if (backendBalance < 5_000_000_000n) {
    console.log(`[boot] funding backend authority ${backend.address}`);
    try {
      await airdropSol(backend.address, 100);
    } catch (error) {
      console.warn(
        "[boot] backend funding failed:",
        error instanceof Error ? error.message : error,
      );
    }
  }

  void warmCategoryCache();

  console.log(`[boot] api listening on http://${config.host}:${config.port}`);
  Bun.serve({ port: config.port, hostname: config.host, fetch: app.fetch, idleTimeout: 60 });
}

/**
 * CoinGecko's free tier allows only a handful of calls per minute, so the
 * category snapshots are filled slowly in the background (one every 12 s).
 * Once a category has been seen once, its box survives later 429s.
 */
async function warmCategoryCache(): Promise<void> {
  try {
    await new Promise((resolve) => setTimeout(resolve, 5000));
    const categories = await getCategories();
    const pending = categories.filter((category) => !getCachedCategory(category.id));
    console.log(`[warmer] ${pending.length}/${categories.length} categories need a snapshot`);
    for (const category of pending) {
      await new Promise((resolve) => setTimeout(resolve, config.coingeckoWarmIntervalMs));
      try {
        const { coins, source } = await getCoinsInCategory(category.id);
        if (source === "coingecko") {
          console.log(`[warmer] ${category.id}: ${coins.length} tokens`);
        }
      } catch {
        // stay quiet; the next pass of the UI will retry
      }
    }
  } catch {
    // warming is best effort
  }
}

main().catch((error) => {
  console.error("[boot] failed:", error);
  process.exit(1);
});
