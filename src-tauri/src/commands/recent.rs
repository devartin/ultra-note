//! A bounded map for the session caches (ledgers, rows, layouts, portfolios).

use std::collections::HashMap;

/// The cap of a cache the whole process shares: `cap`, or far more in unit tests, where every test has its own vault
/// and one test's apps must not push another's out.
#[must_use]
pub const fn session_cap(cap: usize) -> usize {
    if cfg!(test) { 4_096 } else { cap }
}

/// Values by id. When it is full, a new entry takes the place of the one used longest ago; the others stay, so one
/// app more than the limit costs that app's reload, not a reload of every app.
pub struct Recent<V> {
    cap: usize,
    clock: u64,
    map: HashMap<String, (u64, V)>,
}

impl<V> Recent<V> {
    /// An empty map of at most `cap` entries (at least one).
    #[must_use]
    pub fn new(cap: usize) -> Self {
        Self {
            cap: cap.max(1),
            clock: 0,
            map: HashMap::new(),
        }
    }

    /// The entry of `id`, now the most recently used.
    pub fn get(&mut self, id: &str) -> Option<&V> {
        self.clock += 1;
        let now = self.clock;
        self.map.get_mut(id).map(|(used, v)| {
            *used = now;
            &*v
        })
    }

    /// Takes the entry of `id` out.
    pub fn remove(&mut self, id: &str) -> Option<V> {
        self.map.remove(id).map(|(_, v)| v)
    }

    /// Stores `v` as the most recently used entry, in place of `id`'s old one or, when full, the one used longest ago.
    pub fn insert(&mut self, id: String, v: V) {
        if !self.map.contains_key(&id) {
            while self.map.len() >= self.cap {
                let oldest = self
                    .map
                    .iter()
                    .min_by_key(|(_, (used, _))| *used)
                    .map(|(k, _)| k.clone());
                let Some(k) = oldest else { break };
                self.map.remove(&k);
            }
        }
        self.clock += 1;
        self.map.insert(id, (self.clock, v));
    }

    /// Drops everything (vault lock).
    pub fn clear(&mut self) {
        self.map.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_full_map_drops_only_the_entry_used_longest_ago() {
        let mut m = Recent::new(3);
        for k in ["money", "tax", "portfolio"] {
            m.insert(k.to_owned(), k.len());
        }
        assert_eq!(m.get("money"), Some(&5));
        m.insert("second-money".to_owned(), 12);
        assert_eq!(m.get("tax"), None, "the one used longest ago went");
        assert_eq!(m.get("money"), Some(&5));
        assert_eq!(m.get("portfolio"), Some(&9));
        // Storing an entry again, or one that was taken out, pushes nothing out.
        m.insert("money".to_owned(), 6);
        let v = m.remove("portfolio").unwrap();
        m.insert("portfolio".to_owned(), v);
        assert_eq!(m.get("money"), Some(&6));
        assert_eq!(m.get("second-money"), Some(&12));
        assert_eq!(m.get("portfolio"), Some(&9));
        m.clear();
        assert_eq!(m.get("money"), None);
    }
}
