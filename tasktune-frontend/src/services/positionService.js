import api from './api';

export const positionService = {
  getPositions: () => api.get('/positions'),
  getPosition: (id) => api.get(`/positions/${id}`),
  createPosition: (payload) => api.post('/positions', payload),
  updatePosition: (id, payload) => api.put(`/positions/${id}`, payload),
  deletePosition: (id) => api.delete(`/positions/${id}`),
};
