import { PriceEntry } from '@/types/price';
import { UserProfile } from '@/types/user';
import {
  getCommunityPricesUseCase,
  registerPriceUseCase,
  getPricesByBarcodeUseCase,
  getUserProfileUseCase,
  saveUserProfileUseCase,
  uploadAvatarUseCase,
  lookupProductUseCase,
} from '@/src/application';
import { apiPriceRepository } from '@/src/infrastructure/api';
import { getAuthenticatedUserId } from './authenticatedUser';
import { NewPrice } from '@/src/domain/entities';

export async function checkApiConnection(): Promise<boolean> {
  return true;
}

export async function fetchPrices(barcode?: string): Promise<PriceEntry[]> {
  try {
    const prices = await getCommunityPricesUseCase.execute(barcode);
    return prices as unknown as PriceEntry[];
  } catch (error) {
    console.error('[API Facade] fetchPrices error:', error);
    return [];
  }
}

export async function postPrice(price: Partial<PriceEntry>): Promise<PriceEntry> {
  const newPrice: NewPrice = {
    barcode: price.barcode || '',
    productName: price.productName || '',
    price: price.price || 0,
    supermarket: price.supermarket || '',
    brand: price.brand,
    imageUrl: price.imageUrl,
    userId: await getAuthenticatedUserId(),
    timestamp: price.timestamp || new Date().toISOString(),
  };

  const saved = await registerPriceUseCase.execute(newPrice);
  return saved as unknown as PriceEntry;
}

export async function getPricesForProduct(barcode: string): Promise<PriceEntry[]> {
  const prices = await getPricesByBarcodeUseCase.execute(barcode);
  return prices as unknown as PriceEntry[];
}

export async function getPricesByUser(userId: string): Promise<PriceEntry[]> {
  try {
    const prices = await apiPriceRepository.getByUser(userId);
    return prices as unknown as PriceEntry[];
  } catch (error) {
    console.error('[API Facade] getPricesByUser error:', error);
    return [];
  }
}

export async function fetchUserProfile(userId: string): Promise<UserProfile | null> {
  const user = await getUserProfileUseCase.execute(userId);
  if (!user) return null;

  return user;
}

export async function updateUserProfile(profile: UserProfile): Promise<UserProfile> {
  await saveUserProfileUseCase.execute(profile);
  return profile;
}

export async function uploadAvatar(userId: string, imageUri: string): Promise<string> {
  return uploadAvatarUseCase.execute(userId, imageUri);
}

export async function fetchProductFromCosmos(barcode: string) {
  const product = await lookupProductUseCase.execute(barcode);
  if (!product) return null;
  return {
    barcode: product.barcode,
    name: product.name,
    brand: product.brand,
    imageUrl: product.imageUrl,
    price: product.avgPrice,
  };
}

export async function fetchProductFromOpenFoodFacts(barcode: string) {
  return fetchProductFromCosmos(barcode);
}

export async function fetchProductFromUPCitemdb(barcode: string) {
  return fetchProductFromCosmos(barcode);
}

export async function fetchProductMetadata(barcode: string) {
  return lookupProductUseCase.execute(barcode);
}

export async function uploadPricesBatch(prices: PriceEntry[]): Promise<void> {
  for (const price of prices) {
    await postPrice(price);
  }
}

// Legacy api object facade for backward compatibility
export const api = {
  getPrices: fetchPrices,
  postPrice,
  getPricesForProduct,
  getPricesByUser,
  fetchUserProfile,
  updateUserProfile,
  uploadAvatar,
  uploadPricesBatch,
  fetchProductMetadata,
  checkApiConnection,
};
