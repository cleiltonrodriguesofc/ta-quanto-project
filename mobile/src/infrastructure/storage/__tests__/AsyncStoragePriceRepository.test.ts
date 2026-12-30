import AsyncStorage from '@react-native-async-storage/async-storage';
import { AsyncStoragePriceRepository } from '../AsyncStoragePriceRepository';

jest.mock('@react-native-async-storage/async-storage');
const store = new Map<string, string>();
const storage = jest.mocked(AsyncStorage);
const price = { userId: 'owner', barcode: '123', productName: 'Café', price: 10,
  supermarket: 'Mercado', timestamp: '2026-12-30T12:00:00Z', cityKey: 'xapuri:AC' };

beforeEach(() => {
  store.clear();
  storage.getItem.mockImplementation(async key => store.get(key) ?? null);
  storage.setItem.mockImplementation(async (key, value) => { store.set(key, value); });
});

it('survives restart and removes an acknowledged quote from disk without losing the live cache', async () => {
  const original = new AsyncStoragePriceRepository();
  const pending = await original.add(price);
  const reopened = new AsyncStoragePriceRepository();
  expect(await reopened.getPending()).toEqual([expect.objectContaining({id: pending.id})]);
  await reopened.markSynced([pending.id], {...price, id: 'server'});
  expect(await reopened.getPending()).toEqual([]);
  expect(JSON.parse(store.get('taquanto_prices')!)).toEqual([]);
  expect(await reopened.getAll()).toEqual([{...price, id:'server'}]);
  expect(await new AsyncStoragePriceRepository().getAll()).toEqual([]);
});

it('keeps photo independently until it is acknowledged, then removes the local price', async () => {
  const repo = new AsyncStoragePriceRepository();
  const pending = await repo.add({...price,imageUrl:'file:///documents/photo.jpg'});
  const photo = { id:'server', owner:'owner', uri:pending.imageUrl!, localIds:[pending.id] };
  await repo.queuePhoto(photo);
  await repo.markSynced([pending.id], {...price,id:'server'});
  expect(await repo.getPending()).toEqual([]);
  expect(await repo.getPendingPhotos()).toEqual([photo]);
  expect(JSON.parse(store.get('taquanto_prices')!)).toHaveLength(1);
  await repo.markPhotoSynced(photo,'https://example.com/photo.jpg');
  expect(await repo.getPendingPhotos()).toEqual([]);
  expect(JSON.parse(store.get('taquanto_prices')!)).toEqual([]);
  expect(await repo.getAll()).toEqual([{...price,id:'server',imageUrl:'https://example.com/photo.jpg'}]);
});

it('preserves an old local capture through compaction and retains the unacknowledged price after publishing its photo', async () => {
  const repo = new AsyncStoragePriceRepository();
  const old = {...price,id:'legacy-server-id',imageUrl:'file:///documents/old.jpg'};
  store.set('taquanto_prices', JSON.stringify([old]));
  await repo.compact();
  expect(await repo.getUnqueuedLocalPhotos('owner')).toEqual([old]);
  const photo = {id:'owned-server-report',owner:'owner',uri:old.imageUrl,localIds:[old.id],barcode:'123'};
  await repo.queuePhoto(photo);
  await repo.markPhotoSynced(photo,'https://example.com/old.jpg');
  expect(await repo.getPendingPhotos()).toEqual([]);
  expect(await repo.getAll()).toEqual([{...old,imageUrl:'https://example.com/old.jpg'}]);
});
