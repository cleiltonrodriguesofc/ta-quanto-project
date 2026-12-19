import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ApiAuthService, VerificationRequiredError } from '../src/infrastructure/api/ApiAuthService';
import { apiClient } from '../src/infrastructure/api/apiClient';

jest.mock('../src/infrastructure/api/apiClient', () => ({ apiClient: { post: jest.fn() } }));
jest.mock('jwt-decode', () => ({ jwtDecode: () => ({ sub: 'account-id', exp: 4102444800 }) }));
jest.mock('@react-native-async-storage/async-storage');

describe('FastAPI authentication', () => {
  beforeEach(() => jest.clearAllMocks());

  it('authenticates against our backend and saves its tokens', async () => {
    apiClient.post.mockResolvedValue({ data: { access_token: 'access', refresh_token: 'refresh' } });
    const session = await new ApiAuthService().signInWithEmail('user@example.com', 'secret');
    expect(apiClient.post).toHaveBeenCalledWith('/api/v1/auth/login', { email: 'user@example.com', password: 'secret' });
    expect(session.userId).toBe('account-id');
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith('auth_access_token', 'access');
    expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  });

  it('does not persist a session before email verification', async () => {
    apiClient.post.mockResolvedValue({ data: { verification_required: true } });
    await expect(new ApiAuthService().signUpWithEmail('user@example.com', 'secret123', 'User', true))
      .rejects.toBeInstanceOf(VerificationRequiredError);
    expect(apiClient.post).toHaveBeenCalledWith('/api/v1/auth/register', {
      email: 'user@example.com', password: 'secret123', name: 'User', accepted_policy: true,
    });
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it('clears only session credentials on logout', async () => {
    AsyncStorage.getItem.mockResolvedValue('refresh');
    apiClient.post.mockResolvedValue({});
    await new ApiAuthService().signOut();
    expect(apiClient.post).toHaveBeenCalledWith('/api/v1/auth/logout', { refresh_token: 'refresh' });
    expect(AsyncStorage.removeItem).toHaveBeenCalledWith('@auth_access_token');
    expect(AsyncStorage.removeItem).toHaveBeenCalledWith('@auth_refresh_token');
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('auth_access_token');
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('auth_refresh_token');
    expect(AsyncStorage.clear).not.toHaveBeenCalled();
  });
});
