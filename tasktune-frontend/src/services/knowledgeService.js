import api from './api';

export const knowledgeService = {
  getAssignees: () => api.get('/knowledge/assignees'),
  getCollections: () => api.get('/knowledge/collections'),
  createCollection: (data) => api.post('/knowledge/collections', data),
  updateCollection: (collectionId, data) => api.put(`/knowledge/collections/${collectionId}`, data),
  deleteCollection: (collectionId) => api.delete(`/knowledge/collections/${collectionId}`),
  getDocuments: (collectionId) => api.get(`/knowledge/collections/${collectionId}/documents`),
  uploadDocument: (collectionId, file) => {
    const formData = new FormData();
    formData.append('file', file);
    return api.post(`/knowledge/collections/${collectionId}/documents`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
  deleteDocument: (documentId) => api.delete(`/knowledge/documents/${documentId}`),
  query: (data) => api.post('/knowledge/query', data),
};
