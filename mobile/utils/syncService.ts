import { publishPhoto } from './photoEvents';
import { isLocalProductPhoto } from './productPhoto';
import { getAuthenticatedUserId } from './authenticatedUser';
import { saveLocalSupermarkets } from './storage';
import { getSupermarketsUseCase } from '@/src/application';
import { asyncStoragePriceRepository } from '@/src/infrastructure/storage';
import { apiPriceRepository } from '@/src/infrastructure/api';

let syncAgain = false;
let activePhotoSync: Promise<void> | null = null;
let photoSyncAgain = false;
let activePriceSync: Promise<{ syncedCount: number; errors: string[] }> | null = null;

export const syncOfflineData = async (): Promise<{ syncedCount: number; errors: string[] }> => {
  if (activePriceSync) { syncAgain = true; return activePriceSync; }
  activePriceSync = runPriceSync();
  try {
    return await activePriceSync;
  } finally {
    activePriceSync = null;
    if (syncAgain) { syncAgain = false; void syncOfflineData(); }
  }
};

const runPriceSync = async (): Promise<{ syncedCount: number; errors: string[] }> => {
  const errors: string[] = [];
  let syncedCount = 0;

  // Só sincroniza se o usuário estiver autenticado
  const owner = await getAuthenticatedUserId();
  if (!owner) {
    return { syncedCount: 0, errors: [] };
  }

  try {
    const offlinePrices = (await asyncStoragePriceRepository.getPending()).filter(price => price.userId === owner);
    if (offlinePrices.length > 0) {
      // Storage returns newest first. Never overwrite a correction with the earlier amount.
      const groups = new Map<string, typeof offlinePrices>();
      for (const price of offlinePrices) {
        const key = JSON.stringify([price.barcode, price.cityKey, price.supermarketId || price.supermarket.trim().toLowerCase()]);
        const group = groups.get(key);
        if (group) group.push(price);
        else groups.set(key, [price]);
      }
      for (const group of groups.values()) {
        const price = group[0];
        if (await getAuthenticatedUserId() !== owner) break;
        try {
          const saved = await apiPriceRepository.add(price);
          if (await getAuthenticatedUserId() !== owner) break;
          const localIds = group.map(item => item.id);
          const withPhoto = group.find(item=>isLocalProductPhoto(item.imageUrl));
          if (withPhoto) {
            await asyncStoragePriceRepository.queuePhoto({ id: saved.id, uri: withPhoto.imageUrl!, localIds, owner });
          }
          await asyncStoragePriceRepository.markSynced(localIds);
          syncedCount += 1;
        } catch (error: any) {
          errors.push(error?.message || 'Price sync failed');
        }
      }
    }
    // The photo worker never blocks later price reports.
    startPhotoSync(owner);
  } catch (error: any) {
    console.error('[syncService] Error syncing offline data:', error);
    errors.push(error.message || 'Unknown sync error');
  }

  return { syncedCount, errors };
};

function startPhotoSync(owner: string) {
  if (activePhotoSync) { photoSyncAgain = true; return; }
  activePhotoSync = syncPhotos(owner).finally(() => {
    activePhotoSync = null;
    if (photoSyncAgain) {
      photoSyncAgain = false;
      void getAuthenticatedUserId().then(current => {
        if (current) startPhotoSync(current);
      }).catch(() => {});
    }
  });
}

async function syncPhotos(owner: string): Promise<void> {
  try {
    const photos = (await asyncStoragePriceRepository.getPendingPhotos()).filter(photo => photo.owner === owner);
    for (const photo of photos) {
      if (await getAuthenticatedUserId() !== owner) break;
      try {
        const shared = await apiPriceRepository.attachPhoto(photo.id, photo.uri);
        if (await getAuthenticatedUserId() !== owner) break;
        if (shared.imageUrl) {
          await asyncStoragePriceRepository.markPhotoSynced(photo, shared.imageUrl);
          if (shared.barcode && await getAuthenticatedUserId() === owner) publishPhoto(shared.barcode, shared.imageUrl);
        }
      } catch (error: any) {
        console.warn('[syncService] Photo upload pending; will retry. Status:', error?.response?.status ?? 'unavailable');
        // Retry the durable photo queue on a later sync.
      }
    }
  } catch {
    // Photos must never interrupt the price queue.
  }
}

/**
 * Baixa dados do servidor (supermercados) e salva localmente
 * para uso offline. Chamado após o login bem-sucedido.
 */
export const hydrateLocalCache = async (): Promise<void> => {
  try {
    const supermarkets = await getSupermarketsUseCase.execute().catch(() => []);
    if (supermarkets.length > 0) {
      // Converte para o formato esperado pelo storage
      const raw = supermarkets.map((s: any) => ({ id: s.id, name: s.name, address: s.address, cityKey: s.cityKey, cityName: s.cityName, stateCode: s.stateCode, location: s.location }));
      await saveLocalSupermarkets(raw as any);
    }
    console.log('[syncService] Cache local hidratado com sucesso');
  } catch (error: any) {
    console.warn('[syncService] Falha ao hidratar cache:', error.message);
  }
};
