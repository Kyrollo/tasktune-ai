import api from './api';

export const userService = {
  getUsers: (page = 1, pageSize = 25, includeInactive = false) =>
    api.get(`/users?page=${page}&pageSize=${pageSize}&includeInactive=${includeInactive}`),
  getAssignableUsers: () => api.get('/users/assignable'),
  getUser: (id) => api.get(`/users/${id}`),
  createUser: (data) => api.post('/users', data),
  getInvitations: (page = 1, pageSize = 25) => api.get(`/users/invitations?page=${page}&pageSize=${pageSize}`),
  createInvitation: (data) => api.post('/users/invitations', data),
  revokeInvitation: (tokenId) => api.delete(`/users/invitations/${tokenId}`),
  updateUser: (id, data) => api.put(`/users/${id}`, data),
  deactivateUser: (id) => api.delete(`/users/${id}`),
  reactivateUser: (id) => api.post(`/users/${id}/reactivate`),
  getPermissionOverrides: (id) => api.get(`/user-permissions/users/${id}`),
  savePermissionOverrides: (id, permissions) =>
    api.put(`/user-permissions/users/${id}`, { permissions }),
  deletePermissionOverride: (id, overrideId) =>
    api.delete(`/user-permissions/users/${id}/${overrideId}`),
};
