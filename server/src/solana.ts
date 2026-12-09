import {
  appendTransactionMessageInstructions,
  createSolanaRpc,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  lamports,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Address,
  type Instruction,
  type KeyPairSigner,
  type Signature,
} from "@solana/kit";
import { config } from "./config";
import { address } from "@solana/kit";

export const rpc = createSolanaRpc(config.rpcUrl);

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The validator's own clock. Surfpool's `surfnet_timeTravel` moves it away from
 * the wall clock, and vesting is computed against the chain, so every
 * time-relative view must be derived from here.
 */
export async function getChainTimestamp(): Promise<number> {
  try {
    const account = await rpc
      .getAccountInfo(address("SysvarC1ock11111111111111111111111111111111"), {
        encoding: "base64",
      })
      .send();
    if (account.value) {
      const raw = atob(account.value.data[0]);
      const bytes = Uint8Array.from(raw, (char) => char.charCodeAt(0));
      if (bytes.length >= 40) {
        return Number(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getBigUint64(32, true));
      }
    }
  } catch {
    // fall through to the wall clock
  }
  return Math.floor(Date.now() / 1000);
}

export async function getSolBalance(wallet: Address): Promise<bigint> {
  const { value } = await rpc.getBalance(wallet).send();
  return value;
}

/**
 * Moves the validator's clock forward by `seconds` via Surfpool's
 * `surfnet_timeTravel` cheatcode. Lives here rather than in the route so the
 * smoke test can drive it with `/api/dev/*` switched off.
 *
 * The jump is based on the *chain* clock: after a previous travel the two
 * diverge, and Surfpool refuses to travel backwards.
 */
export async function timeTravel(seconds: number): Promise<number> {
  const chainNow = await getChainTimestamp();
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
    throw new Error(`surfnet_timeTravel is unavailable: ${result.error.message ?? "unknown error"}`);
  }

  // Let the runtime settle on the new clock.
  await sleep(500);
  return target;
}

/** Airdrops and waits until the balance actually moves (Surfpool is instant). */
export async function airdropSol(wallet: Address, sol: number): Promise<Signature | null> {
  const amount = lamports(BigInt(Math.round(sol * 1_000_000_000)));
  const before = await getSolBalance(wallet);
  try {
    const signature = await rpc
      .requestAirdrop(wallet, amount, { commitment: "confirmed" })
      .send();
    await sleep(250);
    return signature;
  } catch (error) {
    const after = await getSolBalance(wallet);
    if (after > before) return null;
    throw error;
  }
}

export async function confirmSignature(
  signature: Signature,
  timeoutMs = 60_000,
): Promise<"confirmed" | "finalized"> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { value } = await rpc
      .getSignatureStatuses([signature], { searchTransactionHistory: true })
      .send();
    const status = value[0];
    if (status?.err) {
      throw new Error(`transaction ${signature} failed: ${JSON.stringify(status.err)}`);
    }
    if (status?.confirmationStatus === "confirmed") return "confirmed";
    if (status?.confirmationStatus === "finalized") return "finalized";
    await sleep(300);
  }
  throw new Error(`timed out waiting for ${signature}`);
}

/** Build → sign with the provided signers → send → confirm. */
export async function signAndSend(
  feePayer: KeyPairSigner,
  instructions: Instruction[],
): Promise<Signature> {
  const { value: latestBlockhash } = await rpc.getLatestBlockhash().send();
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (tx) => setTransactionMessageFeePayerSigner(feePayer, tx),
    (tx) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, tx),
    (tx) => appendTransactionMessageInstructions(instructions, tx),
  );
  const signed = await signTransactionMessageWithSigners(message);
  const signature = getSignatureFromTransaction(signed);
  const wire = getBase64EncodedWireTransaction(signed);

  try {
    await rpc
      .sendTransaction(wire, { encoding: "base64", preflightCommitment: "confirmed" })
      .send();
  } catch (error) {
    // Surface the program logs: "Transaction simulation failed" alone is useless.
    const simulation = await rpc
      .simulateTransaction(wire, {
        encoding: "base64",
        sigVerify: false,
        replaceRecentBlockhash: true,
      })
      .send()
      .catch(() => null);
    const logs = simulation?.value.logs ?? [];
    throw new Error(
      `${error instanceof Error ? error.message : String(error)}${
        logs.length > 0 ? `\n${logs.slice(-8).join("\n")}` : ""
      }`,
    );
  }

  await confirmSignature(signature);
  return signature;
}
