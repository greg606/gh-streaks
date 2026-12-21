// Dependency-free per-key token-bucket rate limiter.
// Default: 30 requests per 60 seconds, refilling continuously.

export function createRateLimiter({ capacity = 30, windowMs = 60_000 } = {}) {
  const buckets = new Map();
  const ratePerMs = capacity / windowMs;
  let lastSweep = Date.now();

  function take(key) {
    const now = Date.now();
    if (now - lastSweep >= windowMs) {
      lastSweep = now;
      sweep();
    }
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { tokens: capacity, last: now };
      buckets.set(key, bucket);
    }
    bucket.tokens = Math.min(capacity, bucket.tokens + (now - bucket.last) * ratePerMs);
    bucket.last = now;
    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      return true;
    }
    return false;
  }

  // Drop idle buckets so the map does not grow unbounded. A bucket idle for a
  // full window has refilled, so forgetting it does not change any decision.
  function sweep() {
    const now = Date.now();
    for (const [key, bucket] of buckets) {
      if (now - bucket.last >= windowMs) buckets.delete(key);
    }
  }

  return { take, buckets };
}
