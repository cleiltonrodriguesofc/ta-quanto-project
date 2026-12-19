import { IAuthService, AuthSession } from '../../domain/repositories/IAuthService';
import axios from 'axios';
import { apiClient, refreshAccessToken } from './apiClient';
import { sessionStorage } from './sessionStorage';
import { jwtDecode } from 'jwt-decode'; // We will need to add jwt-decode

export class VerificationRequiredError extends Error {
  constructor() { super('Confirme seu e-mail para continuar.'); this.name = 'VerificationRequiredError'; }
}

function authError(error: unknown, fallback: string): Error {
  if (error instanceof VerificationRequiredError) return error;
  if (axios.isAxiosError(error)) {
    if (!error.response) return new Error('Não foi possível conectar. Tente novamente.');
    if (typeof error.response.data?.detail === 'string') return new Error(error.response.data.detail);
    if (error.response.status === 422) return new Error('Confira os dados informados.');
  }
  return new Error(fallback);
}

export class ApiAuthService implements IAuthService {
  async signInWithEmail(email: string, password: string): Promise<AuthSession> {
    try {
      const response = await apiClient.post('/api/v1/auth/login', { email, password });
      if (response.data.verification_required) throw new VerificationRequiredError();
      const { access_token, refresh_token } = response.data;
      if (!access_token || !refresh_token) throw new Error('Resposta inválida do servidor.');
      
      await sessionStorage.setItem('@auth_access_token', access_token);
      await sessionStorage.setItem('@auth_refresh_token', refresh_token);
      
      const decoded: any = jwtDecode(access_token);
      
      return {
        userId: decoded.sub,
        email: email,
        accessToken: access_token,
      };
    } catch (error) {
      console.warn('[Auth] Falha no login');
      throw authError(error, 'Credenciais inválidas');
    }
  }

  async signUpWithEmail(email: string, password: string, name?: string, acceptedPolicy?: boolean): Promise<AuthSession> {
    try {
      // name is required in our backend RegisterRequest
      const response = await apiClient.post('/api/v1/auth/register', { 
        email, 
        password,
        name: name?.trim() || email.split('@')[0],
        accepted_policy: acceptedPolicy === true
      });
      if (response.data.verification_required) throw new VerificationRequiredError();
      const { access_token, refresh_token } = response.data;
      if (!access_token || !refresh_token) throw new Error('Resposta inválida do servidor.');
      
      await sessionStorage.setItem('@auth_access_token', access_token);
      await sessionStorage.setItem('@auth_refresh_token', refresh_token);
      
      const decoded: any = jwtDecode(access_token);
      
      return {
        userId: decoded.sub,
        email: email,
        accessToken: access_token,
      };
    } catch (error) {
      console.warn('[Auth] Falha no cadastro');
      throw authError(error, 'Erro ao registrar usuário');
    }
  }

  async verifyEmail(email: string, password: string, code: string): Promise<AuthSession> {
    try {
      const { data } = await apiClient.post('/api/v1/auth/verify-email', { email, password, code });
      if (!data.access_token || !data.refresh_token) throw new Error('Resposta inválida.');
      await sessionStorage.setItem('@auth_refresh_token', data.refresh_token);
      await sessionStorage.setItem('@auth_access_token', data.access_token);
      return { userId: jwtDecode<{ sub: string }>(data.access_token).sub, email, accessToken: data.access_token };
    } catch (error) {
      throw authError(error, 'Não foi possível confirmar o e-mail.');
    }
  }

  async signInWithGoogle(): Promise<AuthSession> {
    try {
      const [Crypto, WebBrowser, Linking] = await Promise.all([
        import('expo-crypto'), import('expo-web-browser'), import('expo-linking'),
      ]);
      const random = await Crypto.getRandomBytesAsync(32);
      const proof = Array.from(random, value => value.toString(16).padStart(2, '0')).join('');
      const challenge = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, proof);
      const { data: start } = await apiClient.post('/api/v1/auth/google/start', {
        challenge, accepted_policy: true,
      });
      if (typeof start.url !== 'string' || !start.url.startsWith('https://accounts.google.com/o/oauth2/v2/auth?')) {
        throw new Error('Resposta inválida do servidor.');
      }
      const redirect = 'taquanto://auth/google';
      const response = await WebBrowser.openAuthSessionAsync(start.url, redirect);
      if (response.type !== 'success') throw new Error('Login com Google cancelado.');
      if (!response.url.startsWith(redirect + '?')) throw new Error('Redirecionamento inválido.');
      const params = Linking.parse(response.url).queryParams;
      if (params?.state !== start.state || params?.result !== 'ok' || typeof params?.code !== 'string') {
        throw new Error('Não foi possível concluir o login com Google.');
      }
      const { data } = await apiClient.post('/api/v1/auth/google/exchange', {
        state: start.state, proof, exchange_code: params.code,
      });
      if (!data.access_token || !data.refresh_token) throw new Error('Resposta inválida.');
      await sessionStorage.setItem('@auth_refresh_token', data.refresh_token);
      await sessionStorage.setItem('@auth_access_token', data.access_token);
      return { userId: jwtDecode<{sub: string}>(data.access_token).sub, email: '', accessToken: data.access_token };
    } catch (error) {
      if (axios.isAxiosError(error)) throw authError(error, 'Não foi possível entrar com Google.');
      throw error;
    }
  }

  async signOut(): Promise<void> {
    try {
      const refresh_token = await sessionStorage.getItem('@auth_refresh_token');
      if (refresh_token) {
        await apiClient.post('/api/v1/auth/logout', { refresh_token });
      }
    } catch {
      console.warn('[Auth] Falha ao sincronizar saída');
    } finally {
      await sessionStorage.removeItem('@auth_access_token');
      await sessionStorage.removeItem('@auth_refresh_token');
    }
  }

  async getSession(): Promise<AuthSession | null> {
    try {
      const accessToken = await sessionStorage.getItem('@auth_access_token');
      if (!accessToken) return null;

      const decoded: any = jwtDecode(accessToken);
      const isExpired = decoded.exp * 1000 < Date.now();

      if (!isExpired) {
        return {
          userId: decoded.sub,
          email: '',
          accessToken,
        };
      }

      const refreshed = await refreshAccessToken();
      if (refreshed) {
        const newDecoded = jwtDecode<{ sub: string }>(refreshed);
        return { userId: newDecoded.sub, email: '', accessToken: refreshed };
      }
      return null;
    } catch (error) {
      return null;
    }
  }
}
