import api from './api';

export const authService = {
  login: (email, password, mfa = null, rememberMe = true, turnstileToken = null) =>
    api.post('/auth/login', {
      email,
      password,
      rememberMe: Boolean(rememberMe),
      ...(mfa?.totpCode ? { totpCode: mfa.totpCode } : {}),
      ...(mfa?.recoveryCode ? { recoveryCode: mfa.recoveryCode } : {}),
      ...(turnstileToken ? { turnstileToken } : {}),
    }),
  logout: () => api.post('/auth/logout'),
  refreshToken: () => api.post('/auth/refresh-token', {}),
  forgotPassword: (email, turnstileToken = null) =>
    api.post('/auth/forgot-password', { email, ...(turnstileToken ? { turnstileToken } : {}) }),
  resetPassword: (token, password, confirmPassword, turnstileToken = null) =>
    api.post('/auth/reset-password', { token, password, confirmPassword, newPassword: password, ...(turnstileToken ? { turnstileToken } : {}) }),
  getSessions: () => api.get('/auth/sessions'),
  revokeAllOtherSessions: () => api.delete('/auth/sessions'),
  revokeSession: (sessionId) => api.delete(`/auth/sessions/${sessionId}`),
  getMfaStatus: () => api.get('/auth/mfa/status'),
  setupMfa: () => api.post('/auth/mfa/setup'),
  enableMfa: (code) => api.post('/auth/mfa/enable', { code }),
  disableMfa: (currentPassword, code) => api.post('/auth/mfa/disable', { currentPassword, code }),
  register: (data) => api.post('/auth/register', data),
  getWorkspaces: () => api.get('/auth/workspaces'),
  switchWorkspace: (companyId) => api.post('/auth/switch-workspace', { companyId }),
  acceptInvitation: (payload) => api.post('/users/invitations/accept', payload),
};
