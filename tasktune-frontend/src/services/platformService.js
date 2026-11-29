import api from './api';

export const platformService = {
  getTenants: (params = {}) => api.get('/platform/tenants', { params }),
  createTenant: (payload) => api.post('/platform/tenants', payload),
  getTenant: (companyId) => api.get(`/platform/tenants/${companyId}`),
  getTenantUsage: (companyId, params = {}) => api.get(`/platform/tenants/${companyId}/usage`, { params }),
  suspendTenant: (companyId, reason) => api.post(`/platform/tenants/${companyId}/suspend`, { reason }),
  reactivateTenant: (companyId, reason) => api.post(`/platform/tenants/${companyId}/reactivate`, { reason }),
  setTenantAiAccess: (companyId, payload) => api.post(`/platform/tenants/${companyId}/ai-access`, payload),
  getPlatformAuditLogs: (params = {}) => api.get('/platform/audit-logs', { params }),
  getPlans: () => api.get('/platform/plans'),
  setPlanFeature: (planId, featureCode, payload) =>
    api.put(`/platform/plans/${planId}/features/${encodeURIComponent(featureCode)}`, payload),
  getSubscription: (companyId) => api.get(`/platform/subscriptions/tenants/${companyId}`),
  assignSubscription: (companyId, payload) => api.put(`/platform/subscriptions/tenants/${companyId}`, payload),
};
