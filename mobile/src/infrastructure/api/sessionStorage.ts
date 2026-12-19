import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

type TokenKey = '@auth_access_token' | '@auth_refresh_token';
const secureKey = (key: TokenKey) => key.slice(1);
const webTokens = new Map<TokenKey, string>();

// Native tokens use the OS-protected key store. On web keep tokens only in memory.
export const sessionStorage = {
  async getItem(key: TokenKey): Promise<string | null> {
    if (Platform.OS === 'web') {
      await AsyncStorage.removeItem(key);
      return webTokens.get(key) ?? null;
    }
    const stored = await SecureStore.getItemAsync(secureKey(key));
    if (stored !== null) {
      await AsyncStorage.removeItem(key);
      return stored;
    }
    const legacy = await AsyncStorage.getItem(key);
    if (legacy !== null) {
      await SecureStore.setItemAsync(secureKey(key), legacy);
      await AsyncStorage.removeItem(key);
    }
    return legacy;
  },
  async setItem(key: TokenKey, value: string): Promise<void> {
    if (Platform.OS === 'web') webTokens.set(key, value);
    else await SecureStore.setItemAsync(secureKey(key), value);
    await AsyncStorage.removeItem(key);
  },
  async removeItem(key: TokenKey): Promise<void> {
    await AsyncStorage.removeItem(key);
    if (Platform.OS === 'web') webTokens.delete(key);
    else await SecureStore.deleteItemAsync(secureKey(key));
  },
};
