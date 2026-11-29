import axios from 'axios';
import { getAccessToken, getAuthStorage, clearAllAuthStorage } from '../utils/authStorage';

export const API_BASE_URL = import.meta.env?.VITE_API_BASE_URL || 'http://localhost:5000/api';

const AUTH_BYPASS_PATHS = [
  '/auth/login',
  '/auth/refresh-token',
  '/auth/register',
  '/auth/forgot-password',
  '/auth/reset-password',
  '/onboarding/workspaces',
];

export function shouldBypassAuthRefresh(url = '') {
  const normalized = String(url).toLowerCase();
  return AUTH_BYPASS_PATHS.some((path) => normalized.includes(path));
}

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: { 'Content-Type': 'application/json' },
});

let refreshPromise = null;

api.interceptors.request.use((config) => {
  const token = getAccessToken();
  if (token) {
    config.headers = config.headers || {};
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config || {};
    const status = error.response?.status;

    if (status === 401 && !originalRequest._retry && !shouldBypassAuthRefresh(originalRequest.url)) {
      originalRequest._retry = true;
      try {
        if (!refreshPromise) {
          refreshPromise = (async () => {
            const store = getAuthStorage();
            const refreshToken = store.getItem('refreshToken');
            if (!refreshToken) {
              throw new Error('No refresh token available');
            }
            const { data } = await axios.post(`${API_BASE_URL}/auth/refresh-token`, { refreshToken });
            store.setItem('accessToken', data.accessToken);
            store.setItem('refreshToken', data.refreshToken);
            if (data.user) {
              store.setItem('user', JSON.stringify(data.user));
            }
            return data.accessToken;
          })().finally(() => {
            refreshPromise = null;
          });
        }

        const nextAccessToken = await refreshPromise;
        originalRequest.headers = originalRequest.headers || {};
        originalRequest.headers.Authorization = `Bearer ${nextAccessToken}`;
        return api(originalRequest);
      } catch (refreshError) {
        clearAllAuthStorage();
        if (typeof window !== 'undefined' && window.location && window.location.pathname !== '/login') {
          window.location.href = '/login';
        }
        return Promise.reject(refreshError);
      }
    }

    return Promise.reject(error);
  }
);

export default api;
