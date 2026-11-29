import api from './api';

export const authService = {
  login: (email, password, mfa = null) =>
    api.post('/auth/login', {
      email,
      password,
      ...(mfa?.totpCode ? { totpCode: mfa.totpCode } : {}),
      ...(mfa?.recoveryCode ? { recoveryCode: mfa.recoveryCode } : {}),
    }),
  logout: () => api.post('/auth/logout'),
  refreshToken: (refreshToken) => api.post('/auth/refresh-token', { refreshToken }),
  forgotPassword: (email) => api.post('/auth/forgot-password', { email }),
  resetPassword: (token, password, confirmPassword) => api.post('/auth/reset-password', { token, password, confirmPassword }),
  getSessions: () => api.get('/auth/sessions'),
  revokeAllOtherSessions: () => api.delete('/auth/sessions'),
  revokeSession: (sessionId) => api.delete(`/auth/sessions/${sessionId}`),
  getMfaStatus: () => api.get('/auth/mfa/status'),
  setupMfa: () => api.post('/auth/mfa/setup'),
  enableMfa: (code) => api.post('/auth/mfa/enable', { code }),
  disableMfa: (currentPassword, code) => api.post('/auth/mfa/disable', { currentPassword, code }),
  register: (data) => api.post('/auth/register', data),
};
