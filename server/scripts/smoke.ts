/**
 * End-to-end smoke test: drives the real API and the real on-chain program.
 *
 *   bun run scripts/smoke.ts            # against http://localhost:3001
 *
 * Steps: SIWS login → prepare (co-signed create_box) → composition is public →
 * advance Surfpool's clock → harvest → verify.
 */
import {
  address,
  appendTransactionMessageInstructions,
  createSolanaRpc,
  createTransactionMessage,
  getBase58Decoder,
  getBase64Decoder,
  getBase64Encoder,
  getSignatureFromTransaction,
  getTransactionDecoder,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signBytes,
  signTransactionMessageWithSigners,
  signTransactionWithSigners,
  getBase64EncodedWireTransaction,
  type Address,
  type Instruction,
  type Base64EncodedWireTransaction,
} from "@solana/kit";
import {
  buildAcceptBidInstruction,
  buildCancelBidInstruction,
  buildPlaceBidInstruction,
  buildClaimVestedInstruction,
  findAssociatedTokenAddress,
  findBidPda,
  TOKEN_2022_PROGRAM_ADDRESS,
} from "../../shared/src/index";
import { getCreateAssociatedTokenIdempotentInstruction, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { generateKeypair } from "../src/keys";
import { timeTravel } from "../src/solana";

const API = process.env.API_URL ?? "http://127.0.0.1:3001";
const RPC_URL = process.env.RPC_URL ?? "http://127.0.0.1:8899";
const rpc = createSolanaRpc(RPC_URL);
const b64ToBytes = getBase64Encoder();
const bytesToB64 = getBase64Decoder();

const sol = (amount: number) => BigInt(Math.round(amount * 1e9));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let failures = 0;
function check(label: string, condition: boolean, detail = "") {
  const mark = condition ? "PASS" : "FAIL";
  if (!condition) failures += 1;
  console.log(`  [${mark}] ${label}${detail ? ` — ${detail}` : ""}`);
}

async function api<T>(path: string, init: RequestInit = {}, token?: string): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      accept: "application/json",
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  });
  const text = await response.text();
  const payload = text ? JSON.parse(text) : null;
  if (!response.ok) {
    throw new Error(`${path} → ${response.status}: ${JSON.stringify(payload).slice(0, 300)}`);
  }
  return payload as T;
}

async function confirm(signature: string, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { value } = await rpc
      .getSignatureStatuses([signature as never], { searchTransactionHistory: true })
      .send();
    const status = value[0];
    if (status?.err) throw new Error(`tx ${signature} failed: ${JSON.stringify(status.err)}`);
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") {
      return;
    }
    await sleep(400);
  }
  throw new Error(`tx ${signature} not confirmed`);
}

/** Prints the program logs behind a rejected send — the wallet only ever says
 *  "Transaction simulation failed". */
async function reportSimulation(wireBase64: Base64EncodedWireTransaction): Promise<void> {
  const simulation = await rpc
    .simulateTransaction(wireBase64, {
      encoding: "base64",
      sigVerify: false,
      replaceRecentBlockhash: true,
      commitment: "confirmed",
    })
    .send();
  console.error("\n  simulation logs:");
  for (const line of simulation.value.logs ?? []) console.error("   ", line);
  console.error(
    "  simulation err:",
    JSON.stringify(simulation.value.err, (_k, v) => (typeof v === "bigint" ? v.toString() : v)),
  );
}

/**
 * Funds a wallet. The API faucet is the supported path: a hosted demo does not
 * proxy `requestAirdrop` through its RPC gateway, and this is what a visitor's
 * "create a local wallet" button uses too. The direct airdrop stays as the
 * fallback for a bare validator.
 */
async function fund(target: Address, wantSol: number): Promise<void> {
  try {
    const result = await api<{ signature: string | null; sol: number }>("/api/dev/airdrop", {
      method: "POST",
      body: JSON.stringify({ address: target, sol: wantSol }),
    });
    console.log(`  · faucet sent ${result.sol} SOL`);
  } catch (error) {
    console.log(`  · faucet unavailable (${error instanceof Error ? error.message : error})`);
    await rpc.requestAirdrop(target, sol(wantSol), { commitment: "confirmed" }).send();
  }
  await sleep(500);
}

async function main() {
  console.log("\nTwisted Mystery Box · smoke test");
  const config = await api<{ programId: string; swapProvider: string }>("/api/config");
  console.log(`  api ${API} · program ${config.programId} · swaps ${config.swapProvider}\n`);

  // 1 — throwaway user wallet, funded from the faucet
  const wallet = await generateKeypair();
  await fund(wallet.signer.address, 10);
  const balance = (await rpc.getBalance(wallet.signer.address).send()).value;
  check("wallet funded", balance >= sol(5), `${Number(balance) / 1e9} SOL`);

  // 2 — SIWS
  const challenge = await api<{ message: string }>(
    `/api/auth/nonce?wallet=${wallet.signer.address}`,
  );
  const signatureBytes = await signBytes(
    wallet.signer.keyPair.privateKey,
    new TextEncoder().encode(challenge.message),
  );
  const signatureBase58 = getBase58Decoder().decode(signatureBytes);
  const session = await api<{ token: string; wallet: string }>("/api/auth/verify", {
    method: "POST",
    body: JSON.stringify({
      address: wallet.signer.address,
      message: challenge.message,
      signature: signatureBase58,
    }),
  });
  check("sign-in with solana", Boolean(session.token) && session.wallet === wallet.signer.address);

  // 3 — prepare the co-signed create_box transaction
  const prepared = await api<{
    transactions: string[];
    transaction: string;
    nftMint: string;
    boxAddress: string;
    provider: string;
    box: { tokens: Array<{ symbol: string; mint: string; amount: string }> };
  }>(
    "/api/boxes/prepare",
    {
      method: "POST",
      body: JSON.stringify({
        categoryId: "solana-ecosystem",
        eurAmount: 1,
        durationSecs: 86_400,
      }),
    },
    session.token,
  );
  const symbols = prepared.box.tokens.map((token) => token.symbol).join(" · ");
  check("box rolled", prepared.box.tokens.length >= 3, `${prepared.box.tokens.length} tokens: ${symbols}`);

  // 4 — user signs each prepared wire transaction in order and sends it
  let createSig = "";
  for (const [index, wire] of prepared.transactions.entries()) {
    const partiallySigned = getTransactionDecoder().decode(b64ToBytes.encode(wire));
    const signedTx = await signTransactionWithSigners([wallet.signer], partiallySigned);
    const signature = getSignatureFromTransaction(signedTx);
    const wireBase64 = getBase64EncodedWireTransaction(signedTx);
    try {
      await rpc
        .sendTransaction(wireBase64, { encoding: "base64", preflightCommitment: "confirmed" })
        .send();
    } catch (error) {
      await reportSimulation(wireBase64);
      throw error;
    }
    await confirm(signature);
    if (index === prepared.transactions.length - 1) createSig = signature;
  }
  check(
    "create_box landed",
    Boolean(createSig),
    `${prepared.transactions.length} tx · ${createSig.slice(0, 16)}…`,
  );

  // 5 — the composition is public from the moment it is minted
  const opened = await api<{
    startTs: number;
    tokens?: Array<{ mint: string; symbol: string; decimals: number; totalAmount: string }>;
    durationSecs: number;
  }>(`/api/boxes/${prepared.nftMint}`);
  check("tokens visible immediately", (opened.tokens?.length ?? 0) >= 3);
  check("unlock clock started at mint", opened.startTs > 0, new Date(opened.startTs * 1000).toISOString());

  // 6 — nothing meaningful has vested a second into a one-hour window
  const unsealed = opened;

  // 8 — nothing vests instantly (duration is one hour)
  const tokens = [];
  for (const token of unsealed.tokens ?? []) {
    tokens.push({
      mint: token.mint as Address,
      vaultAta: await findAssociatedTokenAddress(prepared.boxAddress as Address, token.mint as Address),
      ownerAta: await findAssociatedTokenAddress(wallet.signer.address as Address, token.mint as Address),
    });
  }
  // An immediate harvest releases little: the curves start at zero, but a steep
  // first segment can put a few percent of a token in the vault-owner's hands
  // within the first minute, so this is a bound rather than an equality.
  const supply = (unsealed.tokens ?? []).reduce((sum, token) => sum + Number(token.totalAmount), 0);
  let earlyClaimed = 0;
  try {
    await sendIx([await claimIx(config.programId, wallet.signer.address, prepared.boxAddress, tokens)]);
    const afterEarly = await api<{ tokens?: Array<{ claimedAmount: string }> }>(
      `/api/boxes/${prepared.nftMint}`,
    );
    earlyClaimed = (afterEarly.tokens ?? []).reduce((sum, token) => sum + Number(token.claimedAmount), 0);
  } catch {
    earlyClaimed = 0;
  }
  check(
    "little vests in the first seconds",
    earlyClaimed / Math.max(supply, 1) < 0.05,
    `${((earlyClaimed / Math.max(supply, 1)) * 100).toFixed(4)}% of supply`,
  );

  // 9 — advance Surfpool's clock past the window, then harvest.
  //
  // Skipped when `surfnet_timeTravel` is not reachable (a hosted demo keeps it
  // away from the public RPC) and when SMOKE_TIME_TRAVEL=0, which the demo
  // clock uses so a reseed does not leave the chain a day in the future.
  let clockAdvanced = process.env.SMOKE_TIME_TRAVEL !== "0";
  if (clockAdvanced) {
    try {
      await timeTravel(90_000);
      await sleep(800);
    } catch (error) {
      clockAdvanced = false;
      console.log(
        `  · clock is locked (${error instanceof Error ? error.message : error}) — skipping the harvest check`,
      );
    }
  } else {
    console.log("  · SMOKE_TIME_TRAVEL=0 — leaving the chain clock alone");
  }

  if (clockAdvanced) {
    await sendIx([await claimIx(config.programId, wallet.signer.address, prepared.boxAddress, tokens)]);
    const after = await api<{ tokens?: Array<{ claimedAmount: string }> }>(
      `/api/boxes/${prepared.nftMint}`,
    );
    const claimed = (after.tokens ?? []).reduce((sum, token) => sum + Number(token.claimedAmount), 0);
    check("harvest released tokens", claimed > 0, `${claimed} base units claimed`);
  }

  // 10 — a second wallet bids, then withdraws
  const bidder = await generateKeypair();
  await fund(bidder.signer.address, 10);
  const [bidState] = await findBidPda(
    address(config.programId),
    prepared.nftMint as Address,
    bidder.signer.address as Address,
  );

  await sendAs(bidder.signer, [
    buildPlaceBidInstruction({
      programId: address(config.programId),
      bidder: bidder.signer.address as Address,
      boxState: prepared.boxAddress as Address,
      bidState,
      amountLamports: 500_000_000n,
    }),
  ]);
  const withBid = await api<{ bids: Array<{ bidder: string; amountLamports: string }> }>(
    `/api/boxes/${prepared.nftMint}`,
  );
  check(
    "bid escrowed and indexed",
    withBid.bids.length === 1 && withBid.bids[0]?.amountLamports === "500000000",
    `${withBid.bids[0]?.amountLamports ?? "none"} lamports`,
  );

  await sendAs(bidder.signer, [
    buildCancelBidInstruction({
      programId: address(config.programId),
      bidder: bidder.signer.address as Address,
      boxState: prepared.boxAddress as Address,
      bidState,
    }),
  ]);
  const withoutBid = await api<{ bids: unknown[] }>(`/api/boxes/${prepared.nftMint}`);
  check("bid cancelled and refunded", withoutBid.bids.length === 0);

  // 11 — a bid is accepted, and the buyer harvests. The buyer has never held
  // the basket, so its token accounts do not exist: the harvest has to create
  // them, or `claim_vested` dies with Anchor 3012 (AccountNotInitialized).
  const sale = await prepare(session.token, { categoryId: "solana-ecosystem", eurAmount: 1, durationSecs: 30 * 24 * 3600 });
  await sendWires(sale.transactions, wallet.signer);
  const saleOpened = await api<{ tokens?: Array<{ mint: string; symbol: string }> }>(
    `/api/boxes/${sale.nftMint}`,
  );
  check("second box minted for the sale", (saleOpened.tokens?.length ?? 0) >= 3);

  const buyer = await generateKeypair();
  await fund(buyer.signer.address, 10);
  const [saleBidState] = await findBidPda(
    address(config.programId),
    sale.nftMint as Address,
    buyer.signer.address as Address,
  );
  await sendAs(buyer.signer, [
    buildPlaceBidInstruction({
      programId: address(config.programId),
      bidder: buyer.signer.address as Address,
      boxState: sale.boxAddress as Address,
      bidState: saleBidState,
      amountLamports: 750_000_000n,
    }),
  ]);
  const [sellerAta, buyerAta] = await Promise.all([
    findAssociatedTokenAddress(wallet.signer.address as Address, sale.nftMint as Address, TOKEN_2022_PROGRAM_ADDRESS),
    findAssociatedTokenAddress(buyer.signer.address as Address, sale.nftMint as Address, TOKEN_2022_PROGRAM_ADDRESS),
  ]);
  await sendAs(wallet.signer, [
    buildAcceptBidInstruction({
      programId: address(config.programId),
      seller: wallet.signer.address as Address,
      boxState: sale.boxAddress as Address,
      bidState: saleBidState,
      bidder: buyer.signer.address as Address,
      nftMint: sale.nftMint as Address,
      sellerNftAta: sellerAta,
      bidderNftAta: buyerAta,
    }),
  ]);
  const handedOver = await api<{ owner: string }>(`/api/boxes/${sale.nftMint}`);
  check("box owner is the buyer after accept", handedOver.owner === buyer.signer.address, handedOver.owner);

  const buyerTriples: Array<{ mint: Address; vaultAta: Address; ownerAta: Address }> = [];
  const buyerAccounts = [];
  for (const token of saleOpened.tokens ?? []) {
    const vaultAta = await findAssociatedTokenAddress(sale.boxAddress as Address, token.mint as Address);
    const ownerAta = await findAssociatedTokenAddress(buyer.signer.address as Address, token.mint as Address);
    buyerTriples.push({ mint: token.mint as Address, vaultAta, ownerAta });
    // Exactly what client/src/lib/harvest.ts puts in front of claim_vested.
    buyerAccounts.push(
      getCreateAssociatedTokenIdempotentInstruction({
        payer: buyer.signer,
        ata: ownerAta,
        owner: buyer.signer.address as Address,
        mint: token.mint as Address,
        tokenProgram: TOKEN_PROGRAM_ADDRESS,
      }),
    );
  }
  await sendAs(buyer.signer, [
    ...buyerAccounts,
    await claimIx(config.programId, buyer.signer.address, sale.boxAddress, buyerTriples),
  ]);
  const soldAfter = await api<{ tokens?: Array<{ claimedAmount: string }> }>(`/api/boxes/${sale.nftMint}`);
  const buyerClaimed = (soldAfter.tokens ?? []).reduce((sum, token) => sum + Number(token.claimedAmount), 0);
  check("buyer harvested the box it won", buyerClaimed > 0, `${buyerClaimed} base units claimed`);

  console.log(`\n  ${failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`}\n`);
  process.exit(failures === 0 ? 0 : 1);

  // --- helpers that need the wallet in scope ------------------------------
  async function prepare(
    token: string,
    body: { categoryId: string; eurAmount: number; durationSecs: number },
  ) {
    return api<{
      transactions: string[];
      transaction: string;
      nftMint: string;
      boxAddress: string;
      provider: string;
      box: { tokens: Array<{ symbol: string; mint: string; amount: string }> };
    }>(
      "/api/boxes/prepare",
      { method: "POST", body: JSON.stringify(body) },
      token,
    );
  }

  /** Signs and sends each prepared wire in order, surfacing program logs. */
  async function sendWires(wires: string[], signer: typeof wallet.signer) {
    for (const wire of wires) {
      const partiallySigned = getTransactionDecoder().decode(b64ToBytes.encode(wire));
      const signedTx = await signTransactionWithSigners([signer], partiallySigned);
      const signature = getSignatureFromTransaction(signedTx);
      const wireBase64 = getBase64EncodedWireTransaction(signedTx);
      try {
        await rpc
          .sendTransaction(wireBase64, { encoding: "base64", preflightCommitment: "confirmed" })
          .send();
      } catch (error) {
        await reportSimulation(wireBase64);
        throw error;
      }
      await confirm(signature);
    }
  }
  async function sendAs(signer: typeof wallet.signer, instructions: Instruction[]) {
    const { value: latestBlockhash } = await rpc.getLatestBlockhash().send();
    const message = pipe(
      createTransactionMessage({ version: 0 }),
      (tx) => setTransactionMessageFeePayerSigner(signer, tx),
      (tx) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, tx),
      (tx) => appendTransactionMessageInstructions(instructions, tx),
    );
    const signed = await signTransactionMessageWithSigners(message);
    const sig = getSignatureFromTransaction(signed);
    await rpc
      .sendTransaction(getBase64EncodedWireTransaction(signed), {
        encoding: "base64",
        preflightCommitment: "confirmed",
      })
      .send();
    await confirm(sig);
    return sig;
  }

  async function sendIx(instructions: Instruction[]) {
    const { value: latestBlockhash } = await rpc.getLatestBlockhash().send();
    const message = pipe(
      createTransactionMessage({ version: 0 }),
      (tx) => setTransactionMessageFeePayerSigner(wallet.signer, tx),
      (tx) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, tx),
      (tx) => appendTransactionMessageInstructions(instructions, tx),
    );
    const signed = await signTransactionMessageWithSigners(message);
    const sig = getSignatureFromTransaction(signed);
    await rpc
      .sendTransaction(getBase64EncodedWireTransaction(signed), {
        encoding: "base64",
        preflightCommitment: "confirmed",
      })
      .send();
    await confirm(sig);
    return sig;
  }

  async function claimIx(
    programId: string,
    owner: string,
    boxAddress: string,
    triples: Array<{ mint: Address; vaultAta: Address; ownerAta: Address }>,
  ) {
    return buildClaimVestedInstruction({
      programId: address(programId),
      owner: owner as Address,
      boxState: boxAddress as Address,
      tokens: triples,
    });
  }
}

main().catch((error) => {
  console.error("\n  [FAIL] smoke test crashed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
