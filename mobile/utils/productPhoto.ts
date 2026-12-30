import * as FileSystem from 'expo-file-system/legacy';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { Platform } from 'react-native';

export const isLocalProductPhoto = (uri?: string): boolean => !!uri && /^file:\/\//i.test(uri);

/** Resize only oversized photos, keep the original aspect ratio and high JPEG quality. */
export async function prepareProductPhoto(asset: { uri: string; width: number; height: number }, forOcr: boolean) {
  const longest = Math.max(asset.width, asset.height);
  const actions = longest > 1600
    ? [{ resize: asset.width >= asset.height ? { width: 1600 } : { height: 1600 } }]
    : [];
  const photo = await manipulateAsync(asset.uri, actions, {
    compress: 0.9, format: SaveFormat.JPEG, base64: forOcr,
  });
  if (Platform.OS === 'web' || !FileSystem.documentDirectory) return photo;
  // Camera and manipulator output is temporary; retain pending photos across app restarts.
  const directory = FileSystem.documentDirectory + 'product-photos/';
  await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
  const uri = directory + Date.now() + '-' + Math.random().toString(36).slice(2) + '.jpg';
  await FileSystem.copyAsync({ from: photo.uri, to: uri });
  return { ...photo, uri };
}

export async function readProductPhoto(uri: string): Promise<string> {
  const info = await FileSystem.getInfoAsync(uri);
  if (!info.exists) throw new Error('Foto local não encontrada. Tire outra foto do produto.');
  if (info.size > 4_200_000) throw new Error('Foto local muito grande. Tire outra foto do produto.');
  return FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
}

/** Only delete files created by our own persistent photo capture flow. */
export async function releaseProductPhoto(uri: string): Promise<void> {
  if (FileSystem.documentDirectory && uri.startsWith(FileSystem.documentDirectory + 'product-photos/')) {
    await FileSystem.deleteAsync(uri, { idempotent: true });
  }
}
