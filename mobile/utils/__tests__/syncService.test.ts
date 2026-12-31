import { syncOfflineData, retryPendingUploads } from '../syncService';
import { getAuthenticatedUserId } from '../authenticatedUser';
import { asyncStoragePriceRepository } from '@/src/infrastructure/storage';
import { apiPriceRepository } from '@/src/infrastructure/api';

jest.mock('../authenticatedUser');
jest.mock('../storage', () => ({ saveLocalSupermarkets: jest.fn() }));
jest.mock('@/src/application', () => ({ getSupermarketsUseCase: { execute: jest.fn() } }));
jest.mock('@/src/infrastructure/storage', () => ({
  asyncStoragePriceRepository: { getPending: jest.fn(), markSynced: jest.fn(), getPendingPhotos: jest.fn(async () => []), getLegacyUnconfirmed: jest.fn(async () => []), getUnqueuedLocalPhotos: jest.fn(async () => []), getAll: jest.fn(async () => []), queuePhoto: jest.fn(), markPhotoSynced: jest.fn() },
}));
jest.mock('@/src/infrastructure/api', () => ({ apiPriceRepository: { add: jest.fn(), attachPhoto: jest.fn(), getByUser: jest.fn() } }));

describe('account-scoped offline sync', () => {
  it('sends only the authenticated account contributions; preserves unknown ownership', async () => {
    const entry = { productName: 'Café', barcode: '7890001234567', price: 9, supermarket: 'Mercado', timestamp: '2026-12-18' };
    const mine = { ...entry, id: 'mine', userId: 'mine' };
    jest.mocked(getAuthenticatedUserId).mockResolvedValue('mine');
    jest.mocked(asyncStoragePriceRepository.getPending).mockResolvedValue([mine, { ...mine, id: 'older', price: 8 }, { ...entry, id: 'other', userId: 'other' }, { ...entry, id: 'legacy' }]);
    jest.mocked(apiPriceRepository.add).mockResolvedValue(mine);
    expect(await syncOfflineData()).toEqual({ syncedCount: 1, errors: [] });
    expect(apiPriceRepository.add).toHaveBeenCalledTimes(1);
    expect(apiPriceRepository.add).toHaveBeenCalledWith(mine);
    expect(asyncStoragePriceRepository.markSynced).toHaveBeenCalledWith(['mine', 'older'], mine);
  });
  it('keeps a pending contribution when the server returns the wrong account', async () => {
    jest.clearAllMocks();
    const entry = { id: 'local', userId: 'mine', productName: 'Café', barcode: '123', price: 9,
      supermarket: 'Mercado', timestamp: '2026-12-18' };
    jest.mocked(getAuthenticatedUserId).mockResolvedValue('mine');
    jest.mocked(asyncStoragePriceRepository.getPending).mockResolvedValue([entry]);
    jest.mocked(apiPriceRepository.add).mockResolvedValue({ ...entry, userId: 'other', id: 'remote' });
    const result = await syncOfflineData();
    expect(result.syncedCount).toBe(0);
    expect(result.errors).toHaveLength(1);
    expect(asyncStoragePriceRepository.markSynced).not.toHaveBeenCalled();
    jest.clearAllMocks();
  });
  it('keeps a captured photo when a newer pending price has no photo', async () => {
    const item = {id:'latest',userId:'mine',barcode:'123',productName:'Café',supermarket:'Mercado',price:9,timestamp:'2026-12-18'};
    const old = {...item,id:'older-photo',imageUrl:'file:///documents/photo.jpg'};
    jest.mocked(getAuthenticatedUserId).mockResolvedValue('mine');
    jest.mocked(asyncStoragePriceRepository.getPending).mockResolvedValue([item,old]);
    jest.mocked(apiPriceRepository.add).mockResolvedValue({...item,id:'remote'});
    await syncOfflineData();
    expect(asyncStoragePriceRepository.queuePhoto).toHaveBeenCalledWith({id:'remote',uri:old.imageUrl,localIds:['latest','older-photo'],owner:'mine',barcode:'123'});
  });
  it('publishes a price independently from a failed photo upload', async () => {
    const mine = { id: 'local', userId: 'mine', barcode: '123', productName: 'Café', supermarket: 'Mercado', price: 9,
      timestamp: '2026-12-18', imageUrl: 'file:///documents/photo.jpg' };
    const pending = { id: 'remote', uri: mine.imageUrl, localIds: [mine.id], owner: 'mine', barcode: '123' };
    jest.mocked(getAuthenticatedUserId).mockResolvedValue('mine');
    jest.mocked(asyncStoragePriceRepository.getPending).mockResolvedValue([mine]);
    jest.mocked(apiPriceRepository.add).mockResolvedValue({ ...mine, id: 'remote' });
    jest.mocked(asyncStoragePriceRepository.getPendingPhotos).mockResolvedValue([pending]);
    jest.mocked(apiPriceRepository.attachPhoto).mockRejectedValue(new Error('offline'));
    const result = await syncOfflineData();
    expect(result.syncedCount).toBe(1);
    expect(asyncStoragePriceRepository.queuePhoto).toHaveBeenCalledWith(pending);
    expect(asyncStoragePriceRepository.markSynced).toHaveBeenCalledWith(['local'], {...mine, id:'remote'});
    expect(asyncStoragePriceRepository.markPhotoSynced).not.toHaveBeenCalled();
  });
});

describe('legacy photo recovery', () => {
  it('publishes an orphan photo through an owned contribution without replaying an uncertain price', async () => {
    const local = {id: 'price_legacy', userId: 'recover', barcode: '456', productName: 'Água',
      supermarket: 'União', price: 12, timestamp: '2026-12-28', imageUrl: 'file:///old-photo.jpg'};
    const saved = {...local, id: 'remote-water', price: 14, imageUrl: undefined, cityKey: 'xapuri:AC'};
    const shared = {...saved, imageUrl: 'https://example.com/water.jpg'};
    let queue: Awaited<ReturnType<typeof asyncStoragePriceRepository.getPendingPhotos>> = [];
    jest.clearAllMocks();
    jest.mocked(getAuthenticatedUserId).mockResolvedValue('recover');
    jest.mocked(asyncStoragePriceRepository.getPending).mockResolvedValue([]);
    jest.mocked(asyncStoragePriceRepository.getLegacyUnconfirmed).mockResolvedValue([local]);
    jest.mocked(asyncStoragePriceRepository.getUnqueuedLocalPhotos).mockImplementation(async () => queue.length ? [] : [local]);
    jest.mocked(asyncStoragePriceRepository.getPendingPhotos).mockImplementation(async () => queue);
    jest.mocked(asyncStoragePriceRepository.queuePhoto).mockImplementation(async p => { queue = [p]; });
    jest.mocked(asyncStoragePriceRepository.markPhotoSynced).mockImplementation(async () => { queue = []; });
    jest.mocked(asyncStoragePriceRepository.getAll).mockResolvedValue([shared]);
    jest.mocked(apiPriceRepository.getByUser).mockResolvedValue([saved]);
    jest.mocked(apiPriceRepository.attachPhoto).mockResolvedValue(shared);
    await retryPendingUploads('456');
    expect(apiPriceRepository.attachPhoto).toHaveBeenCalledWith('remote-water', local.imageUrl);
    expect(apiPriceRepository.add).not.toHaveBeenCalled();
    expect(asyncStoragePriceRepository.markSynced).not.toHaveBeenCalled();
  });

  it('reports the server configuration error for the selected barcode only', async () => {
    const entry = {id:'price_local', userId:'diagnostic', barcode:'999', productName:'Água',
      supermarket:'União', price:12, timestamp:'2026-12-29', imageUrl:'file:///water.jpg'};
    const pending = {id:'remote-999', owner:'diagnostic', barcode:'999', uri:entry.imageUrl, localIds:[entry.id]};
    jest.clearAllMocks();
    jest.mocked(getAuthenticatedUserId).mockResolvedValue('diagnostic');
    jest.mocked(asyncStoragePriceRepository.getPending).mockResolvedValue([]);
    jest.mocked(asyncStoragePriceRepository.getLegacyUnconfirmed).mockResolvedValue([]);
    jest.mocked(asyncStoragePriceRepository.getUnqueuedLocalPhotos).mockResolvedValue([]);
    jest.mocked(asyncStoragePriceRepository.getPendingPhotos).mockResolvedValue([pending]);
    jest.mocked(asyncStoragePriceRepository.getAll).mockResolvedValue([entry]);
    jest.mocked(apiPriceRepository.attachPhoto).mockRejectedValue({response:{status:503,data:{detail:'Armazenamento de fotos ainda não configurado'}}});
    const result = await retryPendingUploads('999');
    expect(result.pendingPhotos).toBe(1);
    expect(result.photoErrors).toEqual(['Armazenamento de fotos ainda não configurado']);
  });
});
