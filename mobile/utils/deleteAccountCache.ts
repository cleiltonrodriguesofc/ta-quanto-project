import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import { asyncStoragePriceRepository } from '@/src/infrastructure/storage';

/** Remove private local data associated with the deleted owner, not other accounts or public catalog. */
export async function deleteAccountCache(owner: string): Promise<void> {
  const uris = await asyncStoragePriceRepository.deleteOwned(owner);
  const keys = ['taquanto_user:' + owner, 'taquanto_shopping_basket:v2:' + owner, 'push-opt-in:' + owner];
  keys.push('taquanto_smart_list:' + owner);
  for (const key of await AsyncStorage.getAllKeys()) {
    if (['taquanto_shopping_basket:v2:', 'taquanto_selected_supermarket:', 'taquanto_shop_mode_active:'].some(prefix => key === prefix + owner || key.startsWith(prefix + owner + ':city:'))) keys.push(key);
  }
  const legacy = await AsyncStorage.getItem('taquanto_user');
  if (legacy) {
    try { if (JSON.parse(legacy)?.id === owner) keys.push('taquanto_user'); } catch { /* Unknown owner: do not erase. */ }
  }
  await AsyncStorage.multiRemove(keys);
  const directory = FileSystem.documentDirectory && FileSystem.documentDirectory + 'product-photos/';
  if (directory) {
    for (const uri of uris) {
      if (uri.startsWith(directory) && /^[a-zA-Z0-9-]+\.jpg$/.test(uri.slice(directory.length))) {
        await FileSystem.deleteAsync(uri, { idempotent: true });
      }
    }
  }
}
