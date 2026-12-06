/** Bid transaction helpers shared by the bid list and the notification banner. */
import type { Address, Instruction } from "@solana/kit";
import {
  buildAcceptBidInstruction,
  buildCancelBidInstruction,
  findAssociatedTokenAddress,
  TOKEN_2022_PROGRAM_ADDRESS,
} from "@shared";
import type { BidDto, BoxDto } from "./api";

export type SendInstructions = (instructions: Instruction[]) => Promise<string>;

export async function acceptBid(params: {
  programId: string;
  box: BoxDto;
  bid: BidDto;
  seller: string;
  sendInstructions: SendInstructions;
}): Promise<string> {
  const { programId, box, bid, seller, sendInstructions } = params;
  const [sellerNftAta, bidderNftAta] = await Promise.all([
    findAssociatedTokenAddress(seller as Address, box.nftMint as Address, TOKEN_2022_PROGRAM_ADDRESS),
    findAssociatedTokenAddress(bid.bidder as Address, box.nftMint as Address, TOKEN_2022_PROGRAM_ADDRESS),
  ]);

  return sendInstructions([
    buildAcceptBidInstruction({
      programId: programId as Address,
      seller: seller as Address,
      boxState: box.boxAddress as Address,
      bidState: bid.address as Address,
      bidder: bid.bidder as Address,
      nftMint: box.nftMint as Address,
      sellerNftAta,
      bidderNftAta,
    }),
  ]);
}

export async function cancelBid(params: {
  programId: string;
  box: BoxDto;
  bid: BidDto;
  bidder: string;
  sendInstructions: SendInstructions;
}): Promise<string> {
  const { programId, box, bid, bidder, sendInstructions } = params;
  return sendInstructions([
    buildCancelBidInstruction({
      programId: programId as Address,
      bidder: bidder as Address,
      boxState: box.boxAddress as Address,
      bidState: bid.address as Address,
    }),
  ]);
}
