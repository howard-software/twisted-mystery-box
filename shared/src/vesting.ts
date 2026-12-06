/**
 * Linear unlock schedule — the mirror of `curves.rs`.
 *
 * Every token in a box unlocks at the same rate:
 * `vested = total * elapsed / duration`, integer maths, no seed, no guard rails.
 */
export const PRECISION = 1_000_000_000n;

/** Fraction unlocked at `elapsedSecs` into a `durationSecs` window (0..1). */
export function unlockedFraction(
  elapsedSecs: bigint | number,
  durationSecs: bigint | number,
): number {
  const elapsed = typeof elapsedSecs === "bigint" ? elapsedSecs : BigInt(Math.floor(elapsedSecs));
  const duration =
    typeof durationSecs === "bigint" ? durationSecs : BigInt(Math.floor(durationSecs));
  if (elapsed <= 0n || duration <= 0n) return 0;
  if (elapsed >= duration) return 1;
  return Number(elapsed) / Number(duration);
}

/** Amount claimable `elapsedSecs` into a `durationSecs` box. */
export function vestedAmount(
  total: bigint,
  elapsedSecs: bigint | number,
  durationSecs: bigint | number,
): bigint {
  const elapsed = typeof elapsedSecs === "bigint" ? elapsedSecs : BigInt(Math.floor(elapsedSecs));
  const duration =
    typeof durationSecs === "bigint" ? durationSecs : BigInt(Math.floor(durationSecs));
  if (elapsed <= 0n || duration <= 0n) return 0n;
  if (elapsed >= duration) return total;
  return (total * elapsed) / duration;
}

export interface SchedulePoint {
  /** Percentage of the vesting window elapsed (0..100). */
  t: number;
  /** Percentage of the supply unlocked (0..100). */
  unlocked: number;
}

/** The schedule is a straight line — handy for the chart. */
export function sampleSchedule(points = 2): SchedulePoint[] {
  const out: SchedulePoint[] = [];
  for (let i = 0; i <= points; i += 1) {
    const t = (i / points) * 100;
    out.push({ t, unlocked: t });
  }
  return out;
}

export interface VestingState {
  progress: number;
  unlockedFraction: number;
  lockedFraction: number;
}

export function describeVesting(
  startTs: bigint,
  durationSecs: bigint,
  nowSecs: bigint,
): VestingState {
  const elapsed = startTs > 0n && nowSecs > startTs ? nowSecs - startTs : 0n;
  const progress = unlockedFraction(elapsed, durationSecs);
  return { progress, unlockedFraction: progress, lockedFraction: 1 - progress };
}
