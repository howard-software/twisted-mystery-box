#!/usr/bin/env node
/**
 * Bootstraps the Twisted Mystery Box deployment.
 *
 * Runs after `anchor deploy`: funds the provider wallet, derives the backend
 * authority keypair, initialises `GlobalConfig` on-chain and publishes the
 * deployment facts to the shared volume consumed by `server` and `client`.
 *
 * Uses @solana/kit exclusively (no @solana/web3.js).
 */
"use strict";

const path = require("node:path");
const fs = require("node:fs");
const nodeCrypto = require("node:crypto");

const {
  AccountRole,
  address,
  appendTransactionMessageInstruction,
  createKeyPairSignerFromBytes,
  createSolanaRpc,
  createTransactionMessage,
  fetchEncodedAccount,
  getAddressEncoder,
  getBase64EncodedWireTransaction,
  getProgramDerivedAddress,
  getSignatureFromTransaction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
} = require("@solana/kit");

const ROOT = path.resolve(__dirname, "..");
const RPC_URL = process.env.RPC_URL || "http://127.0.0.1:8899";
const SHARED_DIR = process.env.SHARED_DIR || "/shared";
const KEY_DIR = process.env.KEY_DIR || path.join(ROOT, "keys");
const LAMPORTS_PER_SOL = 1_000_000_000n;
const AIRDROP_TARGET = 500n * LAMPORTS_PER_SOL;
const SYSTEM_PROGRAM = address("11111111111111111111111111111111");
const utf8 = new TextEncoder();

function discriminator(preimage) {
  return new Uint8Array(nodeCrypto.createHash("sha256").update(utf8.encode(preimage)).digest())
    .subarray(0, 8);
}

function readProgramId() {
  if (process.env.PROGRAM_ID) return process.env.PROGRAM_ID.trim();
  const libRs = fs.readFileSync(
    path.join(ROOT, "programs", "twisted-mystery-box", "src", "lib.rs"),
    "utf8",
  );
  const match = libRs.match(/declare_id!\("([1-9A-HJ-NP-Za-km-z]{32,44})"\)/);
  if (!match) throw new Error("could not read declare_id! from lib.rs");
  return match[1];
}

/** 64-byte Solana secret key (seed || public key) from a PKCS#8 ed25519 key. */
function secretKeyFromSeed(seed) {
  const privateKey = nodeCrypto.createPrivateKey({
    key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]),
    format: "der",
    type: "pkcs8",
  });
  const publicKey = nodeCrypto
    .createPublicKey(privateKey)
    .export({ format: "der", type: "spki" })
    .subarray(-32);
  const secret = new Uint8Array(64);
  secret.set(seed, 0);
  secret.set(publicKey, 32);
  return secret;
}

function loadKeypair(file, seedEnv) {
  if (fs.existsSync(file)) {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!Array.isArray(raw) || raw.length !== 64) {
      throw new Error(`${file} is not a 64-byte keypair array`);
    }
    return { secret: Uint8Array.from(raw), created: false };
  }
  const seed = seedEnv
    ? new Uint8Array(nodeCrypto.createHash("sha256").update(seedEnv).digest())
    : new Uint8Array(nodeCrypto.randomBytes(32));
  const secret = secretKeyFromSeed(seed);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(Array.from(secret)));
  return { secret, created: true };
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function confirmSignature(rpc, signature, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { value } = await rpc.getSignatureStatuses([signature], { searchTransactionHistory: true }).send();
    const status = value[0];
    if (status?.err) throw new Error(`transaction ${signature} failed: ${JSON.stringify(status.err)}`);
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") {
      return status;
    }
    await sleep(400);
  }
  throw new Error(`timed out waiting for ${signature}`);
}

async function sendAndConfirm(rpc, signedTransaction) {
  const signature = getSignatureFromTransaction(signedTransaction);
  await rpc
    .sendTransaction(getBase64EncodedWireTransaction(signedTransaction), {
      encoding: "base64",
      preflightCommitment: "confirmed",
      skipPreflight: false,
    })
    .send();
  await confirmSignature(rpc, signature);
  return signature;
}

async function ensureFunded(rpc, wallet, minimum, label) {
  let balance = (await rpc.getBalance(wallet).send()).value;
  if (balance >= minimum) return balance;
  console.log(`[init] airdropping ${AIRDROP_TARGET} lamports to ${label} ${wallet}`);
  try {
    await rpc.requestAirdrop(wallet, AIRDROP_TARGET, { commitment: "confirmed" }).send();
  } catch (error) {
    console.warn(`[init] airdrop for ${label} failed: ${error?.message || error}`);
  }
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline && balance < minimum) {
    await sleep(500);
    balance = (await rpc.getBalance(wallet).send()).value;
  }
  return balance;
}

async function main() {
  const programId = address(readProgramId());
  const rpc = createSolanaRpc(RPC_URL);
  console.log(`[init] program ${programId} @ ${RPC_URL}`);

  // No seed fallback on purpose: an unset seed generates a random keypair,
  // cached in the gitignored keys/. A published seed is a published private key.
  const provider = loadKeypair(
    path.join(KEY_DIR, "provider.json"),
    process.env.PROVIDER_SEED,
  );
  const providerSigner = await createKeyPairSignerFromBytes(provider.secret);
  const backend = loadKeypair(
    path.join(KEY_DIR, "backend-authority.json"),
    process.env.BACKEND_AUTHORITY_SEED,
  );
  const backendSigner = await createKeyPairSignerFromBytes(backend.secret);

  if (backend.created) {
    console.log(`[init] generated backend authority ${backendSigner.address}`);
  }

  const providerBalance = await ensureFunded(rpc, providerSigner.address, 10n * LAMPORTS_PER_SOL, "provider");
  console.log(`[init] provider ${providerSigner.address}: ${providerBalance} lamports`);
  if (providerBalance === 0n) {
    throw new Error("provider wallet is unfunded; is Surfpool reachable at " + RPC_URL + "?");
  }

  if (process.argv.includes("--fund-only")) {
    console.log(`[init] wallet ${providerSigner.address} funded with ${providerBalance} lamports`);
    console.log(providerSigner.address);
    return;
  }

  const [configPda] = await getProgramDerivedAddress({
    programAddress: programId,
    seeds: [utf8.encode("config")],
  });

  let initialized = false;
  const existing = await fetchEncodedAccount(rpc, configPda, { commitment: "confirmed" });
  if (existing.exists) {
    console.log(`[init] GlobalConfig already initialised at ${configPda}`);
  } else {
    const data = new Uint8Array(40);
    data.set(discriminator("global:initialize_config"), 0);
    data.set(getAddressEncoder().encode(backendSigner.address), 8);

    const { value: latestBlockhash } = await rpc.getLatestBlockhash().send();
    const message = pipe(
      createTransactionMessage({ version: 0 }),
      (tx) => setTransactionMessageFeePayerSigner(providerSigner, tx),
      (tx) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, tx),
      (tx) =>
        appendTransactionMessageInstruction(
          {
            programAddress: programId,
            accounts: [
              { address: providerSigner.address, role: AccountRole.WRITABLE_SIGNER },
              { address: configPda, role: AccountRole.WRITABLE },
              { address: SYSTEM_PROGRAM, role: AccountRole.READONLY },
            ],
            data,
          },
          tx,
        ),
    );
    const signed = await signTransactionMessageWithSigners(message);
    const signature = await sendAndConfirm(rpc, signed);
    console.log(`[init] initialize_config confirmed: ${signature}`);
    initialized = true;
  }

  fs.mkdirSync(SHARED_DIR, { recursive: true });
  const programJson = {
    programId,
    backendAuthority: backendSigner.address,
    rpcUrl: RPC_URL,
    initialized,
    deployedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(SHARED_DIR, "program.json"), JSON.stringify(programJson, null, 2));
  fs.writeFileSync(
    path.join(SHARED_DIR, "backend-authority.json"),
    JSON.stringify(Array.from(backend.secret)),
  );

  console.log("[init] wrote program.json and backend-authority.json");
  console.log(JSON.stringify(programJson, null, 2));
}

main().catch((error) => {
  console.error("[init] failed:", error);
  process.exit(1);
});
