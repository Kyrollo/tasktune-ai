import api from './api';

export const aiRegistryService = {
  getCatalog: (capability = null) =>
    api.get(capability ? `/ai/registry/catalog?capability=${encodeURIComponent(capability)}` : '/ai/registry/catalog'),
  getPolicy: () => api.get('/ai/registry/policy'),
  updatePolicy: (payload) => api.put('/ai/registry/policy', payload),
  getMyPreferences: () => api.get('/ai/registry/preferences/me'),
  updateMyPreferences: (payload) => api.put('/ai/registry/preferences/me', payload),
  listConnections: (scope = 'all') => api.get(`/ai/registry/connections?scope=${encodeURIComponent(scope)}`),
  createWorkspaceConnection: (payload) => api.post('/ai/registry/connections/workspace', payload),
  createPersonalConnection: (payload) => api.post('/ai/registry/connections/personal', payload),
  rotateConnection: (connectionId, apiKey) => api.post(`/ai/registry/connections/${connectionId}/rotate`, { apiKey }),
  revokeConnection: (connectionId) => api.post(`/ai/registry/connections/${connectionId}/revoke`),
  deleteConnection: (connectionId) => api.delete(`/ai/registry/connections/${connectionId}`),
  probeConnection: (connectionId, payload) => api.post(`/ai/registry/connections/${connectionId}/probe`, payload),
  getUsageAttribution: (credentialSource = null) =>
    api.get(credentialSource ? `/ai/registry/usage-attribution?credentialSource=${encodeURIComponent(credentialSource)}` : '/ai/registry/usage-attribution'),
  getRuntimeCapabilities: () => api.get('/runtime/capabilities'),
  getCollectionProfile: (collectionId) => api.get(`/knowledge/collections/${collectionId}/profile`),
  updateCollectionProfile: (collectionId, payload) => api.put(`/knowledge/collections/${collectionId}/profile`, payload),
  reindexCollection: (collectionId) => api.post(`/knowledge/collections/${collectionId}/reindex`),
  getTenantRegion: () => api.get('/tenant/region'),
};
