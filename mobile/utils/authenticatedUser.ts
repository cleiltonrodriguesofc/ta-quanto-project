import { sessionStorage } from '@/src/infrastructure/api/sessionStorage';
import { jwtDecode } from 'jwt-decode';

/** Read the account identity even when a token has expired offline. */
export async function getAuthenticatedUserId(): Promise<string | undefined> {
  try {
    const token = await sessionStorage.getItem('@auth_access_token');
    if (!token) return undefined;
    const sub = jwtDecode<{ sub?: string }>(token).sub;
    return typeof sub === 'string' && sub.length > 0 ? sub : undefined;
  } catch {
    return undefined;
  }
}
