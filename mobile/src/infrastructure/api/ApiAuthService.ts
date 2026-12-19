import { IAuthService, AuthSession } from '../../domain/repositories/IAuthService';
import axios from 'axios';
import { apiClient } from './apiClient';
import { sessionStorage } from './sessionStorage';
import { jwtDecode } from 'jwt-decode'; // We will need to add jwt-decode

export class ApiAuthService implements IAuthService {
  async signInWithEmail(email: string, password: string): Promise<AuthSession> {
    try {
      const response = await apiClient.post('/api/v1/auth/login', { email, password });
      const { access_token, refresh_token } = response.data;
      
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
      if (axios.isAxiosError(error) && !error.response) throw new Error('Não foi possível conectar. Tente novamente.');
      throw new Error('Credenciais inválidas');
    }
  }

  async signUpWithEmail(email: string, password: string, name?: string): Promise<AuthSession> {
    try {
      // name is required in our backend RegisterRequest
      const response = await apiClient.post('/api/v1/auth/register', { 
        email, 
        password,
        name: name?.trim() || email.split('@')[0]
      });
      const { access_token, refresh_token } = response.data;
      
      await sessionStorage.setItem('@auth_access_token', access_token);
      await sessionStorage.setItem('@auth_refresh_token', refresh_token);
      
      const decoded: any = jwtDecode(access_token);
      
      return {
        userId: decoded.sub,
        email: email,
        accessToken: access_token,
      };
    } catch {
      console.warn('[Auth] Falha no cadastro');
      throw new Error('Erro ao registrar usuário');
    }
  }

  async signInWithGoogle(): Promise<AuthSession> {
    // To be implemented via backend later
    throw new Error('Login com Google em desenvolvimento');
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

      // Access token expirado → tenta renovar com o refresh token
      const refreshToken = await sessionStorage.getItem('@auth_refresh_token');
      if (!refreshToken) return null;

      try {
        const { data } = await apiClient.post('/api/v1/auth/refresh', {
          refresh_token: refreshToken,
        });

        if (data.access_token) {
          await sessionStorage.setItem('@auth_access_token', data.access_token);
          await sessionStorage.setItem('@auth_refresh_token', data.refresh_token);

          const newDecoded: any = jwtDecode(data.access_token);
          return {
            userId: newDecoded.sub,
            email: '',
            accessToken: data.access_token,
          };
        }
      } catch (refreshError) {
        if (axios.isAxiosError(refreshError) && [400, 401, 403].includes(refreshError.response?.status ?? 0)) {
          await sessionStorage.removeItem('@auth_access_token');
          await sessionStorage.removeItem('@auth_refresh_token');
        }
      }

      return null;
    } catch (error) {
      return null;
    }
  }
}
