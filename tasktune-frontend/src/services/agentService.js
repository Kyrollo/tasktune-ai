import api from './api';

export const agentService = {
  getCatalog: () => api.get('/agents/catalog'),
  getControls: () => api.get('/agents/controls'),
  updateKillSwitch: (agentKey, payload) => api.put(`/agents/${agentKey}/kill-switch`, payload),
  invokeAgent: (agentKey, payload) => api.post(`/agents/${agentKey}/invoke`, payload),
  getRuns: (params) => api.get('/agents/runs', { params }),
  getRun: (runId) => api.get(`/agents/runs/${runId}`),
  getDrafts: (params) => api.get('/agents/drafts', { params }),
  getDraft: (draftId) => api.get(`/agents/drafts/${draftId}`),
  updateDraft: (draftId, payload) => api.put(`/agents/drafts/${draftId}`, payload),
  approveDraft: (draftId, idempotencyKey) =>
    api.post(
      `/agents/drafts/${draftId}/approve`,
      {},
      idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : undefined,
    ),
  rejectDraft: (draftId, reason = '') => api.post(`/agents/drafts/${draftId}/reject`, { reason }),
};
