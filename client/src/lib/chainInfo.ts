/**
 * Read-only view of the validator the app is talking to: health, slot/epoch,
 * supply, fee pressure and the most recent transactions that touched the
 * program. Every metric is fetched independently, so a node that does not
 * implement one RPC method still renders the rest.
 */
import type { Address, Signature } from "@solana/kit";
import { rpc } from "./solana";

export interface RecentTransaction {
  signature: string;
  slot: bigint;
  blockTime: number | null;
  err: unknown;
  memo: string | null;
}

export interface ChainSnapshot {
  health: string | null;
  solanaCore: string | null;
  surfnetVersion: string | null;
  slot: bigint | null;
  blockHeight: bigint | null;
  epoch: number | null;
  slotIndex: number | null;
  slotsInEpoch: number | null;
  totalSupplySol: number | null;
  circulatingSol: number | null;
  tps: number | null;
  /** Transactions seen in the latest 60s sample. */
  txLastSample: number | null;
  priorityFeeMicroLamports: number | null;
  recent: RecentTransaction[];
  fetchedAt: number;
}

const LAMPORTS = 1_000_000_000;

function settled<T>(promise: Promise<T>): Promise<T | null> {
  return promise.then(
    (value) => value,
    () => null,
  );
}

export async function loadChainSnapshot(programId: string | null): Promise<ChainSnapshot> {
  const [health, version, slot, blockHeight, epochInfo, supply, samples, fees, recent] =
    await Promise.all([
      settled(rpc.getHealth().send()),
      settled(
        rpc.getVersion().send() as Promise<{
          "solana-core": string;
          "surfnet-version"?: string;
        }>,
      ),
      settled(rpc.getSlot().send()),
      settled(rpc.getBlockHeight().send()),
      settled(rpc.getEpochInfo().send()),
      settled(rpc.getSupply({ excludeNonCirculatingAccountsList: true }).send()),
      settled(rpc.getRecentPerformanceSamples(1).send()),
      settled(rpc.getRecentPrioritizationFees().send()),
      programId
        ? settled(
            rpc
              .getSignaturesForAddress(programId as Address, { limit: 12 })
              .send() as Promise<
              ReadonlyArray<{
                signature: Signature;
                slot: bigint;
                blockTime: number | null;
                err: unknown;
                memo: string | null;
              }>
            >,
          )
        : Promise.resolve(null),
    ]);

  const sample = samples?.[0];
  const tps =
    sample && sample.samplePeriodSecs > 0
      ? Number(sample.numTransactions) / sample.samplePeriodSecs
      : null;

  const feeValues = (fees ?? []).map((entry) => entry.prioritizationFee).filter((v) => v > 0n);

  return {
    health: (health as string | null) ?? null,
    solanaCore: version?.["solana-core"] ?? null,
    surfnetVersion: version?.["surfnet-version"] ?? null,
    slot: slot ?? null,
    blockHeight: blockHeight ?? null,
    epoch: epochInfo ? Number(epochInfo.epoch) : null,
    slotIndex: epochInfo ? Number(epochInfo.slotIndex) : null,
    slotsInEpoch: epochInfo ? Number(epochInfo.slotsInEpoch) : null,
    // A validator that does not track supply reports zero; show nothing rather
    // than a confident-looking 0.00.
    totalSupplySol: supply && supply.value.total > 0n ? Number(supply.value.total) / LAMPORTS : null,
    circulatingSol:
      supply && supply.value.circulating > 0n ? Number(supply.value.circulating) / LAMPORTS : null,
    tps,
    txLastSample: sample ? Number(sample.numTransactions) : null,
    priorityFeeMicroLamports: feeValues.length
      ? Number(feeValues.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))[Math.floor(feeValues.length / 2)])
      : null,
    recent: (recent ?? []).map((entry) => ({
      signature: entry.signature as string,
      slot: entry.slot,
      // UnixTimestamp is a branded bigint; the UI does arithmetic on it.
      blockTime: entry.blockTime == null ? null : Number(entry.blockTime),
      err: entry.err,
      memo: entry.memo,
    })),
    fetchedAt: Date.now(),
  };
}
