import api from './api';

export const authService = {
  login: (email, password, mfa = null, rememberMe = true, turnstileToken = null, companyId = null) =>
    api.post('/auth/login', {
      email,
      password,
      rememberMe: Boolean(rememberMe),
      ...(companyId ? { companyId: Number(companyId) } : {}),
      ...(mfa?.totpCode ? { totpCode: mfa.totpCode } : {}),
      ...(mfa?.recoveryCode ? { recoveryCode: mfa.recoveryCode } : {}),
      ...(turnstileToken ? { turnstileToken } : {}),
    }),
  platformLogin: (email, password, mfa = null) =>
    api.post('/platform/auth/login', {
      email,
      password,
      ...(mfa?.totpCode ? { totpCode: mfa.totpCode } : {}),
      ...(mfa?.recoveryCode ? { recoveryCode: mfa.recoveryCode } : {}),
    }),
  platformStepUp: (totpCode) => api.post('/platform/auth/step-up', { totpCode }),
  platformLogout: () => api.post('/platform/auth/logout'),
  verifyEmail: (token) => api.post('/auth/verify-email', { token }),
  resendVerification: (email) => api.post('/auth/resend-verification', { email }),
  getVerificationStatus: () => api.get('/auth/verification-status'),
  getSessionStatus: () => api.get('/auth/session-status'),
  logout: () => api.post('/auth/logout'),
  refreshToken: () => api.post('/auth/refresh-token', {}),
  forgotPassword: (email, turnstileToken = null, locale = null) =>
    api.post('/auth/forgot-password', {
      email,
      ...(turnstileToken ? { turnstileToken } : {}),
      ...(locale ? { locale } : {}),
    }),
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
