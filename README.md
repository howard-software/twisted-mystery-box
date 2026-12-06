# Twisted Mystery Box

Gamified token streaming and NFT marketplace on Solana. Fund a Mystery Box with SOL, get a
randomly weighted basket of 3–4 liquid SPL tokens from a CoinGecko category, and receive a
Token-2022 NFT whose vault vests on four non-linear curves the moment you unseal it.

Everything runs locally: `docker compose up --build` starts a mainnet-forking Surfpool validator,
deploys the Anchor program, boots the Bun API and the Vite client. No real funds, no devnet, no
external oracle required.

---

## Quick start

```bash
docker compose up --build
```

| Service             | URL                                   | Notes                                      |
| ------------------- | ------------------------------------- | ------------------------------------------ |
| Client              | http://localhost:5173                 | React + Vite                               |
| API                 | http://localhost:3001                 | Bun + Hono                                 |
| Solana RPC          | http://localhost:8899 (WS 8900)       | Surfpool, mainnet fork                     |
| Program             | `9vSvZpgxyPmox8WnyKYSD9GneWqt7HtgEx28hAtdPLjU` | the reference deployment; `declare_id!` |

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

Import the base58 key into Phantom / Backpack / Solflare, point the wallet's RPC at
`http://localhost:8899`, and the whole app works end to end from the browser.

To rerun from scratch (fresh chain state):

```bash
docker compose down -v && docker compose up --build
```

---

## The flows

**Creating a box** — the create page lists every CoinGecko category (with search); clicking one
opens a modal showing its market cap, 24h change/volume, how many tradable Solana tokens it holds
and which of them a box could contain. The funding form lives in that same modal. The backend rolls 3–4 mints from
that category, filters them to real SPL tokens on Solana, splits the SOL across them randomly and
quotes each leg through Jupiter. It then returns **one transaction** containing the swaps, the
vault token accounts and `create_box`, already signed by the `backend_authority` and the fresh NFT
mint. Your wallet adds the only missing signature.

**Unsealing** — the owner signs `unseal_box`, which stamps `start_ts` and a provisional seed. The
backend immediately calls `fulfill_unseal` as the local oracle (the shape a real deployment would
fill with ORAO/Entropy), and each token's curve becomes deterministic from
`sha256(vrf_seed ‖ index)`.

**Harvesting** — `claim_vested` walks every token, recomputes its curve on-chain, and transfers
whatever vested since the last claim. Curves are monotonic, so the amounts only ever grow; a
fully elapsed box is fully claimable.

**Marketplace** — every box can be bid on. Bids are SOL escrowed inside a per-bidder PDA; the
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
├── services/basket.ts       weighted random basket (5 min anti-reroll cache)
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
holds only short-lived caches (baskets, SIWS nonces, prices) and the JWT secret.

**Two signers for `create_box`.** The user pays and receives; the backend authority co-signs so a
box can only exist with a basket the backend actually priced. The backend never holds user funds.

**Sealed privacy is enforced in the API.** A sealed box's vault is public on-chain, but
`GET /api/marketplace` omits the `tokens` array entirely until `start_ts > 0`, exposing only the
minted value, category, duration and bids.

**Curves are computed twice on purpose.** `curves.rs` is authoritative; `shared/src/vesting.ts`
mirrors it so the chart can be drawn before any tokens move. The two implementations are kept in
lockstep and the Rust side is unit tested for monotonicity and completeness.

**One transaction, not three.** Jupiter's `setupInstructions` create the destination ATAs, then the
same transaction creates the vault ATAs and calls `create_box`. Address lookup tables keep the
combined message under the 1232-byte limit; if a route is too heavy the API returns an actionable
size error instead of a malformed transaction.

---

## Vesting curves

Each token derives `sub_seed = sha256(vrf_seed ‖ u32_le(index))`, which selects one of four
archetypes and its parameters:

| # | Curve                   | Formula                                        |
| - | ----------------------- | ---------------------------------------------- |
| 0 | Logarithmic front-load  | `ln(1 + kx) / ln(1 + k)`                       |
| 1 | Exponential back-load   | `(e^{kx} − 1) / (e^k − 1)`                     |
| 2 | Sine-wave pulse         | `x − sin(2πnx)/(2πn)` (monotonic, wavy rate)   |
| 3 | Random step-cliff       | five seeded cliffs, weighted, 3 % ramps        |

All four are non-decreasing on `[0,1]` and reach exactly 1 at the end of the window.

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
| GET    | `/api/categories/:id/tokens`    | –    | tradable Solana tokens in a category        |
| GET    | `/api/prices/sol`               | –    | SOL/EUR + SOL/USD                           |
| GET    | `/api/tokens?mints=`            | –    | symbols, logos, USD prices                  |
| POST   | `/api/boxes/prepare`            | JWT  | co-signed swap + `create_box` transaction   |
| POST   | `/api/boxes/:nftMint/fulfill`   | JWT  | local VRF fulfilment                        |
| GET    | `/api/marketplace`              | –    | every box, sealed ones redacted             |
| GET    | `/api/boxes/:nftMint`           | –    | one box with vesting details                |
| POST   | `/api/dev/airdrop`              | –    | dev: airdrop SOL                            |
| POST   | `/api/dev/time-travel`          | –    | dev: advance Surfpool's clock               |

Dev routes call Surfpool cheatcodes through the server so the browser never needs direct RPC
access. Use **+1d** in the UI's dev bar to watch curves release.

---

## External dependencies and fallbacks

* **CoinGecko** — categories, prices and contract addresses. On 429/timeout the server serves a
  static Solana dataset (`source: "fallback"` in the payload) so the app still runs.
* **Jupiter** — quotes and swap instructions. With `SWAP_PROVIDER=auto` (default) an unreachable
  Jupiter degrades to **demo mode**: the backend mints throwaway SPL tokens in the same
  transaction, so creating, unsealing, harvesting and bidding all remain testable offline. Set
  `SWAP_PROVIDER=jupiter` to fail loudly instead, or `mock` to force demo mode.

---

## Extensions beyond the written spec

Three fields/instructions were added because the spec's own requirements needed them:

1. `BoxState.value_usd_cents` — so `initial_value_usd` can be served for **sealed** boxes without
   leaking composition. `create_box` therefore also takes the value.
2. `BoxState.vrf_fulfilled` — `unseal_box` writes a provisional seed; `claim_vested` refuses to
   pay out until `fulfill_unseal` has settled the real one, otherwise re-seeding could re-roll a
   curve after a claim.
3. `fulfill_unseal(randomness)` — the local/fallback oracle callback the spec asks for.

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
| CoinGecko category → weighted 3–4 token basket | pass |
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
  are all generated on first run and gitignored. Seeding a wallet via `PROVIDER_SEED` /
  `BACKEND_AUTHORITY_SEED` is supported but the resulting private key is `sha256(seed)`: only do it
  on a validator you would throw away. A fresh clone mints its own program ID, since the program
  keypair is not published.
* **`/api/dev/*` is a local convenience, not an API.** `GET /api/dev/signer` hands the caller the
  test wallet's private key. It is off unless `DEV_TOOLS=true` (the compose file opts in explicitly,
  and publishes the API on loopback only). Set `DEV_TOOLS=false` and a real `JWT_SECRET` on anything
  reachable from another machine — with `JWT_SECRET` unset the server signs sessions with a random
  per-boot secret, so tokens die on restart.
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
