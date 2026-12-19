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

// Interceptor para lidar com token expirado (refresh)
apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    
    // Se recebermos 401 e a requisição ainda não foi tentada novamente
    if (error.response?.status === 401 && originalRequest && !originalRequest._retry &&
        !/\/auth\/(login|register|refresh|logout)\/?$/.test(originalRequest.url || '')) {
      originalRequest._retry = true;
      
      try {
        const refreshToken = await sessionStorage.getItem('@auth_refresh_token');
        if (refreshToken) {
          // Tenta atualizar o token
          const { data } = await axios.post(`${API_URL}/api/v1/auth/refresh`, {
            refresh_token: refreshToken
          }, { timeout: 65000 });
          
          if (data.access_token) {
            await sessionStorage.setItem('@auth_access_token', data.access_token);
            await sessionStorage.setItem('@auth_refresh_token', data.refresh_token);
            
            // Refaz a requisição original com o novo token
            originalRequest.headers.Authorization = `Bearer ${data.access_token}`;
            return apiClient(originalRequest);
          }
        }
      } catch (refreshError) {
        // Apenas rejeição explícita do token encerra a sessão; falhas de rede não.
        if (axios.isAxiosError(refreshError) && [400, 401, 403].includes(refreshError.response?.status ?? 0)) {
          await sessionStorage.removeItem('@auth_access_token');
          await sessionStorage.removeItem('@auth_refresh_token');
        }
        // Redirecionamento pode ser feito em um provider superior ou evento
      }
    }
    
    return Promise.reject(error);
  }
);
