import AsyncStorage from '@react-native-async-storage/async-storage';
import { jwtDecode } from 'jwt-decode';

/** Read the account identity even when a token has expired offline. */
export async function getAuthenticatedUserId(): Promise<string | undefined> {
  try {
    const token = await AsyncStorage.getItem('@auth_access_token');
    if (!token) return undefined;
    const sub = jwtDecode<{ sub?: string }>(token).sub;
    return typeof sub === 'string' && sub.length > 0 ? sub : undefined;
  } catch {
    return undefined;
  }
}
