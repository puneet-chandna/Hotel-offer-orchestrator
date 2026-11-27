import type { RedisClientType } from 'redis';
import { normalizeName } from '../hotels/query.js';
import type { HotelOffer, HotelQuery, HotelSearchResult, SupplierId } from '../hotels/types.js';

const COMPLETE_TTL_SECONDS = 60;
const PARTIAL_TTL_SECONDS = 5;

// Read the index and its payloads as one snapshot, even during a refresh.
const READ_RANGE = `
local size = redis.call('HGET', KEYS[2], 'size')
local degraded = redis.call('HGET', KEYS[2], 'degraded')
if not size or not degraded or tonumber(size) ~= redis.call('ZCARD', KEYS[1]) then
  return false
end

local result = {degraded}
for _, member in ipairs(redis.call('ZRANGE', KEYS[1], ARGV[1], ARGV[2], 'BYSCORE')) do
  local offer = redis.call('HGET', KEYS[2], member)
  if not offer then return false end
  result[#result + 1] = offer
end
return result
`;

function cityKeys(city: string) {
  const prefix = `hotels:v1:${encodeURIComponent(city)}`;
  return { prices: `${prefix}:prices`, offers: `${prefix}:offers` };
}

export function createHotelCache(redis: Pick<RedisClientType, 'eval' | 'multi'>) {
  return {
    async read({ city, minPrice, maxPrice }: HotelQuery): Promise<HotelSearchResult | null> {
      const { prices, offers } = cityKeys(city);
      const reply = await redis.eval(READ_RANGE, {
        keys: [prices, offers],
        arguments: [minPrice?.toString() ?? '-inf', maxPrice?.toString() ?? '+inf'],
      }) as [degraded: string, ...hotels: string[]] | null;
      if (!reply) return null;

      const [degraded, ...hotels] = reply;
      return {
        hotels: hotels.map(offer => JSON.parse(offer) as HotelOffer),
        degradedSuppliers: JSON.parse(degraded) as SupplierId[],
      };
    },

    async write(city: string, { hotels, degradedSuppliers }: HotelSearchResult): Promise<void> {
      const { prices, offers } = cityKeys(city);
      const ttl = degradedSuppliers.length > 0 ? PARTIAL_TTL_SECONDS : COMPLETE_TTL_SECONDS;
      const fields: Record<string, string> = {
        size: String(hotels.length),
        degraded: JSON.stringify(degradedSuppliers),
      };
      const members = hotels.map(hotel => {
        const field = `hotel:${normalizeName(hotel.name)}`;
        fields[field] = JSON.stringify(hotel);
        return { score: hotel.price, value: field };
      });
      const transaction = redis.multi()
        .del([prices, offers])
        .hSet(offers, fields)
        .expire(offers, ttl);
      if (members.length > 0) transaction.zAdd(prices, members).expire(prices, ttl);
      await transaction.exec();
    },
  };
}
