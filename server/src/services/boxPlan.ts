/**
 * Plan → client-side assembly.
 *
 * The server prices the box and returns the swap instructions it is willing
 * to co-sign; the browser builds the message, adds its own NFT mint keypair, and
 * asks for the backend signature over the compiled bytes.
 */
import {
  AccountRole,
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  signBytes,
  type Address,
  type Instruction,
  type KeyPairSigner,
} from "@solana/kit";
import { randomBytes } from "node:crypto";
import { getBackendSigner, getDeployment } from "../deployment";
import { rpc } from "../solana";
import { generateKeypair } from "../keys";
import {
  TOKEN_2022_PROGRAM_ADDRESS,
  findAssociatedTokenAddress,
} from "../../../shared/src/index";
import {
  buildCustomPlannedBox,
  buildRandomPlannedBox,
  toPublicPlannedBox,
  type PlannedBox,
  type CustomSelection,
} from "./plannedBox";
import type { BoxPlan } from "./plans";
import type { BoxStrategy } from "./strategies";
import { getSwapInstructions, swapInstructionList } from "./jupiter";
import { putPlan } from "./plans";
import { buildCreateBoxInstruction, findBoxPda } from "../../../shared/src/index";

export interface WireInstruction {
  programAddress: string;
  accounts: Array<{ address: string; role: number }>;
  data: string;
}

export interface PlanLeg {
  /** Jupiter route instructions, or the demo-mint instructions for `mock`. */
  instructions: WireInstruction[];
  /** Only present for the mock provider: the client signs the new mints. */
  mintSecret?: number[];
}

export interface BoxPlanResponse {
  nftMint: string;
  provider: "jupiter" | "mock";
  box: Awaited<ReturnType<typeof toPublicPlannedBox>>;
  tokens: Array<{ mint: string; amount: string; decimals: number }>;
  legs: PlanLeg[];
  /** Hex seed the box's per-token vesting schedules derive from. */
  seed: string;
  expiresAt: number;
}

const roleToNumber = (role: AccountRole): number => role as unknown as number;

export function toWire(instruction: Instruction): WireInstruction {
  const data = instruction.data;
  return {
    programAddress: instruction.programAddress,
    accounts: (instruction.accounts ?? []).map((account) => ({
      address: String(account.address),
      role: roleToNumber(account.role),
    })),
    data: data ? Buffer.from(data).toString("base64") : "",
  };
}

export function fromWire(wire: WireInstruction): Instruction {
  return {
    programAddress: address(wire.programAddress),
    accounts: wire.accounts.map((account) => ({
      address: account.address as Address,
      role: account.role as AccountRole,
    })),
    data: new Uint8Array(Buffer.from(wire.data, "base64")),
  };
}

export async function buildBoxPlan(input: {
  wallet: Address;
  name: string;
  categoryId: string;
  eurAmount: number;
  durationSecs: number;
  nftMint: Address;
  strategy?: BoxStrategy;
  /** Hand-picked tokens; when present the box is not rolled from a category. */
  tokens?: CustomSelection[];
}): Promise<BoxPlanResponse> {
  const { wallet, name, durationSecs, nftMint, strategy } = input;
  const box: PlannedBox = input.tokens?.length
    ? await buildCustomPlannedBox(wallet, input.tokens)
    : await buildRandomPlannedBox(wallet, input.categoryId, input.eurAmount, strategy);
  // A hand-built box names its own category, so the plan records that one.
  const categoryId = box.categoryId;
  const eurAmount = box.eurAmount;

  const legs: PlanLeg[] = [];
  const mintSecrets: number[][] = [];

  if (box.provider === "jupiter") {
    for (const token of box.tokens) {
      if (!token.jupiterQuote) throw new Error(`missing quote for ${token.symbol}`);
      const swap = await getSwapInstructions(token.jupiterQuote, wallet);
      legs.push({ instructions: swapInstructionList(swap).map(toWire) });
    }
  } else {
    for (const token of box.tokens) {
      if (!token.demoMintSecret) throw new Error(`demo mint missing for ${token.symbol}`);
      const mint = await import("../keys").then(({ signerFromSecret }) =>
        signerFromSecret(Uint8Array.from(token.demoMintSecret!)),
      );
      legs.push({
        instructions: await demoLegInstructions(token, mint, wallet).then((list) =>
          list.map(toWire),
        ),
        mintSecret: token.demoMintSecret,
      });
      mintSecrets.push(token.demoMintSecret);
    }
  }

  const seed = randomBytes(32);

  putPlan({
    nftMint,
    name,
    wallet,
    categoryId,
    durationSecs,
    amounts: box.tokens.map((token) => token.amount),
    mints: box.tokens.map((token) => address(token.mint)),
    box,
    strategy: box.strategy,
    seed: seed.toString("hex"),
    expiresAt: Date.now() + 10 * 60 * 1000,
  });

  return {
    nftMint,
    provider: box.provider,
    box: await toPublicPlannedBox(box),
    tokens: box.tokens.map((token) => ({
      mint: token.mint,
      amount: token.amount.toString(),
      decimals: token.decimals,
    })),
    legs,
    seed: seed.toString("hex"),
    expiresAt: box.expiresAt,
  };
}

async function demoLegInstructions(
  token: PlannedBox["tokens"][number],
  mint: KeyPairSigner,
  wallet: Address,
): Promise<Instruction[]> {
  // The wallet is the mint authority: these demo mints exist only for this box,
  // and making the user the authority means the leg needs no server signature.
  const { getCreateAccountInstruction } = await import("@solana-program/system");
  const {
    findAssociatedTokenPda,
    getCreateAssociatedTokenIdempotentInstruction,
    getInitializeMint2Instruction,
    getMintSize,
    getMintToInstruction,
    TOKEN_PROGRAM_ADDRESS,
  } = await import("@solana-program/token");
  const { rpc } = await import("../solana");

  const space = BigInt(getMintSize());
  const rent = await rpc.getMinimumBalanceForRentExemption(space).send();
  const [ata] = await findAssociatedTokenPda({
    owner: wallet,
    mint: mint.address,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });

  return [
    getCreateAccountInstruction({
      payer: createNoopSigner(wallet),
      newAccount: mint,
      lamports: rent,
      space,
      programAddress: TOKEN_PROGRAM_ADDRESS,
    }),
    getInitializeMint2Instruction({
      mint: mint.address,
      decimals: token.decimals,
      mintAuthority: wallet,
    }),
    getCreateAssociatedTokenIdempotentInstruction({
      payer: createNoopSigner(wallet),
      ata,
      owner: wallet,
      mint: mint.address,
    }),
    getMintToInstruction({
      mint: mint.address,
      token: ata,
      mintAuthority: createNoopSigner(wallet),
      amount: token.amount,
    }),
  ];
}

/**
 * Builds the `create_box` transaction for a planned box: the token accounts are
 * already on chain (the browser created them), so this is one instruction,
 * signed by the backend before it goes back to the client.
 */
export async function finalizeBoxPlan(plan: BoxPlan): Promise<string> {
  const { programId } = getDeployment();
  const backend = getBackendSigner();
  const [boxAddress] = await findBoxPda(programId as Address, plan.nftMint);
  const nftAta = await findAssociatedTokenAddress(
    plan.wallet,
    plan.nftMint,
    TOKEN_2022_PROGRAM_ADDRESS,
  );

  const tokens = [];
  for (const mint of plan.mints) {
    const userAta = await findAssociatedTokenAddress(plan.wallet, mint);
    const vaultAta = await findAssociatedTokenAddress(boxAddress, mint);
    tokens.push({ mint, userAta, vaultAta });
  }

  const instruction = await buildCreateBoxInstruction({
    programId: programId as Address,
    user: plan.wallet,
    backendAuthority: backend.address,
    nftMint: plan.nftMint,
    nftAta,
    categoryId: plan.categoryId,
    durationSecs: BigInt(plan.durationSecs),
    valueUsdCents: plan.box.valueUsdCents,
    seed: Buffer.from(plan.seed, "hex"),
    amounts: plan.amounts,
    weights: plan.box.tokens.map((token) => token.weightBps),
    tokens,
  });

  const { value: latestBlockhash } = await rpc.getLatestBlockhash().send();
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (tx) => setTransactionMessageFeePayer(plan.wallet, tx),
    (tx) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, tx),
    (tx) => appendTransactionMessageInstructions([instruction], tx),
  );
  const compiled = compileTransaction(message);
  const signature = await signBytes(backend.keyPair.privateKey, new Uint8Array(compiled.messageBytes));

  const signed = {
    ...compiled,
    signatures: { ...compiled.signatures, [backend.address]: signature },
  } as typeof compiled;

  return Buffer.from(getTransactionEncoder().encode(signed)).toString("base64");
}

/** Deterministic ATA helper re-exported for the client-side builder. */
export { findAssociatedTokenAddress };

/** Program id the co-signature is scoped to. */
export function currentProgramId(): Address {
  return getDeployment().programId;
}

export { generateKeypair };
