/** Surfpool RPC plumbing for the browser (no @solana/web3.js anywhere). */
import {
  appendTransactionMessageInstructions,
  compileTransaction,
  createSolanaRpc,
  createTransactionMessage,
  getBase64Decoder,
  getBase64Encoder,
  getSignatureFromTransaction,
  getTransactionDecoder,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Instruction,
  type Signature,
} from "@solana/kit";

/**
 * The browser talks to whatever endpoint the build was given. A same-origin
 * demo serves the JSON-RPC through the edge proxy at `/rpc`, and the compiler
 * needs an absolute URL, so relative values are resolved against the page.
 */
function resolveEndpoint(raw: string): string {
  if (/^https?:\/\//i.test(raw)) return raw;
  const base =
    typeof window === "undefined" ? "http://localhost:8899" : window.location.origin;
  return new URL(raw.startsWith("/") ? raw : `/${raw}`, base).toString();
}

/**
 * Fallback when the build was given no VITE_RPC_URL. Only a page served from
 * loopback (the Vite dev server) has no `/rpc` proxy, so only it may talk to
 * the validator directly. Anywhere else the endpoint is this origin's edge
 * proxy — a bundle that baked `http://localhost:8899` into a hosted demo points
 * every browser at the visitor's own machine, which Chrome answers with a
 * local-network permission prompt and every chain read then fails.
 */
function defaultEndpoint(): string {
  if (typeof window === "undefined") return "http://localhost:8899";
  const host = window.location.hostname.replace(/^\[|\]$/g, "");
  const loopback =
    host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".localhost");
  return loopback ? "http://localhost:8899" : "/rpc";
}

export const RPC_URL = resolveEndpoint(
  ((import.meta.env.VITE_RPC_URL as string | undefined) ?? "").trim() || defaultEndpoint(),
);

export const rpc = createSolanaRpc(RPC_URL);

const base64ToBytes = getBase64Encoder();
const bytesToBase64 = getBase64Decoder();

export const toBase64 = (bytes: Uint8Array): string => bytesToBase64.decode(bytes);
export const fromBase64 = (value: string): Uint8Array => new Uint8Array(base64ToBytes.encode(value));

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Polls until the transaction is confirmed, surfacing program errors. */
export async function confirmSignature(signature: string, timeoutMs = 90_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { value } = await rpc
      .getSignatureStatuses([signature as Signature], { searchTransactionHistory: true })
      .send();
    const status = value[0];
    if (status?.err) {
      throw new Error(`transaction failed on-chain: ${JSON.stringify(status.err)}`);
    }
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") {
      return;
    }
    await sleep(400);
  }
  throw new Error(`transaction ${signature} was not confirmed in time`);
}

/** Sends a wallet-signed wire transaction and waits for confirmation. */
export async function sendSignedWire(bytes: Uint8Array): Promise<string> {
  const signature = getSignatureFromTransaction(getTransactionDecoder().decode(bytes));
  await rpc
    .sendTransaction(toBase64(bytes) as never, {
      encoding: "base64",
      preflightCommitment: "confirmed",
    })
    .send();
  await confirmSignature(signature);
  return signature;
}

/**
 * Builds a v0 transaction with the user as fee payer, leaving the signature
 * slot empty. Wallets expect exactly this shape from `solana:signTransaction`.
 */
export async function buildUnsignedWire(
  feePayer: Address,
  instructions: Instruction[],
): Promise<Uint8Array> {
  const { value: latestBlockhash } = await rpc.getLatestBlockhash().send();
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (tx) => setTransactionMessageFeePayer(feePayer, tx),
    (tx) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, tx),
    (tx) => appendTransactionMessageInstructions(instructions, tx),
  );
  return new Uint8Array(getTransactionEncoder().encode(compileTransaction(message)));
}

export async function getSolBalance(wallet: Address): Promise<bigint> {
  const { value } = await rpc.getBalance(wallet).send();
  return value;
}
