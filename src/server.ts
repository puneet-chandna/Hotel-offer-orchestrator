import { createClient } from 'redis';
import { createApp } from './app.js';
import { createHotelCache } from './cache/hotel-cache.js';
import { createHotelService } from './hotels/services.js';
import { createMockSuppliers, parseMockMode } from './suppliers/mock-suppliers.js';

const port = Number(process.env.PORT ?? '3000');
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be an integer between 1 and 65535');

const suppliers = createMockSuppliers({
  A: parseMockMode(process.env.SUPPLIER_A_MODE, 'SUPPLIER_A_MODE'),
  B: parseMockMode(process.env.SUPPLIER_B_MODE, 'SUPPLIER_B_MODE'),
});
const redis = createClient({
  url: process.env.REDIS_URL ?? 'redis://127.0.0.1:6379',
  disableOfflineQueue: true,
  socket: { connectTimeout: 1_000 },
  commandOptions: { timeout: 200, rejectInFlight: true },
});
redis.on('error', error => console.warn('Redis connection error:', error.message));
void redis.connect().catch(error => console.warn('Redis connection closed:', error.message));

const app = createApp(createHotelService(createHotelCache(redis), suppliers), redis);
const server = app.listen(port, '0.0.0.0', () => console.log(`Hotel API listening on port ${port}`));

function shutdown() {
  server.close(() => {
    if (redis.isOpen) redis.destroy();
  });
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
