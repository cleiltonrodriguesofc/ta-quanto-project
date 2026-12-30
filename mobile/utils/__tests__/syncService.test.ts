import { syncOfflineData } from '../syncService';
import { getAuthenticatedUserId } from '../authenticatedUser';
import { asyncStoragePriceRepository } from '@/src/infrastructure/storage';
import { apiPriceRepository } from '@/src/infrastructure/api';

jest.mock('../authenticatedUser');
jest.mock('../storage', () => ({ saveLocalSupermarkets: jest.fn() }));
jest.mock('@/src/application', () => ({ getSupermarketsUseCase: { execute: jest.fn() } }));
jest.mock('@/src/infrastructure/storage', () => ({
  asyncStoragePriceRepository: { getPending: jest.fn(), markSynced: jest.fn(), getPendingPhotos: jest.fn(async () => []), queuePhoto: jest.fn(), markPhotoSynced: jest.fn() },
}));
jest.mock('@/src/infrastructure/api', () => ({ apiPriceRepository: { add: jest.fn(), attachPhoto: jest.fn() } }));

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
  it('keeps a captured photo when a newer pending price has no photo', async () => {
    const item = {id:'latest',userId:'mine',barcode:'123',productName:'Café',supermarket:'Mercado',price:9,timestamp:'2026-12-18'};
    const old = {...item,id:'older-photo',imageUrl:'file:///documents/photo.jpg'};
    jest.mocked(getAuthenticatedUserId).mockResolvedValue('mine');
    jest.mocked(asyncStoragePriceRepository.getPending).mockResolvedValue([item,old]);
    jest.mocked(apiPriceRepository.add).mockResolvedValue({...item,id:'remote'});
    await syncOfflineData();
    expect(asyncStoragePriceRepository.queuePhoto).toHaveBeenCalledWith({id:'remote',uri:old.imageUrl,localIds:['latest','older-photo'],owner:'mine'});
  });
  it('publishes a price independently from a failed photo upload', async () => {
    const mine = { id: 'local', userId: 'mine', barcode: '123', productName: 'Café', supermarket: 'Mercado', price: 9,
      timestamp: '2026-12-18', imageUrl: 'file:///documents/photo.jpg' };
    const pending = { id: 'remote', uri: mine.imageUrl, localIds: [mine.id], owner: 'mine' };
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
