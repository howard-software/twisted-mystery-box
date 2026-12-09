# Project Specification: Twisted Mystery Box (Solana + CoinGecko)

## Overview
**Twisted Mystery Box** is a gamified token streaming and NFT marketplace application on Solana. Senders fund a Mystery Box with SOL (valued in EUR/USD via CoinGecko), which atomically swaps into a randomized box of 3–4 liquid Solana tokens from a chosen CoinGecko category and mints a Mystery Box NFT backed by an on-chain PDA vault. When the owner unseals the box, on-chain verifiable randomness assigns each token inside the box an independent, non-linear vesting curve. Users can list, browse, and bid on both Sealed and Unsealed Mystery Boxes on-chain.

---

## Strict Technical Constraints
1. **Single-Command Local Environment (Docker + Surfpool):**
   - Provide a root `docker-compose.yml` so running `docker compose up --build` starts the entire stack:
     - **`surfpool`:** Local Solana validator and mainnet-forking simulation engine (`surfpool start`) that clones mainnet liquidity pools (Jupiter, Raydium, Orca) and real SPL token mints on demand so CoinGecko mainnet token addresses and Jupiter swaps execute locally without hitting real Mainnet.
     - **`anchor-deployer` (Init Container):** Compiles and deploys the Anchor program to Surfpool (`http://surfpool:8899`), runs `initialize_config`, and writes the deployed `PROGRAM_ID` into a shared volume (`/shared/program.json`).
     - **`server`:** Bun backend listening on port `3001`, connected to Surfpool RPC (`http://surfpool:8899`) and WebSocket (`ws://surfpool:8900`). On startup, it generates/loads a deterministic manual-testing wallet, funds it with SOL on Surfpool (e.g., 50 SOL via `requestAirdrop` / `surfnet_setAccount`), and logs its **Public Key** and **Base58 Private Key** (plus JSON byte array) prominently in stdout so it can be imported straight into Phantom/Backpack/Solflare for manual testing.
     - **`client`:** React frontend (Vite) listening on port `5173`, architected around modular, reusable UI and Web3 components.
2. **No `@solana/web3.js`:** Use `@solana/kit` (`@solana/signers`, `@solana/transactions`, `@solana/rpc`, `@solana/keys`, `@solana-program/token`) exclusively across the Bun backend, deploy scripts, and React frontend.
3. **On-Chain First:** Store all box state, token escrows, VRF seeds, vesting math, and marketplace bids on-chain via Anchor PDAs. The Bun backend must remain stateless (aside from short-lived in-memory anti-reroll caches and JWT verification).
4. **Anti-Gaming Co-Signed Creation:** The `create_box` instruction must require **two signers**: the `user` (payer) and the `backend_authority`. The Bun backend constructs the Jupiter swap + `create_box` transaction, partially signs it with `backend_authority` and the new `nft_mint` keypair, and returns the serialized transaction for the user to sign and broadcast.

---

## Phase 0: Infrastructure & Docker Compose (`docker-compose.yml`)

Create a monorepo structure with one-command orchestration:

```text
twisted-mystery-box/
├── docker-compose.yml
├── .env.example
├── anchor/                  # Solana Anchor Rust program + @solana/kit deploy script
├── server/                  # Bun backend (@solana/kit + CoinGecko + Jupiter)
└── client/                  # React frontend (@solana/kit + reusable component library)
```

### `docker-compose.yml` Services
1. **`surfpool`**
   - Runs Surfpool (`surfpool start --host 0.0.0.0 --port 8899 --ws-port 8900`) configured with a mainnet RPC upstream (for just-in-time account/DEX state cloning of CoinGecko Solana SPL mints and Jupiter AMM pools).
   - Includes a `healthcheck` polling `http://localhost:8899` (`getHealth`).
2. **`anchor-deployer`**
   - Builds the Anchor program (`anchor build`), deploys to `http://surfpool:8899`, executes a `@solana/kit` initialization script (`initialize_config` setting `backend_authority`), and outputs `/shared/program.json` containing the `PROGRAM_ID`.
   - Exits cleanly (`restart: "no"`) once deployed; `server` and `client` wait on `service_completed_successfully`.
3. **`server`**
   - Official `oven/bun:latest` image.
   - Reads `PROGRAM_ID` from `/shared/program.json`, connects to `RPC_URL=http://surfpool:8899`, funds the test account, logs the test account's Base58 private key to stdout, and serves API routes on `0.0.0.0:3001`.
4. **`client`**
   - Official `oven/bun:latest` image running Vite dev server on `0.0.0.0:5173`, configured with `VITE_RPC_URL=http://localhost:8899` and `VITE_API_URL=http://localhost:3001`.

---

## Phase 1: Solana Smart Contract (Anchor / Rust)

### Program Accounts (PDAs)
1. **`GlobalConfig`** (`seeds = [b"config"]`)
   - `admin: Pubkey`
   - `backend_authority: Pubkey` (authorized co-signer for `create_box`)
2. **`BoxState`** (`seeds = [b"box", nft_mint.key().as_ref()]`)
   - `owner: Pubkey` (current NFT holder; updated on `accept_bid`)
   - `nft_mint: Pubkey`
   - `category_id: String` (max 32 bytes; visible even when sealed)
   - `duration_secs: i64`
   - `start_ts: i64` (`0` while sealed; populated upon unsealing)
   - `vrf_seed: [u8; 32]` (`[0; 32]` while sealed; populated on unseal)
   - `tokens: Vec<BoxToken>` (max 4 tokens: `{ mint: Pubkey, total_amount: u64, claimed_amount: u64 }`)
3. **`BidState`** (`seeds = [b"bid", nft_mint.key().as_ref(), bidder.key().as_ref()]`)
   - `bidder: Pubkey`
   - `nft_mint: Pubkey`
   - `amount_lamports: u64` (SOL escrowed directly in the `BidState` PDA)
   - `created_slot: u64`

### Instructions
- `initialize_config(backend_authority: Pubkey)`: Sets up `GlobalConfig`.
- `create_box(category_id: String, duration_secs: i64, amounts: Vec<u64>)`:
  - Requires `user` (signer, payer) AND `backend_authority` (signer).
  - Mints 1 Mystery Box NFT (Token-2022 with `MetadataPointer`) to `user`.
  - Initializes `BoxState` PDA and transfers the specified SPL token amounts from `user`'s Associated Token Accounts (ATAs) into vault ATAs owned by `BoxState`.
- `unseal_box()`:
  - Requires `owner` (signer) holding the Box NFT (`start_ts == 0`).
  - Sets `start_ts = Clock::get()?.unix_timestamp`.
  - Requests randomness via CPI (ORAO VRF or Pyth Entropy) in non-local environments, with a local Surfpool fallback (`fulfill_unseal`) so local `docker compose up` flows unseal immediately without waiting on external off-chain VRF relayers.
- `claim_vested()`:
  - Requires `owner` (signer).
  - For each token index `i` in `BoxState.tokens`: derives a deterministic sub-seed `hash(vrf_seed, i)`, selects one of 4 curve archetypes (Logarithmic front-load, Exponential back-load, Sine-wave pulse, Random step-cliff), computes `vested_amount(now, start_ts, duration_secs, sub_seed)`, and transfers `vested_amount - claimed_amount` from the vault ATA to `owner`.
- `place_bid(amount_lamports: u64)`:
  - Initializes/updates `BidState` PDA, transferring `amount_lamports` from `bidder` into `BidState` escrow and recording `Clock::get()?.slot`.
- `accept_bid()`:
  - Requires `BoxState.owner` (signer).
  - Transfers the Box NFT from `owner` to `bidder`, updates `BoxState.owner = bidder`, transfers escrowed lamports from `BidState` to the seller, and closes `BidState`.
- `cancel_bid()`:
  - Requires `bidder` (signer). Refunds escrowed lamports and closes `BidState`.

---

## Phase 2: Bun Backend (`server/` using `@solana/kit`)

### Dependencies
- Runtime: `Bun` (`Bun.serve` or `hono`)
- Solana: `@solana/kit`, `@solana/signers`, `@solana/transactions`, `@solana/rpc`, `@solana/keys`, `@solana-program/token`
- Auth: `jose` (JWT signing/verification)

### Startup Manual-Testing Bootstrap (`src/bootstrap/testWallet.ts`)
- On server startup, load `TEST_USER_SECRET` from env (or deterministically generate a fresh Ed25519 keypair via `@solana/keys`).
- Ensure the test account has at least **50 SOL** on Surfpool by calling `rpc.requestAirdrop(...)` (and confirming) if its balance is below threshold.
- Print a clear startup banner to stdout containing:
  - Test Account Public Key (Base58)
  - Test Account Private Key (Base58 string for one-click import into Phantom/Backpack/Solflare)
  - Test Account Keypair JSON array (for Solana CLI / wallet import)
  - Current Surfpool SOL balance

### Endpoints & Services
1. **Sign-In With Solana (SIWS) Authentication**
   - `GET /api/auth/nonce`: Generates a cryptographic nonce + CAIP-122 SIWS message template.
   - `POST /api/auth/verify`: Verifies the Ed25519 signature using `@solana/keys` (`verifySignature`) against the nonce and wallet address, issuing a signed JWT.
2. **CoinGecko Integration (`src/services/coingecko.ts`)**
   - `GET /api/categories`: Fetches CoinGecko Top Crypto Categories by Market Cap (`/api/v3/coins/categories`), caches for 10 minutes, and returns category IDs, names, market caps, and 24h changes.
   - `buildRandomPlannedBox(wallet, categoryId, eurAmount)`:
     - Checks a 5-minute in-memory cache keyed by `${wallet}:${categoryId}:${eurAmount}` to prevent users from spamming requests for free rerolls. - Fetches live SOL/EUR and SOL/USD rates (`/api/v3/simple/price`). - Fetches coins in `categoryId` (`/api/v3/coins/markets?category=${categoryId}`), filters for valid Solana SPL mint addresses (`platforms.solana`), and validates pool liquidity via CoinGecko Onchain endpoints (`/api/v3/onchain/networks/solana/tokens/multi/{addresses}`).
     - Selects 3–4 liquid SPL tokens with random percentage weights summing to 100%.
3. **Co-Signed Box Preparation (`POST /api/boxes/prepare`)**
   - Protected by SIWS JWT middleware.
   - Calls `buildRandomPlannedBox` to get the target SPL mints and exact input SOL splits.
   - Fetches Jupiter Swap instructions (`/swap-instructions`) for converting the user's SOL into the target SPL tokens (executing against Surfpool's cloned mainnet pools).
   - Generates a fresh `nft_mint` keypair signer.
   - Builds a single `@solana/kit` transaction message combining:
     1. Jupiter swap instructions
     2. Anchor `create_box` instruction
   - Partially signs the transaction with `backend_authority` and `nft_mint` using `partiallySignTransaction`.
   - Returns the base64-encoded partially-signed wire transaction to the frontend.
4. **On-Chain Marketplace Indexer (`GET /api/marketplace`)**
   - Uses `@solana/kit` RPC (`getProgramAccounts`) against Surfpool to fetch all `BoxState` and `BidState` accounts for the program.
   - Enriches token mints with live CoinGecko USD prices.
   - **Privacy Rule:** If `BoxState.start_ts === 0` (Sealed), omit the individual `tokens` array from the API payload while exposing `nft_mint`, `owner`, `category_id`, `duration_secs`, `initial_value_usd`, and active `bids`. If `start_ts > 0` (Unsealed), return full token details and computed vesting curve parameters.

---

## Phase 3: React Frontend (`client/` — Modular & Reusable Architecture)

Structure `client/src/` cleanly into reusable primitives, domain components, custom hooks, and pages—avoiding monolithic page files:

```text
client/src/
├── components/
│   ├── ui/                      # Generic reusable UI primitives
│   │   ├── Button.tsx           # Variants (primary, secondary, ghost, danger), loading & disabled states
│   │   ├── Card.tsx             # Base card, CardHeader, CardBody, CardFooter
│   │   ├── Badge.tsx            # Status pills (Sealed, Unsealed, New Bid, % change)
│   │   ├── Modal.tsx            # Accessible dialog wrapper for bid confirmations & notifications
│   │   ├── Input.tsx            # Labeled numeric/text input with prefix/suffix addons (e.g., €, SOL)
│   │   └── Spinner.tsx          # Reusable loading skeleton & spinner
│   ├── wallet/                  # Reusable Solana + SIWS components
│   │   ├── WalletConnectButton.tsx
│   │   ├── SiwsAuthGate.tsx     # Handles SIWS challenge signing & JWT session persistence
│   │   └── SurfpoolDevBar.tsx   # Reusable local-dev toolbar (Airdrop SOL + Advance Clock slots)
│   ├── box/                     # Reusable Mystery Box domain components
│   │   ├── CategoryCard.tsx     # Selectable CoinGecko category tile with market cap & 24h delta
│   │   ├── MysteryBoxCard.tsx   # Marketplace grid item (renders Sealed vs. Unsealed states cleanly)
│   │   ├── SealedBoxVisual.tsx  # Animated sealed box preview with category & value metadata
│   │   ├── TokenAllocationList.tsx # Reusable list of SPL tokens inside an unsealed box PDA
│   │   └── OverlaidVestingChart.tsx # Reusable multi-line Recharts graph plotting per-token VRF curves + current time marker
│   └── marketplace/             # Reusable bidding & notification components
│       ├── BidForm.tsx          # Reusable SOL bid input + `place_bid` transaction trigger
│       ├── BidHistoryList.tsx   # Reusable list of active `BidState` offers with `Accept` / `Cancel` actions
│       └── BidNotificationBanner.tsx # Login alert component for new incoming bids
├── hooks/                       # Reusable state & @solana/kit transaction hooks
│   ├── useSiwsAuth.ts
│   ├── useSignAndSendTx.ts      # Deserializes @solana/kit wire txs, prompts Wallet Standard signature, confirms on Surfpool
│   ├── useBoxes.ts
│   └── useBidNotifications.ts
└── pages/
    ├── CreateBoxPage.tsx        # Composes CategoryCard, Input, Button, useSignAndSendTx
    ├── MarketplacePage.tsx      # Composes filter tabs + MysteryBoxCard grid
    └── BoxDetailPage.tsx        # Composes SealedBoxVisual or TokenAllocationList + OverlaidVestingChart + BidForm + BidHistoryList
```

### Key Frontend User Flows
1. **Wallet & SIWS Auth Layer (`SiwsAuthGate` + `useSiwsAuth`):**
   - Connects wallets via Wallet Standard compatible with `@solana/kit` (no `@solana/web3.js`) pointed at Surfpool (`http://localhost:8899`).
   - Prompts SIWS signature on connect and persists the JWT.
2. **Create Twisted Mystery Box (`CreateBoxPage`):**
   - Renders CoinGecko categories via `CategoryCard`, accepts EUR amount and duration via `Input`, calls `POST /api/boxes/prepare`, signs the partially-signed transaction via `useSignAndSendTx`, and navigates to the new box.
3. **Marketplace & Box Detail (`MarketplacePage` & `BoxDetailPage`):**
   - Filters `MysteryBoxCard` items by `All`, `Sealed`, `Unsealed`, and `My Boxes`.
   - When **Sealed**, displays `SealedBoxVisual`, `BidForm`, `BidHistoryList`, and an **Unseal Box** `Button` for the owner.
   - When **Unsealed**, displays `TokenAllocationList`, `OverlaidVestingChart` (plotting each token's independent VRF curve), a **Harvest Unlocked** `Button`, and `BidForm` / `BidHistoryList`.
4. **Login Bid Notification System (`BidNotificationBanner` + `useBidNotifications`):**
   - Upon SIWS login, checks all on-chain `BidState` accounts owned by the user's boxes where `created_slot > localStorage.getItem('last_seen_bid_slot_' + wallet)`.
   - Displays `BidNotificationBanner` with incoming SOL offers and a one-click **Accept Bid** `Button`, then updates `last_seen_bid_slot`.
