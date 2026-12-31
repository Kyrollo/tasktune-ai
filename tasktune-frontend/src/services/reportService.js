import api from './api';

export const reportService = {
  getReports: (page = 1, pageSize = 25) => api.get(`/reports?page=${page}&pageSize=${pageSize}`),
  getReport: (id) => api.get(`/reports/${id}`),
  createReport: (data) => api.post('/reports', data),
  generateReport: (data) => api.post('/reports/generate', data),
  generateAIReport: (data) => api.post('/reports/ai-generate', data),
  checkAgentHealth: async () => {
    try {
      const { data } = await api.get('/reports/ai-health');
      return Boolean(data?.online === true || data?.status === 'ok' || data?.healthy === true);
    } catch {
      return false;
    }
  },
};
