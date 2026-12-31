import api from './api';

const idemConfig = (idempotencyKey) =>
  idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : undefined;

export const payrollService = {
  getComponents: () => api.get('/payroll/components'),
  createComponent: (payload) => api.post('/payroll/components', payload),
  updateComponent: (componentId, payload) => api.put(`/payroll/components/${componentId}`, payload),
  getPeriods: () => api.get('/payroll/periods'),
  createPeriod: (payload, idempotencyKey) => api.post('/payroll/periods', payload, idemConfig(idempotencyKey)),
  getPeriodPayslips: (periodId) => api.get(`/payroll/periods/${periodId}/payslips`),
  createPayslip: (periodId, payload, idempotencyKey) =>
    api.post(`/payroll/periods/${periodId}/payslips`, payload, idemConfig(idempotencyKey)),
  updatePayslip: (payslipId, payload) => api.put(`/payroll/payslips/${payslipId}`, payload),
  getPayslip: (payslipId) => api.get(`/payroll/payslips/${payslipId}`),
  approvePeriod: (periodId, idempotencyKey) =>
    api.post(`/payroll/periods/${periodId}/approve`, {}, idemConfig(idempotencyKey)),
  markPaid: (payslipId, idempotencyKey) =>
    api.post(`/payroll/payslips/${payslipId}/mark-paid`, {}, idemConfig(idempotencyKey)),
  exportPeriodCsv: (periodId) =>
    api.get(`/payroll/periods/${periodId}/export`, { responseType: 'blob' }),
  getMyPayslips: () => api.get('/payroll/me/payslips'),
};
