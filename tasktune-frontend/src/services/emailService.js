import api from './api';

export const emailService = {
  submitContactInquiry: (payload) => api.post('/public/contact', payload),
  getRuntimeCapabilities: () => api.get('/runtime/capabilities'),
  getTenantEmailSettings: () => api.get('/tenant/email-settings'),
  updateTenantEmailSettings: (payload) => api.put('/tenant/email-settings', payload),
  verifyTenantEmailDomain: () => api.post('/tenant/email-settings/verify-dns', {}),
  getTenantEmailOutbox: (params = {}) => api.get('/tenant/email-outbox', { params }),
};
