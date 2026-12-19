import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { sessionStorage } from '@/src/infrastructure/api/sessionStorage';

it('migrates a legacy token before deleting the plaintext copy', async () => {
  jest.mocked(SecureStore.getItemAsync).mockResolvedValueOnce(null);
  jest.mocked(AsyncStorage.getItem).mockResolvedValueOnce('legacy');
  expect(await sessionStorage.getItem('@auth_access_token')).toBe('legacy');
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith('auth_access_token', 'legacy');
  expect(AsyncStorage.removeItem).toHaveBeenCalledWith('@auth_access_token');
});
