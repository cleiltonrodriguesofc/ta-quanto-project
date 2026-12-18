import { LookupProductUseCase } from '../LookupProductUseCase';
import { IProductRepository } from '@/src/domain/repositories';
import { OpenBeautyFactsProductService, UPCItemDBProductService } from '@/src/infrastructure/external';

const barcode = '7891032014621';
const repo: jest.Mocked<IProductRepository> = {
  getByBarcode: jest.fn(),
  save: jest.fn(),
};

describe('LookupProductUseCase', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    repo.getByBarcode.mockResolvedValue(null);
    repo.save.mockResolvedValue(undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('does not report a miss until both public providers finish', async () => {
    let finish!: (result: null) => void;
    jest.spyOn(OpenBeautyFactsProductService.prototype, 'fetchByBarcode').mockResolvedValue(null);
    jest.spyOn(UPCItemDBProductService.prototype, 'fetchByBarcode').mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const pending = new LookupProductUseCase(repo).execute(barcode);
    let completed = false;
    void pending.then(() => { completed = true; });
    await Promise.resolve();
    await Promise.resolve();
    expect(completed).toBe(false);
    finish(null);
    expect(await pending).toBeNull();
  });

  it('ignores a generic cached product and checks public providers', async () => {
    repo.getByBarcode.mockResolvedValue({ barcode, name: 'Produto Desconhecido', createdAt: '2025-01-01' });
    const beauty = jest.spyOn(OpenBeautyFactsProductService.prototype, 'fetchByBarcode').mockResolvedValue(null);
    const upc = jest.spyOn(UPCItemDBProductService.prototype, 'fetchByBarcode').mockResolvedValue({ barcode, name: 'Café' });
    expect(await new LookupProductUseCase(repo).execute(barcode)).toMatchObject({ barcode, name: 'Café' });
    expect(beauty).toHaveBeenCalledWith(barcode);
    expect(upc).toHaveBeenCalledWith(barcode);
  });

  it('does not treat a backend outage as a definitive product miss', async () => {
    repo.getByBarcode.mockRejectedValue(new Error('Offline'));
    jest.spyOn(OpenBeautyFactsProductService.prototype, 'fetchByBarcode').mockResolvedValue(null);
    jest.spyOn(UPCItemDBProductService.prototype, 'fetchByBarcode').mockResolvedValue(null);
    await expect(new LookupProductUseCase(repo).execute(barcode)).rejects.toThrow('Shared product lookup unavailable');
  });
});
