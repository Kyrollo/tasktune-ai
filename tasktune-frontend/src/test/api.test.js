import { beforeEach, describe, expect, it, vi } from 'vitest';
import axios from 'axios';
import api, { shouldBypassAuthRefresh, CSRF_HEADER_NAME } from '../services/api';
import {
  getAccessToken,
  setAccessToken,
  persistAuth,
  purgeLegacyTokens,
  clearAllAuthStorage,
} from '../utils/authStorage';

describe('api auth cookie refresh & in-memory token interceptor', () => {
  beforeEach(() => {
    clearAllAuthStorage({ broadcast: false });
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('bypasses token refresh on public auth and workspace onboarding endpoints', () => {
    expect(shouldBypassAuthRefresh('/auth/login')).toBe(true);
    expect(shouldBypassAuthRefresh('/auth/refresh-token')).toBe(true);
    expect(shouldBypassAuthRefresh('/auth/reset-password')).toBe(true);
    expect(shouldBypassAuthRefresh('/onboarding/workspaces')).toBe(true);
    expect(shouldBypassAuthRefresh('/tasks')).toBe(false);
  });

  it('purges legacy Web Storage tokens and never writes accessToken or refreshToken to localStorage/sessionStorage', () => {
    localStorage.setItem('accessToken', 'legacy-access');
    localStorage.setItem('refreshToken', 'legacy-refresh');
    sessionStorage.setItem('accessToken', 'legacy-sess-access');
    sessionStorage.setItem('refreshToken', 'legacy-sess-refresh');

    purgeLegacyTokens();
    expect(localStorage.getItem('accessToken')).toBeNull();
    expect(localStorage.getItem('refreshToken')).toBeNull();
    expect(sessionStorage.getItem('accessToken')).toBeNull();
    expect(sessionStorage.getItem('refreshToken')).toBeNull();

    persistAuth({ accessToken: 'mem-only-jwt', refreshToken: 'must-not-persist', user: { userId: 7, role: 'CEO' } }, true);
    expect(getAccessToken()).toBe('mem-only-jwt');
    expect(localStorage.getItem('accessToken')).toBeNull();
    expect(localStorage.getItem('refreshToken')).toBeNull();
    expect(sessionStorage.getItem('accessToken')).toBeNull();
    expect(sessionStorage.getItem('refreshToken')).toBeNull();
  });

  it('coalesces concurrent 401 responses into a single HttpOnly-cookie refresh request with X-TaskTune-CSRF header', async () => {
    setAccessToken('expired-tok');

    const postSpy = vi.spyOn(axios, 'post').mockResolvedValueOnce({
      data: {
        accessToken: 'fresh-mem-tok',
        refreshToken: '',
        user: { userId: 4, role: 'CEO' },
      },
    });

    let callCount = 0;
    const originalAdapter = api.defaults.adapter;
    api.defaults.adapter = async (config) => {
      callCount += 1;
      expect(config.withCredentials).toBe(true);
      expect(config.headers?.[CSRF_HEADER_NAME]).toBe('1');
      if (config.headers?.Authorization === 'Bearer expired-tok') {
        const err = new Error('Unauthorized');
        err.config = config;
        err.response = { status: 401, data: { message: 'Expired' }, config };
        throw err;
      }
      return {
        data: { ok: true, attempt: callCount },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      };
    };

    try {
      const [r1, r2] = await Promise.all([api.get('/tasks'), api.get('/projects')]);
      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200);
      expect(postSpy).toHaveBeenCalledTimes(1);
      const [refreshUrl, refreshBody, refreshOpts] = postSpy.mock.calls[0];
      expect(refreshUrl).toContain('/auth/refresh-token');
      expect(refreshBody).toEqual({});
      expect(refreshOpts.withCredentials).toBe(true);
      expect(refreshOpts.headers[CSRF_HEADER_NAME]).toBe('1');
      expect(getAccessToken()).toBe('fresh-mem-tok');
      expect(localStorage.getItem('accessToken')).toBeNull();
      expect(localStorage.getItem('refreshToken')).toBeNull();
    } finally {
      api.defaults.adapter = originalAdapter;
    }
  });
});
