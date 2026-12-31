import { useCallback, useEffect, useState } from 'react';
import AppLayout from '../../layouts/AppLayout';
import { Badge, Button, Card, StatCard } from '../../components/ui';
import { payrollService as service } from '../../services/payrollService';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { CreditCard, Download, FileText, RefreshCw, Wallet } from 'lucide-react';

const today = new Date().toISOString().slice(0, 10);
const statusTone = (status) => ({ draft: 'warning', approved: 'info', paid: 'success' }[status] || 'default');
const money = (amount, currency) =>
  `${Number(amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency || ''}`.trim();

const initialPayForm = {
  userId: '',
  baseSalary: '',
  allowances: '0',
  bonus: '0',
  incomeTaxDeduction: '0',
  socialInsuranceDeduction: '0',
  otherDeductions: '0',
  currencyCode: 'EGP',
  notes: '',
};

const initialCompForm = {
  code: '',
  name: '',
  kind: 'earning',
  calculationType: 'fixed',
  defaultValue: '0',
};

export default function PayrollCenter() {
  const { user } = useAuth();
  const { t } = useTheme();
  // Strict Phase 7 salary RBAC: HR & Company Admin only. CEO sees own payslips only.
  const isPayrollAdmin = ['HR', 'Admin'].includes(user?.role);

  const [components, setComponents] = useState([]);
  const [periods, setPeriods] = useState([]);
  const [selectedPeriod, setSelectedPeriod] = useState('');
  const [slips, setSlips] = useState([]);
  const [mySlips, setMySlips] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [periodForm, setPeriodForm] = useState({ periodStart: `${today.slice(0, 8)}01`, periodEnd: today, currencyCode: 'EGP' });
  const [compForm, setCompForm] = useState(initialCompForm);
  const [payForm, setPayForm] = useState(initialPayForm);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      if (isPayrollAdmin) {
        const [periodsRes, compsRes] = await Promise.all([
          service.getPeriods(),
          service.getComponents().catch(() => ({ data: { items: [] } })),
        ]);
        const items = periodsRes.data?.items || [];
        setPeriods(items);
        setComponents(compsRes.data?.items || []);
        setSelectedPeriod((prev) => prev || (items.length ? String(items[0].payrollPeriodId) : ''));
      } else {
        const { data } = await service.getMyPayslips();
        setMySlips(data?.items || []);
      }
    } catch (e) {
      setError(e.response?.data?.message || t('payroll.loadError', 'Payroll data could not be loaded. Confirm the payroll migration and your plan permissions.'));
    } finally {
      setLoading(false);
    }
  }, [isPayrollAdmin, t]);

  useEffect(() => {
    load();
  }, [load]);

  const loadSlips = useCallback(async () => {
    if (!isPayrollAdmin || !selectedPeriod) {
      setSlips([]);
      return;
    }
    try {
      const { data } = await service.getPeriodPayslips(Number(selectedPeriod));
      setSlips(data?.items || []);
    } catch (e) {
      setError(e.response?.data?.message || t('payroll.slipsError', 'Could not load payslips.'));
    }
  }, [isPayrollAdmin, selectedPeriod, t]);

  useEffect(() => {
    loadSlips();
  }, [loadSlips]);

  const run = async (action, success) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
      setNotice(success);
      await load();
      await loadSlips();
    } catch (e) {
      setError(e.response?.data?.message || t('payroll.actionFailed', 'Payroll action failed.'));
    } finally {
      setBusy(false);
    }
  };

  const handleExportCsv = async (period) => {
    if (!period) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await service.exportPeriodCsv(period.payrollPeriodId);
      const blob = res.data instanceof Blob ? res.data : new Blob([String(res.data || '')], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `payroll-${period.periodStart}-to-${period.periodEnd}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setNotice(t('payroll.csvExported', 'Payroll CSV exported.'));
    } catch (e) {
      setError(e.response?.data?.message || t('payroll.csvFailed', 'Payroll CSV export failed.'));
    } finally {
      setBusy(false);
    }
  };

  const selected = periods.find((x) => String(x.payrollPeriodId) === selectedPeriod);
  const totalCurrency = isPayrollAdmin ? selected?.currencyCode : mySlips[0]?.currencyCode;
  const totalNet = isPayrollAdmin
    ? slips.reduce((sum, slip) => sum + Number(slip.netPay || 0), 0)
    : mySlips
        .filter((slip) => slip.currencyCode === totalCurrency)
        .reduce((sum, slip) => sum + Number(slip.netPay || 0), 0);

  const statusLabel = (status) => t(`payroll.status.${status}`, status);

  return (
    <AppLayout title={isPayrollAdmin ? t('Payroll Administration', 'Payroll Administration') : t('My Payslips', 'My Payslips')}>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-text-primary">{isPayrollAdmin ? t('Payroll workspace', 'Payroll workspace') : t('My payslips', 'My payslips')}</h2>
          <p className="mt-1 text-sm text-text-muted">
            {t('payroll.disclaimer', "No hard-coded Egyptian tax or social insurance rates — configure components per your accountant's guidance. TaskTune calculates totals and exports CSV only; no bank transfers.")}
          </p>
        </div>
        <Button variant="secondary" onClick={load} disabled={loading}>
          <RefreshCw size={16} className="me-2" />
          {t('common.refresh', 'Refresh')}
        </Button>
      </div>

      {error && <div role="alert" className="mb-4 rounded-lg border border-danger/30 bg-danger/10 p-3 text-sm text-danger">{error}</div>}
      {notice && <div role="status" className="mb-4 rounded-lg border border-success/30 bg-success/10 p-3 text-sm text-success">{notice}</div>}

      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <StatCard label={isPayrollAdmin ? t('payroll.statPayslipsInPeriod', 'Payslips in period') : t('My payslips', 'My payslips')} value={isPayrollAdmin ? slips.length : mySlips.length} icon={FileText} />
        <StatCard label={t('payroll.statNetPayTotal', 'Net pay total')} value={money(totalNet, totalCurrency || 'EGP')} icon={Wallet} />
        <StatCard label={isPayrollAdmin ? t('payroll.periods', 'Payroll periods') : t('payroll.statPaidSlips', 'Paid slips')} value={isPayrollAdmin ? periods.length : mySlips.filter((x) => x.status === 'paid').length} icon={CreditCard} />
      </div>

      {loading ? (
        <div className="py-16 text-center text-text-secondary">{t('payroll.loading', 'Loading payroll…')}</div>
      ) : isPayrollAdmin ? (
        <div className="grid gap-4 xl:grid-cols-[360px_1fr]">
          <div className="space-y-4 min-w-0">
            <Card>
              <h3 className="mb-3 font-semibold text-text-primary">{t('payroll.createPeriodTitle', 'Create payroll period')}</h3>
              <form
                data-testid="create-period-form"
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  run(() => service.createPeriod(periodForm), t('payroll.periodCreated', 'Payroll period created.'));
                }}
              >
                <label className="block text-sm text-text-secondary">
                  {t('payroll.periodStart', 'Period start')}
                  <input
                    data-testid="period-start-input"
                    type="date"
                    dir="ltr"
                    required
                    value={periodForm.periodStart}
                    onChange={(e) => setPeriodForm((p) => ({ ...p, periodStart: e.target.value }))}
                    className="mt-1 w-full min-w-0 rounded-lg border border-border bg-bg px-3 py-2 text-start text-text-primary"
                  />
                </label>
                <label className="block text-sm text-text-secondary">
                  {t('payroll.periodEnd', 'Period end')}
                  <input
                    data-testid="period-end-input"
                    type="date"
                    dir="ltr"
                    required
                    value={periodForm.periodEnd}
                    onChange={(e) => setPeriodForm((p) => ({ ...p, periodEnd: e.target.value }))}
                    className="mt-1 w-full min-w-0 rounded-lg border border-border bg-bg px-3 py-2 text-start text-text-primary"
                  />
                </label>
                <label className="block text-sm text-text-secondary">
                  {t('payroll.currency', 'Currency')}
                  <input
                    data-testid="period-currency-input"
                    dir="ltr"
                    required
                    maxLength={3}
                    value={periodForm.currencyCode}
                    onChange={(e) => setPeriodForm((p) => ({ ...p, currencyCode: e.target.value.toUpperCase() }))}
                    className="mt-1 w-full rounded-lg border border-border bg-bg px-3 py-2 text-start text-text-primary"
                  />
                </label>
                <Button data-testid="create-period-btn" type="submit" disabled={busy}>{t('payroll.createPeriodBtn', 'Create period')}</Button>
              </form>
            </Card>

            <Card>
              <h3 className="mb-3 font-semibold text-text-primary">{t('payroll.periods', 'Payroll periods')}</h3>
              <div data-testid="period-list" className="space-y-2">
                {periods.map((p) => (
                  <button
                    key={p.payrollPeriodId}
                    type="button"
                    data-testid={`period-item-${p.payrollPeriodId}`}
                    onClick={() => setSelectedPeriod(String(p.payrollPeriodId))}
                    className={`w-full rounded-lg border p-3 text-start ${
                      selectedPeriod === String(p.payrollPeriodId) ? 'border-orange bg-orange/10' : 'border-border hover:bg-surface-hover'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-text-primary" dir="ltr">#{p.payrollPeriodId} · {p.periodStart} – {p.periodEnd}</span>
                      <Badge variant={statusTone(p.status)}>{statusLabel(p.status)}</Badge>
                    </div>
                    <p className="mt-1 text-xs text-text-muted">{p.currencyCode}</p>
                  </button>
                ))}
                {!periods.length && <p className="py-6 text-center text-sm text-text-muted">{t('payroll.noPeriods', 'No payroll periods created.')}</p>}
              </div>
            </Card>

            <Card data-testid="payroll-components-panel">
              <h3 className="mb-1 font-semibold text-text-primary">{t('payroll.componentsTitle', 'Configurable Earnings & Deductions')}</h3>
              <p className="mb-3 text-xs text-text-muted">
                {t('payroll.componentsDesc', "No hard-coded tax or social insurance rates — add fixed amounts or % of base components matching your accountant's guidance.")}
              </p>
              <form
                className="mb-4 space-y-2.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  run(
                    async () => {
                      await service.createComponent({
                        ...compForm,
                        defaultValue: Number(compForm.defaultValue),
                      });
                      setCompForm(initialCompForm);
                    },
                    t('payroll.componentCreated', 'Payroll component created.'),
                  );
                }}
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="block text-xs text-text-secondary">
                    {t('payroll.code', 'Code')}
                    <input
                      data-testid="component-code-input"
                      dir="ltr"
                      required
                      maxLength={50}
                      placeholder="transport_allow"
                      value={compForm.code}
                      onChange={(e) => setCompForm((c) => ({ ...c, code: e.target.value }))}
                      className="mt-1 w-full min-w-0 rounded-lg border border-border bg-bg px-2.5 py-1.5 text-sm text-text-primary"
                    />
                  </label>
                  <label className="block text-xs text-text-secondary">
                    {t('payroll.name', 'Name')}
                    <input
                      data-testid="component-name-input"
                      required
                      maxLength={120}
                      placeholder={t('payroll.namePlaceholder', 'Transport Allowance')}
                      value={compForm.name}
                      onChange={(e) => setCompForm((c) => ({ ...c, name: e.target.value }))}
                      className="mt-1 w-full min-w-0 rounded-lg border border-border bg-bg px-2.5 py-1.5 text-sm text-text-primary"
                    />
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <label className="block text-xs text-text-secondary">
                    {t('payroll.kind', 'Kind')}
                    <select
                      data-testid="component-kind-select"
                      value={compForm.kind}
                      onChange={(e) => setCompForm((c) => ({ ...c, kind: e.target.value }))}
                      className="mt-1 w-full min-w-0 rounded-lg border border-border bg-bg px-2 py-1.5 text-sm text-text-primary"
                    >
                      <option value="earning">{t('payroll.kindEarning', 'earning')}</option>
                      <option value="deduction">{t('payroll.kindDeduction', 'deduction')}</option>
                    </select>
                  </label>
                  <label className="block text-xs text-text-secondary">
                    {t('payroll.type', 'Type')}
                    <select
                      data-testid="component-calc-select"
                      value={compForm.calculationType}
                      onChange={(e) => setCompForm((c) => ({ ...c, calculationType: e.target.value }))}
                      className="mt-1 w-full min-w-0 rounded-lg border border-border bg-bg px-2 py-1.5 text-sm text-text-primary"
                    >
                      <option value="fixed">{t('payroll.calcFixed', 'fixed')}</option>
                      <option value="percentage_of_base">{t('payroll.calcPercent', '% of base')}</option>
                    </select>
                  </label>
                  <label className="block text-xs text-text-secondary">
                    {t('payroll.default', 'Default')}
                    <input
                      data-testid="component-value-input"
                      type="number"
                      min="0"
                      step="0.01"
                      required
                      value={compForm.defaultValue}
                      onChange={(e) => setCompForm((c) => ({ ...c, defaultValue: e.target.value }))}
                      className="mt-1 w-full min-w-0 rounded-lg border border-border bg-bg px-2 py-1.5 text-sm text-text-primary"
                    />
                  </label>
                </div>
                <Button data-testid="create-component-btn" type="submit" size="sm" disabled={busy}>{t('payroll.addComponentBtn', 'Add component')}</Button>
              </form>
              <div className="space-y-1.5">
                {components.map((c) => (
                  <div key={c.componentId} className="flex items-center justify-between gap-2 rounded-lg border border-border px-2.5 py-2 text-xs">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-text-primary">{c.name} <span className="text-text-muted">({c.code})</span></p>
                      <p className="text-text-muted">{c.calculationType === 'percentage_of_base' ? `${c.defaultValue}% ${t('payroll.ofBaseSuffix', 'of base')}` : `${c.defaultValue} ${t('payroll.calcFixed', 'fixed')}`}</p>
                    </div>
                    <Badge variant={c.kind === 'earning' ? 'success' : 'warning'}>{t(`payroll.kind.${c.kind}`, c.kind)}</Badge>
                  </div>
                ))}
                {!components.length && <p className="py-2 text-center text-xs text-text-muted">{t('payroll.noComponents', 'No custom components configured yet.')}</p>}
              </div>
            </Card>
          </div>

          <div className="space-y-4 min-w-0">
            {selected && (
              <Card>
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-semibold text-text-primary">{t('payroll.periodHeading', 'Period')} #{selected.payrollPeriodId}</h3>
                    <p className="text-xs text-text-muted" dir="ltr">{selected.periodStart} – {selected.periodEnd} · {selected.currencyCode}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      data-testid="export-payroll-csv-btn"
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      onClick={() => handleExportCsv(selected)}
                    >
                      <Download size={15} className="me-1.5" />
                      {t('payroll.exportCsv', 'Export CSV')}
                    </Button>
                    {selected.status === 'draft' && (
                      <Button
                        data-testid="approve-period-btn"
                        disabled={busy || slips.length === 0}
                        onClick={() => run(() => service.approvePeriod(selected.payrollPeriodId), t('payroll.periodApproved', 'Payroll period approved.'))}
                      >
                        {t('payroll.approvePeriod', 'Approve period')}
                      </Button>
                    )}
                  </div>
                </div>

                {selected.status === 'draft' && (
                  <form
                    data-testid="create-payslip-form"
                    className="mb-5 grid min-w-0 gap-3 rounded-lg border border-border p-4 sm:grid-cols-2 lg:grid-cols-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      run(
                        () =>
                          service.createPayslip(selected.payrollPeriodId, {
                            ...payForm,
                            userId: Number(payForm.userId),
                            baseSalary: Number(payForm.baseSalary),
                            allowances: Number(payForm.allowances),
                            bonus: Number(payForm.bonus),
                            incomeTaxDeduction: Number(payForm.incomeTaxDeduction),
                            socialInsuranceDeduction: Number(payForm.socialInsuranceDeduction),
                            otherDeductions: Number(payForm.otherDeductions),
                            currencyCode: selected.currencyCode,
                          }),
                        t('payroll.payslipAdded', 'Payslip added.'),
                      );
                    }}
                  >
                    <h4 className="font-medium text-text-primary break-words sm:col-span-2 lg:col-span-3">{t('payroll.addPayslipHeading', 'Add employee payslip (enter employee user ID)')}</h4>
                    {Object.entries({
                      userId: t('payroll.field.userId', 'Employee ID'),
                      baseSalary: t('payroll.field.baseSalary', 'Base salary'),
                      allowances: t('payroll.field.allowances', 'Allowances'),
                      bonus: t('payroll.field.bonus', 'Bonus'),
                      incomeTaxDeduction: t('payroll.field.incomeTax', 'Income tax deduction'),
                      socialInsuranceDeduction: t('payroll.field.socialInsurance', 'Social insurance deduction'),
                      otherDeductions: t('payroll.field.otherDeductions', 'Other deductions'),
                    }).map(([key, label]) => (
                      <label key={key} className="block text-sm text-text-secondary">
                        {label}
                        <input
                          data-testid={`payslip-${key}-input`}
                          type="number"
                          min={key === 'userId' ? 1 : 0}
                          step={key === 'userId' ? 1 : '0.01'}
                          required
                          value={payForm[key]}
                          onChange={(e) => setPayForm((p) => ({ ...p, [key]: e.target.value }))}
                          className="mt-1 w-full min-w-0 rounded-lg border border-border bg-bg px-3 py-2 text-text-primary"
                        />
                      </label>
                    ))}
                    <label className="block text-sm text-text-secondary">
                      {t('payroll.currency', 'Currency')}
                      <input
                        dir="ltr"
                        maxLength={3}
                        value={payForm.currencyCode}
                        onChange={(e) => setPayForm((p) => ({ ...p, currencyCode: e.target.value.toUpperCase() }))}
                        className="mt-1 w-full min-w-0 rounded-lg border border-border bg-bg px-3 py-2 text-start text-text-primary"
                      />
                    </label>
                    <label className="block text-sm text-text-secondary sm:col-span-2">
                      {t('payroll.notes', 'Notes')}
                      <input
                        value={payForm.notes}
                        onChange={(e) => setPayForm((p) => ({ ...p, notes: e.target.value }))}
                        className="mt-1 w-full min-w-0 rounded-lg border border-border bg-bg px-3 py-2 text-text-primary"
                      />
                    </label>
                    <div className="sm:col-span-2 lg:col-span-3">
                      <Button data-testid="add-payslip-btn" type="submit" disabled={busy}>{t('payroll.addPayslipBtn', 'Add payslip')}</Button>
                    </div>
                  </form>
                )}

                <div className="space-y-2">
                  {slips.map((s) => (
                    <div key={s.payslipId} data-testid={`payslip-row-${s.payslipId}`} className="rounded-lg border border-border p-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <p className="font-medium text-text-primary">{s.employeeName} · {t('payroll.employeePrefix', 'Employee')} #{s.userId}</p>
                          <p className="mt-1 text-xs text-text-muted">
                            {t('payroll.shortGross', 'Gross')} {money(s.grossPay, s.currencyCode)} · {t('payroll.shortTax', 'Tax')} {money(s.incomeTaxDeduction, s.currencyCode)} · {t('payroll.shortInsurance', 'Insurance')} {money(s.socialInsuranceDeduction, s.currencyCode)} · {t('payroll.shortOther', 'Other')} {money(s.otherDeductions, s.currencyCode)}
                          </p>
                          <p className="mt-1 text-sm font-semibold text-text-primary">{t('payroll.netPay', 'Net pay')}: {money(s.netPay, s.currencyCode)}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge variant={statusTone(s.status)}>{statusLabel(s.status)}</Badge>
                          {s.status === 'approved' && (
                            <Button
                              data-testid={`mark-paid-btn-${s.payslipId}`}
                              size="sm"
                              disabled={busy}
                              onClick={() => run(() => service.markPaid(s.payslipId), t('payroll.markedPaid', 'Payslip marked paid.'))}
                            >
                              {t('payroll.markPaid', 'Mark paid')}
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                  {!slips.length && <p className="py-8 text-center text-sm text-text-muted">{t('payroll.noPayslipsPeriod', 'No payslips have been added for this period.')}</p>}
                </div>
              </Card>
            )}
          </div>
        </div>
      ) : (
        <Card data-testid="my-payslips-panel">
          <h3 className="mb-3 font-semibold text-text-primary">{t('Payslip history', 'Payslip history')}</h3>
          <div className="space-y-2">
            {mySlips.map((s) => (
              <div key={s.payslipId} data-testid={`my-payslip-row-${s.payslipId}`} className="rounded-lg border border-border p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium text-text-primary" dir="ltr">{s.periodStart} – {s.periodEnd}</p>
                  <Badge variant={statusTone(s.status)}>{statusLabel(s.status)}</Badge>
                </div>
                <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
                  <p className="text-text-secondary">{t('payroll.shortBase', 'Base')}: {money(s.baseSalary, s.currencyCode)}</p>
                  <p className="text-text-secondary">{t('payroll.field.allowances', 'Allowances')}: {money(s.allowances, s.currencyCode)}</p>
                  <p className="text-text-secondary">{t('payroll.field.bonus', 'Bonus')}: {money(s.bonus, s.currencyCode)}</p>
                  <p className="text-text-secondary">{t('payroll.shortGross', 'Gross')}: {money(s.grossPay, s.currencyCode)}</p>
                  <p className="text-text-secondary">{t('payroll.shortTax', 'Tax')}: {money(s.incomeTaxDeduction, s.currencyCode)}</p>
                  <p className="text-text-secondary">{t('payroll.shortInsurance', 'Insurance')}: {money(s.socialInsuranceDeduction, s.currencyCode)}</p>
                  <p className="text-text-secondary">{t('payroll.shortOther', 'Other')}: {money(s.otherDeductions, s.currencyCode)}</p>
                  <p className="font-semibold text-text-primary">{t('payroll.shortNet', 'Net')}: {money(s.netPay, s.currencyCode)}</p>
                </div>
              </div>
            ))}
            {!mySlips.length && <p className="py-8 text-center text-sm text-text-muted">{t('payroll.noMyPayslips', 'No payslips are available yet.')}</p>}
          </div>
        </Card>
      )}
    </AppLayout>
  );
}
