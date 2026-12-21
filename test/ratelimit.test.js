import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter } from '../src/ratelimit.js';

beforeEach(() => mock.timers.enable({ apis: ['Date'], now: 0 }));
afterEach(() => mock.timers.reset());

test('buckets of clients that went away are dropped', () => {
  const limiter = createRateLimiter({ capacity: 2, windowMs: 1000 });
  for (let i = 0; i < 100; i++) limiter.take(`client-${i}`);
  assert.equal(limiter.buckets.size, 100);

  mock.timers.tick(1000);
  limiter.take('new-client');
  assert.deepEqual([...limiter.buckets.keys()], ['new-client']);
});

test('a client that is still over its budget is not forgotten', () => {
  const limiter = createRateLimiter({ capacity: 2, windowMs: 1000 });
  mock.timers.tick(999);
  assert.equal(limiter.take('busy'), true);
  assert.equal(limiter.take('busy'), true);
  assert.equal(limiter.take('busy'), false);

  mock.timers.tick(1); // the cleanup runs on this call
  assert.equal(limiter.take('busy'), false);
});
