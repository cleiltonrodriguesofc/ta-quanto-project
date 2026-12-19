import { syncOfflineData } from '../syncService';
import { getAuthenticatedUserId } from '../authenticatedUser';
import { asyncStoragePriceRepository } from '@/src/infrastructure/storage';
import { apiPriceRepository } from '@/src/infrastructure/api';

jest.mock('../authenticatedUser');
jest.mock('../storage', () => ({ saveLocalSupermarkets: jest.fn() }));
jest.mock('@/src/application', () => ({ getSupermarketsUseCase: { execute: jest.fn() } }));
jest.mock('@/src/infrastructure/storage', () => ({
  asyncStoragePriceRepository: { getPending: jest.fn(), markSynced: jest.fn() },
}));
jest.mock('@/src/infrastructure/api', () => ({ apiPriceRepository: { add: jest.fn() } }));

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
    expect(asyncStoragePriceRepository.markSynced).toHaveBeenCalledWith(['mine', 'older']);
  });
});
