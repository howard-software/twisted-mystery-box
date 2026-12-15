# Twisted Mystery Box

Gamified token streaming and NFT marketplace on Solana. Fund a Mystery Box with SOL, get a
randomly weighted box of 3–4 liquid SPL tokens from a CoinGecko category, and receive a
Token-2022 NFT whose vault vests on its own seeded schedule from the moment it is minted.

Everything runs locally: `docker compose up --build` starts a mainnet-forking Surfpool validator,
deploys the Anchor program, boots the Bun API and the Vite client. No real funds, no devnet, no
external oracle required.

---

## Quick start

```bash
DEV_TOOLS=true docker compose up --build
```

`DEV_TOOLS=true` is what enables the surfpool bar, the seeded test wallet and `/api/dev/*`; the compose file defaults it to `false` (put it in `.env`, which is gitignored, to stop typing it). The faucet stays on either way — a browser wallet needs SOL for fees.

| Service             | URL                                   | Notes                                      |
| ------------------- | ------------------------------------- | ------------------------------------------ |
| Client              | http://localhost:5173                 | React + Vite                               |
| API                 | http://localhost:3001                 | Bun + Hono                                 |
| Solana RPC          | http://localhost:8899 (WS 8900)       | Surfpool, mainnet fork                     |
| Program             | `9vSvZpgxyPmox8WnyKYSD9GneWqt7HtgEx28hAtdPLjU` | the reference deployment; `declare_id!` |

Four screens: **Marketplace** (browse and bid), **Create box**, **My wallet** (everything the
connected wallet holds — NFTs with artwork resolved from Metaplex or Token-2022 metadata when the
mint has it, plus token balances and boxes) and **Blockchain** (Surfpool slot, epoch, TPS, fee and
version, with the last dozen program transactions, refreshed every 6s).

The marketplace opens with a chain strip: the validator's own clock (ticking, with the drift from
your browser's clock called out), plus slot, epoch, cluster and swap provider. It reads the Clock
sysvar over RPC, so it shows the chain's time rather than the machine's — which is what makes the
demo clock below legible when it advances a day a minute.

The API logs a **manual testing wallet** on boot — public key, base58 private key and the 64-byte
keypair array — already funded with 50 SOL on the local validator:

```
──────────────────────────────────────────────────────────────────────────────
  TWISTED MYSTERY BOX · MANUAL TESTING WALLET (env-seed)
──────────────────────────────────────────────────────────────────────────────
  Public Key            <pubkey>
  Private Key (Base58)  <base58 secret>
  Keypair JSON          [12,34,…]
  Surfpool balance      50.000 SOL
──────────────────────────────────────────────────────────────────────────────
```

Import the base58 key into Phantom / Backpack, point the wallet's RPC at
`http://localhost:8899`, and the whole app works end to end from the browser. Solflare is
deliberately left out of the connect modal: it resolves its own cluster and has no
custom-RPC option, so it can only fail against a local validator.

The easier path is the connect modal's **local wallets**: "Create a local wallet" mints an
ed25519 keypair in the browser, funds it from Surfpool (10 SOL), and keeps it in
`localStorage` under `tmb.localWallets.v1`, so it is offered again on the next visit
(alongside a delete button per wallet). Those keys exist only in that browser — clearing
site data loses them, and anything running on the origin can read them.

Because a local wallet has no extension popup, the app renders the confirmation itself:
every signature and every transaction opens a dialog that names the action ("Create a
mystery box", "Claim vested tokens", …), lists the decoded instructions, the fee and the
signer count, and refuses to sign if you hit Reject. Multi-step flows label each prompt
("Setup transaction 1 of 4"). A rejection surfaces as an inline error and nothing is sent.

To rerun from scratch (fresh chain state):

```bash
docker compose down -v && docker compose up --build
```

---

## Demo on a server

`docker-compose.demo.yml` puts one public hostname in front of everything, terminates TLS with
[Caddy](https://caddyserver.com), and keeps the validator, the API and the dev surface off the
public internet:

```bash
DEMO_HOST=demo.example.com \
JWT_SECRET=$(openssl rand -hex 32) \
  docker compose -f docker-compose.yml -f docker-compose.demo.yml up -d --build
```

| Path     | Backend                  | Notes                                                   |
| -------- | ------------------------ | ------------------------------------------------------- |
| `/`      | client:80                | static `vite build` on nginx, SPA fallback              |
| `/api/*` | gateway → server:3001    | 120 req/min per IP                                      |
| `/rpc`   | gateway → surfpool:8899  | JSON-RPC method allowlist, 600 req/min per IP           |

Only 80/443 are published. The API (loopback), the Vite dev port and Surfpool's 8899/8900 are
not reachable from outside, and the browser is told the same-origin paths (`/api`, `/rpc`) at
build time, so there is no CORS in the demo path at all.

What the demo config changes, and why:

* **Dev tools off, faucet on.** `DEV_TOOLS` defaults to `false`, so `/api/dev/signer` (which
  returns a funded private key) and `/api/dev/time-travel` (which moves the chain clock and
  unlocks every box) do not exist. The UI reads `/api/config` and stops rendering the surfpool
  bar, so visitors see no dead buttons. What the demo keeps is `POST /api/dev/airdrop`
  (`FAUCET_ENABLED=true`): it only mints SOL on this throwaway validator — 10 SOL per call, 10
  calls/min per IP — and it is what the connect modal's "Create a local wallet" needs. If a
  visitor wants to use their own wallet instead, Phantom and Backpack accept a custom RPC, so
  point them at `https://DEMO_HOST/rpc`.
* **RPC method allowlist.** The browser needs `sendTransaction`, `simulateTransaction` and the
  read methods listed in `deploy/gateway.ts` — and Surfpool answers `surfnet_resetNetwork`,
  `surfnet_timeTravel`, `surfnet_setAccount` and `requestAirdrop` on the same port. The gateway
  refuses anything not on the list with JSON-RPC `-32601`, so a visitor cannot wipe the chain,
  move its clock or mint themselves SOL. Add a method to that set if a screen needs one.
* **Rate limits.** The API spends CoinGecko and Jupiter quota per request and has no auth on its
  read paths, so the gateway applies a fixed window per IP and answers `429` with `Retry-After`.
* **Keys split.** `provider.json` is the program's upgrade authority. It now lives on the `keys`
  volume, mounted only into `anchor-deployer`; the API gets `/shared/backend-authority.json` and
  nothing else. Older volumes are migrated automatically on the next deploy.

Requirements: an A/AAAA record for `DEMO_HOST` pointing at the machine, inbound 80+443, and
**outbound HTTPS** — Surfpool forks mainnet and clones accounts (CoinGecko mints, Jupiter pools)
on demand, so it cannot run air-gapped.

The chain is in memory and the demo is disposable: if someone griefs it, or you want a clean
slate before a talk, `docker compose ... down && docker compose ... up -d` redeploys the program
with the same keys and the same program ID, and
`docker compose exec -T server sh -lc 'cd /app/server && bun run scripts/smoke.ts'` reseeds a
working box, bid and claim.

### Coolify (or any PaaS that builds from git)

`docker-compose.coolify.yml` is a self-contained stack for platforms that terminate TLS
themselves and proxy a domain to a single container port. In Coolify:

1. New resource → **Docker Compose**, compose file path `/docker-compose.coolify.yml`
   (not the repo root `docker-compose.yml` — that one is the laptop stack and publishes
   ports).
2. Environment: `DEMO_HOST=app.example.com` and `JWT_SECRET=<openssl rand -hex 32>`.
   Optional: `COINGECKO_API_KEY`, `JUPITER_API_KEY`, `SWAP_PROVIDER`.
3. Set the domain on the **client** service (container port 80).

The platform's proxy fronts `client:80`; inside the stack, nginx is the only router: it
serves the SPA and proxies `/api` and `/rpc` to the gateway (rate limits and the JSON-RPC
allowlist still apply). Nothing publishes a host port, so Surfpool and the API are only
reachable on the compose network.

Sizing: the deployer image is ~12 GB built (the Anchor base image alone is ~10 GB), so
budget ~25 GB of disk for images and build cache, and 2–4 GB RAM for Surfpool plus the
mainnet accounts it forks on demand. First build takes 3–5 minutes of Rust; later deploys
hit the cache. Outbound HTTPS is required — Surfpool clones mints and pools from mainnet.

Differences from a laptop deployment:

* **One-shot service.** `anchor-deployer` exits 0 when the program is deployed. Coolify
  will list it as "exited" — that is the design, not a failure.
* **The program is compiled on deploy by default.** `anchor-deployer` builds the
  Dockerfile's `deployer` target, so every push recompiles the Rust and deploys that
  `.so` — a program change can never be left behind in git. Costs a few minutes of build
  time per push (cached layers help once the toolchain is warm).
  Set `ANCHOR_BUILD_TARGET=prebuilt` on the Coolify resource to switch to artifact
  deploys: that target copies `anchor/artifacts/` (a ~320 KB `.so` plus its IDL, both
  committed) and deploys it in seconds. Then the Rust toolchain only runs when you
  produce a new artifact:

  ```bash
  bash anchor/scripts/build-artifacts.sh   # rust changes
  git add anchor/artifacts && git commit    # the deploy ships exactly this file
  ```

  The `prebuilt` build refuses to start if the artifact is older than
  `anchor/programs/**` (a source hash in `anchor/artifacts/manifest.json`), and the
  deployer refuses to deploy it with a keypair for a different address, so a stale or
  mismatched program fails loudly instead of answering with old bytecode.

  Neither build needs the gitignored program keypair: without
  `anchor/keys/tmb-keypair.json` the build mints a throwaway keypair (the id comes from
  `declare_id!`, not from the file), and the deploy step supplies the real one.
* **Program ID.** The `.so` is compiled for one address, so the keypair that owns it
  has to be in place at deploy time: the deployer reads `/keys/program.json` on its
  volume, else `anchor/keys/tmb-keypair.json` in the image, else `PROGRAM_KEYPAIR_JSON`.
  Set `PROGRAM_KEYPAIR_JSON` once (paste the contents of `anchor/keys/tmb-keypair.json`)
  when the host's keys volume is empty; it is then cached at `/keys/program.json` and
  survives redeploys. On a fresh clone with no keypair, mint one with
  `bash anchor/scripts/build-artifacts.sh --new-keypair`.
* **Every redeploy wipes the chain.** Surfpool is in-memory; the deployer re-runs and the
  app comes back with zero boxes.
* **`DEMO_HOST` must match the domain**, or SIWS challenges and CORS will reject the
  browser.
* **The demo needs HTTPS**, not for looks: browsers only expose `crypto.subtle` in a secure
  context, and the in-browser wallet is ed25519 through WebCrypto. On `http://` the connect
  modal says so instead of throwing `cannot read properties of undefined (reading
  'importKey')`. Coolify issues a certificate for the `sslip.io` hostname as long as ports 80
  and 443 reach the server; if they don't, put a tunnel (Cloudflare, ngrok) in front rather
  than demoing over plain http.
* **The browser's RPC endpoint is baked into the bundle.** The static image is built with
  `VITE_RPC_URL=/rpc` (`client/Dockerfile`, `docker-compose.coolify.yml`). If a build loses
  that argument, `client/src/lib/solana.ts` falls back by page origin: loopback keeps
  `http://localhost:8899` (the Vite dev server has no proxy), anything else uses this
  origin's `/rpc`. Check what actually shipped with
  `curl -s <url>/assets/index-*.js | grep -o 'localhost:8899'` — a hosted bundle that
  points at `localhost` makes every browser ask its own machine for the chain (Chrome
  shows a local-network prompt, balances read as `0 SOL` while the faucet did fund the
  wallet).

## Demo clock

A cron every minute drives a 30-minute loop, so a box created on stage actually
unlocks while people watch:

| Tick   | What happens                                                       |
| ------ | ------------------------------------------------------------------ |
| 1–30   | `surfnet_timeTravel` +86 400 s — the chain advances a day a minute |
| 31     | chain wiped (`surfnet_resetNetwork`), program redeployed, reseeded |

`deploy/demo-tick.sh` is the tick. It is **off until you arm it**: it exits
silently unless `deploy/demo-clock.env` exists, so an unattended cron never
wipes a stack nobody pointed it at.

```bash
cp deploy/demo-clock.env.example deploy/demo-clock.env   # arm it; edit to taste
rm deploy/demo-clock.env                                 # stop it
```

The file names the stack (`COMPOSE_ARGS`, `DEMO_HOST` for the hosted demo) and
the knobs: `TICKS=30`, `SECONDS_PER_TICK=86400`, `RESEED=1`. State lives in
`.demo-clock/` (tick count, lock, last reseed log) and is gitignored.

What a reset really means: Surfpool's program and every box are gone, the
program is redeployed from the cached keys (same program ID) and the smoke test
reseeds one box. Visitors' local wallets keep their SOL from the faucet, but
their boxes do not survive — that is the price of "back to zero". Reseeding runs
with `SMOKE_TIME_TRAVEL=0`, so the new cycle starts at wall-clock time rather
than a day ahead.

On a host without Hermes, the same script works from a plain crontab or a
systemd timer:

```cron
* * * * * cd /srv/twisted-mystery-box && ./deploy/demo-tick.sh
```

**When the platform owns the containers** (Coolify, Railway, Dokku) there is no
host crontab to install, so the API runs the same loop itself: `DEMO_CLOCK_ENABLED=true`
makes the server call `surfnet_timeTravel` on a timer — one day of chain time per
`DEMO_CLOCK_INTERVAL_MS` (default 60000), stopping after `DEMO_CLOCK_TICKS`
advances (default 30; `0` = never stop). `docker-compose.coolify.yml` turns it on
with those defaults; nothing is exposed over HTTP, so the cheatcode stays
unreachable from the browser.

The two halves differ in one way: the script's cap answers by wiping the chain
and re-running the deployer, which needs a docker socket the API does not have,
so the hosted clock simply stops when the ticks run out and stays at that drift
(the footer says so). Redeploying the stack is the reset.

## The flows

**Creating a box** — the create page lists every CoinGecko category (with search); clicking one
opens a modal showing its market cap, 24h change/volume, how many tradable Solana tokens it holds
and which of them a box could contain, each with the community's "will it go up?" vote as a bar
against a 50 % midpoint. The funding form lives in that same modal. The backend rolls 3–4 mints from
that category, filters them to real SPL tokens on Solana, splits the SOL across them and
quotes each leg through Jupiter. A **Selection** control decides the roll: `Random` (uniform draw,
random weights), `Liquidity` (weighted by 24h volume), `Market cap` (the largest names, weighted by
√market cap) or `Sentiment` (CoinGecko's community vote — tokens above 50 % up are likelier and
heavier). Every weighting keeps a 40 % ceiling per name. It then returns **one transaction**
containing the swaps, the vault token accounts and `create_box`, already signed by the
`backend_authority` and the fresh NFT mint. Your wallet adds the only missing signature.

**A custom box** — the button above the category list opens the same modal with a token picker
instead of a category: search the cached Jupiter list by symbol or name, add 3–4 tokens, give each
one a euro amount. Those amounts set both the box value (their sum) and the token weights, and the
plan is built exactly like a themed box (`category_id` is recorded as `custom`). No strategy control
here — the weights are yours; vesting, naming and the mint step are identical. Clicking any token
(in the picker, the selected rows or the priced box) opens a popover with CoinGecko's record for
that mint: price in euro with USD beside it, 1h/24h/7d/30d/1y performance, market cap, 24h volume
and range, all-time high, and a link to the coin page. When CoinGecko tracks the coin but not the
exact mint (common for bridged and fixture tokens), the panel matches by ticker and says
"matched by ticker"; a mint with no CoinGecko listing at all says so instead of guessing.

**The twist** — there is no linear schedule and no unseal step. When the backend prices the box it
rolls a 32-byte seed, and `create_box` stores it in `BoxState.seed`; the clock starts at the same
instant. Each token then derives its own curve from `sha256(seed ‖ index)`, so the tokens inside one
box unlock at different rates and no two boxes look alike. The seed is part of the box, not a secret:
the marketplace, the chart and `claim_vested` all recompute the same curve from it.

**Harvesting** — `claim_vested` walks every token, recomputes its curve on-chain, and transfers
whatever vested since the last claim. Curves are monotonic, so the amounts only ever grow; a
fully elapsed box is fully claimable.

**Marketplace** — every box can be bid on. Bids are entered in euro and escrowed as the SOL
equivalent inside a per-bidder PDA (the form shows the live SOL conversion and the rate it used); the
owner can accept (NFT moves to the bidder, escrow to the seller, BidState closes) and a bidder can
cancel for an instant refund. The client shows a banner when new bids arrive on your boxes,
tracked by on-chain slot so nothing is missed across reloads.

---

## Architecture

```
docker-compose.yml
├── surfpool          surfpool/surfpool     mainnet fork, JIT account + DEX cloning
├── anchor-deployer   docker/Anchor 1.0.2   builds .so, deploys, initialises config, exits
├── server            oven/bun              Bun + Hono API (stateless)
└── client            oven/bun              React 19 + Vite + Recharts

anchor/programs/twisted-mystery-box/src
├── lib.rs        instructions + account contexts
├── state.rs      GlobalConfig / BoxState / BidState + events
├── curves.rs     vesting math (unit tested)
└── errors.rs

shared/src        ← one source of truth, imported by server *and* client
├── program.ts    instruction encoders, Borsh decoders, PDA helpers
└── vesting.ts    1:1 mirror of curves.rs for the chart

server/src
├── auth/siws.ts             CAIP-122 challenge → Ed25519 verify → JWT
├── services/coingecko.ts    categories, prices, token metadata (10 min cache)
├── services/jupiter.ts      quote + swap-instructions
├── services/plannedBox.ts   weighted random box (5 min anti-reroll cache)
├── services/boxes.ts        co-signed create_box transaction
├── services/marketplace.ts  getProgramAccounts indexer + privacy rule
└── bootstrap/testWallet.ts  deterministic funded wallet + banner

client/src
├── components/ui            Button, Card, Badge, Modal, Input, Spinner
├── components/wallet        WalletConnectButton, SiwsAuthGate, SurfpoolDevBar
├── components/box           CategoryCard, MysteryBoxCard, SealedBoxVisual,
│                            TokenAllocationList, OverlaidVestingChart
├── components/marketplace   BidForm, BidHistoryList, BidNotificationBanner
├── hooks                    useWallet, useSiwsAuth, useSignAndSendTx, useBoxes,
│                            useBidNotifications
└── pages                    CreateBoxPage, MarketplacePage, BoxDetailPage
```

### Design decisions

**No `@solana/web3.js`.** Every signer, codec and transaction comes from `@solana/kit` and the
`@solana-program/*` instruction packages, on the server, the deploy scripts and in the browser.

**On-chain first.** Box composition, escrow, vesting state and bids are all in PDAs. The backend
holds only short-lived caches (rolled boxes, SIWS nonces, prices) and the JWT secret.

**Two signers for `create_box`.** The user pays and receives; the backend authority co-signs so a
box can only exist with contents the backend actually priced. The backend never holds user funds.

**Sealed privacy is enforced in the API.** A sealed box's vault is public on-chain, but
`GET /api/marketplace` omits the `tokens` array entirely until `start_ts > 0`, exposing only the
minted value, category, duration and bids.

**Curves are computed twice on purpose.** `curves.rs` is authoritative; `shared/src/vesting.ts`
mirrors it so the chart can be drawn before any tokens move. The two implementations are kept in
lockstep and the Rust side is unit tested for monotonicity and completeness.

**Artwork is generated, not pinned.** The mints carry no metadata, so a box's picture is an SVG the
API builds from its tokens and seed — each symbol drifting on its own slow path — and serves at
`/api/boxes/:nftMint/image.svg`. The wallet card and the detail page load that URL directly, so
there is no IPFS pin to lose and the art cannot disagree with the box.

**One transaction, not three.** Jupiter's `setupInstructions` create the destination ATAs, then the
same transaction creates the vault ATAs and calls `create_box`. Address lookup tables keep the
combined message under the 1232-byte limit; if a route is too heavy the API returns an actionable
size error instead of a malformed transaction.

---

## Vesting curves

Every box carries a 32-byte seed, rolled by the backend when it prices the box and committed in
`BoxState.seed` at creation. A token's schedule is derived from `sha256(seed ‖ index)`, so each token
in a box twists differently and the same seed is never rolled twice.

The curve is five seeded segments joined with straight lines: segment durations run 1–9 units of the
window, segment amounts 0–9 units of the supply. A curve can therefore be front-loaded, back-loaded,
or hold flat and then burst. It is non-decreasing by construction, starts at zero and lands exactly
on the token's total when the window closes.

`anchor/programs/twisted-mystery-box/src/curves.rs` is authoritative and is unit-tested for
monotonicity, both endpoints, per-token variety and non-linearity. `shared/src/vesting.ts` mirrors it
bit-for-bit (`BigInt` where Rust uses `u128`), which is what the API reports as `unlockedFraction`
and what the detail chart draws — the same curve, recomputed rather than trusted.

---

## API

| Method | Path                            | Auth | Purpose                                     |
| ------ | ------------------------------- | ---- | ------------------------------------------- |
| GET    | `/api/health`                   | –    | liveness                                    |
| GET    | `/api/config`                   | –    | program id, limits, swap provider           |
| GET    | `/api/auth/nonce?wallet=`       | –    | CAIP-122 challenge                          |
| POST   | `/api/auth/verify`              | –    | verify signature, issue JWT                 |
| GET    | `/api/auth/me`                  | JWT  | wallet + balance                            |
| GET    | `/api/categories`               | –    | CoinGecko categories (cached)               |
| GET    | `/api/categories/:id/tokens`    | –    | tradable Solana tokens + community vote     |
| GET    | `/api/prices/sol`               | –    | SOL/EUR + SOL/USD                           |
| GET    | `/api/tokens?mints=`            | –    | symbols, logos, USD prices                  |
| GET    | `/api/tokens/search?q=`         | –    | token picker (symbol/name, by liquidity)    |
| GET    | `/api/tokens/:mint/profile`     | –    | CoinGecko detail in euro (popover)          |
| POST   | `/api/boxes/plan`               | JWT  | box plan: category roll or `tokens[]`    |
| POST   | `/api/boxes/prepare`            | JWT  | co-signed swap + `create_box` transaction   |
| POST   | `/api/boxes/:nftMint/fulfill`   | JWT  | local VRF fulfilment                        |
| POST   | `/api/boxes/finalize`           | JWT  | co-sign the box with its seed               |
| GET    | `/api/marketplace`              | –    | every box, sealed ones redacted             |
| GET    | `/api/boxes/:nftMint`           | –    | one box with vesting details                |
| GET    | `/api/boxes/:nftMint/image.svg` | –    | generated animated artwork                  |
| POST   | `/api/dev/airdrop`              | –    | dev: airdrop SOL                            |
| POST   | `/api/dev/time-travel`          | –    | dev: advance Surfpool's clock               |

Dev routes call Surfpool cheatcodes through the server so the browser never needs direct RPC
access. Use **+1d** in the UI's dev bar to watch curves release.

---

## External dependencies and fallbacks

* **CoinGecko** — categories, prices and contract addresses. A coin is only offered when
  CoinGecko's own catalogue gives it a Solana address (`platforms.solana`), and that address has to
  be a live token account on the validator before it reaches the list; there is no ticker matching,
  so a same-symbol token on another chain cannot stand in. Jupiter is then consulted **by mint**
  only (enrichment and the swap quote), never by symbol. On 429/timeout the server serves a static
  Solana dataset (`source: "fallback"` in the payload) so the app still runs. Community sentiment is
  a separate `/coins/{id}` call per coin — the batch endpoints do not carry it — cached for 10
  minutes and capped at `SENTIMENT_MAX_COINS` (12) per request; the offline dataset has no votes, so
  a `Sentiment` roll is refused with a clear error rather than faked.
* **Jupiter** — quotes and swap instructions. With `SWAP_PROVIDER=auto` (default) an unreachable
  Jupiter degrades to **demo mode**: the backend mints throwaway SPL tokens in the same
  transaction, so creating, unsealing, harvesting and bidding all remain testable offline. Set
  `SWAP_PROVIDER=jupiter` to fail loudly instead, or `mock` to force demo mode.

---

## Extensions beyond the written spec

Three fields were added to the accounts because the rest of the app needs them:

1. `BoxState.value_usd_cents` — the funded value in euro cents, so a box can be priced without
   re-deriving it from the tokens. `create_box` therefore also takes the value.
2. `BoxState.seed` — the 32-byte seed every token's vesting schedule derives from, rolled by the
   backend at pricing time and fixed for the box's life.
3. `BoxToken.weight_bps` — each token's share of the box in basis points, recorded so the generated
   artwork (and any client) can size the token without needing a price.

---

## Development without Docker

```bash
npm install                 # root workspace (shared + server + client)
npm run typecheck           # server + client
cd anchor && anchor build    # requires the Anchor 1.0.2 toolchain
cd server && RPC_URL=http://127.0.0.1:8899 bun run dev
cd client && bun run dev
```

`anchor/target/deploy/twisted_mystery_box.so` is not committed; the deployer image builds it.

## Verified state

`docker compose up --build` builds all four images, deploys the program, initialises
`GlobalConfig`, boots the API and serves the client. `bun run scripts/smoke.ts` (inside the
`server` container) drives the whole product against the live stack:

| Check                                         | Result |
| --------------------------------------------- | ------ |
| wallet funding                                | pass   |
| SIWS challenge → signature → JWT              | pass   |
| CoinGecko category → weighted 3–4 token box | pass |
| Jupiter quotes + `/swap-instructions`          | pass   |
| prepared transaction sequence (swap legs + vaults + box) | pass |
| `create_box` mints the NFT and escrows the vault | pass |
| sealed box hides its composition from the API | pass   |
| `unseal_box` + local VRF `fulfill_unseal`     | pass   |
| `claim_vested` reverts before anything vests  | pass   |
| harvest releases the vested amounts           | pass   |
| `place_bid` escrows SOL and the indexer shows it | pass |
| `cancel_bid` refunds and clears the bid       | pass   |

Two notes from building this:

* **One transaction per leg.** A v0 message is capped at 64 unique accounts, and three full
  Jupiter routes need ~90, so `prepare` returns a *sequence*: one swap per token, one vault-ATA
  transaction, then the co-signed `create_box`. The client (and the smoke test) signs and sends
  them in order.
* **NFT mint is plain Token-2022.** The Token-2022 program this runtime exposes only accepts an
  exactly 82-byte account at `InitializeMint2` — 83/151/165 bytes all return
  `InvalidAccountData`, and `Reallocate` from 82 fails too (all reproduced with
  `@solana-program/token-2022`'s own builders, outside this program). So `create_box` mints a
  plain Token-2022 NFT and keeps the box metadata in `BoxState` (served by the API) instead of a
  MetadataPointer extension.

Live Jupiter quotes against a mainnet fork are the flaky part of the stack: a leg occasionally
fails to route (`SharedAccountsRoute` custom error). Set `SWAP_PROVIDER=mock` for a deterministic
local run — it exercises the same program path with throwaway SPL mints.

## Security notes

This is a local-only demo: the services are meant to run on your machine, against a throwaway
validator. Three things follow from that and are worth knowing before you reuse any of it:

* **No keys are in the repo.** `anchor/keys/provider.json` (the deployment wallet and program
  upgrade authority), `anchor/keys/backend-authority.json`, `tmb-keypair.json` and the test wallet
  are all generated on first run and gitignored. In compose the provider key lives on the `keys`
  volume, which only the deployer mounts: the program is upgradeable, so that key is the whole
  demo. Seeding a wallet via `PROVIDER_SEED` /
  `BACKEND_AUTHORITY_SEED` is supported but the resulting private key is `sha256(seed)`: only do it
  on a validator you would throw away. A fresh clone mints its own program ID, since the program
  keypair is not published.
* **`/api/dev/*` is a local convenience, not an API.** The connect modal's "create a local
  wallet" is really the faucet `POST /api/dev/airdrop` plus a browser-generated keypair, and
  `GET /api/dev/signer` still hands out the seeded test wallet's private key for scripting. All
  of it is off unless `DEV_TOOLS=true`, and `/api/config` reports the flag so the UI can hide the
  dev bar. The hosted demo (`docker-compose.demo.yml`) forces it off and fronts the API and the
  RPC with `deploy/gateway.ts`, which rate limits per IP and allows only the JSON-RPC methods the
  app calls — `surfnet_*` cheatcodes never reach Surfpool. Set a real `JWT_SECRET` too: with it
  unset the server signs sessions with a random per-boot secret, so tokens die on restart.
* **The program is unaudited.** `claim_vested` pays out of token vaults and `accept_bid` moves SOL
  and an NFT; the account constraints are the only guard. Read them before pointing anyone's money
  at it.

`CORS_ORIGIN` defaults to the Vite dev origin rather than `*` for the same reason the API is
loopback-bound: it can sign as the backend authority.

## Known limitations

* Surfpool's program accounts are in-memory: `docker compose down` throws the chain away.
* A sealed box's contents are hidden by the API, not by the chain — the vault is public. Hiding it
  cryptographically would need commit-reveal encryption of the vault contents.
* The local VRF is a backend oracle. `fulfill_unseal` is the seam where ORAO/Entropy CPI belongs.
* Bid acceptance is first-come: an owner accepts one bid; other bidders keep their escrow until
  they cancel. There is no auction deadline.
