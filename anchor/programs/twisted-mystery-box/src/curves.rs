//! Linear unlock schedule.
//!
//! Every token in a box vests at the same rate: `total * elapsed / duration`.
//! Mirrored in `shared/src/vesting.ts`.

/// Amount claimable `elapsed_secs` into a `duration_secs` box.
///
/// u128 intermediate so a large supply cannot overflow, and the schedule is
/// exactly linear: at half the duration, half of every token is unlocked.
pub fn vested_amount(total: u64, elapsed_secs: i64, duration_secs: i64) -> u64 {
    if elapsed_secs <= 0 || duration_secs <= 0 {
        return 0;
    }
    if elapsed_secs >= duration_secs {
        return total;
    }
    ((total as u128 * elapsed_secs as u128) / duration_secs as u128) as u64
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nothing_before_start() {
        assert_eq!(vested_amount(1_000_000, 0, 100), 0);
        assert_eq!(vested_amount(1_000_000, -5, 100), 0);
    }

    #[test]
    fn half_at_half_time() {
        assert_eq!(vested_amount(1_000_000, 50, 100), 500_000);
        assert_eq!(vested_amount(999, 50, 100), 499);
    }

    #[test]
    fn everything_after_the_window() {
        assert_eq!(vested_amount(1_000_000, 100, 100), 1_000_000);
        assert_eq!(vested_amount(1_000_000, 500, 100), 1_000_000);
    }

    #[test]
    fn monotonic() {
        let mut previous = 0;
        for step in 0..=100 {
            let vested = vested_amount(9_999_999, step, 100);
            assert!(vested >= previous, "not monotonic at {step}");
            previous = vested;
        }
        assert_eq!(previous, 9_999_999);
    }
}
