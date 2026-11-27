import { setTimeout as delay } from 'node:timers/promises';
import type { HotelOffer, Supplier, SupplierId } from '../hotels/types.js';

type MockMode = 'ok' | 'fail' | 'timeout';
type Fixture = Omit<HotelOffer, 'supplier' | 'commissionRate'>;

const fixtures: Record<SupplierId, ReadonlyMap<string, Fixture[]>> = {
  A: new Map([
    ['london', [
      { name: 'City Inn', price: 95 },
      { name: 'Regent Hotel', price: 125 },
      { name: 'Riverside Hotel', price: 149 },
    ]],
    ['delhi', [
      { name: 'Central Hotel', price: 90 },
      { name: 'Garden Inn', price: 82 },
    ]],
  ]),
  B: new Map([
    ['london', [
      { name: 'City Inn', price: 110 },
      { name: 'Regent Hotel', price: 125 },
      { name: 'Riverside Hotel', price: 130 },
      { name: 'Park Hotel', price: 175 },
    ]],
    ['delhi', [
      { name: 'Central Hotel', price: 87 },
      { name: 'Parkside Hotel', price: 105 },
    ]],
  ]),
};

export function parseMockMode(value: string | undefined, variable: string): MockMode {
  if (value === undefined || value === 'ok') return 'ok';
  if (value === 'fail' || value === 'timeout') return value;
  throw new Error(`${variable} must be ok, fail or timeout`);
}

export function createMockSuppliers(modes: Partial<Record<SupplierId, MockMode>> = {}): Supplier[] {
  function createSupplier(id: SupplierId, latencyMs: number, commissionRate: number): Supplier {
    const mode = modes[id] ?? 'ok';
    return {
      id,
      async getOffers(city, signal) {
        await delay(mode === 'timeout' ? 30_000 : latencyMs, undefined, { signal });
        if (mode === 'fail') throw new Error(`Supplier ${id} failed`);
        return (fixtures[id].get(city) ?? []).map(offer => ({ ...offer, commissionRate, supplier: id }));
      },
    };
  }

  return [createSupplier('A', 80, 0.10), createSupplier('B', 120, 0.15)];
}
