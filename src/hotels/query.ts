import type { HotelQuery } from './types.js';

export function normalizeName(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function parsePrice(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/.test(value)) return NaN;
  return Number(value);
}

export function parseHotelQuery(query: Record<string, unknown>): HotelQuery | string {
  const city = typeof query.city === 'string' ? normalizeName(query.city) : '';
  if (!city || city.length > 100) return 'city must be a single value of 1 to 100 characters';

  const minPrice = parsePrice(query.minPrice);
  const maxPrice = parsePrice(query.maxPrice);
  if (minPrice !== undefined && !Number.isFinite(minPrice)) return 'minPrice must be a non-negative decimal';
  if (maxPrice !== undefined && !Number.isFinite(maxPrice)) return 'maxPrice must be a non-negative decimal';
  if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) {
    return 'minPrice must be less than or equal to maxPrice';
  }

  return { city, minPrice, maxPrice };
}
