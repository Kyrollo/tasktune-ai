import api from './api';

export const securityService = {
  getOverview: () => api.get('/security/overview'),
  getEvents: (params = {}) => api.get('/security/events', { params }),
  blockTarget: (data) => api.post('/security/blocks', data),
  unblockTarget: (blockId) => api.delete(`/security/blocks/${blockId}`),
  verifyChain: () => api.post('/security/verify-chain'),
  getTenantSessions: () => api.get('/security/tenant-sessions'),
  revokeTenantSession: (sessionId) => api.delete(`/security/tenant-sessions/${sessionId}`),
};
