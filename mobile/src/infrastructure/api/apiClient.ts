import axios from 'axios';
import { jwtDecode } from 'jwt-decode';
import { getActiveRegion } from '@/utils/region';
import { sessionStorage } from './sessionStorage';

// URL do FastAPI (pode ser o IP local durante o desenvolvimento, ex: http://192.168.1.100:8000)
// Configurado via variável de ambiente
const API_URL = (process.env.EXPO_PUBLIC_API_URL || (__DEV__ ? 'http://localhost:8000' : 'https://taquanto-jv0e.onrender.com')).trim().replace(/\/+$/, '');
if (!__DEV__ && !/^https:\/\/[^\s/@?#]+(?::\d+)?(?:\/[^\s?#]*)?$/i.test(API_URL)) {
  throw new Error('O aplicativo distribuído exige uma URL HTTPS válida para a API.');
}


export const apiClient = axios.create({
  baseURL: API_URL,
  // Render gratuito pode levar mais de 50s para iniciar.
  timeout: 65000,
  headers: {
    'Content-Type': 'application/json',
    'Bypass-Tunnel-Reminder': 'true',
  },
});

export function accessTokenOwner(token: string | null | undefined): string | undefined {
  try { return token ? jwtDecode<{sub?: string}>(token).sub : undefined; }
  catch { return undefined; }
}

// Interceptor para injetar o token de acesso
apiClient.interceptors.request.use(
  async (config) => {
    const request = config as typeof config & { _authOwner?: string };
    const city = getActiveRegion();
    if (city && config.method === 'get' && /^\/api\/v1\/(saved-baskets\/?$|supermarkets\/?$|products\/(?!catalog$)[^/]+$|prices\/(?:$|stats$|recent-products$|current-products$|barcode\/))/.test(config.url || '')) {
      config.params = { ...config.params, city: config.params?.city ?? city.key };
    }
    if (city && config.method === 'post' && /^\/api\/v1\/saved-baskets\/?$/.test(config.url || '') && typeof config.data === 'object') {
      config.data = {...config.data, city_key: config.data.city_key ?? city.key};
    }
    const token = await sessionStorage.getItem('@auth_access_token').catch(() => null);
    const owner = accessTokenOwner(token);
    if (request._authOwner && request._authOwner !== owner) {
      throw new Error('A conta mudou. Tente novamente.');
    }
    if (token && config.headers) {
      config.headers.Authorization = `Bearer ${token}`;
      request._authOwner = owner;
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
        const sentOwner = accessTokenOwner(typeof sent === 'string' ? sent.replace(/^Bearer /, '') : undefined);
        // A request made by one account must never be retried using another account's token.
        if (!sentOwner || accessTokenOwner(current) !== sentOwner) return Promise.reject(error);
        const token = current && sent !== `Bearer ${current}` ? current : await refreshAccessToken();
        if (token && accessTokenOwner(token) === sentOwner) {
          request._authOwner = sentOwner;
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
