import axios from 'axios';
import {
  getAccessToken,
  setAccessToken,
  getAuthStorage,
  clearAllAuthStorage,
  purgeLegacyTokens,
} from '../utils/authStorage';

export const API_BASE_URL =
  import.meta.env?.VITE_API_BASE_URL ||
  import.meta.env?.VITE_API_URL ||
  (import.meta.env.PROD ? '/api' : 'http://localhost:5000/api');

export const CSRF_HEADER_NAME = 'X-TaskTune-CSRF';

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

purgeLegacyTokens();

const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  headers: {
    [CSRF_HEADER_NAME]: '1',
  },
});

let refreshPromise = null;

export function refreshAccessToken() {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      const { data } = await axios.post(
        `${API_BASE_URL}/auth/refresh-token`,
        {},
        {
          withCredentials: true,
          headers: {
            'Content-Type': 'application/json',
            [CSRF_HEADER_NAME]: '1',
          },
        }
      );
      if (!data?.accessToken) {
        throw new Error('Refresh response did not contain an access token.');
      }
      setAccessToken(data.accessToken);
      if (data.user) {
        try {
          getAuthStorage().setItem('user', JSON.stringify(data.user));
        } catch {
          // Ignore storage quota errors
        }
      }
      return data;
    })().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

api.interceptors.request.use((config) => {
  config.headers = config.headers || {};
  config.headers[CSRF_HEADER_NAME] = '1';
  config.withCredentials = true;
  if (typeof FormData !== 'undefined' && config.data instanceof FormData) {
    if (typeof config.headers.delete === 'function') config.headers.delete('Content-Type');
    else delete config.headers['Content-Type'];
  } else if (config.data !== undefined && config.data !== null && !config.headers['Content-Type']) {
    if (typeof config.headers.set === 'function') config.headers.set('Content-Type', 'application/json');
    else config.headers['Content-Type'] = 'application/json';
  }
  const token = getAccessToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

function notifyServiceStatus(response) {
  const code = response?.status === 501 ? response.data?.error : response?.headers?.['x-tasktune-quota-status'];
  if (typeof code === 'string' && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('tasktune:service-notice', { detail: code }));
  }
}

api.interceptors.response.use(
  (response) => {
    notifyServiceStatus(response);
    return response;
  },
  async (error) => {
    notifyServiceStatus(error.response);
    const originalRequest = error.config || {};
    const status = error.response?.status;

    if (status === 401 && !originalRequest._retry && !shouldBypassAuthRefresh(originalRequest.url)) {
      originalRequest._retry = true;
      try {
        const refreshed = await refreshAccessToken();
        originalRequest.headers = originalRequest.headers || {};
        originalRequest.headers.Authorization = `Bearer ${refreshed.accessToken}`;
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
