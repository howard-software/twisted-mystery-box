/**
 * Deterministic manual-testing wallet.
 *
 * The whole point of this module is the startup banner: it prints a wallet you
 * can import straight into Phantom / Backpack / Solflare and use against the
 * local Surfpool RPC.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { sha256 } from "@noble/hashes/sha2.js";
import { getBase58Decoder, type KeyPairSigner } from "@solana/kit";
import { config } from "../config";
import { secretKeyFromSeed, signerFromSecret } from "../keys";
import { airdropSol, getSolBalance } from "../solana";

const LAMPORTS_PER_SOL = 1_000_000_000n;

export interface TestWallet {
  signer: KeyPairSigner;
  secretKey: Uint8Array;
  source: "env-seed" | "persisted" | "generated";
}

export async function loadTestWallet(): Promise<TestWallet> {
  const storePath = path.join(config.stateDir, "test-user.json");

  if (config.testUserSecret) {
    const seed = sha256(new TextEncoder().encode(config.testUserSecret)).subarray(0, 32);
    const secretKey = await secretKeyFromSeed(seed);
    return { signer: await signerFromSecret(secretKey), secretKey, source: "env-seed" };
  }

  if (existsSync(storePath)) {
    const raw = JSON.parse(await readFile(storePath, "utf8")) as number[];
    const secretKey = Uint8Array.from(raw);
    if (secretKey.length === 64) {
      return { signer: await signerFromSecret(secretKey), secretKey, source: "persisted" };
    }
  }

  const seed = crypto.getRandomValues(new Uint8Array(32));
  const secretKey = await secretKeyFromSeed(seed);
  await mkdir(path.dirname(storePath), { recursive: true });
  await writeFile(storePath, JSON.stringify(Array.from(secretKey)), { mode: 0o600 });
  return { signer: await signerFromSecret(secretKey), secretKey, source: "generated" };
}

export async function ensureFunded(
  wallet: TestWallet,
  minimumSol = config.testUserAirdropSol,
): Promise<bigint> {
  let balance = await getSolBalance(wallet.signer.address);
  const minimum = BigInt(Math.round(minimumSol * Number(LAMPORTS_PER_SOL)));

  if (balance >= minimum) return balance;

  const topUpSol = Math.max(minimumSol, 50);
  console.log(`[bootstrap] airdropping ${topUpSol} SOL to ${wallet.signer.address}`);
  try {
    await airdropSol(wallet.signer.address, topUpSol);
  } catch (error) {
    console.warn(
      "[bootstrap] airdrop failed (Surfpool may be rate limiting):",
      error instanceof Error ? error.message : error,
    );
  }

  for (let attempt = 0; attempt < 40; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    balance = await getSolBalance(wallet.signer.address);
    if (balance >= minimum) break;
  }
  return balance;
}

const RESET = "\u001b[0m";
const BOLD = "\u001b[1m";
const DIM = "\u001b[2m";
const CYAN = "\u001b[36m";
const GREEN = "\u001b[32m";
const YELLOW = "\u001b[33m";

export function printTestWalletBanner(wallet: TestWallet, balanceLamports: bigint): void {
  const base58 = getBase58Decoder();
  const publicKey = wallet.signer.address;
  const privateKeyBase58 = base58.decode(wallet.secretKey);
  const privateKeyJson = JSON.stringify(Array.from(wallet.secretKey));
  const sol = (Number(balanceLamports) / 1e9).toFixed(3);
  const line = "─".repeat(78);

  const rows: [string, string][] = [
    ["Public Key", publicKey],
    ["Private Key (Base58)", privateKeyBase58],
    ["Keypair JSON", privateKeyJson],
    ["Surfpool balance", `${sol} SOL`],
    ["RPC", config.rpcUrl],
  ];

  console.log("");
  console.log(`${CYAN}${line}${RESET}`);
  console.log(
    `${BOLD}  TWISTED MYSTERY BOX · MANUAL TESTING WALLET${RESET} ${DIM}(${wallet.source})${RESET}`,
  );
  console.log(`${CYAN}${line}${RESET}`);
  for (const [label, value] of rows) {
    console.log(`  ${GREEN}${label.padEnd(21)}${RESET}${value}`);
  }
  console.log(`${CYAN}${line}${RESET}`);
  console.log(
    `  ${DIM}Import the Base58 key into a wallet, set the RPC to${RESET} ${YELLOW}http://localhost:8899${RESET}`,
  );
  console.log(
    `  ${DIM}Then run${RESET} ${YELLOW}solana airdrop 100 ${publicKey} --url localhost${RESET} ${DIM}for more SOL${RESET}`,
  );
  console.log(`${CYAN}${line}${RESET}`);
  console.log("");
}
