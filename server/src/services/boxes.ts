import type { BoxStrategy } from "./strategies";

/**
 * `POST /api/boxes/prepare` — builds the single transaction that funds a box.
 *
 * Layout of the transaction:
 *   [compute budget] [jupiter setup] [jupiter swap] [vault ATA creation] [create_box]
 *
 * The backend co-signs (it is the `backend_authority` gating `create_box`) and
 * signs the fresh NFT mint, then returns the wire transaction with the user's
 * signature slot left empty for the wallet to fill.
 */
import {
  appendTransactionMessageInstructions,
  assertIsTransactionWithinSizeLimit,
  address,
  compressTransactionMessageUsingAddressLookupTables,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  fetchAddressesForLookupTables,
  getBase64EncodedWireTransaction,
  getTransactionEncoder,
  partiallySignTransactionWithSigners,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Instruction,
  type KeyPairSigner,
} from "@solana/kit";
import { getCreateAccountInstruction } from "@solana-program/system";
import {
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
  getInitializeMint2Instruction,
  getMintSize,
  getMintToInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import { randomBytes } from "node:crypto";
import {
  buildCreateBoxInstruction,
  findAssociatedTokenAddress,
  findBoxPda,
  TOKEN_2022_PROGRAM_ADDRESS,
} from "../../../shared/src/index";
import { getBackendSigner, getDeployment } from "../deployment";
import { generateKeypair, signerFromSecret } from "../keys";
import { rpc } from "../solana";
import { buildRandomPlannedBox, toPublicPlannedBox, type PlannedBox } from "./plannedBox";
import { getSwapInstructions, swapInstructionList } from "./jupiter";

export interface PrepareBoxInput {
  wallet: Address;
  categoryId: string;
  eurAmount: number;
  durationSecs: number;
  strategy?: BoxStrategy;
}

export interface PrepareBoxResult {
  /** Sign and send these in order; the last one mints the box. */
  transactions: string[];
  /** Convenience alias for the final (create_box) transaction. */
  transaction: string;
  nftMint: string;
  boxAddress: string;
  box: Awaited<ReturnType<typeof toPublicPlannedBox>>;
  provider: "jupiter" | "mock";
  expiresAt: number;
}

const MAX_TRANSACTION_BYTES = 1232;

/** Instructions that create the demo mints used by the offline provider. */
async function demoMintInstructions(
  box: PlannedBox,
  wallet: Address,
  backend: KeyPairSigner,
): Promise<{
  legs: Array<{ mint: string; ata: Address; signer: KeyPairSigner; instructions: Instruction[] }>;
}> {
  const legs: Array<{
    mint: string;
    ata: Address;
    signer: KeyPairSigner;
    instructions: Instruction[];
  }> = [];
  // The fee payer signs in the wallet, long after this runs.
  const payer = createNoopSigner(wallet);
  const space = BigInt(getMintSize());
  const rent = await rpc.getMinimumBalanceForRentExemption(space).send();

  for (const token of box.tokens) {
    if (!token.demoMintSecret) throw new Error(`demo mint missing for ${token.symbol}`);
    const mint = await signerFromSecret(Uint8Array.from(token.demoMintSecret));
    const [ata] = await findAssociatedTokenPda({
      owner: wallet,
      mint: mint.address,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
    });
    const instructions: Instruction[] = [];
    instructions.push(
      getCreateAccountInstruction({
        payer,
        newAccount: mint,
        lamports: rent,
        space,
        programAddress: TOKEN_PROGRAM_ADDRESS,
      }),
      getInitializeMint2Instruction({
        mint: mint.address,
        decimals: token.decimals,
        mintAuthority: backend.address,
      }),
      getCreateAssociatedTokenIdempotentInstruction({
        payer,
        ata,
        owner: wallet,
        mint: mint.address,
      }),
      getMintToInstruction({
        mint: mint.address,
        token: ata,
        mintAuthority: backend,
        amount: token.amount,
      }),
    );
    legs.push({ mint: token.mint, ata, signer: mint, instructions });
  }

  return { legs };
}

export async function prepareBox(input: PrepareBoxInput): Promise<PrepareBoxResult> {
  const { wallet, categoryId, eurAmount, durationSecs, strategy } = input;
  const { programId } = getDeployment();
  const backend = getBackendSigner();

  const box = await buildRandomPlannedBox(wallet, categoryId, eurAmount, strategy);
  const nft = await generateKeypair();
  const [boxAddress] = await findBoxPda(programId, nft.signer.address);
  const nftAta = await findAssociatedTokenAddress(
    wallet,
    nft.signer.address,
    TOKEN_2022_PROGRAM_ADDRESS,
  );

  const { value: latestBlockhash } = await rpc.getLatestBlockhash().send();
  const transactions: string[] = [];

  /**
   * Compiles one message with a shared blockhash and optionally pre-signs it
   * with the backend. Addresses never exceed the 64-account limit because each
   * swap gets its own message.
   */
  const finalize = async (
    instructions: Instruction[],
    signers: KeyPairSigner[] = [],
    lookupTables: Record<Address, Address[]> = {},
  ): Promise<string> => {
    let message = pipe(
      createTransactionMessage({ version: 0 }),
      (tx) => setTransactionMessageFeePayer(wallet, tx),
      (tx) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, tx),
      (tx) => appendTransactionMessageInstructions(instructions, tx),
    );
    if (Object.keys(lookupTables).length > 0) {
      message = compressTransactionMessageUsingAddressLookupTables(message, lookupTables);
    }
    const compiled = compileTransaction(message);
    const signed = signers.length
      ? await partiallySignTransactionWithSigners(signers, compiled)
      : await partiallySignTransactionWithSigners([], compiled);

    try {
      assertIsTransactionWithinSizeLimit(signed);
    } catch {
      const size = getTransactionEncoder().encode(signed).length;
      throw new Error(
        `a prepared transaction is ${size} bytes (limit ${MAX_TRANSACTION_BYTES}); lower the box value so the swap needs fewer accounts`,
      );
    }
    return getBase64EncodedWireTransaction(signed);
  };

  const userAtaByMint = new Map<string, Address>();

  if (box.provider === "jupiter") {
    // One message per swap: three full Jupiter routes would need ~90 unique
    // accounts, and a v0 message caps at 64.
    for (const token of box.tokens) {
      if (!token.jupiterQuote) throw new Error(`missing quote for ${token.symbol}`);
      const swap = await getSwapInstructions(token.jupiterQuote, wallet);
      const lookupTables =
        (swap.addressLookupTableAddresses?.length ?? 0) > 0
          ? await fetchAddressesForLookupTables(
              (swap.addressLookupTableAddresses ?? []).map((table) => address(table)),
              rpc,
            ).catch(() => ({}))
          : {};

      transactions.push(await finalize(swapInstructionList(swap), [], lookupTables));
      userAtaByMint.set(
        token.mint,
        await findAssociatedTokenAddress(wallet, token.mint as Address),
      );
    }
  }

  const createInstructions: Instruction[] = [];
  const extraSigners: KeyPairSigner[] = [nft.signer];

  if (box.provider === "mock") {
    // One transaction per demo mint: four mints in a single message blow past
    // the 1232-byte limit.
    const demo = await demoMintInstructions(box, wallet, backend);
    for (const leg of demo.legs) {
      // `mintTo` is signed by the backend (it is the demo mint authority).
      transactions.push(await finalize(leg.instructions, [leg.signer, backend]));
      userAtaByMint.set(leg.mint, leg.ata);
    }
  }

  // Vault ATAs get their own transaction: keeping them next to `create_box`
  // pushed the message past the 1232-byte limit for four-token boxes.
  const vaultInstructions: Instruction[] = [];
  const tokens = [];
  for (const token of box.tokens) {
    const vaultAta = await findAssociatedTokenAddress(boxAddress, token.mint as Address);
    vaultInstructions.push(
      getCreateAssociatedTokenIdempotentInstruction({
        payer: createNoopSigner(wallet),
        ata: vaultAta,
        owner: boxAddress,
        mint: token.mint as Address,
        tokenProgram: TOKEN_PROGRAM_ADDRESS,
      }),
    );
    const userAta = userAtaByMint.get(token.mint);
    if (!userAta) throw new Error(`no user token account for ${token.symbol}`);
    tokens.push({ mint: token.mint as Address, userAta, vaultAta });
  }
  transactions.push(await finalize(vaultInstructions));

  createInstructions.push(
    await buildCreateBoxInstruction({
      programId,
      user: wallet,
      backendAuthority: backend.address,
      nftMint: nft.signer.address,
      nftAta,
      categoryId,
      durationSecs: BigInt(durationSecs),
      valueUsdCents: box.valueUsdCents,
      // The box's own twist: one seed, a different schedule per token.
      seed: randomBytes(32),
      amounts: box.tokens.map((token) => token.amount),
      weights: box.tokens.map((token) => token.weightBps),
      tokens,
    }),
  );

  transactions.push(await finalize(createInstructions, [...extraSigners, backend]));

  return {
    transactions,
    transaction: transactions[transactions.length - 1]!,
    nftMint: nft.signer.address,
    boxAddress,
    box: await toPublicPlannedBox(box),
    provider: box.provider,
    expiresAt: box.expiresAt,
  };
}
