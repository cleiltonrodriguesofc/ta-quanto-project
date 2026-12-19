import AsyncStorage from '@react-native-async-storage/async-storage';
import { IBasketRepository } from '@/src/domain/repositories';
import { BasketItem } from '@/src/domain/entities';

// Do not assign old unowned device baskets to a different account on upgrade.
const basketKey = (userId?: string) => `taquanto_shopping_basket:v2:${userId || 'guest'}`;

export class AsyncStorageBasketRepository implements IBasketRepository {
  async getItems(userId?: string): Promise<BasketItem[]> {
    try {
      const stored = await AsyncStorage.getItem(basketKey(userId));
      return stored ? JSON.parse(stored) : [];
    } catch (error) {
      console.error('[AsyncStorageBasketRepository] getItems error:', error);
      return [];
    }
  }

  async syncItem(userId: string, item: BasketItem): Promise<void> {
    const items = await this.getItems(userId);
    const index = items.findIndex(i => i.id === item.id);
    let updated: BasketItem[];
    if (index >= 0) {
      updated = [...items];
      updated[index] = item;
    } else {
      updated = [...items, item];
    }
    await AsyncStorage.setItem(basketKey(userId), JSON.stringify(updated));
  }

  async saveAll(items: BasketItem[], userId?: string): Promise<void> {
    await AsyncStorage.setItem(basketKey(userId), JSON.stringify(items));
  }

  async removeItem(userId: string, itemId: string): Promise<void> {
    const items = await this.getItems(userId);
    const updated = items.filter(i => i.id !== itemId);
    await AsyncStorage.setItem(basketKey(userId), JSON.stringify(updated));
  }

  async clear(userId?: string): Promise<void> {
    await AsyncStorage.removeItem(basketKey(userId));
  }
}
