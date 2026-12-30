import { matchesSearch, compareProducts } from './productSearch';
import { apiClient } from '@/src/infrastructure/api/apiClient';
import { lookupProductUseCase } from '@/src/application';
import { Product } from '@/types/product';
import { getLocalPrices, getLocalProducts, saveLocalProducts } from './storage';

export const fetchProductMetadata = async (barcode: string): Promise<Product | null> => {
  const result = await lookupProductUseCase.execute(barcode);
  if (!result) return null;
  return {
    barcode: result.barcode,
    name: result.name,
    brand: result.brand,
    imageUrl: result.imageUrl,
    avgPrice: result.avgPrice,
    createdAt: result.createdAt,
  };
};

export const searchProductsLocally = async (query: string): Promise<Product[]> => {
  const products = await getLocalProducts();
  return products.filter(p => matchesSearch(query, p.name, p.brand, p.barcode))
    .sort((a, b) => compareProducts(a.name, b.name, a.barcode, b.barcode));
};

export const addProductToLocalCache = async (product: Product): Promise<void> => {
  const products = await getLocalProducts();
  const existingIndex = products.findIndex(p => p.barcode === product.barcode);
  let updated: Product[];
  if (existingIndex >= 0) {
    updated = [...products];
    updated[existingIndex] = { ...products[existingIndex], ...product, imageUrl: product.imageUrl || products[existingIndex].imageUrl };
  } else {
    updated = [...products, product];
  }
  await saveLocalProducts(updated as any);
};

/** National catalogue with current prices for the selected city, fetched one page at a time. */
export const PRODUCT_PAGE_SIZE = 40;
export const getProducts = async (query = '', offset = 0): Promise<Product[]> => {
  try {
    const { data } = await apiClient.get('/api/v1/products/browse', {
      params: { q: query, offset, limit: PRODUCT_PAGE_SIZE }, timeout: 12000,
    });
    const products: Product[] = data.map((p: any) => ({
      barcode: p.barcode, name: p.name, brand: p.brand ?? undefined, imageUrl: p.image_url ?? undefined,
      bestPrice: p.best_price ?? undefined, supermarket: p.supermarket ?? undefined, createdAt: p.updated_at,
    }));
    return products;
  } catch {
    const [catalog, prices] = await Promise.all([getLocalProducts(), getLocalPrices()]);
    const productsByCode = new Map(catalog.map(p => [p.barcode, p]));
    for (const price of prices) {
      if (!price.barcode) continue;
      const existing = productsByCode.get(price.barcode);
      productsByCode.set(price.barcode, {
        ...existing, barcode: price.barcode, name: price.productName, brand: price.brand || existing?.brand,
        imageUrl: price.imageUrl || existing?.imageUrl, createdAt: price.timestamp,
      });
    }
    const products = [...productsByCode.values()];
    return products.filter(p => matchesSearch(query, p.name, p.brand, p.barcode))
      .sort((a, b) => compareProducts(a.name, b.name, a.barcode, b.barcode))
      .slice(offset, offset + PRODUCT_PAGE_SIZE)
      .map(p => ({...p, bestPrice: undefined, supermarket: undefined, avgPrice: undefined, localPriceUnavailable: true}));
  }
};
