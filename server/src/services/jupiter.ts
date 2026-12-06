/**
 * Jupiter Swap API (v1 "Metis") — quote + swap-instructions.
 *
 * The backend never sends the swap itself: it composes the returned
 * instructions with `create_box` into one transaction the user signs.
 */
import {
  AccountRole,
  getBase64Encoder,
  type Address,
  type Instruction,
} from "@solana/kit";
import { config } from "../config";

export interface JupiterQuote {
  inputMint: string;
  inAmount: string;
  outputMint: string;
  outAmount: string;
  otherAmountThreshold: string;
  swapMode: string;
  slippageBps: number;
  priceImpactPct: string;
  routePlan: unknown[];
  [key: string]: unknown;
}

export interface JupiterInstructionPayload {
  programId: string;
  accounts: Array<{ pubkey: string; isSigner: boolean; isWritable: boolean }>;
  data: string;
}

export interface JupiterSwapInstructions {
  computeBudgetInstructions?: JupiterInstructionPayload[];
  setupInstructions?: JupiterInstructionPayload[];
  swapInstruction: JupiterInstructionPayload;
  cleanupInstruction?: JupiterInstructionPayload | null;
  otherInstructions?: JupiterInstructionPayload[];
  addressLookupTableAddresses?: string[];
}

const SOL_MINT = "So11111111111111111111111111111111111111112";
const base64ToBytes = getBase64Encoder();

function headers(): Record<string, string> {
  const result: Record<string, string> = { "content-type": "application/json", accept: "application/json" };
  if (config.jupiterApiKey) result["x-api-key"] = config.jupiterApiKey;
  return result;
}

async function jupiterFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${config.jupiterBaseUrl}${path}`, {
    ...init,
    headers: { ...headers(), ...(init?.headers as Record<string, string> | undefined) },
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Jupiter ${path} → ${response.status} ${body.slice(0, 200)}`);
  }
  return (await response.json()) as T;
}

export function solMint(): string {
  return SOL_MINT;
}

export async function getQuote(
  outputMint: string,
  amountLamports: bigint,
  slippageBps = config.jupiterSlippageBps,
): Promise<JupiterQuote> {
  const params = new URLSearchParams({
    inputMint: SOL_MINT,
    outputMint,
    amount: amountLamports.toString(),
    slippageBps: String(slippageBps),
    swapMode: "ExactIn",
    restrictIntermediateTokens: "true",
    // `create_box` adds its own accounts to the same message, so the swap must
    // leave headroom under the 64 unique-address limit.
    maxAccounts: String(config.jupiterMaxAccounts),
  });
  return jupiterFetch<JupiterQuote>(`/quote?${params.toString()}`);
}

export async function getSwapInstructions(
  quote: JupiterQuote,
  userPublicKey: Address | string,
): Promise<JupiterSwapInstructions> {
  const payload = await jupiterFetch<JupiterSwapInstructions & { error?: string }>(
    "/swap-instructions",
    {
      method: "POST",
      body: JSON.stringify({ quoteResponse: quote, userPublicKey, wrapAndUnwrapSol: true }),
    },
  );
  if (payload.error) throw new Error(`Jupiter swap-instructions: ${payload.error}`);
  return payload;
}

const roleOf = (isSigner: boolean, isWritable: boolean): AccountRole => {
  if (isSigner) return isWritable ? AccountRole.WRITABLE_SIGNER : AccountRole.READONLY_SIGNER;
  return isWritable ? AccountRole.WRITABLE : AccountRole.READONLY;
};

export function toKitInstruction(payload: JupiterInstructionPayload): Instruction {
  return {
    programAddress: payload.programId as Address,
    accounts: payload.accounts.map((account) => ({
      address: account.pubkey as Address,
      role: roleOf(account.isSigner, account.isWritable),
    })),
    data: base64ToBytes.encode(payload.data),
  };
}

/** All instructions of a swap, in the order Jupiter expects them. */
export function swapInstructionList(swap: JupiterSwapInstructions): Instruction[] {
  return [
    ...(swap.computeBudgetInstructions ?? []).map(toKitInstruction),
    ...(swap.setupInstructions ?? []).map(toKitInstruction),
    toKitInstruction(swap.swapInstruction),
    ...(swap.cleanupInstruction ? [toKitInstruction(swap.cleanupInstruction)] : []),
  ];
}
