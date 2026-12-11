# Potential issues

Found while reviewing the create-box flow on 2026-12-11. Nothing here has been fixed yet.

Severity: **high** means users can lose money or see wrong results; **medium** means the system misbehaves but recovers; **low** is cleanup.

---

## 1. Box creation

### 1.1 A box can show "failed" in the UI even though it minted (high)

**What was observed:** a box creation reported an error, but the box still appears in the marketplace.

**What the chain says:** every box in the marketplace was created completely. `create_box` runs as one instruction that mints the NFT, moves the tokens into escrow and writes `BoxState`, so if any part fails, all of it is rolled back. A box that appears in the marketplace therefore always has its NFT. Checked on local Surfpool:

| Box | NFT supply | Owner holds NFT |
|---|---|---|
| Test2 | 1 | yes |
| Playwright test box | 1 | yes |

That means the error message was wrong: the transaction succeeded, but the page said it had failed.

**Likely causes:**

- `sendSignedWire` in [client/src/lib/solana.ts](client/src/lib/solana.ts) throws when the `sendTransaction` RPC call returns an error. It never checks whether the signature landed anyway. Surfpool does return intermittent `-32603 Internal error` responses (see 3.1), and a transaction can land even when the call that sent it errors.
- `confirmSignature` gives up after 90 s and throws "was not confirmed in time". This happens even if the transaction confirms later.
- Either way, `sign()` in [client/src/pages/CreateBoxPage.tsx](client/src/pages/CreateBoxPage.tsx) marks the step failed and shows an error. The user isn't told that the box might exist.

**Why it's worse than a wrong message:** if the user presses "Sign & mint" again, the retry fails with "no plan for this box" (see 1.2). The user ends up thinking nothing was created, when the box is in their wallet.

**Direction:** after any send or confirm error, look up the signature status (or check that `BoxState` exists for that NFT mint) before reporting failure.

### 1.2 `finalize` throws away the plan and saves the name before the transaction lands (high)

In [server/src/index.ts](server/src/index.ts), `POST /api/boxes/finalize` calls `setBoxName(...)` and `dropPlan(...)` as soon as it returns the transaction. It doesn't wait for the transaction to land.

- If `create_box` then fails or is never signed, the user can't retry. Every later attempt returns "no plan for this box — request a plan first".
- The name is written to `data/box-names.json` for an NFT mint that may never exist. These orphan entries pile up.

**Direction:** keep the plan until the chain shows the box exists. Write the name only after the box is confirmed, or let the marketplace ignore names that have no matching `BoxState`.

### 1.3 Creating a box takes several transactions and isn't atomic (high when using Jupiter)

The wallet signs 3–5 transactions in sequence: one per token (demo mint or Jupiter swap), and then `create_box`. If a setup transaction succeeds and `create_box` fails:

- **Mock provider:** the demo tokens and the rent for their accounts stay in the wallet. It costs little, but it's clutter.
- **Jupiter provider:** real SOL has already been swapped into real tokens, and they sit in the user's wallet outside any box. Nothing in the UI tells them, and there's no way to resume or recover.

**Direction:** track which setup transactions have landed so the user can resume from `create_box`, or at least tell them which tokens are now sitting in their wallet.

### 1.4 The "NFT" is a bare Token-2022 mint with no metadata (medium)

See the comment in [lib.rs](anchor/programs/twisted-mystery-box/src/lib.rs) around `create_box` step 1. The mint has 0 decimals and a supply of 1, but it carries no name, image or metadata pointer. The display data lives in `BoxState` and the API.

A wallet or block explorer will show it as an unnamed token, not as an NFT. That may be why it looked like "it didn't make an NFT". The program comment says Surfpool's Token-2022 rejects mints that carry extensions, so this needs re-testing on devnet before it can be changed.

### 1.5 The legacy `POST /api/boxes/prepare` is still live (low)

The client uses `plan` and then `finalize`. `prepare` is an older second path that also gets the backend to co-sign `create_box`. It skips the name step and the plan record. If it's no longer used, removing it leaves one path to secure instead of two.

---

## 2. Rolling without signing

**Is this intended?** Partly. Rolling is free and signing is optional by design. The server tries to limit this with a re-roll counter: `BOX_REROLL_LIMIT` = 2 re-rolls inside a `BOX_CACHE_MS` = 5 minute window. That limit is easy to get around, though.

### 2.1 Re-roll limit bypasses (medium)

From `buildRandomPlannedBox` and `boxKey` in [server/src/services/plannedBox.ts](server/src/services/plannedBox.ts):

- The counter is keyed on `wallet:category:eurAmount:strategy`. Changing €5 to €5.01, or switching strategy, starts a fresh counter.
- The counter resets when the 5-minute window ends.
- The counter lives only in server memory, so a server restart resets everyone's count.
- A new wallet gets a new counter, and on localnet wallets are free.

### 2.2 Old rolls can still be signed: cherry-picking (medium)

Each roll creates a separate plan, keyed by its own NFT mint, that stays valid for 10 minutes ([server/src/services/plans.ts](server/src/services/plans.ts)). The UI only keeps the latest roll, but someone calling the API directly can roll three times and `finalize` whichever roll they like best. When a new plan is made for the same wallet and category, the earlier plans aren't invalidated.

### 2.3 The vesting seed is revealed before signing (medium)

`buildBoxPlan` returns `seed` to the client, and the seed determines every token's unlock curve. A user can roll until they get favourable curves, not just favourable tokens. If the curves are meant to be a surprise, the client doesn't need the seed before minting.

### 2.4 Unused helpers that would disagree on keys (low)

`getPlannedBox` and `rememberPlannedBox` call `boxKey` without a strategy, so they always use the `random` key. Nothing calls them today. If anything did, it would miss boxes rolled with any other strategy.

---

## 3. Marketplace and indexer

### 3.1 Surfpool intermittently fails `getProgramAccounts` (medium)

The server logs show repeated `SolanaError: JSON-RPC error: Internal JSON-RPC error (-32603)` coming from `fetchAccounts`, called by `listBoxes` in [server/src/services/marketplace.ts](server/src/services/marketplace.ts). When this happens `/api/marketplace` fails and the page shows an error. There's no retry and no last-good cache.

### 3.2 Every marketplace request re-reads the whole chain (low)

`listBoxes` runs `getProgramAccounts` twice, then fetches metadata and prices for each box, then fetches mint decimals one token at a time. The cost grows with the number of boxes, and every page load and refresh pays it. The decimals cache helps a little; nothing caches the list itself.

### 3.3 Box names live off-chain in a JSON file (low)

`data/box-names.json` only survives if that path is on a persistent volume in every compose file used for deployment. If it isn't, names disappear on redeploy and boxes fall back to their category label.

---

## 4. Build and deploy (found earlier this session)

### 4.1 The program ID isn't pinned (addressed)

`anchor/keys/tmb-keypair.json` doesn't exist in a fresh clone, so the old build stage generated a keypair and rewrote `declare_id!` inside the image — every rebuild produced a new program address (the last one moved from `Cnxu1…` to `FEvnZQenT9EPGFjfVuQRfYcXLoEc8t2KC6HqGj15wi9a`, and the live Coolify deployment reports `55i8zs…`, neither of which matches the repo's `9vSvZpgxyPmox8WnyKYSD9GneWqt7HtgEx28hAtdPLjU`). Boxes created under a previous ID disappear from the marketplace, because the indexer only queries the current one.

Now the address is pinned by the committed artifact: `anchor/artifacts/manifest.json` records the program ID it was built for, the `prebuilt` stage refuses a checkout whose `declare_id!` disagrees, and the deployer refuses a keypair for a different address. The first deploy with a prebuilt artifact therefore moves the address once, to `9vSv…` (the ID the repo declares), and it stays there as long as the artifact and keypair do.

### 4.2 The Anchor image accepts an empty build (medium)

A disk-full crash left a 0-byte `.so` and IDL inside the image. The deployer then failed later with "EOF while parsing". A size check in [anchor/Dockerfile](anchor/Dockerfile) would fail the build at the point the problem happens.

### 4.3 Sentiment strategy depends on live CoinGecko (low)

When CoinGecko is unreachable (the logs show it falling back), the sentiment strategy throws by design. Categories with no SPL tokens, such as `tokenized-private-credit`, fail the same way. The UI could hide or disable these options instead of failing after the user presses Roll.

### 4.4 A static build can ship a localhost RPC endpoint (fixed, was high)

A Coolify deploy built `client` with `VITE_RPC_URL` empty, so the bundle fell back to `http://localhost:8899`. Every browser then asked its own machine for the chain: Chrome raised a local-network permission prompt, the app created and server-side funded a wallet, and the wallet page still read `0 SOL` because `loadWalletSnapshot` mapped a failed balance read to `0n`. Three things changed: `client/src/lib/solana.ts` only uses the loopback default when the page itself is loopback and otherwise falls back to this origin's `/rpc`; `readBalance` throws instead of returning zero so the page names the endpoint it could not reach; and `createLocalWallet` re-reads the balance after the airdrop, so "funded" is never claimed without the chain confirming it.

### 4.5 The hosted clock cannot reset its own cycle (low)

On a PaaS the API advances the chain (`DEMO_CLOCK_ENABLED`) but cannot wipe it: a reset needs the one-shot `anchor-deployer` to run again, which needs a docker socket the server does not have. The loop therefore stops at `DEMO_CLOCK_TICKS` and the chain stays at that drift until the stack is redeployed. A scheduled redeploy (Coolify's own scheduler, or an external cron hitting its deploy webhook) would close the loop.
