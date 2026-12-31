import api from './api';

export const evaluationService = {
  getEvaluation: (id) => api.get(`/evaluations/${id}`),
  getTaskEvaluations: (taskId, page = 1, pageSize = 25) =>
    api.get(`/evaluations/task/${taskId}?page=${page}&pageSize=${pageSize}`),
  getUserEvaluations: (userId) => api.get(`/evaluations/user/${userId}`),
  getMyEvaluations: () => api.get('/evaluations/my'),
  createEvaluation: (data) => api.post('/evaluations', data),
  getEmployeeReviews: (employeeUserId) =>
    api.get('/evaluations/employee-reviews', { params: employeeUserId ? { employeeUserId } : undefined }),
  createEmployeeReview: (data) => api.post('/evaluations/employee-reviews', data),
  updateEmployeeReview: (id, data) => api.put(`/evaluations/employee-reviews/${id}`, data),
  acknowledgeEmployeeReview: (id) => api.post(`/evaluations/employee-reviews/${id}/acknowledge`),
};
