//! Twisted unlock schedules.
//!
//! Every token gets its own curve: the window and the total are fixed, the path
//! between them is not. The box carries a seed committed at creation, each token
//! derives a sub-seed from it plus its index, and the same seed can never be
//! rolled twice — so two boxes of the same size look nothing alike.
//!
//! The shape is five seeded segments joined with straight lines. Segment
//! durations run 1..=9 units of the window and amounts 0..=9 units of the
//! supply, so a token can be front-loaded, back-loaded, or hold flat and then
//! burst. The curve is non-decreasing by construction and exact at both ends:
//! nothing at the start, the whole amount at the end.
//!
//! Mirrored in `shared/src/vesting.ts`; keep the two in lockstep.

use solana_sha256_hasher::hash;

/// Segments per token. Each one consumes two bytes of the sub-seed.
pub const SEGMENTS: usize = 5;
const _: () = assert!(SEGMENTS * 2 <= 32);

/// Sub-seed for one token of a box: `sha256(seed ‖ index)`.
pub fn token_seed(seed: &[u8; 32], index: u8) -> [u8; 32] {
    let mut input = [0u8; 33];
    input[..32].copy_from_slice(seed);
    input[32] = index;
    hash(&input).to_bytes()
}

/// Segment (duration, amount) weights for one token.
///
/// The bytes are uniform, so `% 9` / `% 10` is unbiased enough for a curve and
/// keeps the maths integer-only. A token whose amounts all roll zero would be a
/// flat line that never pays, so that case is lifted to one unit each.
fn weights(sub: &[u8; 32]) -> ([u64; SEGMENTS], [u64; SEGMENTS]) {
    let mut durations = [0u64; SEGMENTS];
    let mut amounts = [0u64; SEGMENTS];
    let mut amount_total = 0u64;

    for i in 0..SEGMENTS {
        durations[i] = 1 + (sub[i * 2] as u64 % 9);
        amounts[i] = sub[i * 2 + 1] as u64 % 10;
        amount_total += amounts[i];
    }

    if amount_total == 0 {
        for amount in amounts.iter_mut() {
            *amount = 1;
        }
    }

    (durations, amounts)
}

/// Amount vested `elapsed_secs` into a `duration_secs` window.
///
/// `total` is the token's whole allocation; the result never exceeds it, never
/// decreases with time, and reaches it exactly at the end of the window.
pub fn vested_amount(
    total: u64,
    elapsed_secs: i64,
    duration_secs: i64,
    seed: &[u8; 32],
    index: u8,
) -> u64 {
    if total == 0 || elapsed_secs <= 0 || duration_secs <= 0 {
        return 0;
    }
    if elapsed_secs >= duration_secs {
        return total;
    }

    let sub = token_seed(seed, index);
    let (durations, amounts) = weights(&sub);

    let duration = duration_secs as u64;
    let elapsed = elapsed_secs as u64;
    let duration_total: u64 = durations.iter().sum();
    let amount_total: u64 = amounts.iter().sum();

    let mut time_acc = 0u64;
    let mut amount_acc = 0u64;
    let mut previous_time = 0u64;
    let mut previous_amount = 0u128;

    for i in 0..SEGMENTS {
        time_acc += durations[i];
        amount_acc += amounts[i];

        // Both are floors, so the last segment lands exactly on `total`.
        let segment_end = (duration as u128 * time_acc as u128 / duration_total as u128) as u64;
        let segment_amount = total as u128 * amount_acc as u128 / amount_total as u128;

        if elapsed <= segment_end {
            let span = segment_end.saturating_sub(previous_time);
            if span == 0 {
                // A segment shorter than a second rounds to nothing: step it.
                return segment_amount as u64;
            }
            let into_segment = (elapsed - previous_time) as u128;
            let delta = (segment_amount - previous_amount) * into_segment / span as u128;
            return (previous_amount + delta) as u64;
        }

        previous_time = segment_end;
        previous_amount = segment_amount;
    }

    total
}

#[cfg(test)]
mod tests {
    use super::*;

    const SEED: [u8; 32] = [7u8; 32];

    #[test]
    fn nothing_before_the_window() {
        assert_eq!(vested_amount(1_000_000, 0, 100, &SEED, 0), 0);
        assert_eq!(vested_amount(1_000_000, -5, 100, &SEED, 0), 0);
        assert_eq!(vested_amount(0, 50, 100, &SEED, 0), 0);
    }

    #[test]
    fn everything_after_the_window() {
        for index in 0..4u8 {
            assert_eq!(vested_amount(1_000_000, 100, 100, &SEED, index), 1_000_000);
            assert_eq!(vested_amount(1_000_000, 100_000, 100, &SEED, index), 1_000_000);
        }
    }

    #[test]
    fn monotonic_and_bounded() {
        for index in 0..4u8 {
            for seed_byte in [0u8, 7, 42, 200, 255] {
                let seed = [seed_byte; 32];
                let mut previous = 0;
                for step in 0..=1000 {
                    let vested = vested_amount(9_999_999, step, 1000, &seed, index);
                    assert!(vested >= previous, "not monotonic at {step} (index {index})");
                    assert!(vested <= 9_999_999);
                    previous = vested;
                }
                assert_eq!(previous, 9_999_999);
            }
        }
    }

    #[test]
    fn deterministic() {
        for step in [1, 25, 50, 75, 99] {
            assert_eq!(
                vested_amount(1_234_567, step, 100, &SEED, 2),
                vested_amount(1_234_567, step, 100, &SEED, 2)
            );
        }
    }

    #[test]
    fn every_token_twists_differently() {
        let samples: Vec<Vec<u64>> = (0..4u8)
            .map(|index| {
                (1..100)
                    .step_by(7)
                    .map(|step| vested_amount(1_000_000, step, 100, &SEED, index))
                    .collect()
            })
            .collect();
        assert_ne!(samples[0], samples[1]);
        assert_ne!(samples[1], samples[2]);
        assert_ne!(samples[0], samples[3]);
    }

    #[test]
    fn a_different_seed_twists_differently() {
        let other = [9u8; 32];
        let first: Vec<u64> = (1..100)
            .step_by(7)
            .map(|step| vested_amount(1_000_000, step, 100, &SEED, 0))
            .collect();
        let second: Vec<u64> = (1..100)
            .step_by(7)
            .map(|step| vested_amount(1_000_000, step, 100, &other, 0))
            .collect();
        assert_ne!(first, second);
    }

    #[test]
    fn not_a_straight_line() {
        // The whole point of the twist: the curve is nowhere near linear.
        let total = 1_000_000u64;
        let curved: Vec<i128> = (0..=100)
            .map(|step| vested_amount(total, step, 100, &SEED, 0) as i128)
            .collect();
        let linear: Vec<i128> = (0..=100)
            .map(|step| (total as i128 * step as i128) / 100)
            .collect();
        let worst = curved
            .iter()
            .zip(linear.iter())
            .map(|(a, b)| (a - b).abs())
            .max()
            .unwrap();
        assert!(worst > (total as i128) / 10, "curve is too close to linear");
    }
}
