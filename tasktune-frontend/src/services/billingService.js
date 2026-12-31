import api from './api';

export const billingService = {
  getPlans: () => api.get('/billing/plans'),
  getSummary: () => api.get('/billing/summary'),
  upsertCustomer: (payload) => api.put('/billing/customer', payload),
  createCheckoutSession: (payload, idempotencyKey = null) =>
    api.post('/billing/checkout-session', payload, idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : undefined),
  completeCheckoutSession: (sessionToken) =>
    api.post(`/billing/checkout-session/${encodeURIComponent(sessionToken)}/complete`),
  cancelSubscription: (immediate = false) =>
    api.post('/billing/cancel', { immediate }),
  reactivateSubscription: () => api.post('/billing/reactivate'),
  refundInvoice: (invoiceId, payload = {}, idempotencyKey = null) =>
    api.post(`/billing/invoices/${encodeURIComponent(invoiceId)}/refund`, payload, idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : undefined),
  getExportHistory: () => api.get('/tenant-export/history'),
  downloadTenantExport: () =>
    api.post('/tenant-export/download', {}, { responseType: 'blob' }),
};
