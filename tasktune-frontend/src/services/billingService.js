import api from './api';

export const billingService = {
  getPlans: () => api.get('/billing/plans'),
  getSummary: () => api.get('/billing/summary'),
  upsertCustomer: (payload) => api.put('/billing/customer', payload),
  createCheckoutSession: (payload) => api.post('/billing/checkout-session', payload),
  completeCheckoutSession: (sessionToken) =>
    api.post(`/billing/checkout-session/${encodeURIComponent(sessionToken)}/complete`),
  cancelSubscription: (immediate = false) =>
    api.post('/billing/cancel', { immediate }),
  reactivateSubscription: () => api.post('/billing/reactivate'),
  refundInvoice: (invoiceId, payload = {}) =>
    api.post(`/billing/invoices/${encodeURIComponent(invoiceId)}/refund`, payload),
  getExportHistory: () => api.get('/tenant-export/history'),
  downloadTenantExport: () =>
    api.post('/tenant-export/download', {}, { responseType: 'blob' }),
};
