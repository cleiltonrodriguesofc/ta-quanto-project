import { Price } from '@/src/domain/entities';
import { IPriceRepository } from '@/src/domain/repositories';
import { GetProductsBySupermarketUseCase } from '../GetProductsBySupermarketUseCase';

function repository(getAll: IPriceRepository['getAll']): IPriceRepository {
  return { getAll, getByUser: jest.fn(), add: jest.fn(), batchUpload: jest.fn() };
}

const savedPrice: Price = {
  id: 'local-price',
  barcode: '7891000325858',
  productName: 'Café',
  supermarket: 'Mercado Novo',
  price: 12.5,
  timestamp: '2026-12-16T12:00:00Z',
};

describe('GetProductsBySupermarketUseCase', () => {
  it('shows a newly saved price before sync and keeps only the latest price at the selected store', async () => {
    const remote = repository(async () => [
      { ...savedPrice, id: 'older', price: 10, timestamp: '2026-12-15T12:00:00Z' },
      { ...savedPrice, id: 'other-store', supermarket: 'Outro Mercado' },
    ]);
    const local = repository(async () => [savedPrice]);

    await expect(new GetProductsBySupermarketUseCase(remote, local).execute('Mercado Novo'))
      .resolves.toEqual([savedPrice]);
  });

  it('keeps the locally saved product visible when the remote request fails', async () => {
    const remote = repository(async () => { throw new Error('Offline'); });
    const local = repository(async () => [savedPrice]);

    await expect(new GetProductsBySupermarketUseCase(remote, local).execute('Mercado Novo'))
      .resolves.toEqual([savedPrice]);
  });

  it('keeps the remote price when the device has an older record', async () => {
    const remote = repository(async () => [savedPrice]);
    const local = repository(async () => [
      { ...savedPrice, id: 'old-local', timestamp: '2026-12-15T12:00:00Z' },
    ]);

    await expect(new GetProductsBySupermarketUseCase(remote, local).execute('Mercado Novo'))
      .resolves.toEqual([savedPrice]);
  });

  it('isolates same-name branches by their actual IDs', async () => {
    const selected = {...savedPrice, supermarketId: 'branch-a'};
    const other = {...savedPrice, supermarketId: 'branch-b', price: 1, timestamp: '2026-12-17T12:00:00Z'};
    const remote = repository(async () => [selected, other]);
    const local = repository(async () => [other]);
    await expect(new GetProductsBySupermarketUseCase(remote, local).execute('Mercado Novo', 'branch-a'))
      .resolves.toEqual([selected]);
  });

  it('reports a failure when neither source is readable', async () => {
    const failure = new Error('Price lookup unavailable');
    const unavailable = repository(async () => { throw failure; });

    await expect(new GetProductsBySupermarketUseCase(unavailable, unavailable).execute('Mercado Novo'))
      .rejects.toThrow(failure.message);
  });
});
