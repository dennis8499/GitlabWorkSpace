use std::collections::VecDeque;

pub struct CachedRead<V> {
    pub value: V,
    pub fetched_at: f64,
    pub expires_at: f64,
    bytes: u64,
}

/// A bounded cache ordered from least to most recently used.
pub struct ReadCache<K, V> {
    entries: VecDeque<(K, CachedRead<V>)>,
    capacity: usize,
    max_bytes: u64,
    bytes: u64,
}

impl<K: PartialEq, V> ReadCache<K, V> {
    pub fn new(capacity: usize, max_bytes: u64) -> Self {
        assert!(capacity > 0 && max_bytes > 0);
        Self {
            entries: VecDeque::new(),
            capacity,
            max_bytes,
            bytes: 0,
        }
    }

    pub fn get(&mut self, key: &K, now: f64) -> Option<&CachedRead<V>> {
        self.expire(now);
        let index = self.index_of(key)?;
        let entry = self.entries.remove(index)?;
        self.entries.push_back(entry);
        self.entries.back().map(|(_, entry)| entry)
    }

    pub fn store(&mut self, key: K, value: V, fetched_at: f64, lifetime_ms: f64, bytes: u64) {
        self.delete(&key);
        if bytes > self.max_bytes {
            return;
        }
        while self.entries.len() == self.capacity || bytes > self.max_bytes - self.bytes {
            if let Some((_, entry)) = self.entries.pop_front() {
                self.bytes -= entry.bytes;
            }
        }
        self.entries.push_back((
            key,
            CachedRead {
                value,
                fetched_at,
                expires_at: fetched_at + lifetime_ms,
                bytes,
            },
        ));
        self.bytes += bytes;
    }

    pub fn delete(&mut self, key: &K) {
        if let Some(index) = self.index_of(key)
            && let Some((_, entry)) = self.entries.remove(index)
        {
            self.bytes -= entry.bytes;
        }
    }

    pub fn expire(&mut self, now: f64) {
        self.entries.retain(|(_, entry)| {
            if entry.expires_at <= now {
                self.bytes -= entry.bytes;
                false
            } else {
                true
            }
        });
    }

    pub fn keys(&self) -> impl Iterator<Item = &K> {
        self.entries.iter().map(|(key, _)| key)
    }

    pub fn clear(&mut self) {
        self.entries.clear();
        self.bytes = 0;
    }

    fn index_of(&self, key: &K) -> Option<usize> {
        self.entries
            .iter()
            .position(|(candidate, _)| candidate == key)
    }
}
