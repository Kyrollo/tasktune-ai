import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '../contexts/ThemeContext';
import { AuthProvider } from '../contexts/AuthContext';
import PayrollCenter from '../pages/shared/PayrollCenter';
import { payrollService } from '../services/payrollService';

vi.mock('../services/payrollService', () => ({
  payrollService: {
    getComponents: vi.fn(),
    createComponent: vi.fn(),
    getPeriods: vi.fn(),
    createPeriod: vi.fn(),
    getPeriodPayslips: vi.fn(),
    createPayslip: vi.fn(),
    approvePeriod: vi.fn(),
    markPaid: vi.fn(),
    exportPeriodCsv: vi.fn(),
    getMyPayslips: vi.fn(),
  },
}));

function renderPage(user) {
  sessionStorage.setItem('user', JSON.stringify(user));
  return render(
    <ThemeProvider>
      <AuthProvider>
        <MemoryRouter>
          <PayrollCenter />
        </MemoryRouter>
      </AuthProvider>
    </ThemeProvider>,
  );
}

describe('Phase 7 Payroll UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    localStorage.clear();
  });

  it('HR/Admin sees components, periods, payslips, approval and CSV export', async () => {
    payrollService.getComponents.mockResolvedValue({
      data: { items: [{ componentId: 1, code: 'housing', name: 'Housing', kind: 'earning', calculationType: 'fixed', defaultValue: 1500 }] },
    });
    payrollService.getPeriods.mockResolvedValue({
      data: { items: [{ payrollPeriodId: 10, periodStart: '2026-12-01', periodEnd: '2026-12-31', currencyCode: 'EGP', status: 'draft' }] },
    });
    payrollService.getPeriodPayslips.mockResolvedValue({
      data: {
        items: [{
          payslipId: 99, userId: 1, employeeName: 'Alpha Emp', grossPay: 11500,
          incomeTaxDeduction: 1000, socialInsuranceDeduction: 500, otherDeductions: 0,
          netPay: 10000, currencyCode: 'EGP', status: 'draft',
        }],
      },
    });
    payrollService.approvePeriod.mockResolvedValue({ data: { payrollPeriodId: 10, status: 'approved' } });
    payrollService.createComponent.mockResolvedValue({ data: { componentId: 2 } });

    renderPage({ userId: 4, companyId: 1, role: 'HR', name: 'Alpha HR' });

    expect(await screen.findByTestId('payroll-components-panel')).toBeInTheDocument();
    expect(screen.getByText(/No hard-coded Egyptian tax/i)).toBeInTheDocument();
    expect(await screen.findByTestId('payslip-row-99')).toBeInTheDocument();
    expect(screen.getByTestId('export-payroll-csv-btn')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('approve-period-btn'));
    await waitFor(() => expect(payrollService.approvePeriod).toHaveBeenCalledWith(10));
  });

  it('CEO sees ONLY own payslips and NEVER payroll admin controls', async () => {
    payrollService.getMyPayslips.mockResolvedValue({
      data: {
        items: [{
          payslipId: 77, periodStart: '2026-12-01', periodEnd: '2026-12-31',
          baseSalary: 30000, allowances: 0, bonus: 0, grossPay: 30000,
          incomeTaxDeduction: 0, socialInsuranceDeduction: 0, otherDeductions: 0,
          netPay: 30000, currencyCode: 'EGP', status: 'paid',
        }],
      },
    });

    renderPage({ userId: 5, companyId: 1, role: 'CEO', name: 'Alpha CEO' });

    expect(await screen.findByTestId('my-payslips-panel')).toBeInTheDocument();
    expect(screen.getByTestId('my-payslip-row-77')).toBeInTheDocument();
    expect(screen.queryByTestId('payroll-components-panel')).not.toBeInTheDocument();
    expect(screen.queryByTestId('create-period-form')).not.toBeInTheDocument();
    expect(payrollService.getPeriods).not.toHaveBeenCalled();
    expect(payrollService.getPeriodPayslips).not.toHaveBeenCalled();
  });

  it('Employee sees ONLY own payslips', async () => {
    payrollService.getMyPayslips.mockResolvedValue({
      data: {
        items: [{
          payslipId: 55, periodStart: '2026-12-01', periodEnd: '2026-12-31',
          baseSalary: 10000, allowances: 500, bonus: 0, grossPay: 10500,
          incomeTaxDeduction: 500, socialInsuranceDeduction: 0, otherDeductions: 0,
          netPay: 10000, currencyCode: 'EGP', status: 'approved',
        }],
      },
    });

    renderPage({ userId: 1, companyId: 1, role: 'Employee', name: 'Alpha Emp' });

    expect(await screen.findByTestId('my-payslip-row-55')).toBeInTheDocument();
    expect(screen.queryByTestId('create-period-form')).not.toBeInTheDocument();
    expect(payrollService.getPeriods).not.toHaveBeenCalled();
  });

  it('renders localized Arabic payroll disclaimer and form labels when language is ar', async () => {
    localStorage.setItem('tasktune-preferences', JSON.stringify({ language: 'ar', theme: 'midnight' }));
    payrollService.getComponents.mockResolvedValue({ data: { items: [] } });
    payrollService.getPeriods.mockResolvedValue({ data: { items: [] } });

    renderPage({ userId: 4, companyId: 1, role: 'HR', name: 'HR AR' });

    expect(await screen.findByText(/لا توجد نسب ضرائب أو تأمينات مصرية/i)).toBeInTheDocument();
    expect(screen.queryByText(/No hard-coded Egyptian tax/i)).not.toBeInTheDocument();
    expect(screen.getByText('بداية الفترة')).toBeInTheDocument();
    expect(screen.getByTestId('period-start-input')).toHaveAttribute('dir', 'ltr');
    expect(screen.getByTestId('period-end-input')).toHaveAttribute('dir', 'ltr');
  });
});
