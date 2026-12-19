import AsyncStorage from '@react-native-async-storage/async-storage';
import { AsyncStorageBasketRepository } from '../AsyncStorageBasketRepository';

describe('account-scoped shopping basket', () => {
  beforeEach(async () => { await AsyncStorage.clear(); });
  it('keeps guest, account A and account B isolated', async () => {
    const repository = new AsyncStorageBasketRepository();
    const item = { id: 'item-a', barcode: '123', productName: 'Rice', price: 3, quantity: 1, supermarket: 'Store' } as any;
    await repository.syncItem('account-a', item);
    expect(await repository.getItems('account-a')).toEqual([item]);
    expect(await repository.getItems('account-b')).toEqual([]);
    expect(await repository.getItems()).toEqual([]);
    await repository.clear('account-b');
    expect(await repository.getItems('account-a')).toEqual([item]);
  });
});
