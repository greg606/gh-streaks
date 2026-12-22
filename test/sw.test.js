import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
const ORIGIN = 'https://app.test';

// Run the worker with in-memory caches and a swappable network.
function loadWorker(network) {
  const handlers = {};
  const store = new Map();
  const key = (r) => new URL(typeof r === 'string' ? r : r.url, ORIGIN).href;
  const cache = {
    addAll: async (urls) => {
      for (const u of urls) store.set(key(u), await network(u));
    },
    put: async (r, response) => void store.set(key(r), response),
  };
  vm.runInNewContext(source, {
    URL,
    Response,
    fetch: async (r) => network(typeof r === 'string' ? r : r.url),
    caches: {
      open: async () => cache,
      keys: async () => [],
      match: async (r) => store.get(key(r))?.clone(),
    },
    self: {
      location: { origin: ORIGIN },
      addEventListener: (type, fn) => (handlers[type] = fn),
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
    },
  });

  // Returns undefined when the worker leaves the request to the browser.
  async function dispatch(type, request) {
    const pending = [];
    let response;
    handlers[type]({
      request,
      waitUntil: (p) => pending.push(p),
      respondWith: (p) => (response = p),
    });
    const result = await response;
    await Promise.all(pending);
    return result;
  }
  return {
    install: () => dispatch('install'),
    get: (path) => dispatch('fetch', { method: 'GET', url: ORIGIN + path, mode: 'cors' }),
  };
}

function basic(body) {
  const res = new Response(body);
  Object.defineProperty(res, 'type', { value: 'basic' });
  return res;
}

test('a new deploy reaches a client that already has the old files cached', async () => {
  let version = 'old';
  const sw = loadWorker(() => basic(version));
  await sw.install();
  version = 'new';
  assert.equal(await (await sw.get('/js/app.js')).text(), 'new');
});

test('offline, the last files seen are served, whatever the query string', async () => {
  let online = true;
  let version = 'old';
  const sw = loadWorker(() => {
    if (!online) throw new TypeError('offline');
    return basic(version);
  });
  await sw.install();
  version = 'new';
  await sw.get('/?user=octocat');
  online = false;
  assert.equal(await (await sw.get('/?user=someone-else')).text(), 'new');
  assert.equal(await (await sw.get('/js/app.js')).text(), 'old');
});

test('API, auth, badge and health requests are not intercepted', async () => {
  const sw = loadWorker(() => basic('x'));
  for (const path of ['/api/config', '/auth/login', '/badge/octocat.svg', '/healthz']) {
    assert.equal(await sw.get(path), undefined, path);
  }
});
