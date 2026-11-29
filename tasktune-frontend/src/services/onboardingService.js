import api from './api';

export const onboardingService = {
  getPlans: () => api.get('/onboarding/plans'),
  createWorkspace: (payload) => api.post('/onboarding/workspaces', payload),
  getState: () => api.get('/onboarding/state'),
  updateState: (payload) => api.put('/onboarding/state', payload),
};
