import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout } from 'node:timers/promises';
import { test } from 'node:test';
import { createClient } from 'redis';
import { createApp } from '../dist/app.js';
import { createHotelCache } from '../dist/cache/hotel-cache.js';
import { createHotelService } from '../dist/hotels/services.js';
import { createMockSuppliers } from '../dist/suppliers/mock-suppliers.js';

async function startApi(t, cache, suppliers, redis) {
  const app = createApp(createHotelService(cache, suppliers), redis);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  return path => fetch(`http://127.0.0.1:${server.address().port}${path}`);
}

const unavailableRedis = {
  async ping() { throw new Error('Redis disconnected'); },
};
const unavailableCache = {
  async read() { throw new Error('Redis disconnected'); },
  async write() { throw new Error('Redis disconnected'); },
};

test('validates inputs and serves filtered offers when Redis is down', async t => {
  const get = await startApi(t, unavailableCache, createMockSuppliers(), unavailableRedis);
  for (const query of ['', '?city=london&city=delhi', '?city=london&minPrice=abc', '?city=london&minPrice=120&maxPrice=100']) {
    const invalid = await get(`/api/hotels${query}`);
    assert.equal(invalid.status, 400);
    await invalid.json();
  }

  const health = await get('/health');
  assert.equal(health.status, 503);
  assert.deepEqual(await health.json(), { service: 'ok', redis: 'unavailable' });

  const response = await get('/api/hotels?city=London&minPrice=125&maxPrice=125');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-degraded-suppliers'), null);
  const { hotels } = await response.json();
  assert.deepEqual(hotels.map(({ name, supplier, price }) => [name, supplier, price]), [
    ['Regent Hotel', 'B', 125],
  ]);
});

test('starts both suppliers before waiting for either', async t => {
  let releaseA;
  const waitForB = new Promise(resolve => { releaseA = resolve; });
  const suppliers = [
    { id: 'A', async getOffers() { await waitForB; return []; } },
    { id: 'B', async getOffers() { releaseA(); return []; } },
  ];
  const get = await startApi(t, unavailableCache, suppliers, unavailableRedis);
  const response = await get('/api/hotels?city=london');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-degraded-suppliers'), null);
  assert.deepEqual(await response.json(), { city: 'london', hotels: [] });
});

test('returns available offers on supplier timeout and flags a full supplier outage', async t => {
  const get = await startApi(t, unavailableCache, createMockSuppliers({ B: 'timeout' }), unavailableRedis);
  const partial = await get('/api/hotels?city=london');
  assert.equal(partial.status, 200);
  assert.equal(partial.headers.get('x-degraded-suppliers'), 'B');
  const { hotels } = await partial.json();
  assert.ok(hotels.length > 0);
  assert.ok(hotels.every(offer => offer.supplier === 'A'));

  const getDuringOutage = await startApi(t, unavailableCache, createMockSuppliers({ A: 'fail', B: 'fail' }), unavailableRedis);
  const outage = await getDuringOutage('/api/hotels?city=london');
  assert.equal(outage.status, 503);
  assert.equal(outage.headers.get('x-degraded-suppliers'), 'A, B');
  assert.deepEqual(await outage.json(), { error: 'All suppliers are unavailable' });
});

test('uses Redis for warm ranges, empty results and partial snapshots', {
  skip: !process.env.TEST_REDIS_URL && 'Set TEST_REDIS_URL to an isolated Redis instance',
}, async t => {
  const redis = createClient({ url: process.env.TEST_REDIS_URL, socket: { reconnectStrategy: false } });
  redis.on('error', () => {});
  await redis.connect();
  const keys = ['london', 'delhi', 'unknown'].flatMap(city =>
    ['prices', 'offers'].map(part => `hotels:v1:${city}:${part}`));
  await redis.del(keys);
  t.after(async () => {
    await redis.del(keys);
    redis.destroy();
  });

  const cache = createHotelCache(redis);
  let calls = 0;
  let failB = false;
  const suppliers = createMockSuppliers().map(({ id, getOffers }) => ({
    id,
    async getOffers(city, signal) {
      calls++;
      if (id === 'B' && failB) throw new Error('Supplier B failed');
      return getOffers(city, signal);
    },
  }));
  const get = await startApi(t, cache, suppliers, redis);
  const health = await get('/health');
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { service: 'ok', redis: 'ok' });

  const london = '/api/hotels?city=%20LoNDoN%20';
  const first = await get(london);
  assert.equal(first.status, 200);
  const complete = await first.json();
  assert.equal(calls, 2);
  assert.deepEqual(complete.hotels.map(({ name, supplier, price }) => [name, supplier, price]), [
    ['City Inn', 'A', 95],
    ['Regent Hotel', 'B', 125],
    ['Riverside Hotel', 'B', 130],
    ['Park Hotel', 'B', 175],
  ]);
  assert.equal(await redis.type(keys[0]), 'zset');
  assert.equal(await redis.type(keys[1]), 'hash');

  const range = await get(`${london}&minPrice=125&maxPrice=130`);
  assert.deepEqual((await range.json()).hotels, complete.hotels.slice(1, 3));
  const noMatches = await get(`${london}&maxPrice=0`);
  assert.deepEqual((await noMatches.json()).hotels, []);
  assert.equal(calls, 2);

  for (let request = 0; request < 2; request++) {
    const empty = await get('/api/hotels?city=unknown');
    assert.deepEqual(await empty.json(), { city: 'unknown', hotels: [] });
  }
  assert.equal(calls, 4);

  failB = true;
  const delhi = '/api/hotels?city=delhi&minPrice=0';
  for (let request = 0; request < 2; request++) {
    const partial = await get(delhi);
    assert.equal(partial.status, 200);
    assert.equal(partial.headers.get('x-degraded-suppliers'), 'B');
    const { hotels } = await partial.json();
    assert.ok(hotels.length > 0);
    assert.ok(hotels.every(offer => offer.supplier === 'A'));
  }
  assert.equal(calls, 6);
  assert.ok(await redis.pTTL(keys[1]) > 30_000);
  const partialTtl = await redis.pTTL(keys[3]);
  assert.ok(partialTtl > 0 && partialTtl <= 5_000);

  failB = false;
  await redis.pExpire(keys[3], 1);
  await setTimeout(10);
  const recovered = await get(delhi);
  assert.equal(recovered.headers.get('x-degraded-suppliers'), null);
  assert.ok((await recovered.json()).hotels.some(offer => offer.supplier === 'B'));
  assert.equal(calls, 8);
});
