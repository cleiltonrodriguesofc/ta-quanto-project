import AsyncStorage from '@react-native-async-storage/async-storage';
import { IPriceRepository } from '@/src/domain/repositories';
import { Price, NewPrice } from '@/src/domain/entities';

const STORAGE_KEY = 'taquanto_prices';
const PENDING_KEY = 'taquanto_pending_prices';
const PHOTOS_KEY = 'taquanto_pending_product_photos';
export type PendingProductPhoto = { id: string; uri: string; localIds: string[]; owner: string };

export class AsyncStoragePriceRepository implements IPriceRepository {
  async getAll(barcode?: string): Promise<Price[]> {
    try {
      const stored = await AsyncStorage.getItem(STORAGE_KEY);
      const prices: Price[] = stored ? JSON.parse(stored) : [];
      if (barcode) {
        return prices.filter(p => p.barcode === barcode);
      }
      return prices;
    } catch (error) {
      console.error('[AsyncStoragePriceRepository] getAll error:', error);
      return [];
    }
  }

  async getByUser(userId: string): Promise<Price[]> {
    const prices = await this.getAll();
    return prices.filter(p => p.userId === userId);
  }

  add(price: NewPrice): Promise<Price> {
    return this.write(async () => {
      const prices = await this.getAll();
      const id = this.getId(price);
      const fullPrice: Price = { ...price, id };
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify([fullPrice, ...prices]));
      const pendingIds = await this.getPendingIds();
      await AsyncStorage.setItem(PENDING_KEY, JSON.stringify([...new Set([...pendingIds, id])]));
      return fullPrice;
    });
  }

  async getPending(): Promise<Price[]> {
    const [prices, pendingIds] = await Promise.all([this.getAll(), this.getPendingIds()]);
    const pending = new Set(pendingIds);
    return prices.filter(price => pending.has(price.id));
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
      await AsyncStorage.setItem(PHOTOS_KEY, JSON.stringify([...photos.filter(item => item.id !== photo.id), next]));
    });
  }

  markPhotoSynced(photo: PendingProductPhoto, imageUrl: string): Promise<void> {
    return this.write(async () => {
      const pending = await this.getPendingPhotos();
      // A newer capture may have replaced the in-flight request; leave it queued.
      const current = pending.find(item => item.id === photo.id && item.owner === photo.owner);
      if (!current || current.uri !== photo.uri) return;
      const prices = await this.getAll();
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(prices.map(price =>
        current.localIds.includes(price.id) && price.userId === photo.owner ? { ...price, imageUrl } : price
      )));
      await AsyncStorage.setItem(PHOTOS_KEY, JSON.stringify(pending.filter(item => item.id !== photo.id)));
    });
  }

  markSynced(ids: string[]): Promise<void> {
    return this.write(async () => {
      const synced = new Set(ids);
      const pendingIds = await this.getPendingIds();
      await AsyncStorage.setItem(PENDING_KEY, JSON.stringify(pendingIds.filter(id => !synced.has(id))));
    });
  }

  batchUpload(prices: NewPrice[]): Promise<void> {
    return this.write(async () => {
      const existing = await this.getAll();
      const byId = new Map(existing.map(price => [price.id, price]));
      for (const price of prices) {
        const id = this.getId(price);
        byId.set(id, { ...price, id });
      }
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify([...byId.values()]));
    });
  }

  /** Remove only the deleted account's offline records; preserve other accounts. */
  deleteOwned(owner: string): Promise<string[]> {
    return this.write(async () => {
      const prices = await this.getAll();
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
