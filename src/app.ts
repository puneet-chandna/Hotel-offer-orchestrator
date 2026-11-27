import express from 'express';
import type { RedisClientType } from 'redis';
import { parseHotelQuery } from './hotels/query.js';
import { SuppliersUnavailableError } from './hotels/services.js';
import type { createHotelService } from './hotels/services.js';

export function createApp(searchHotels: ReturnType<typeof createHotelService>, redis: Pick<RedisClientType, 'ping'>) {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/hotels', async (req, res) => {
    const query = parseHotelQuery(req.query);
    if (typeof query === 'string') {
      res.status(400).json({ error: query });
      return;
    }

    try {
      const { hotels, degradedSuppliers } = await searchHotels(query);
      if (degradedSuppliers.length > 0) res.set('x-degraded-suppliers', degradedSuppliers.join(', '));
      res.json({ city: query.city, hotels });
    } catch (error) {
      if (!(error instanceof SuppliersUnavailableError)) throw error;
      res.set('x-degraded-suppliers', error.suppliers.join(', '));
      res.status(503).json({ error: error.message });
    }
  });

  app.get('/health', async (_req, res) => {
    try {
      await redis.ping();
      res.json({ service: 'ok', redis: 'ok' });
    } catch {
      res.status(503).json({ service: 'ok', redis: 'unavailable' });
    }
  });

  return app;
}
