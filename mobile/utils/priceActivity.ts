import { Price } from '@/src/domain/entities/Price';
import { searchKey } from './productSearch';

const verbs = { registered: 'registrou', updated: 'atualizou', confirmed: 'confirmou', reported: 'informou' } as const;

export function priceActivityLabel(price: Pick<Price, 'actorFirstName' | 'action'>): string | undefined {
  const first = price.actorFirstName?.trim().split(/\s+/)[0];
  if (!first || !/^[\p{L}'’-]+$/u.test(first) || !price.action || !verbs[price.action]) return undefined;
  return `${first} ${verbs[price.action]}`;
}

/** Also protects cached profiles produced by older server versions. */
export function distinctRecentActivity(prices?: Price[]): Price[] | undefined {
  if (!prices) return undefined;
  const seen = new Set<string>();
  const storeIds = new Map<string, Set<string>>();
  for (const row of prices) {
    if (!row.supermarketId) continue;
    const name = searchKey(row.supermarket);
    const ids = storeIds.get(name) || new Set<string>();
    ids.add(row.supermarketId);
    storeIds.set(name, ids);
  }
  return [...prices].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)).filter(price => {
    const product = price.barcode?.trim() ? 'gtin:' + price.barcode.trim() : 'name:' + searchKey(price.productName);
    const name = searchKey(price.supermarket);
    const ids = storeIds.get(name);
    const id = price.supermarketId || (ids?.size === 1 ? [...ids][0] : undefined);
    const store = id ? 'id:' + id : 'name:' + name;
    const key = JSON.stringify([product, store]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 10);
}
