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
type PhotoFailure = { id: string; message: string };
let activePhotoSync: Promise<PhotoFailure[]> | null = null;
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
async function reconcileLegacy(owner: string, force = false) {
  if (!force && Date.now() - (lastLegacyCheck.get(owner) || 0) < 300_000) return false;
  const [legacy, orphanPhotos] = await Promise.all([
    asyncStoragePriceRepository.getLegacyUnconfirmed?.(owner) || [],
    asyncStoragePriceRepository.getUnqueuedLocalPhotos?.(owner) || [],
  ]);
  if (!legacy.length && !orphanPhotos.length) return false;
  lastLegacyCheck.set(owner, Date.now());
  let recoveredPhoto = false;
  const history = (await apiPriceRepository.getByUser(owner)).filter(remote => remote.userId === owner);
  const pendingIds = new Set((await asyncStoragePriceRepository.getPending()).map(p => p.id));
  const rows = [...new Map([...legacy, ...orphanPhotos].map(row => [row.id, row])).values()]
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  const queuedBarcodes = new Set<string>();
  for (const local of rows) {
    if (await getAuthenticatedUserId() !== owner) return false;
    const match = history.find(remote => remote.barcode === local.barcode &&
      Math.round(remote.price * 100) === Math.round(local.price * 100) &&
      Date.parse(remote.timestamp) >= Date.parse(local.timestamp) &&
      (local.supermarketId ? remote.supermarketId === local.supermarketId :
        !!local.cityKey && remote.cityKey === local.cityKey && searchKey(remote.supermarket) === searchKey(local.supermarket)));
    // The image belongs to the national product, not the reported amount.
    // Recover it using an existing OWN server contribution even if an old
    // price's city/amount/timestamp cannot be safely reconciled.
    if (local.barcode && isLocalProductPhoto(local.imageUrl) && !queuedBarcodes.has(local.barcode)) {
      const target = match || history.find(remote => remote.barcode === local.barcode);
      if (target) {
        const photoRows = rows.filter(row => row.barcode === local.barcode && isLocalProductPhoto(row.imageUrl));
        await asyncStoragePriceRepository.queuePhoto({
          id: target.id, uri: local.imageUrl!, localIds: photoRows.map(row => row.id), owner, barcode: local.barcode,
        });
        queuedBarcodes.add(local.barcode);
        recoveredPhoto = true;
      }
    }
    // Never infer that a pending price was accepted just because a photo
    // could be attached to a different contribution.
    if (match && !pendingIds.has(local.id)) {
      await asyncStoragePriceRepository.markSynced([local.id], match);
      if (match.barcode) publishPriceSynced(match.barcode);
    }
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
          if (!saved.id || saved.userId !== owner || saved.barcode !== price.barcode ||
              (price.cityKey && saved.cityKey !== price.cityKey) ||
              (price.supermarketId ? saved.supermarketId !== price.supermarketId : searchKey(saved.supermarket) !== searchKey(price.supermarket))) {
            throw new Error('O servidor não confirmou o registro nesta conta e supermercado.');
          }
          const localIds = group.map(item => item.id);
          const withPhoto = group.find(item=>isLocalProductPhoto(item.imageUrl));
          if (withPhoto) {
            await asyncStoragePriceRepository.queuePhoto({ id: saved.id, uri: withPhoto.imageUrl!, localIds, owner, barcode: saved.barcode });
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

function startPhotoSync(owner: string): Promise<PhotoFailure[]> {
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

/** A manual retry reports the actual failure for this product, not unrelated queued reports. */
export async function retryPendingUploads(barcode?: string) {
  const owner = await getAuthenticatedUserId();
  const result = await syncOfflineData();
  if (!owner || await getAuthenticatedUserId() !== owner) return {...result, pendingPhotos: 0, pendingPrices: 0, photoErrors: ['Entre novamente na sua conta para publicar a foto.']};
  // A manual retry must not be delayed by the background reconciliation interval.
  const recovered = await reconcileLegacy(owner, true).catch(() => false);
  let failures = await startPhotoSync(owner);
  if (recovered) failures = await startPhotoSync(owner);
  const stored = (await asyncStoragePriceRepository.getAll()).filter(p => p.userId === owner && (!barcode || p.barcode === barcode));
  const localIds = new Set(stored.map(p => p.id));
  const queued = (await asyncStoragePriceRepository.getPendingPhotos()).filter(p =>
    p.owner === owner && (!barcode || p.barcode === barcode || p.localIds.some(id => localIds.has(id))));
  const queuedIds = new Set(queued.map(p => p.id));
  const pending = await asyncStoragePriceRepository.getPending();
  const legacy = await asyncStoragePriceRepository.getLegacyUnconfirmed?.(owner) || [];
  const pendingPrices = new Set([...pending, ...legacy].filter(p => p.userId === owner && (!barcode || p.barcode === barcode)).map(p => p.id)).size;
  const pendingPhotos = new Set([...queued.map(p => p.uri), ...stored.filter(p => isLocalProductPhoto(p.imageUrl)).map(p => p.imageUrl!)]).size;
  const photoErrors = failures.filter(f => queuedIds.has(f.id)).map(f => f.message);
  if (pendingPhotos && !photoErrors.length) photoErrors.push('A foto está no aparelho, mas ainda não foi vinculada a uma contribuição publicada.');
  return {...result, pendingPhotos, pendingPrices, photoErrors};
}

function photoFailure(error: any): string {
  const status = error?.response?.status;
  const detail = error?.response?.data?.detail;
  const safeDetails = [
    'Armazenamento de fotos ainda não configurado',
    'O bucket de fotos precisa permitir leitura pública',
    'Sem permissão para publicar fotos no armazenamento',
    'Não foi possível verificar a leitura pública da foto',
    'Não foi possível salvar a foto agora',
    'Foto inválida ou muito grande',
    'Foto muito detalhada; tire outra foto do produto',
  ];
  if (safeDetails.includes(detail)) return detail;
  if (status === 404) return 'Não encontramos a contribuição vinculada à foto.';
  if (status === 401 || status === 403) return 'Não foi possível autorizar o envio. Entre novamente na conta.';
  if (status === 413 || status === 422) return 'A foto não foi aceita. Tire outra foto do produto.';
  if (status === 503 || status >= 500) return 'O servidor de fotos está indisponível. O arquivo continua salvo no aparelho.';
  if (typeof error?.message === 'string' && error.message.startsWith('Foto local ')) return error.message;
  return 'Não foi possível enviar a foto. O aplicativo tentará novamente.';
}

async function syncPhotos(owner: string): Promise<PhotoFailure[]> {
  const failures: PhotoFailure[] = [];
  try {
    const photos = (await asyncStoragePriceRepository.getPendingPhotos()).filter(photo => photo.owner === owner);
    for (const photo of photos) {
      if (await getAuthenticatedUserId() !== owner) break;
      try {
        let shared;
        try {
          shared = await apiPriceRepository.attachPhoto(photo.id, photo.uri);
        } catch (error: any) {
          if (error?.response?.status !== 404) throw error;
          // A price can be merged/deleted after the capture. Recover via any
          // other contribution to that same barcode owned by this account.
          const barcode = photo.barcode || (await asyncStoragePriceRepository.getAll())
            .find(p => photo.localIds.includes(p.id) && p.userId === owner)?.barcode;
          if (!barcode) throw error;
          const replacement = (await apiPriceRepository.getByUser(owner)).find(p =>
            p.userId === owner && p.barcode === barcode && p.id !== photo.id);
          if (!replacement || await getAuthenticatedUserId() !== owner) throw error;
          shared = await apiPriceRepository.attachPhoto(replacement.id, photo.uri);
        }
        if (await getAuthenticatedUserId() !== owner) break;
        if (!shared.imageUrl || !/^https:\/\//i.test(shared.imageUrl)) throw new Error('Photo URL not acknowledged');
        const captures = new Set([photo.uri, ...(await asyncStoragePriceRepository.getAll())
          .filter(p => p.userId === owner && photo.localIds.includes(p.id) && isLocalProductPhoto(p.imageUrl))
          .map(p => p.imageUrl!)]);
        await asyncStoragePriceRepository.markPhotoSynced(photo, shared.imageUrl);
        if (shared.barcode && await getAuthenticatedUserId() === owner) {
          publishPhoto(shared.barcode, shared.imageUrl);
          publishPriceSynced(shared.barcode);
        }
        // Release only after every queue/reference to this capture was removed.
        const remaining = await asyncStoragePriceRepository.getPendingPhotos();
        const stored = await asyncStoragePriceRepository.getAll();
        for (const uri of captures) {
          if (!remaining.some(item => item.uri === uri) && !stored.some(item => item.imageUrl === uri)) {
            await releaseProductPhoto(uri).catch(() => {});
          }
        }
      } catch (error: any) {
        failures.push({id: photo.id, message: photoFailure(error)});
        console.warn('[syncService] Photo upload pending; will retry. Status:', error?.response?.status ?? 'unavailable');
      }
    }
  } catch {
    // Photos must never interrupt the price queue.
  }
  return failures;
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
