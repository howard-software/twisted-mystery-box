/**
 * Create-box plans.
 *
 * The client assembles the transaction itself; the server only issues the swap
 * instructions for a box it priced, and later co-signs the message it is
 * shown. A plan is a short-lived receipt tying a mint to the box the server
 * approved, so a co-signature can be refused for anything else.
 */
import type { Address } from "@solana/kit";
import type { PlannedBox } from "./plannedBox";
import type { BoxStrategy } from "./strategies";

export interface BoxPlan {
  nftMint: Address;
  wallet: Address;
  /** The name the user typed; merged into the box DTO after the mint lands. */
  name: string;
  categoryId: string;
  durationSecs: number;
  amounts: bigint[];
  mints: Address[];
  box: PlannedBox;
  strategy: BoxStrategy;
  /** Hex seed for the per-token vesting schedules, rolled when the plan is made. */
  seed: string;
  expiresAt: number;
}

const PLANS = new Map<string, BoxPlan>();
const TTL_MS = 10 * 60 * 1000;

function prune(now = Date.now()): void {
  for (const [key, plan] of PLANS) {
    if (plan.expiresAt <= now) PLANS.delete(key);
  }
}

export function putPlan(plan: BoxPlan): void {
  prune();
  PLANS.set(plan.nftMint, plan);
}

export function getPlan(nftMint: string): BoxPlan | null {
  prune();
  return PLANS.get(nftMint) ?? null;
}

export function dropPlan(nftMint: string): void {
  PLANS.delete(nftMint);
}
