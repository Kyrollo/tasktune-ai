import { useCallback, useEffect, useState } from 'react';
import AppLayout from '../../layouts/AppLayout';
import { Badge, Button, Card, ProgressBar } from '../../components/ui';
import api from '../../services/api';
import { billingService } from '../../services/billingService';
import { aiRegistryService } from '../../services/aiRegistryService';
import { useAuth } from '../../contexts/AuthContext';
import { formatBytes, formatCurrencyCents } from '../../constants/enums';
import {
  CreditCard, Download, AlertTriangle, KeyRound,
  Sparkles, Users, HardDrive, Receipt, RefreshCw, ShieldAlert
} from 'lucide-react';

export default function UsageAndBilling() {
  const { refreshEntitlements } = useAuth();
  const [summary, setSummary] = useState(null);
  const [runtimeCaps, setRuntimeCaps] = useState(null);
  const [exportHistory, setExportHistory] = useState([]);
  const [keyUsage, setKeyUsage] = useState([]);
  const [availableOptions, setAvailableOptions] = useState([]);
  const [selectedPlanCode, setSelectedPlanCode] = useState('starter');
  const [selectedInterval, setSelectedInterval] = useState('monthly');
  const [customerForm, setCustomerForm] = useState({ billingEmail: '', companyLegalName: '', taxId: '' });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [summaryRes, exportRes, usageByKeyRes, capsRes, plansRes] = await Promise.all([
        billingService.getSummary(),
        billingService.getExportHistory().catch(() => ({ data: { items: [] } })),
        api.get('/ai/usage-by-key').catch(() => ({ data: { keys: [] } })),
        aiRegistryService.getRuntimeCapabilities().catch(() => ({ data: null })),
        billingService.getPlans().catch(() => ({ data: { items: [] } })),
      ]);
      const sum = summaryRes.data;
      setSummary(sum);
      setRuntimeCaps(capsRes?.data || null);
      setExportHistory(exportRes.data?.items || []);
      setKeyUsage(usageByKeyRes.data?.keys || usageByKeyRes.data?.items || []);
      const planOpts = (plansRes.data?.items || []).filter((p) => ['starter', 'business', 'scale'].includes(p.code));
      setAvailableOptions(planOpts);
      if (sum?.subscription?.planCode && ['starter', 'business', 'scale'].includes(sum.subscription.planCode)) {
        setSelectedPlanCode(sum.subscription.planCode);
      }
      if (sum?.customer) {
        setCustomerForm({
          billingEmail: sum.customer.billingEmail || '',
          companyLegalName: sum.customer.companyLegalName || '',
          taxId: sum.customer.taxId || '',
        });
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Unable to load billing summary.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.location?.search) {
      const params = new URLSearchParams(window.location.search);
      const chk = params.get('checkout');
      if (chk === 'success') {
        setNotice('Hosted payment checkout completed. Subscription status updates upon verified gateway webhook.');
      } else if (chk === 'cancelled') {
        setError('Hosted payment checkout was cancelled before completion.');
      }
    }
    loadAll();
  }, [loadAll]);

  const handleSaveCustomer = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await billingService.upsertCustomer({
        billingEmail: customerForm.billingEmail.trim(),
        companyLegalName: customerForm.companyLegalName.trim() || null,
        taxId: customerForm.taxId.trim() || null,
      });
      setNotice('Billing customer details updated.');
      await loadAll();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to save billing profile.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleCancel = async () => {
    if (!summary?.subscription) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (summary.subscription.cancelAtPeriodEnd || summary.subscription.status === 'Cancelled') {
        const { data } = await billingService.reactivateSubscription();
        setNotice(data?.message || 'Auto-renewal reactivated.');
      } else {
        const { data } = await billingService.cancelSubscription(false);
        setNotice(data?.message || 'Cancellation scheduled at period end.');
      }
      await Promise.all([loadAll(), refreshEntitlements()]);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to update subscription renewal status.');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadExport = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await billingService.downloadTenantExport();
      const rawType = response?.headers?.['content-type'] || '';
      const isJson = rawType.includes('application/json') || (typeof response.data === 'object' && !(response.data instanceof Blob));
      const blob = response.data instanceof Blob
        ? response.data
        : new Blob([isJson ? JSON.stringify(response.data, null, 2) : response.data], { type: isJson ? 'application/json' : 'application/zip' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `tasktune-export-${new Date().toISOString().slice(0, 10)}.${isJson ? 'json' : 'zip'}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setNotice('Workspace export downloaded.');
      await loadAll();
    } catch (err) {
      setError(err.response?.data?.message || 'Unable to export workspace data.');
    } finally {
      setBusy(false);
    }
  };

  const handleStartCheckout = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const idemKey = typeof crypto !== 'undefined' && crypto.randomUUID
        ? `chk-${crypto.randomUUID()}`
        : `chk-${Date.now()}`;
      const { data } = await billingService.createCheckoutSession(
        { planCode: selectedPlanCode, billingInterval: selectedInterval },
        idemKey,
      );
      if (data?.checkoutUrl) {
        setNotice(`Paddle checkout session created (${data.externalSessionId}). Subscription activates upon verified webhook.`);
      } else {
        setNotice('Checkout session created.');
      }
      await loadAll();
    } catch (err) {
      setError(err.response?.data?.message || 'Unable to start Paddle checkout.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <AppLayout title="Billing & Usage">
        <div className="flex h-64 items-center justify-center text-text-secondary">Loading billing and usage...</div>
      </AppLayout>
    );
  }

  const sub = summary?.subscription;
  const usage = summary?.usage || {};
  const seatsUsed = Number(usage.seatsReserved ?? usage.activeUsers ?? 0);
  const maxSeats = sub?.maxUsers ?? usage.maxUsers ?? null;
  const seatPct = maxSeats ? Math.min(100, Math.round((seatsUsed / maxSeats) * 100)) : 20;

  const storageUsed = Number(usage.taskAttachmentStorageBytes ?? 0);
  const maxStorage = sub?.maxStorageBytes ?? usage.maxStorageBytes ?? null;
  const storagePct = maxStorage ? Math.min(100, Math.round((storageUsed / maxStorage) * 100)) : 10;

  const aiUsed = Number(usage.aiTokensUsed ?? 0);

  return (
    <AppLayout title="Billing & Usage">
      <div className="space-y-6 pb-24">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-sm text-text-muted">{summary?.company?.companyName || 'Workspace'}</p>
            <h1 className="text-2xl font-bold text-white">Subscription, Quotas & Data Export</h1>
          </div>
          <Button variant="secondary" onClick={loadAll} disabled={busy}>
            <span className="flex items-center gap-2"><RefreshCw size={15} /> Refresh</span>
          </Button>
        </div>

        {summary?.company?.aiSuspended && (
          <div className="p-4 rounded-xl border border-danger/30 bg-danger/10 flex items-start gap-3 text-sm text-danger">
            <ShieldAlert size={18} className="shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">AI Execution Suspended by Platform Governance</p>
              <p className="text-xs mt-1">{summary.company.aiSuspensionReason || 'Contact platform support to restore AI access.'}</p>
            </div>
          </div>
        )}

        {error && <div role="alert" className="p-3 bg-danger/10 border border-danger/30 rounded-lg text-sm text-danger">{error}</div>}
        {notice && <div className="p-3 bg-success/10 border border-success/30 rounded-lg text-sm text-success">{notice}</div>}

        {summary?.company?.lifecycleState === 'past_due' && (
          <div
            role="alert"
            data-testid="past-due-grace-banner"
            className="p-4 rounded-xl border border-warning/40 bg-warning/10 flex items-start gap-3 text-sm text-warning"
          >
            <AlertTriangle size={18} className="shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Payment Past Due — 7-Day Grace Period</p>
              <p className="text-xs mt-1">
                Workspace writes are temporarily paused until payment succeeds.
                {typeof summary?.pastDueGraceDaysRemaining === 'number'
                  ? ` ${summary.pastDueGraceDaysRemaining} day(s) remaining before suspension.`
                  : ' Renew before the 7-day grace window closes to avoid suspension.'}
              </p>
            </div>
          </div>
        )}

        <div data-testid="billing-mode-banner" className="p-3 rounded-xl border border-info/30 bg-info/10 text-xs text-info flex flex-wrap items-center justify-between gap-2">
          <span>
            {!summary?.providerMode || summary?.providerMode === 'disabled'
              ? 'Zero-Budget Mode — Live billing and checkout are disabled (Paddle sandbox/live inactive; entitlement profiles active)'
              : summary.providerMode === 'paddle_sandbox'
                ? 'Paddle Sandbox Mode — Test billing only (no live charges)'
                : summary.providerMode === 'paddle_live'
                  ? 'Paddle Live Billing (Merchant of Record)'
                  : 'Local Billing Test Adapter — Live billing disabled'}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {sub?.priceCents === 0 && (
              <Badge variant="info">Placeholder Profile (D5)</Badge>
            )}
            {runtimeCaps && !runtimeCaps.attachmentsEnabled && (
              <Badge variant="warning" data-testid="disabled-attachments-badge">Attachments Disabled ($0)</Badge>
            )}
            {runtimeCaps && !runtimeCaps.liveEmailEnabled && (
              <Badge variant="warning" data-testid="disabled-email-badge">Live Email Disabled ($0)</Badge>
            )}
          </div>
        </div>

        {/* Current Plan & Usage Meters */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <Card className="lg:col-span-1 flex flex-col justify-between space-y-4">
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="flex items-center gap-2 text-sm text-text-secondary">
                  <CreditCard size={16} className="text-orange" /> Current Plan
                </span>
                <Badge variant={sub?.status === 'Active' || sub?.status === 'Trial' ? 'success' : 'warning'}>
                  {sub?.status || 'Unassigned'}
                </Badge>
              </div>
              <h2 className="text-2xl font-bold text-white">{sub?.planName || 'No Active Plan'}</h2>
              <p className="text-sm text-text-muted mt-1">
                {sub ? `${formatCurrencyCents(sub.priceCents, sub.currency)} / ${sub.billingInterval}` : 'Selected during workspace onboarding or assigned by platform support'}
              </p>
              {sub?.endsAt && (
                <p className="text-xs text-text-secondary mt-3">
                  {sub.cancelAtPeriodEnd ? 'Ends on ' : 'Renews '}
                  {new Date(sub.endsAt).toLocaleDateString()}
                </p>
              )}
            </div>
            {sub && (
              <Button
                variant={sub.cancelAtPeriodEnd || sub.status === 'Cancelled' ? 'primary' : 'danger'}
                disabled={busy}
                onClick={handleToggleCancel}
              >
                {sub.cancelAtPeriodEnd || sub.status === 'Cancelled' ? 'Reactivate Auto-Renewal' : 'Cancel at Period End'}
              </Button>
            )}
          </Card>

          <Card className="lg:col-span-2 space-y-4">
            <h2 className="text-base font-semibold text-white">Live Resource Metering</h2>
            <div className="space-y-4">
              <div>
                <div className="flex items-center justify-between text-sm mb-1.5">
                  <span className="flex items-center gap-2 text-text-secondary"><Users size={15} className="text-orange" /> Seats Reserved</span>
                  <span className="text-white font-medium">{seatsUsed} / {maxSeats ?? 'Unlimited'}</span>
                </div>
                <ProgressBar value={seatPct} />
              </div>
              <div>
                <div className="flex items-center justify-between text-sm mb-1.5">
                  <span className="flex items-center gap-2 text-text-secondary"><HardDrive size={15} className="text-orange" /> Attachment Storage</span>
                  <span className="text-white font-medium">{formatBytes(storageUsed)} / {formatBytes(maxStorage)}</span>
                </div>
                <ProgressBar value={storagePct} />
              </div>
              <div className="p-3 rounded-lg bg-bg border border-border/50 space-y-3">
                <div>
                  <div className="flex items-center justify-between text-sm mb-1">
                    <span className="flex items-center gap-2 text-text-secondary"><Sparkles size={15} className="text-orange" /> BYOK AI Activity</span>
                    <span className="text-white font-medium">
                      {aiUsed.toLocaleString()} tokens processed
                    </span>
                  </div>
                  <p className="text-xs text-text-muted">
                    Metered via your configured BYOK provider API keys — external AI providers bill the credential owner directly.
                  </p>
                </div>

                <div className="pt-2.5 border-t border-border/40">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-text-secondary mb-2">
                    <KeyRound size={13} className="text-orange" /> Consumption by API Key
                  </div>
                  {keyUsage.length === 0 ? (
                    <p className="text-xs text-text-muted">No API keys or AI usage recorded yet.</p>
                  ) : (
                    <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                      {keyUsage.map((item) => (
                        <div key={item.keyId} className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-md bg-surface border border-border/50 text-xs">
                          <div className="min-w-0">
                            <span className="text-text-primary font-medium">{item.label}</span>
                            <span className="text-[11px] font-mono text-text-muted ml-2">
                              {String(item.provider || 'groq').toUpperCase()}{item.maskedHint ? ` • ${item.maskedHint}` : ''}
                            </span>
                          </div>
                          <div className="flex items-center gap-3 text-[11px]">
                            <span className="text-text-secondary">
                              {item.requestsSucceeded}/{item.requestsTotal} reqs
                              {item.requestsFailed > 0 ? ` (${item.requestsFailed} err)` : ''}
                            </span>
                            <span className="text-white font-medium">
                              {Number(item.totalTokens || 0).toLocaleString()} tokens
                            </span>
                            <span className="text-text-muted">
                              ${Number(item.estimatedCostUsd || 0).toFixed(4)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </Card>
        </div>

        {/* Customer Info, Invoices & Tenant Export */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <Card>
            <h2 className="text-base font-semibold text-white mb-4">Billing Profile</h2>
            <form onSubmit={handleSaveCustomer} className="space-y-3">
              <div>
                <label className="block text-xs text-text-secondary mb-1">Billing Email</label>
                <input
                  type="email"
                  required
                  value={customerForm.billingEmail}
                  onChange={(e) => setCustomerForm({ ...customerForm, billingEmail: e.target.value })}
                  className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-orange"
                />
              </div>
              <div>
                <label className="block text-xs text-text-secondary mb-1">Legal Entity Name</label>
                <input
                  type="text"
                  value={customerForm.companyLegalName}
                  onChange={(e) => setCustomerForm({ ...customerForm, companyLegalName: e.target.value })}
                  className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-orange"
                />
              </div>
              <div>
                <label className="block text-xs text-text-secondary mb-1">Tax / VAT ID</label>
                <input
                  type="text"
                  value={customerForm.taxId}
                  onChange={(e) => setCustomerForm({ ...customerForm, taxId: e.target.value })}
                  className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-orange"
                />
              </div>
              <Button type="submit" disabled={busy}>Save Billing Details</Button>
            </form>
          </Card>

          <Card className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-white">Workspace Data Portability</h2>
                <p className="text-xs text-text-muted">Download a full tenant ZIP snapshot (secrets excluded).</p>
              </div>
              <Button onClick={handleDownloadExport} disabled={busy}>
                <span className="flex items-center gap-2"><Download size={15} /> Export ZIP</span>
              </Button>
            </div>
            <div className="space-y-2 max-h-44 overflow-y-auto">
              {exportHistory.length === 0 ? (
                <p className="text-xs text-text-muted">No workspace exports generated yet.</p>
              ) : (
                exportHistory.map((item) => (
                  <div key={item.exportRequestId} className="p-2.5 rounded-lg bg-bg text-xs flex items-center justify-between gap-2">
                    <div>
                      <p className="text-white font-medium">{item.format?.toUpperCase()} · {formatBytes(item.fileSizeBytes)}</p>
                      <p className="text-text-muted font-mono truncate max-w-[220px]">{item.sha256Hex?.slice(0, 16)}...</p>
                    </div>
                    <Badge variant="success">{item.status}</Badge>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>

        {/* Paddle Billing & Plan Renewal Panel (never uses forbidden 'Available Plans' or 'Monthly AI Tokens' strings) */}
        <Card data-testid="paddle-billing-panel" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-white">Paddle Billing</h2>
              <p className="text-xs text-text-muted">
                Handled by Paddle (Merchant of Record). Browser redirects never activate subscriptions; verified webhooks are authoritative.
              </p>
            </div>
            <Badge variant={summary?.checkoutEnabled ? 'info' : 'warning'}>
              {summary?.checkoutEnabled ? 'Checkout Enabled' : 'Disabled ($0 Mode)'}
            </Badge>
          </div>
          {!summary?.checkoutEnabled ? (
            <p className="text-xs text-text-secondary bg-bg border border-border/60 rounded-lg p-3">
              Paddle checkout is currently disabled (`BILLING_PROVIDER=disabled`) pending sandbox approval and owner pricing configuration.
            </p>
          ) : (
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="block text-xs text-text-secondary mb-1">Subscription Tier</label>
                <select
                  value={selectedPlanCode}
                  onChange={(e) => setSelectedPlanCode(e.target.value)}
                  className="bg-bg border border-border rounded-lg px-3 py-2 text-sm text-white"
                >
                  {(availableOptions.length > 0
                    ? availableOptions
                    : [{ code: 'starter', name: 'Starter' }, { code: 'business', name: 'Business' }, { code: 'scale', name: 'Scale' }]
                  ).map((opt) => (
                    <option key={opt.code} value={opt.code}>{opt.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-text-secondary mb-1">Cycle</label>
                <select
                  value={selectedInterval}
                  onChange={(e) => setSelectedInterval(e.target.value)}
                  className="bg-bg border border-border rounded-lg px-3 py-2 text-sm text-white"
                >
                  <option value="monthly">Monthly</option>
                  <option value="annual">Annual</option>
                </select>
              </div>
              <Button onClick={handleStartCheckout} disabled={busy}>
                Switch / Renew via Paddle
              </Button>
            </div>
          )}
        </Card>

        {/* Invoices Table */}
        <Card>
          <div className="flex items-center gap-2 mb-4">
            <Receipt size={18} className="text-orange" />
            <h2 className="text-base font-semibold text-white">Invoices</h2>
          </div>
          {(summary?.invoices || []).length === 0 ? (
            <div className="flex items-center gap-2 text-sm text-text-muted">
              <AlertTriangle size={16} /> No invoices issued yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-text-muted uppercase">
                    <th className="py-2.5 px-3">Invoice #</th>
                    <th className="py-2.5 px-3">Plan</th>
                    <th className="py-2.5 px-3">Interval</th>
                    <th className="py-2.5 px-3">Amount</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Issued</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.invoices.map((inv) => (
                    <tr key={inv.invoiceId} className="border-b border-border/40 text-text-secondary">
                      <td className="py-2.5 px-3 font-medium text-white">{inv.invoiceNumber}</td>
                      <td className="py-2.5 px-3 uppercase text-xs">{inv.planCode}</td>
                      <td className="py-2.5 px-3 capitalize">{inv.billingInterval}</td>
                      <td className="py-2.5 px-3 text-white">
                        {formatCurrencyCents(inv.amountCents, inv.currency)}
                        {Number(inv.refundedCents || 0) > 0 && (
                          <span className="block text-[11px] text-text-muted">
                            Refunded: {formatCurrencyCents(inv.refundedCents, inv.currency)}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <Badge variant={inv.status === 'Paid' ? 'success' : 'warning'}>{inv.status}</Badge>
                      </td>
                      <td className="py-2.5 px-3">{new Date(inv.issuedAt).toLocaleDateString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </AppLayout>
  );
}
