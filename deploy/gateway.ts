/**
 * Edge gateway for the hosted demo.
 *
 * Two jobs, both of which the demo stack can't do without:
 *
 *  1. `/api/*` → the Bun API, with a per-IP rate limit. The API has no auth on
 *     its read paths and spends CoinGecko/Jupiter quota per request, so it is
 *     not safe to expose directly to a public audience.
 *
 *  2. `/rpc` → Surfpool's JSON-RPC, with a method allowlist. Surfpool answers
 *     `surfnet_*` cheatcodes (reset the network, move the clock, rewrite any
 *     account) and `requestAirdrop` on the same port the browser needs for
 *     `sendTransaction`. Everything not in ALLOWED_RPC_METHODS is refused
 *     here, and the validator's port stays unpublished.
 *
 * Same-origin by design: Caddy terminates TLS and proxies `/api` and `/rpc`
 * here, so the browser never needs CORS or a second hostname.
 */
const API_TARGET = (process.env.API_TARGET ?? "http://server:3001").replace(/\/$/, "");
const RPC_TARGET = (process.env.RPC_TARGET ?? "http://surfpool:8899").replace(/\/$/, "");
const PORT = Number(process.env.PORT ?? 8080);

/** Bodies are small: a box plan, a token list, or a base64 transaction. */
const MAX_BODY_BYTES = 64 * 1024;

/**
 * Exactly what `client/src` calls, plus the read methods a wallet adapter or a
 * future screen needs. Anything that mutates validator state is absent on
 * purpose — see the module comment.
 */
const ALLOWED_RPC_METHODS = new Set([
  // connections + chain info
  "getVersion",
  "getHealth",
  "getGenesisHash",
  "getSlot",
  "getBlockHeight",
  "getEpochInfo",
  "getEpochSchedule",
  "getClusterNodes",
  "getTransactionCount",
  "getSupply",
  "getRecentPerformanceSamples",
  "getRecentPrioritizationFees",
  "getMinimumBalanceForRentExemption",
  "getFeeForMessage",
  "isBlockhashValid",
  // accounts
  "getAccountInfo",
  "getMultipleAccounts",
  "getBalance",
  "getLargestAccounts",
  "getTokenAccountBalance",
  "getTokenSupply",
  "getTokenAccountsByOwner",
  "getTokenAccountsByDelegate",
  // transactions
  "getLatestBlockhash",
  "getSignatureStatuses",
  "getSignaturesForAddress",
  "getTransaction",
  "simulateTransaction",
  "sendTransaction",
]);

interface Bucket {
  windowStart: number;
  count: number;
}

const LIMITS = {
  api: { windowMs: 60_000, max: 120 },
  rpc: { windowMs: 60_000, max: 600 },
  // The faucet mints SOL; 10 a minute is plenty for one person setting up.
  faucet: { windowMs: 60_000, max: 10 },
} as const;

const buckets = new Map<string, Bucket>();

/** Prune so a long demo cannot grow the map without bound. */
function prune(now: number): void {
  if (buckets.size < 20_000) return;
  for (const [key, bucket] of buckets) {
    const limit = key.startsWith("rpc:")
      ? LIMITS.rpc
      : key.startsWith("faucet:")
        ? LIMITS.faucet
        : LIMITS.api;
    if (now - bucket.windowStart > limit.windowMs * 2) buckets.delete(key);
  }
}

function take(kind: keyof typeof LIMITS, ip: string): { ok: boolean; retryAfter: number } {
  const limit = LIMITS[kind];
  const now = Date.now();
  const key = `${kind}:${ip}`;
  const bucket = buckets.get(key);

  if (!bucket || now - bucket.windowStart >= limit.windowMs) {
    buckets.set(key, { windowStart: now, count: 1 });
    prune(now);
    return { ok: true, retryAfter: 0 };
  }
  if (bucket.count >= limit.max) {
    const retryAfter = Math.ceil((bucket.windowStart + limit.windowMs - now) / 1000);
    return { ok: false, retryAfter };
  }
  bucket.count += 1;
  return { ok: true, retryAfter: 0 };
}

/**
 * Caddy is the only ingress and sets X-Forwarded-For; its first entry is the
 * browser. Falling back to the socket address keeps direct hits accounted for.
 */
function clientIp(req: Request, server: { requestIP: (req: Request) => { address: string } | null }): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return server.requestIP(req)?.address ?? "unknown";
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });
}

/** JSON-RPC 2.0 error, shaped so a Solana client fails cleanly instead of hanging. */
function rpcError(id: unknown, code: number, message: string, status = 200): Response {
  return json(status, { jsonrpc: "2.0", id: id ?? null, error: { code, message } });
}

function methodsOf(payload: unknown): unknown[] | null {
  const entries = Array.isArray(payload) ? payload : [payload];
  if (entries.length === 0) return null;
  for (const entry of entries) {
    if (typeof entry !== "object" || entry === null) return null;
  }
  return entries;
}

async function handleRpc(req: Request, ip: string): Promise<Response> {
  if (req.method !== "POST") {
    return rpcError(null, -32600, "only POST is supported", 405);
  }
  const limited = take("rpc", ip);
  if (!limited.ok) {
    return rpcError(null, -32005, `rate limited; retry in ${limited.retryAfter}s`, 429);
  }

  const body = await req.text();
  if (body.length > MAX_BODY_BYTES) {
    return rpcError(null, -32600, "request body too large", 413);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return rpcError(null, -32700, "parse error", 400);
  }

  const entries = methodsOf(payload);
  if (!entries) return rpcError(null, -32600, "invalid request", 400);

  for (const entry of entries) {
    const method = (entry as { method?: unknown }).method;
    if (typeof method !== "string" || !ALLOWED_RPC_METHODS.has(method)) {
      const id = (entry as { id?: unknown }).id ?? null;
      // Surfpool cheatcodes land here; say so once per request, not per payload.
      console.warn(`[gateway] blocked rpc method ${String(method)} from ${ip}`);
      return rpcError(id, -32601, `method ${String(method)} is not available on this demo`, 403);
    }
  }

  const response = await fetch(RPC_TARGET, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
  return new Response(await response.text(), {
    status: response.status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

async function handleApi(req: Request, path: string, ip: string): Promise<Response> {
  const kind = path.startsWith("/api/dev/airdrop") ? "faucet" : "api";
  const limited = take(kind, ip);
  if (!limited.ok) {
    return json(
      429,
      { error: `rate limited — try again in ${limited.retryAfter}s` },
      { "retry-after": String(limited.retryAfter) },
    );
  }

  const body = req.method === "GET" || req.method === "HEAD" ? undefined : await req.text();
  if (body && body.length > MAX_BODY_BYTES) {
    return json(413, { error: "request body too large" });
  }

  const headers = new Headers();
  const contentType = req.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);
  const authorization = req.headers.get("authorization");
  if (authorization) headers.set("authorization", authorization);

  const response = await fetch(`${API_TARGET}${path}`, {
    method: req.method,
    headers,
    body,
  });

  const out = new Headers();
  for (const name of ["content-type", "cache-control", "retry-after"]) {
    const value = response.headers.get(name);
    if (value) out.set(name, value);
  }
  return new Response(await response.arrayBuffer(), { status: response.status, headers: out });
}

const server = Bun.serve({
  port: PORT,
  hostname: "0.0.0.0",
  idleTimeout: 30,
  async fetch(req) {
    const url = new URL(req.url);
    const ip = clientIp(req, server);

    if (url.pathname === "/healthz") return json(200, { ok: true });

    try {
      if (url.pathname === "/rpc" || url.pathname.startsWith("/rpc/")) {
        return await handleRpc(req, ip);
      }
      if (url.pathname.startsWith("/api/")) {
        return await handleApi(req, `${url.pathname}${url.search}`, ip);
      }
      return json(404, { error: "not found" });
    } catch (error) {
      console.error("[gateway]", error instanceof Error ? error.message : error);
      return json(502, { error: "upstream unavailable" });
    }
  },
});

console.log(
  `[gateway] :${server.port} · api ${API_TARGET} · rpc ${RPC_TARGET} · ${ALLOWED_RPC_METHODS.size} rpc methods`,
);
