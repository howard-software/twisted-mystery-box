/**
 * Harvesting is the one place where the *seller's* wallet shape is not the
 * buyer's: `create_box` can only escrow tokens the creator already holds, so
 * the creator always has the token accounts. `accept_bid` hands the box to a
 * wallet that has never held the basket — it creates the buyer's NFT account,
 * not the basket accounts — so `claim_vested` would be handed accounts that do
 * not exist and fail with Anchor 3012 (AccountNotInitialized).
 *
 * Create the destination accounts in the same transaction: idempotent, so a
 * harvest from the wallet that funded the box pays nothing extra.
 */
import type { Address, Instruction } from "@solana/kit";
import { createNoopSigner } from "@solana/kit";
import { getCreateAssociatedTokenIdempotentInstruction, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { buildClaimVestedInstruction, findAssociatedTokenAddress } from "@shared";

export interface HarvestToken {
  mint: string;
}

export async function buildHarvestInstructions(params: {
  programId: string;
  owner: string;
  /** The `BoxState` PDA that owns the vault ATAs. */
  boxAddress: string;
  tokens: HarvestToken[];
}): Promise<Instruction[]> {
  const { programId, owner, boxAddress, tokens } = params;

  const triples = await Promise.all(
    tokens.map(async (token) => {
      const mint = token.mint as Address;
      const [vaultAta, ownerAta] = await Promise.all([
        findAssociatedTokenAddress(boxAddress as Address, mint),
        findAssociatedTokenAddress(owner as Address, mint),
      ]);
      return { mint, vaultAta, ownerAta };
    }),
  );

  const createOwnerAccounts = triples.map((triple) =>
    getCreateAssociatedTokenIdempotentInstruction({
      payer: createNoopSigner(owner as Address),
      ata: triple.ownerAta,
      owner: owner as Address,
      mint: triple.mint,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
    }),
  );

  return [
    ...createOwnerAccounts,
    await buildClaimVestedInstruction({
      programId: programId as Address,
      owner: owner as Address,
      boxState: boxAddress as Address,
      tokens: triples,
    }),
  ];
}
