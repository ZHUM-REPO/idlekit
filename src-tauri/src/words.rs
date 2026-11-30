//! Counts in words, for the window and the log: "1 game", "3 games", never
//! "3 game(s)".

/// A count, whatever kind of whole number holds it.
pub trait Number: Copy {
    fn get(self) -> u64;
}
impl Number for usize {
    fn get(self) -> u64 {
        self as u64
    }
}
impl Number for u32 {
    fn get(self) -> u64 {
        self.into()
    }
}
impl Number for u64 {
    fn get(self) -> u64 {
        self
    }
}

/// "1 game", "3 games": the word gets an "s" for any number but one.
pub fn count(n: impl Number, one: &str) -> String {
    let n = n.get();
    if n == 1 {
        format!("1 {one}")
    } else {
        format!("{n} {one}s")
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn counts_read_as_words() {
        assert_eq!(super::count(1u32, "game"), "1 game");
        assert_eq!(super::count(0u32, "game"), "0 games");
        assert_eq!(super::count(32usize, "game"), "32 games");
        assert_eq!(super::count(2u32, "order book"), "2 order books");
        assert_eq!(super::count(1u64, "open achievement list"), "1 open achievement list");
    }
}
