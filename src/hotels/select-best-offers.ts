import { normalizeName } from './query.js';
import type { HotelOffer } from './types.js';

export function selectBestOffers(offers: HotelOffer[]): HotelOffer[] {
  const bestByHotel = new Map<string, HotelOffer>();
  for (const offer of offers) {
    const hotel = normalizeName(offer.name);
    const best = bestByHotel.get(hotel);
    if (!best || offer.price < best.price ||
        (offer.price === best.price && offer.commissionRate > best.commissionRate)) {
      bestByHotel.set(hotel, offer);
    }
  }
  return [...bestByHotel.values()].sort((first, second) => first.price - second.price);
}
