#[derive(Debug, PartialEq, Eq)]
pub enum Limit {
    Requests,
    Bytes,
    Time,
}

impl Limit {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Requests => "requests",
            Self::Bytes => "bytes",
            Self::Time => "time",
        }
    }
}

pub struct RequestBudget {
    pub requests: f64,
    pub bytes: f64,
    pub deadline: f64,
    pub sent: f64,
    pub received: f64,
}

impl RequestBudget {
    pub fn new(requests: f64, bytes: f64, timeout_ms: f64, now: f64) -> Option<Self> {
        const MAX_SAFE_INTEGER: f64 = 9_007_199_254_740_991.0;
        let valid = [requests, bytes, timeout_ms]
            .into_iter()
            .all(|value| (1.0..=MAX_SAFE_INTEGER).contains(&value) && value.fract() == 0.0);
        valid.then_some(Self {
            requests,
            bytes,
            deadline: now + timeout_ms,
            sent: 0.0,
            received: 0.0,
        })
    }

    pub fn reserve(&mut self, now: f64, aborted: bool) -> Result<(), Limit> {
        if aborted || now >= self.deadline {
            return Err(Limit::Time);
        }
        if self.sent >= self.requests {
            return Err(Limit::Requests);
        }
        if self.received >= self.bytes {
            return Err(Limit::Bytes);
        }
        self.sent += 1.0;
        Ok(())
    }

    pub fn consume(&mut self, bytes: f64) -> Result<(), Limit> {
        self.received += bytes;
        if self.received > self.bytes {
            return Err(Limit::Bytes);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_only_reserved_requests_and_blocks_reads_at_the_deadline() {
        let mut budget = RequestBudget::new(2.0, 8.0, 100.0, 50.0).unwrap();
        assert_eq!(budget.reserve(149.0, false), Ok(()));
        assert_eq!(budget.consume(8.0), Ok(()));
        assert_eq!(budget.reserve(149.0, false), Err(Limit::Bytes));
        assert_eq!(budget.consume(1.0), Err(Limit::Bytes));
        assert_eq!(budget.reserve(150.0, false), Err(Limit::Time));
        assert_eq!((budget.sent, budget.received), (1.0, 9.0));
    }
}
