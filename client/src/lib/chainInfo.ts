/**
 * Read-only view of the validator the app is talking to: health, slot/epoch,
 * supply, fee pressure and the most recent transactions that touched the
 * program. Every metric is fetched independently, so a node that does not
 * implement one RPC method still renders the rest.
 */
import type { Address, Signature } from "@solana/kit";
import { fromBase64, rpc } from "./solana";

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

/**
 * The validator's clock. Vesting is computed against this, and Surfpool lets an
 * operator move it (the demo advances a day a minute), so the homepage shows it
 * rather than the browser's clock.
 *
 * Layout of the Clock sysvar: slot u64 @0, epoch_start_timestamp i64 @8,
 * epoch u64 @16, leader_schedule_epoch u64 @24, unix_timestamp i64 @32.
 */
const CLOCK_SYSVAR = "SysvarC1ock11111111111111111111111111111111" as Address;

export interface ChainClock {
  /** Seconds since the epoch, per the validator. */
  chainTime: number;
  /** Seconds since the epoch, per this browser — the baseline for drift. */
  wallTime: number;
  slot: bigint | null;
  epoch: number | null;
  /** ms, for interpolating between refreshes. */
  fetchedAt: number;
}

export async function loadChainClock(): Promise<ChainClock> {
  const [account, slot, epochInfo] = await Promise.all([
    settled(rpc.getAccountInfo(CLOCK_SYSVAR, { encoding: "base64" }).send()),
    settled(rpc.getSlot().send()),
    settled(rpc.getEpochInfo().send()),
  ]);

  let chainTime = Math.floor(Date.now() / 1000);
  const data = account?.value?.data?.[0];
  if (data) {
    try {
      const bytes = fromBase64(data);
      if (bytes.length >= 40) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        chainTime = Number(view.getBigInt64(32, true));
      }
    } catch {
      // A malformed sysvar means "show the wall clock", not a broken page.
    }
  }

  return {
    chainTime,
    wallTime: Math.floor(Date.now() / 1000),
    slot: slot ?? null,
    epoch: epochInfo ? Number(epochInfo.epoch) : null,
    fetchedAt: Date.now(),
  };
}
