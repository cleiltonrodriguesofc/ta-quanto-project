import { getProducts, PRODUCT_PAGE_SIZE } from '../productService';
import { getLocalPrices, getLocalProducts } from '../storage';
import { apiClient } from '@/src/infrastructure/api/apiClient';

jest.mock('../storage', () => ({
  getLocalPrices: jest.fn(), getLocalProducts: jest.fn(), saveLocalProducts: jest.fn(),
}));
jest.mock('@/src/application', () => ({ lookupProductUseCase: { execute: jest.fn() } }));
jest.mock('@/src/infrastructure/api/apiClient', () => ({ apiClient: { get: jest.fn() } }));

describe('National product browsing', () => {
  beforeEach(() => jest.resetAllMocks());

  it('requests a catalog page and maps missing prices without displaying zero', async () => {
    jest.mocked(apiClient.get).mockResolvedValue({ data: [
      { barcode: '1', name: 'Café', best_price: 8, supermarket: 'Mercado A' },
      { barcode: '2', name: 'Açúcar', best_price: null, supermarket: null, image_url: 'https://example.com/photo.jpg' },
    ] });
    const products = await getProducts('CAFE', 40);
    expect(apiClient.get).toHaveBeenCalledWith('/api/v1/products/browse', {
      params: { q: 'CAFE', offset: 40, limit: PRODUCT_PAGE_SIZE }, timeout: 12000,
    });
    expect(products.map(p => p.barcode)).toEqual(['1', '2']);
    expect(products[0].bestPrice).toBe(8);
    expect(products[1].bestPrice).toBeUndefined();
    expect(products[1].supermarket).toBeUndefined();
    expect(products[1].imageUrl).toBe('https://example.com/photo.jpg');
    expect(products[1].localPriceUnavailable).toBeUndefined();
  });

  it('keeps local metadata searchable offline but never asserts that no local price exists', async () => {
    jest.mocked(apiClient.get).mockRejectedValue(new Error('offline'));
    jest.mocked(getLocalPrices).mockResolvedValue([]);
    const cachedProducts = [
      { barcode: '1', name: 'Café', brand: 'São João', createdAt: '2026-12-30', bestPrice: 12, supermarket: 'Old market' },
      { barcode: '2', name: 'Açúcar', createdAt: '2026-12-30', bestPrice: 6 },
    ];
    jest.mocked(getLocalProducts).mockResolvedValue(cachedProducts);
    const products = await getProducts('sao joao');
    expect(products).toHaveLength(1);
    expect(products[0].barcode).toBe('1');
    expect(products[0].bestPrice).toBeUndefined();
    expect(products[0].supermarket).toBeUndefined();
    expect(products[0].localPriceUnavailable).toBe(true);
  });
});
