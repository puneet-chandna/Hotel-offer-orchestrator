import type { createHotelCache } from '../cache/hotel-cache.js';
import { selectBestOffers } from './select-best-offers.js';
import type { HotelQuery, HotelSearchResult, Supplier, SupplierId } from './types.js';

const SUPPLIER_TIMEOUT_MS = 300;

export class SuppliersUnavailableError extends Error {
  constructor(readonly suppliers: SupplierId[]) {
    super('All suppliers are unavailable');
  }
}

async function fetchSupplier(supplier: Supplier, city: string) {
  try {
    const offers = await supplier.getOffers(city, AbortSignal.timeout(SUPPLIER_TIMEOUT_MS));
    return { offers, failed: [] };
  } catch {
    return { offers: [], failed: [supplier.id] };
  }
}

export function createHotelService(cache: ReturnType<typeof createHotelCache>, suppliers: Supplier[]) {
  return async function searchHotels(query: HotelQuery): Promise<HotelSearchResult> {
    const hit = await cache.read(query).catch(() => null);
    if (hit) return hit;

    const { city, minPrice, maxPrice } = query;
    const replies = await Promise.all(suppliers.map(supplier => fetchSupplier(supplier, city)));
    const degradedSuppliers = replies.flatMap(reply => reply.failed);
    if (degradedSuppliers.length === suppliers.length) throw new SuppliersUnavailableError(degradedSuppliers);

    const hotels = selectBestOffers(replies.flatMap(reply => reply.offers));
    const result = { hotels, degradedSuppliers };
    const cached = await cache.write(city, result).then(() => true, () => false);
    if (minPrice === undefined && maxPrice === undefined) return result;

    if (cached) {
      const filtered = await cache.read(query).catch(() => null);
      if (filtered) return filtered;
    }
    return {
      hotels: hotels.filter(offer => offer.price >= (minPrice ?? -Infinity) && offer.price <= (maxPrice ?? Infinity)),
      degradedSuppliers,
    };
  };
}
