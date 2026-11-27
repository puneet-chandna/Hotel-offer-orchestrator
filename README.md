# Hotel Offer Orchestrator

A Node.js and TypeScript API that combines hotel prices from two mock suppliers. The fixtures cover London and Delhi and use USD per night. Other cities return an empty list.

## Run it

```sh
docker compose up --build --wait
curl -s http://localhost:3000/health
curl -s 'http://localhost:3000/api/hotels?city=london'
curl -s 'http://localhost:3000/api/hotels?city=london&minPrice=125&maxPrice=130'
```

Set `APP_PORT` before running Compose if port 3000 is busy. Redis runs on the Compose network. Stop both containers with `docker compose down`.

For local development, start Redis separately and run the API with Node.js 24 or later. The default Redis URL is `redis://127.0.0.1:6379`. Set `REDIS_URL` or `PORT` to override the defaults.

```sh
npm ci
npm run dev
```

## API

- `GET /api/hotels?city=london` returns `{ "city": "london", "hotels": [...] }`, with one offer per hotel in ascending price order. Each offer includes `name`, `price`, `commissionRate` as a decimal fraction, and `supplier` (`A` or `B`). London’s City Inn demonstrates the lower price winning, and Regent Hotel demonstrates the higher commission winning at the same price.
- `minPrice` and `maxPrice` are optional, inclusive bounds. Supply either or both as non-negative decimals. A missing or repeated city, invalid bound, or minimum above the maximum returns `400`.
- `GET /health` returns `200` with `{ "service": "ok", "redis": "ok" }` when Redis answers `PING`. It returns `503` with `redis` set to `unavailable` if the check fails.

### Try a supplier failure

```sh
SUPPLIER_B_MODE=timeout docker compose up -d --wait --force-recreate
curl -i 'http://localhost:3000/api/hotels?city=london'
```

The response is `200` with `x-degraded-suppliers: B` and offers from A. Both `SUPPLIER_A_MODE` and `SUPPLIER_B_MODE` accept `ok`, `fail`, and `timeout`. If both suppliers fail, the hotel endpoint returns `503` and lists both in the header. Run `docker compose up -d --wait --force-recreate` to restore the default modes and start with a fresh cache.

## How it works

1. `src/app.ts` validates the request and sends it to the hotel service in `src/hotels/services.ts`.
2. On a cache miss, the service starts both suppliers at once. Each has a 300 ms deadline. It groups offers by hotel name after trimming, collapsing whitespace, and lowercasing. The cheapest offer wins, with commission as the tiebreaker.
3. `src/cache/hotel-cache.ts` writes the city’s offers in one Redis transaction. The ZSET holds hotel names scored by price. The HASH holds the winning offers and the supplier status. A Redis script reads the score range and looks up only the matching offers in the same operation. A cold range request fills the city cache first, so later requests can use different price bounds.

Complete results stay in Redis for 60 seconds and partial results for 5 seconds. The short partial TTL gives a failed supplier another chance soon. A warm response can therefore still carry the degraded header after the supplier has recovered. If Redis is unavailable, the API fetches offers from the suppliers and applies any bounds in memory.

The cache uses a simple expiry. Simultaneous requests for the same uncached city can each hit both suppliers. Name matching also assumes two hotels in the same city with the same normalized name are the same property.

## Tests

```sh
npm test
```

To include the Redis integration test, set `TEST_REDIS_URL` to an isolated Redis instance. The test writes and removes its own city cache keys.

```sh
TEST_REDIS_URL=redis://127.0.0.1:6379 npm test
```
