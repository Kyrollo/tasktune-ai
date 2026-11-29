import { beforeEach, describe, expect, it, vi } from 'vitest';
import axios from 'axios';
import api, { shouldBypassAuthRefresh } from '../services/api';

describe('api auth refresh interceptor', () => {
  beforeEach(() => {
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

  it('coalesces concurrent 401 responses into a single refresh-token request', async () => {
    localStorage.setItem('accessToken', 'expired-tok');
    localStorage.setItem('refreshToken', 'refresh-tok-1');

    const postSpy = vi.spyOn(axios, 'post').mockResolvedValueOnce({
      data: {
        accessToken: 'fresh-tok',
        refreshToken: 'refresh-tok-2',
        user: { userId: 4, role: 'CEO' },
      },
    });

    let callCount = 0;
    const originalAdapter = api.defaults.adapter;
    api.defaults.adapter = async (config) => {
      callCount += 1;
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
      expect(localStorage.getItem('accessToken')).toBe('fresh-tok');
      expect(localStorage.getItem('refreshToken')).toBe('refresh-tok-2');
    } finally {
      api.defaults.adapter = originalAdapter;
    }
  });
});
