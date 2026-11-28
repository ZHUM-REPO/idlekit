//! Locks that outlive a fault.
//!
//! A panic while a `Mutex` is held marks it poisoned, and every
//! `lock().unwrap()` on it afterwards panics as well: one fault in one place
//! would fail every later use of the same data (the settings, the kept
//! prices, a session) until IdleKit was started anew. What these locks
//! guard is changed in small steps, and is as good to use after a fault as
//! it was before; the fault itself is in the log.

use std::sync::{Mutex, MutexGuard, PoisonError};

pub trait Locked<T: ?Sized> {
    /// The lock, whether or not a fault happened while it was held before.
    fn locked(&self) -> MutexGuard<'_, T>;
}

impl<T: ?Sized> Locked<T> for Mutex<T> {
    fn locked(&self) -> MutexGuard<'_, T> {
        self.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_lock_is_still_given_after_a_fault_while_it_was_held() {
        let kept = std::sync::Arc::new(Mutex::new(vec![1, 2]));
        let other = kept.clone();
        let fault = std::thread::spawn(move || {
            let mut list = other.locked();
            list.push(3);
            panic!("a fault");
        })
        .join();
        assert!(fault.is_err() && kept.is_poisoned());
        assert_eq!(*kept.locked(), [1, 2, 3]);
    }
}
