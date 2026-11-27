export type SupplierId = 'A' | 'B';

export interface HotelOffer {
  name: string;
  price: number;
  commissionRate: number;
  supplier: SupplierId;
}

export interface Supplier {
  id: SupplierId;
  getOffers(city: string, signal: AbortSignal): Promise<HotelOffer[]>;
}

export interface HotelQuery {
  city: string;
  minPrice?: number;
  maxPrice?: number;
}

export interface HotelSearchResult {
  hotels: HotelOffer[];
  degradedSuppliers: SupplierId[];
}
