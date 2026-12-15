/**
 * On-chain marketplace indexer.
 *
 * Everything here is read straight from the program's PDAs with
 * `getProgramAccounts`; nothing is cached across restarts. The only enrichment
 * is live pricing,
 * out of the API payload.
 */
import { address, type Address } from "@solana/kit";
import { getBoxName } from "./boxNames";
import { fetchMint } from "@solana-program/token";
import {
  decodeBidState,
  decodeBoxState,
  DISCRIMINATOR_BASE58,
  elapsedSince,
  vestedAmount,
  type BidStateAccount,
  type BoxStateAccount,
} from "../../../shared/src/index";
import { getDeployment } from "../deployment";
import { getChainTimestamp, rpc } from "../solana";
import { getTokenMeta, getTokenPricesUsd } from "./coingecko";

export interface BidDto {
  address: string;
  bidder: string;
  amountLamports: string;
  amountSol: number;
  createdSlot: string;
  createdAt: number | null;
}

export interface BoxTokenDto {
  mint: string;
  symbol: string;
  name: string;
  image: string | null;
  decimals: number;
  totalAmount: string;
  claimedAmount: string;
  claimableNow: string;
  /** Share of the box this token was bought with, in basis points. */
  weightBps: number;
  priceUsd: number | null;
  valueUsd: number | null;
  /** Share of the window that has run (time, not value). */
  progress: number;
  /** Share of this token's allocation its own curve has released. */
  unlockedFraction: number;
  lockedFraction: number;
}

export interface BoxDto {
  nftMint: string;
  boxAddress: string;
  owner: string;
  /** User-supplied name from the create form; null for boxes made before names existed. */
  name: string | null;
  categoryId: string;
  durationSecs: number;
  startTs: number;
  valueUsdCents: string;
  initialValueUsd: number;
  currentValueUsd: number | null;
  unlockProgress: number;
  /** Hex seed behind every token's schedule; the chart rebuilds them from it. */
  seed: string;
  bids: BidDto[];
  highestBidLamports: string;
  tokens?: BoxTokenDto[];
  addressBook: Record<string, string>;
}

const decimalsCache = new Map<string, { decimals: number; expiresAt: number }>();

async function getDecimals(mint: string): Promise<number> {
  const hit = decimalsCache.get(mint);
  if (hit && hit.expiresAt > Date.now()) return hit.decimals;
  try {
    const account = await fetchMint(rpc, address(mint));
    const decimals = account.data.decimals;
    decimalsCache.set(mint, { decimals, expiresAt: Date.now() + 10 * 60 * 1000 });
    return decimals;
  } catch {
    return 0;
  }
}

async function fetchAccounts<T>(
  discriminator: string,
  decode: (address: Address, data: Uint8Array) => T | null,
): Promise<T[]> {
  const { programId } = getDeployment();
  const response = await scanAccounts(programId, discriminator);

  const accounts: T[] = [];
  for (const entry of response as unknown as Array<{
    pubkey: Address;
    account: { data: [string, string] };
  }>) {
    const [encoded] = entry.account.data;
    const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
    const decoded = decode(entry.pubkey, bytes);
    if (decoded) accounts.push(decoded);
  }
  return accounts;
}

/**
 * Surfpool's `getProgramAccounts` intermittently sits on its internal 10s
 * deadline and then answers `-32603 Internal error` — most often when several
 * scans are in flight at once, which is exactly what a page that reloads after
 * every wallet action produces. One retry covers the transient case; keeping
 * that failure inside this module means a reader never sees the 500.
 */
async function scanAccounts(programId: string, discriminator: string, attempt = 1): Promise<unknown> {
  try {
    return await rpc
      .getProgramAccounts(programId as Address, {
        encoding: "base64",
        filters: [{ memcmp: { offset: 0n, bytes: discriminator, encoding: "base58" } }],
      } as never)
      .send();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const transient = message.includes("Internal JSON-RPC error") || message.includes("Internal error");
    if (transient && attempt < 2) {
      console.warn(`[marketplace] account scan failed (attempt ${attempt}), retrying: ${message}`);
      await new Promise((resolve) => setTimeout(resolve, 150));
      return scanAccounts(programId, discriminator, attempt + 1);
    }
    throw error;
  }
}

/**
 * Concurrent readers share one scan instead of each starting their own — a
 * detail page that polls while an action reloads is what piles the scans up.
 * A scan that still fails serves the last good snapshot rather than turning the
 * page into a 500. Nothing is cached by age: a read after a write must see the
 * write, which a TTL window would break.
 */
const BOXES_STALE_MS = 120_000;

interface BoxIndex {
  boxes: BoxStateAccount[];
  bids: BidStateAccount[];
  at: number;
}

let boxIndex: BoxIndex | null = null;
let boxIndexInFlight: Promise<BoxIndex> | null = null;

async function scanBoxIndex(): Promise<BoxIndex> {
  const [boxes, bids] = await Promise.all([
    fetchAccounts(DISCRIMINATOR_BASE58.BoxState, (pubkey, data) => decodeBoxState(pubkey, data)),
    fetchAccounts(DISCRIMINATOR_BASE58.BidState, (pubkey, data) => decodeBidState(pubkey, data)),
  ]);
  return { boxes, bids, at: Date.now() };
}

export async function loadBoxes(): Promise<{ boxes: BoxStateAccount[]; bids: BidStateAccount[] }> {
  if (!boxIndexInFlight) {
    boxIndexInFlight = scanBoxIndex()
      .then((next) => {
        boxIndex = next;
        return next;
      })
      .catch((error) => {
        if (boxIndex && Date.now() - boxIndex.at < BOXES_STALE_MS) {
          console.warn(
            `[marketplace] account scan unavailable, serving a ${Math.round((Date.now() - boxIndex.at) / 1000)}s-old index: ${
              error instanceof Error ? error.message : error
            }`,
          );
          return boxIndex;
        }
        throw error;
      })
      .finally(() => {
        boxIndexInFlight = null;
      });
  }

  const index = await boxIndexInFlight;
  return { boxes: index.boxes, bids: index.bids };
}

function bidsFor(bids: BidStateAccount[], nftMint: string): BidDto[] {
  return bids
    .filter((bid) => bid.nftMint === nftMint)
    .sort((a, b) => Number(b.amountLamports - a.amountLamports))
    .map((bid) => ({
      address: bid.address,
      bidder: bid.bidder,
      amountLamports: bid.amountLamports.toString(),
      amountSol: Number(bid.amountLamports) / 1e9,
      createdSlot: bid.createdSlot.toString(),
      createdAt: null,
    }));
}

function unlockProgress(startTs: number, durationSecs: number, now: number): number {
  if (startTs === 0 || durationSecs <= 0) return 0;
  return Math.min(1, Math.max(0, (now - startTs) / durationSecs));
}

/** Builds the API view of one box. Composition is always public. */
export async function toBoxDto(
  box: BoxStateAccount,
  bids: BidStateAccount[],
  now = Math.floor(Date.now() / 1000),
): Promise<BoxDto> {
  const boxBids = bidsFor(bids, box.nftMint);
  const progress = unlockProgress(Number(box.startTs), Number(box.durationSecs), now);
  const base: BoxDto = {
    nftMint: box.nftMint,
    boxAddress: box.address,
    owner: box.owner,
    name: getBoxName(box.nftMint),
    categoryId: box.categoryId,
    durationSecs: Number(box.durationSecs),
    startTs: Number(box.startTs),
    valueUsdCents: box.valueUsdCents.toString(),
    initialValueUsd: Number(box.valueUsdCents) / 100,
    currentValueUsd: null,
    unlockProgress: progress,
    seed: Buffer.from(box.seed).toString("hex"),
    bids: boxBids,
    highestBidLamports: boxBids[0]?.amountLamports ?? "0",
    addressBook: {},
  };

  const mints = box.tokens.map((token) => token.mint);
  const [meta, prices] = await Promise.all([getTokenMeta(mints), getTokenPricesUsd(mints)]);
  const addressBook: Record<string, string> = {};
  const tokens: BoxTokenDto[] = [];
  let currentValue = 0;
  const elapsed = elapsedSince(box.startTs, BigInt(now));

  for (const [index, token] of box.tokens.entries()) {
    const info = meta.get(token.mint);
    const decimals = await getDecimals(token.mint);
    const price = info?.priceUsd ?? prices.get(token.mint) ?? null;
    const symbol = info?.symbol ?? token.mint.slice(0, 4);
    if (info) addressBook[symbol] = token.mint;

    // Each token runs its own curve; the mirror of `claim_vested`.
    const vested = vestedAmount(token.totalAmount, elapsed, box.durationSecs, box.seed, index);
    const unlockedFraction =
      token.totalAmount > 0n ? Number(vested) / Number(token.totalAmount) : 0;
    const total = Number(token.totalAmount) / 10 ** decimals;
    const tokenValue = price === null ? null : total * price;
    if (tokenValue !== null) currentValue += tokenValue;

    tokens.push({
      mint: token.mint,
      symbol,
      name: info?.name ?? "SPL token",
      image: info?.image ?? null,
      decimals,
      totalAmount: token.totalAmount.toString(),
      claimedAmount: token.claimedAmount.toString(),
      claimableNow: (vested > token.claimedAmount ? vested - token.claimedAmount : 0n).toString(),
      weightBps: token.weightBps,
      priceUsd: price,
      valueUsd: tokenValue,
      progress,
      unlockedFraction,
      lockedFraction: 1 - unlockedFraction,
    });
  }

  return {
    ...base,
    tokens,
    currentValueUsd: currentValue > 0 ? currentValue : null,
    addressBook,
  };
}

export async function listBoxes(now?: number): Promise<BoxDto[]> {
  const clock = now ?? (await getChainTimestamp());
  const { boxes, bids } = await loadBoxes();
  const dtos = await Promise.all(boxes.map((box) => toBoxDto(box, bids, clock)));
  return dtos.sort((a, b) => (Number(b.startTs) || 0) - (Number(a.startTs) || 0));
}

export async function getBox(nftMint: string): Promise<BoxDto | null> {
  const [{ boxes, bids }, clock] = await Promise.all([loadBoxes(), getChainTimestamp()]);
  const box = boxes.find((candidate) => candidate.nftMint === nftMint);
  if (!box) return null;
  return toBoxDto(box, bids, clock);
}
