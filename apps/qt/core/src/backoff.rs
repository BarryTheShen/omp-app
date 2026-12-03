//! How long the app waits before it tries the server again: at once the first time (a dropped link is usually back),
//! then doubling from half a second up to 15 seconds; a try that got in starts the count over.

use std::time::Duration;

const FIRST_MS: u64 = 500;
const LONGEST_MS: u64 = 15_000;

#[derive(Debug, Default, Clone)]
pub struct Backoff {
    failures: u32,
}

impl Backoff {
    /// The wait before the next try, counting this failure.
    pub fn next_wait(&mut self) -> Duration {
        let failures = self.failures;
        self.failures = self.failures.saturating_add(1);
        if failures == 0 {
            return Duration::ZERO;
        }
        let ms = FIRST_MS.saturating_mul(1u64 << (failures - 1).min(16));
        Duration::from_millis(ms.min(LONGEST_MS))
    }

    /// A try got in: the next failure waits nothing again.
    pub fn reset(&mut self) {
        self.failures = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn at_once_then_doubling_up_to_fifteen_seconds() {
        let mut backoff = Backoff::default();
        let waits: Vec<u64> = (0..9).map(|_| backoff.next_wait().as_millis() as u64).collect();
        assert_eq!(waits, [0, 500, 1000, 2000, 4000, 8000, 15000, 15000, 15000]);
    }

    #[test]
    fn a_try_that_got_in_starts_over() {
        let mut backoff = Backoff::default();
        for _ in 0..5 {
            backoff.next_wait();
        }
        backoff.reset();
        assert_eq!(backoff.next_wait(), Duration::ZERO);
        assert_eq!(backoff.next_wait(), Duration::from_millis(500));
    }

    #[test]
    fn many_failures_do_not_overflow() {
        let mut backoff = Backoff::default();
        for _ in 0..10_000 {
            assert!(backoff.next_wait() <= Duration::from_millis(LONGEST_MS));
        }
    }
}
