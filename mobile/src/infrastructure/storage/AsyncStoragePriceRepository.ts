import AsyncStorage from '@react-native-async-storage/async-storage';
import { IPriceRepository } from '@/src/domain/repositories';
import { Price, NewPrice } from '@/src/domain/entities';

const STORAGE_KEY = 'taquanto_prices';
const PENDING_KEY = 'taquanto_pending_prices';
const PHOTOS_KEY = 'taquanto_pending_product_photos';
type StoredPrice = Price & { syncPending?: boolean };
const CACHE_LIMIT = 200;
export type PendingProductPhoto = { id: string; uri: string; localIds: string[]; owner: string; barcode?: string };

export class AsyncStoragePriceRepository implements IPriceRepository {
  // Server-confirmed quotes live in a bounded RAM cache, not in AsyncStorage.
  private cache = new Map<string, Price>();

  private async readStored(strict = false): Promise<StoredPrice[]> {
    try {
      const stored = await AsyncStorage.getItem(STORAGE_KEY);
      return stored ? JSON.parse(stored) : [];
    } catch (error) {
      console.error('[AsyncStoragePriceRepository] getAll error:', error);
      if (strict) throw error;
      return [];
    }
  }

  async getAll(barcode?: string): Promise<Price[]> {
    const stored = await this.readStored();
    const rows = [...new Map([...this.cache.values(), ...stored].map(p => [p.id, p])).values()];
    return barcode ? rows.filter(p => p.barcode === barcode) : rows;
  }

  private remember(prices: Price[]) {
    for (const price of prices) {
      this.cache.delete(price.id);
      this.cache.set(price.id, price);
    }
    while (this.cache.size > CACHE_LIMIT) {
      const first = this.cache.keys().next().value;
      if (first === undefined) break;
      this.cache.delete(first);
    }
  }

  clearReadCache() { this.cache.clear(); }

  /** Preserve the legacy queue but drop persisted server read-cache entries. */
  compact(): Promise<void> {
    return this.write(async () => {
      const [stored, pending, photos] = await Promise.all([this.readStored(true), this.getPendingIds(), this.getPendingPhotos()]);
      const keep = new Set([...pending, ...photos.flatMap(p => p.localIds)]);
      const retained = stored.filter(p => p.syncPending || keep.has(p.id) || p.id.startsWith('price_') || /^file:\/\//i.test(p.imageUrl || ''));
      if (retained.length !== stored.length) await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(retained));
    });
  }

  async getByUser(userId: string): Promise<Price[]> {
    const prices = await this.getAll();
    return prices.filter(p => p.userId === userId);
  }

  add(price: NewPrice): Promise<Price> {
    return this.write(async () => {
      const prices = await this.readStored(true);
      const id = this.getId(price);
      const fullPrice: StoredPrice = { ...price, id, syncPending: true };
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify([fullPrice, ...prices]));
      return fullPrice;
    });
  }

  async getPending(): Promise<Price[]> {
    const [prices, pendingIds] = await Promise.all([this.readStored(), this.getPendingIds()]);
    const pending = new Set(pendingIds);
    return prices.filter(price => price.syncPending === true || (price.syncPending !== false && pending.has(price.id)));
  }

  /** Legacy builds could leave an owned local row without a durable queue marker.
   * Only discard those rows after verifying an existing server contribution. */
  async getLegacyUnconfirmed(owner: string): Promise<Price[]> {
    const [stored, pending, photos] = await Promise.all([this.readStored(true), this.getPendingIds(), this.getPendingPhotos()]);
    const known = new Set([...pending, ...photos.flatMap(p => p.localIds)]);
    return stored.filter(p => p.userId === owner && p.id.startsWith('price_') &&
      p.syncPending !== true && !known.has(p.id));
  }

  /** Recover captures left by older APKs, including rows with a server UUID. */
  async getUnqueuedLocalPhotos(owner: string): Promise<Price[]> {
    const [stored, photos] = await Promise.all([this.readStored(true), this.getPendingPhotos()]);
    const queued = new Set(photos.filter(p => p.owner === owner).flatMap(p => p.localIds));
    return stored.filter(p => p.userId === owner && !!p.barcode &&
      /^file:\/\//i.test(p.imageUrl || '') && !queued.has(p.id));
  }

  async getPendingPhotos(): Promise<PendingProductPhoto[]> {
    const value = await AsyncStorage.getItem(PHOTOS_KEY);
    return value ? JSON.parse(value) : [];
  }

  queuePhoto(photo: PendingProductPhoto): Promise<void> {
    return this.write(async () => {
      const photos = await this.getPendingPhotos();
      const prior = photos.find(item => item.id === photo.id && item.owner === photo.owner);
      const next = {...photo, localIds: [...new Set([...(prior?.localIds || []), ...photo.localIds])]};
      await AsyncStorage.setItem(PHOTOS_KEY, JSON.stringify([...photos.filter(item => item.id !== photo.id || item.owner !== photo.owner), next]));
    });
  }

  markPhotoSynced(photo: PendingProductPhoto, imageUrl: string): Promise<void> {
    return this.write(async () => {
      const pending = await this.getPendingPhotos();
      // A newer capture may have replaced the in-flight request; leave it queued.
      const current = pending.find(item => item.id === photo.id && item.owner === photo.owner);
      if (!current || current.uri !== photo.uri) return;
      const prices = await this.readStored(true);
      // Keep data belonging to another account or a new unsent contribution.
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(prices.flatMap(price => {
        if (!current.localIds.includes(price.id) || price.userId !== photo.owner) return [price];
        // Only a positively acknowledged price can be discarded. An old
        // unknown/unpublished price survives photo publication unchanged.
        if (price.syncPending === false) return [];
        return /^file:\/\//i.test(price.imageUrl || '') ? [{...price, imageUrl}] : [price];
      })));
      this.remember([...this.cache.values()].filter(p => p.id === photo.id).map(p => ({...p, imageUrl})));
      await AsyncStorage.setItem(PHOTOS_KEY, JSON.stringify(pending.filter(item => item.id !== photo.id || item.owner !== photo.owner)));
    });
  }

  markSynced(ids: string[], saved?: Price): Promise<void> {
    return this.write(async () => {
      const synced = new Set(ids);
      const [prices, pendingIds, photos] = await Promise.all([this.readStored(true), this.getPendingIds(), this.getPendingPhotos()]);
      const photoIds = new Set(photos.flatMap(photo => photo.localIds));
      const remaining = prices.flatMap(price => !synced.has(price.id) ? [price] :
        photoIds.has(price.id) && /^file:\/\//i.test(price.imageUrl || '') ? [{ ...price, syncPending: false }] : []);
      // The photo queue is already durable before we remove the acknowledged price.
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(remaining));
      await AsyncStorage.setItem(PENDING_KEY, JSON.stringify(pendingIds.filter(id => !synced.has(id))));
      if (saved) this.remember([saved]);
    });
  }

  async batchUpload(prices: NewPrice[]): Promise<void> {
    this.remember(prices.map(price => ({...price, id: this.getId(price)})));
  }

  /** Remove only the deleted account's offline records; preserve other accounts. */
  deleteOwned(owner: string): Promise<string[]> {
    return this.write(async () => {
      const prices = await this.readStored(true);
      this.cache.clear();
      const photos = await this.getPendingPhotos();
      const removed = prices.filter(price => price.userId === owner);
      const remaining = prices.filter(price => price.userId !== owner);
      const removedIds = new Set(removed.map(price => price.id));
      const remainingPhotos = photos.filter(photo => photo.owner !== owner);
      const keptUris = new Set([...remaining.map(price => price.imageUrl), ...remainingPhotos.map(photo => photo.uri)]);
      const uris = [...removed.map(price => price.imageUrl), ...photos.filter(photo => photo.owner === owner).map(photo => photo.uri)]
        .filter((uri): uri is string => !!uri && !keptUris.has(uri));
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(remaining));
      await AsyncStorage.setItem(PENDING_KEY, JSON.stringify((await this.getPendingIds()).filter(id => !removedIds.has(id))));
      await AsyncStorage.setItem(PHOTOS_KEY, JSON.stringify(remainingPhotos));
      return [...new Set(uris)];
    });
  }

  clear(): Promise<void> {
    return this.write(async () => {
      this.cache.clear();
      await AsyncStorage.removeItem(STORAGE_KEY);
      await AsyncStorage.removeItem(PENDING_KEY);
      await AsyncStorage.removeItem(PHOTOS_KEY);
    });
  }

  private pendingWrite: Promise<unknown> = Promise.resolve();

  private write<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.pendingWrite.then(operation);
    this.pendingWrite = result.catch(() => undefined);
    return result;
  }

  private getId(price: NewPrice): string {
    return ('id' in price && typeof price.id === 'string' && price.id)
      || `price_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  }

  private async getPendingIds(): Promise<string[]> {
    try {
      const stored = await AsyncStorage.getItem(PENDING_KEY);
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  }
}
