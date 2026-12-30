import { publishPhoto, publishPriceSynced } from './photoEvents';
import { isLocalProductPhoto, releaseProductPhoto } from './productPhoto';
import { searchKey } from './productSearch';
import { getAuthenticatedUserId } from './authenticatedUser';
import { saveLocalSupermarkets } from './storage';
import { getSupermarketsUseCase } from '@/src/application';
import { asyncStoragePriceRepository } from '@/src/infrastructure/storage';
import { apiPriceRepository } from '@/src/infrastructure/api';

let syncAgain = false;
const lastLegacyCheck = new Map<string, number>();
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

// Recover local rows from older builds only when the server confirms the same
// account, product, price and store. Never infer a city or replace a newer quote.
async function reconcileLegacy(owner: string) {
  if (Date.now() - (lastLegacyCheck.get(owner) || 0) < 300_000) return false;
  lastLegacyCheck.set(owner, Date.now());
  const legacy = await asyncStoragePriceRepository.getLegacyUnconfirmed?.(owner);
  if (!legacy?.length) return false;
  let recoveredPhoto = false;
  const history = await apiPriceRepository.getByUser(owner);
  for (const local of legacy) {
    if (await getAuthenticatedUserId() !== owner) return false;
    const match = history.find(remote => remote.userId === owner && remote.barcode === local.barcode &&
      Math.round(remote.price * 100) === Math.round(local.price * 100) &&
      Date.parse(remote.timestamp) >= Date.parse(local.timestamp) &&
      (local.supermarketId ? remote.supermarketId === local.supermarketId :
        !!local.cityKey && remote.cityKey === local.cityKey && searchKey(remote.supermarket) === searchKey(local.supermarket)));
    if (!match) continue;
    if (isLocalProductPhoto(local.imageUrl)) {
      await asyncStoragePriceRepository.queuePhoto({id: match.id, uri: local.imageUrl!, localIds: [local.id], owner});
      recoveredPhoto = true;
    }
    await asyncStoragePriceRepository.markSynced([local.id], match);
  }
  return recoveredPhoto;
}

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
          await asyncStoragePriceRepository.markSynced(localIds, saved);
          if (saved.barcode) publishPriceSynced(saved.barcode);
          syncedCount += 1;
        } catch (error: any) {
          const detail = error?.response?.data?.detail;
          const message = typeof detail === 'string' ? detail : error?.message || 'Price sync failed';
          errors.push(message);
          console.warn('[syncService] Price remains queued; HTTP status:', error?.response?.status ?? 'unavailable');
        }
      }
    }
    // Retry existing old-build data only after the ordinary durable queue.
    // Begin the photo worker immediately; it is independent of legacy history recovery.
    void startPhotoSync(owner);
    const recoveredPhoto = await reconcileLegacy(owner).catch(() => false);
    if (recoveredPhoto && await getAuthenticatedUserId() === owner) void startPhotoSync(owner);
  } catch (error: any) {
    console.error('[syncService] Error syncing offline data:', error);
    errors.push(error.message || 'Unknown sync error');
  }

  return { syncedCount, errors };
};

function startPhotoSync(owner: string): Promise<void> {
  if (activePhotoSync) { photoSyncAgain = true; return activePhotoSync; }
  activePhotoSync = syncPhotos(owner).finally(() => {
    activePhotoSync = null;
    if (photoSyncAgain) {
      photoSyncAgain = false;
      void getAuthenticatedUserId().then(current => {
        if (current) startPhotoSync(current);
      }).catch(() => {});
    }
  });
  return activePhotoSync;
}

/** User-initiated retry includes waiting for the photo acknowledgement. */
export async function retryPendingUploads() {
  const result = await syncOfflineData();
  const owner = await getAuthenticatedUserId();
  if (owner) await startPhotoSync(owner);
  const remaining = owner ? (await asyncStoragePriceRepository.getPendingPhotos()).filter(p => p.owner === owner).length : 0;
  const pendingPrices = owner ? (await asyncStoragePriceRepository.getPending()).filter(p => p.userId === owner).length : 0;
  return {...result, pendingPhotos: remaining, pendingPrices};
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
          // A capture is no longer needed on disk after publication, unless another queued record uses it.
          const remaining = await asyncStoragePriceRepository.getPendingPhotos();
          const stored = await asyncStoragePriceRepository.getAll();
          if (!remaining.some(item => item.uri === photo.uri) && !stored.some(item => item.imageUrl === photo.uri)) {
            await releaseProductPhoto(photo.uri).catch(() => {});
          }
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
