import axios from 'axios';
import { sessionStorage } from './sessionStorage';

// URL do FastAPI (pode ser o IP local durante o desenvolvimento, ex: http://192.168.1.100:8000)
// Configurado via variável de ambiente
const API_URL = process.env.EXPO_PUBLIC_API_URL || 'http://localhost:8000';


export const apiClient = axios.create({
  baseURL: API_URL,
  // Render gratuito pode levar mais de 50s para iniciar.
  timeout: 65000,
  headers: {
    'Content-Type': 'application/json',
    'Bypass-Tunnel-Reminder': 'true',
  },
});

// Interceptor para injetar o token de acesso
apiClient.interceptors.request.use(
  async (config) => {
    try {
      const token = await sessionStorage.getItem('@auth_access_token');
      if (token && config.headers) {
        config.headers.Authorization = `Bearer ${token}`;
      }
    } catch {
      console.warn('Erro ao ler o token');
    }
    return config;
  },
  (error) => Promise.reject(error)
);

let refreshInFlight: Promise<string | null> | null = null;

/** A rotating refresh token must be used only once, even when several requests return 401. */
export function refreshAccessToken(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;
  const refresh = async (): Promise<string | null> => {
    const token = await sessionStorage.getItem('@auth_refresh_token');
    if (!token) return null;
    try {
      const { data } = await axios.post(`${API_URL}/api/v1/auth/refresh`, { refresh_token: token }, { timeout: 65000 });
      if (!data.access_token || !data.refresh_token) return null;
      if (await sessionStorage.getItem('@auth_refresh_token') !== token) return null;
      await sessionStorage.setItem('@auth_refresh_token', data.refresh_token);
      await sessionStorage.setItem('@auth_access_token', data.access_token);
      return data.access_token;
    } catch (error) {
      if (axios.isAxiosError(error) && [400, 401, 403].includes(error.response?.status ?? 0) &&
          await sessionStorage.getItem('@auth_refresh_token') === token) {
        await sessionStorage.removeItem('@auth_access_token');
        await sessionStorage.removeItem('@auth_refresh_token');
      }
      return null;
    }
  };
  refreshInFlight = refresh().finally(() => { refreshInFlight = null; });
  return refreshInFlight;
}

apiClient.interceptors.response.use(
  response => response,
  async error => {
    const request = error.config;
    if (error.response?.status === 401 && request && !request._retry &&
        !/\/auth\/(login|register|refresh|logout|verify-email|resend-verification|forgot-password|reset-password|google\/start|google\/exchange)\/?$/.test(request.url || '')) {
      request._retry = true;
      try {
        // Another request may already have refreshed the token.
        const current = await sessionStorage.getItem('@auth_access_token');
        const sent = request.headers?.Authorization;
        const token = current && sent !== `Bearer ${current}` ? current : await refreshAccessToken();
        if (token) {
          request.headers.Authorization = `Bearer ${token}`;
          return apiClient(request);
        }
      } catch {
        // The original request error remains the source of feedback.
      }
    }
    return Promise.reject(error);
  },
);
