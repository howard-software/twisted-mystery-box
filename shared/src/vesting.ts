/**
 * Twisted unlock schedules — the mirror of `curves.rs`.
 *
 * Every token gets its own curve, derived from the box seed and the token's
 * index: five seeded segments joined with straight lines, weighted by duration
 * and by amount. The result is non-decreasing, starts at zero and lands exactly
 * on the token's total at the end of the window, but the path in between is the
 * box's own.
 *
 * Integer maths throughout (`BigInt` where the Rust side uses `u128`), so the
 * numbers here match what `claim_vested` pays out to the base unit.
 */
import { sha256 } from "@noble/hashes/sha2.js";

/** Segments per token; each consumes two bytes of the sub-seed. */
export const SEGMENTS = 5;

/** Seconds an unlock window has run, clamped at zero. */
export function elapsedSince(startTs: bigint | number, nowSecs: bigint | number): bigint {
  const start = BigInt(Math.floor(Number(startTs)));
  const now = BigInt(Math.floor(Number(nowSecs)));
  return start > 0n && now > start ? now - start : 0n;
}

/** Sub-seed for one token: `sha256(seed ‖ index)`. */
export function tokenSeed(seed: Uint8Array, index: number): Uint8Array {
  const input = new Uint8Array(33);
  input.set(seed.subarray(0, 32), 0);
  input[32] = index & 0xff;
  return sha256(input);
}

/** Segment (duration, amount) weights — the mirror of `curves::weights`. */
function weights(sub: Uint8Array): { durations: number[]; amounts: number[] } {
  const durations: number[] = [];
  const amounts: number[] = [];
  let amountTotal = 0;

  for (let i = 0; i < SEGMENTS; i += 1) {
    durations.push(1 + ((sub[i * 2] ?? 0) % 9));
    const amount = (sub[i * 2 + 1] ?? 0) % 10;
    amounts.push(amount);
    amountTotal += amount;
  }

  if (amountTotal === 0) {
    for (let i = 0; i < SEGMENTS; i += 1) amounts[i] = 1;
  }

  return { durations, amounts };
}

/**
 * Amount vested `elapsedSecs` into a `durationSecs` window.
 *
 * `total` is the token's whole allocation; the result never exceeds it, never
 * decreases with time, and equals it at and after the end of the window.
 */
export function vestedAmount(
  total: bigint,
  elapsedSecs: bigint | number,
  durationSecs: bigint | number,
  seed: Uint8Array,
  index: number,
): bigint {
  const elapsed = typeof elapsedSecs === "bigint" ? elapsedSecs : BigInt(Math.floor(elapsedSecs));
  const duration =
    typeof durationSecs === "bigint" ? durationSecs : BigInt(Math.floor(durationSecs));

  if (total <= 0n || elapsed <= 0n || duration <= 0n) return 0n;
  if (elapsed >= duration) return total;

  const { durations, amounts } = weights(tokenSeed(seed, index));
  const durationTotal = BigInt(durations.reduce((sum, value) => sum + value, 0));
  const amountTotal = BigInt(amounts.reduce((sum, value) => sum + value, 0));

  let timeAcc = 0;
  let amountAcc = 0;
  let previousTime = 0n;
  let previousAmount = 0n;

  for (let i = 0; i < SEGMENTS; i += 1) {
    timeAcc += durations[i] ?? 0;
    amountAcc += amounts[i] ?? 0;

    const segmentEnd = (duration * BigInt(timeAcc)) / durationTotal;
    const segmentAmount = (total * BigInt(amountAcc)) / amountTotal;

    if (elapsed <= segmentEnd) {
      const span = segmentEnd - previousTime;
      if (span === 0n) return segmentAmount;
      const delta = ((segmentAmount - previousAmount) * (elapsed - previousTime)) / span;
      return previousAmount + delta;
    }

    previousTime = segmentEnd;
    previousAmount = segmentAmount;
  }

  return total;
}

/**
 * Seconds elapsed when `target` base units had vested — `vestedAmount` inverted.
 *
 * `vestedAmount` is non-decreasing, so a binary search finds the earliest second
 * the curve reaches `target`. A harvest records `claimed_amount = vested(t)`, so
 * this is when that harvest happened (earlier than it if the curve is flat over
 * the interval). Returns null when there is nothing to invert.
 */
export function elapsedForVested(
  total: bigint,
  target: bigint,
  durationSecs: bigint | number,
  seed: Uint8Array,
  index: number,
): bigint | null {
  const duration =
    typeof durationSecs === "bigint" ? durationSecs : BigInt(Math.floor(durationSecs));
  if (total <= 0n || target <= 0n || duration <= 0n || target > total) return null;

  // Invariant: vested(lo) < target <= vested(hi). A curve can plateau at `total`
  // before the window ends, so even the full amount has to be searched for.
  let lo = 0n;
  let hi = duration;
  while (lo + 1n < hi) {
    const mid = (lo + hi) / 2n;
    if (vestedAmount(total, mid, duration, seed, index) >= target) hi = mid;
    else lo = mid;
  }
  return hi;
}

export interface SchedulePoint {
  /** Percentage of the vesting window elapsed (0..100). */
  t: number;
  /** Percentage of the supply unlocked (0..100). */
  unlocked: number;
}

/** Samples one token's curve for the chart. */
export function sampleSchedule(
  seed: Uint8Array,
  index: number,
  durationSecs: bigint | number,
  total: bigint,
  points = 100,
): SchedulePoint[] {
  const out: SchedulePoint[] = [];
  const duration =
    typeof durationSecs === "bigint" ? durationSecs : BigInt(Math.floor(durationSecs));
  for (let step = 0; step <= points; step += 1) {
    const t = (step / points) * 100;
    const elapsed = (duration * BigInt(step)) / BigInt(points);
    const unlocked =
      total > 0n ? Number(vestedAmount(total, elapsed, duration, seed, index)) / Number(total) : 0;
    out.push({ t, unlocked: unlocked * 100 });
  }
  return out;
}
