import { useCallback, useEffect, useMemo, useState } from 'react';
import AppLayout from '../../layouts/AppLayout';
import { Badge, Button, Card, Modal } from '../../components/ui';
import { platformService } from '../../services/platformService';
import { formatBytes } from '../../constants/enums';
import { Search, RefreshCw, Building2, CreditCard, ShieldCheck, ShieldAlert, Plus, FileText, Mail, AlertTriangle, Activity, Edit3 } from 'lucide-react';

const today = () => new Date().toISOString().slice(0, 10);
const dateToUtc = (value) => (value ? new Date(`${value}T00:00:00.000Z`).toISOString() : null);

export default function PlatformConsole() {
  const [tenants, setTenants] = useState([]);
  const [plans, setPlans] = useState([]);
  const [platformLogs, setPlatformLogs] = useState([]);
  const [selectedTenantId, setSelectedTenantId] = useState('');
  const [tenantDetails, setTenantDetails] = useState(null);
  const [subscriptionDetails, setSubscriptionDetails] = useState(null);
  const [usageSummary, setUsageSummary] = useState(null);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [lifecycleReason, setLifecycleReason] = useState('');
  const [aiKillReason, setAiKillReason] = useState('');
  const [assignment, setAssignment] = useState({ planId: '', status: 'Trial', startsAt: today(), endsAt: '', reason: '' });

  const [emailStatus, setEmailStatus] = useState(null);
  const [emailForm, setEmailForm] = useState({
    senderEmail: '',
    senderName: 'TaskTune AI',
    senderDomain: '',
    supportEmail: '',
    dailyLimit: 100,
    monthlyLimit: 3000,
    alertThresholdPct: 80,
    reason: '',
  });
  const [contactInquiries, setContactInquiries] = useState([]);
  const [emailDrainReason, setEmailDrainReason] = useState('');
  const [budget, setBudget] = useState(null);
  const [reconciliations, setReconciliations] = useState(null);
  const [reconcileReason, setReconcileReason] = useState('');
  const [showPlanModal, setShowPlanModal] = useState(false);
  const [editingPlan, setEditingPlan] = useState(null);
  const [planForm, setPlanForm] = useState({
    code: '',
    name: '',
    monthlyPriceCents: 0,
    annualPriceCents: 0,
    currency: 'USD',
    maxUsers: 10,
    trialDays: 0,
    paddleMonthlyPriceId: '',
    paddleAnnualPriceId: '',
    isActive: true,
    reason: '',
  });

  const [showCreateTenant, setShowCreateTenant] = useState(false);
  const [newTenant, setNewTenant] = useState({
    companyName: '',
    ownerEmail: '',
    ownerFirstName: '',
    ownerLastName: '',
    ownerPassword: '',
    planCode: 'default',
    subscriptionStatus: 'Active',
  });

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [tenantResult, planResult, logsResult, emailResult, inquiriesResult, budgetResult, recResult] = await Promise.all([
        platformService.getTenants({ page: 1, pageSize: 100 }),
        platformService.getPlans(),
        platformService.getPlatformAuditLogs({ page: 1, pageSize: 25 }).catch(() => ({ data: { items: [] } })),
        platformService.getEmailSettings().catch(() => ({ data: null })),
        platformService.getContactInquiries({ page: 1, pageSize: 20 }).catch(() => ({ data: { items: [], total: 0 } })),
        platformService.getUsageBudget().catch(() => ({ data: null })),
        platformService.getBillingReconciliations().catch(() => ({ data: null })),
      ]);
      const rows = tenantResult.data?.items ?? [];
      setTenants(rows);
      setPlans(planResult.data?.items ?? []);
      setPlatformLogs(logsResult.data?.items ?? []);
      setBudget(budgetResult?.data || null);
      setReconciliations(recResult?.data || null);
      if (emailResult?.data) {
        setEmailStatus(emailResult.data);
        const s = emailResult.data.settings || {};
        setEmailForm((prev) => ({
          ...prev,
          senderEmail: s.senderEmail || '',
          senderName: s.senderName || 'TaskTune AI',
          senderDomain: s.senderDomain || '',
          supportEmail: s.supportEmail || '',
          dailyLimit: Number(s.dailyLimit || 100),
          monthlyLimit: Number(s.monthlyLimit || 3000),
          alertThresholdPct: Number(s.alertThresholdPct || 80),
        }));
      }
      setContactInquiries(inquiriesResult?.data?.items ?? []);
      setSelectedTenantId((current) =>
        current && rows.some((row) => row.companyId === Number(current))
          ? current
          : (rows[0]?.companyId ? String(rows[0].companyId) : ''),
      );
    } catch (err) {
      setError(err.response?.data?.message || 'Unable to load platform data. Confirm platform administrator access.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadTenant = useCallback(async (companyId) => {
    if (!companyId) {
      setTenantDetails(null);
      setSubscriptionDetails(null);
      setUsageSummary(null);
      return;
    }
    setDetailsLoading(true);
    try {
      const [tenantResult, subscriptionResult, usageResult] = await Promise.all([
        platformService.getTenant(companyId),
        platformService.getSubscription(companyId),
        platformService.getTenantUsage(companyId),
      ]);
      setTenantDetails(tenantResult.data);
      setSubscriptionDetails(subscriptionResult.data);
      setUsageSummary(usageResult.data);
      const current = subscriptionResult.data?.subscription;
      setAssignment({
        planId: current?.planId ? String(current.planId) : '',
        status: current?.status || 'Trial',
        startsAt: current?.startsAt ? current.startsAt.slice(0, 10) : today(),
        endsAt: current?.endsAt ? current.endsAt.slice(0, 10) : '',
        reason: '',
      });
    } catch (err) {
      setError(err.response?.data?.message || 'Unable to load the selected tenant.');
    } finally {
      setDetailsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    loadTenant(selectedTenantId);
  }, [selectedTenantId, loadTenant]);

  const filteredTenants = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return tenants;
    return tenants.filter((tenant) =>
      String(tenant.companyName || tenant.name || '').toLowerCase().includes(term) ||
      String(tenant.companyId).includes(term));
  }, [tenants, search]);

  const runAction = async (action, message) => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const res = await action();
      setNotice(message);
      const nextId = res?.data?.companyId ? String(res.data.companyId) : selectedTenantId;
      await loadOverview();
      if (nextId) {
        setSelectedTenantId(nextId);
        await loadTenant(nextId);
      }
    } catch (err) {
      setError(err.response?.data?.message || 'The operation could not be completed.');
    } finally {
      setSaving(false);
    }
  };

  const handleRunReconcile = () => {
    if (reconcileReason.trim().length < 10) {
      setError('Enter a reconciliation reason with at least 10 characters.');
      return;
    }
    const reason = reconcileReason.trim();
    setReconcileReason('');
    runAction(
      () => platformService.runBillingReconcile({ reason }),
      'Subscription lifecycle and Paddle reconciliation sweep completed.',
    );
  };

  const handleOpenPlanEdit = (plan = null) => {
    if (plan) {
      setEditingPlan(plan);
      setPlanForm({
        code: plan.code || '',
        name: plan.name || '',
        monthlyPriceCents: Number(plan.monthlyPriceCents ?? plan.monthlyPriceCentsPlaceholder ?? 0),
        annualPriceCents: Number(plan.annualPriceCents ?? 0),
        currency: plan.currency || 'USD',
        maxUsers: Number(plan.maxUsers || 10),
        trialDays: Number(plan.trialDays || 0),
        paddleMonthlyPriceId: plan.paddleMonthlyPriceId || '',
        paddleAnnualPriceId: plan.paddleAnnualPriceId || '',
        isActive: plan.isActive !== false,
        reason: '',
      });
    } else {
      setEditingPlan(null);
      setPlanForm({
        code: '',
        name: '',
        monthlyPriceCents: 0,
        annualPriceCents: 0,
        currency: 'USD',
        maxUsers: 10,
        trialDays: 0,
        paddleMonthlyPriceId: '',
        paddleAnnualPriceId: '',
        isActive: true,
        reason: '',
      });
    }
    setShowPlanModal(true);
  };

  const handleSavePlan = async (e) => {
    e.preventDefault();
    if (planForm.reason.trim().length < 10) {
      setError('Enter a plan update audit reason with at least 10 characters.');
      return;
    }
    const payload = {
      code: planForm.code.trim().toLowerCase(),
      name: planForm.name.trim(),
      monthlyPriceCents: Math.max(0, Math.trunc(Number(planForm.monthlyPriceCents || 0))),
      annualPriceCents: Math.max(0, Math.trunc(Number(planForm.annualPriceCents || 0))),
      currency: planForm.currency.trim().toUpperCase() || 'USD',
      maxUsers: Math.max(1, Math.trunc(Number(planForm.maxUsers || 10))),
      trialDays: Math.max(0, Math.trunc(Number(planForm.trialDays || 0))),
      paddleMonthlyPriceId: planForm.paddleMonthlyPriceId.trim() || null,
      paddleAnnualPriceId: planForm.paddleAnnualPriceId.trim() || null,
      isActive: Boolean(planForm.isActive),
      reason: planForm.reason.trim(),
      ...(editingPlan ? { expectedVersion: Number(editingPlan.version || 1) } : {}),
    };
    setShowPlanModal(false);
    await runAction(
      () => (editingPlan
        ? platformService.updatePlan(editingPlan.planId, payload)
        : platformService.createPlan(payload)),
      editingPlan ? `Plan '${payload.code}' updated.` : `Plan '${payload.code}' created.`,
    );
  };

  const handleLifecycle = () => {
    if (!selectedTenantId || lifecycleReason.trim().length < 10) {
      setError('Enter a lifecycle reason with at least 10 characters.');
      return;
    }
    const suspended =
      tenantDetails?.company?.status === 'Suspended' ||
      tenantDetails?.lifecycle?.state === 'suspended';
    const reason = lifecycleReason.trim();
    setLifecycleReason('');
    runAction(
      () => (suspended
        ? platformService.reactivateTenant(selectedTenantId, reason)
        : platformService.suspendTenant(selectedTenantId, reason)),
      suspended ? 'Tenant reactivated.' : 'Tenant suspended.',
    );
  };

  const handleAiKillSwitch = () => {
    if (!selectedTenantId || aiKillReason.trim().length < 10) {
      setError('Enter an AI governance reason with at least 10 characters.');
      return;
    }
    const currentlyDisabled =
      Boolean(tenantDetails?.company?.aiSuspended) ||
      tenantDetails?.lifecycle?.aiEnabled === false;
    const suspendAi = !currentlyDisabled;
    const aiEnabled = !suspendAi;
    const reason = aiKillReason.trim();
    setAiKillReason('');
    runAction(
      () => platformService.setTenantAiAccess(selectedTenantId, { aiEnabled, suspendAi, reason }),
      suspendAi ? 'Tenant AI access suspended.' : 'Tenant AI access restored.',
    );
  };

  const handleAssignment = () => {
    if (!selectedTenantId || !assignment.planId || assignment.reason.trim().length < 10 || !assignment.startsAt) {
      setError('Choose a plan, start date and provide a reason of at least 10 characters.');
      return;
    }
    const selectedPlan = plans.find((p) => Number(p.planId) === Number(assignment.planId));
    runAction(
      () => platformService.assignSubscription(selectedTenantId, {
        planId: Number(assignment.planId),
        planCode: selectedPlan?.code || 'default',
        status: assignment.status,
        startsAt: dateToUtc(assignment.startsAt),
        endsAt: dateToUtc(assignment.endsAt),
        reason: assignment.reason.trim(),
      }),
      'Tenant subscription updated.',
    );
  };

  const handleCreateTenant = () => {
    if (!newTenant.companyName.trim() || !newTenant.ownerEmail.trim() || newTenant.ownerPassword.length < 12) {
      setError('Company name, owner email, and 12+ char owner password are required.');
      return;
    }
    runAction(async () => {
      const res = await platformService.createTenant({
        companyName: newTenant.companyName.trim(),
        ownerEmail: newTenant.ownerEmail.trim().toLowerCase(),
        ownerFirstName: newTenant.ownerFirstName.trim(),
        ownerLastName: newTenant.ownerLastName.trim(),
        ownerPassword: newTenant.ownerPassword,
        planCode: newTenant.planCode,
        subscriptionStatus: newTenant.subscriptionStatus,
      });
      setShowCreateTenant(false);
      setNewTenant({
        companyName: '',
        ownerEmail: '',
        ownerFirstName: '',
        ownerLastName: '',
        ownerPassword: '',
        planCode: 'starter',
        subscriptionStatus: 'Active',
      });
      return res;
    }, 'New tenant workspace provisioned.');
  };

  const toggleFeature = (plan, featureCode) => {
    const current = (plan.features || []).find((feature) => feature.featureCode === featureCode);
    runAction(
      () => platformService.setPlanFeature(plan.planId, featureCode, {
        isEnabled: !current?.isEnabled,
        limitValue: current?.limitValue ?? null,
      }),
      `${featureCode} updated for ${plan.name}.`,
    );
  };

  const handleSaveEmailSettings = (event) => {
    event.preventDefault();
    if (emailForm.reason.trim().length < 10) {
      setError('Enter an email settings change reason with at least 10 characters.');
      return;
    }
    const payload = {
      senderEmail: emailForm.senderEmail.trim().toLowerCase(),
      senderName: emailForm.senderName.trim(),
      senderDomain: emailForm.senderDomain.trim().toLowerCase(),
      supportEmail: emailForm.supportEmail.trim().toLowerCase(),
      dailyLimit: Number(emailForm.dailyLimit),
      monthlyLimit: Number(emailForm.monthlyLimit),
      alertThresholdPct: Number(emailForm.alertThresholdPct),
      reason: emailForm.reason.trim(),
    };
    runAction(async () => {
      const res = await platformService.updateEmailSettings(payload);
      setEmailForm((prev) => ({ ...prev, reason: '' }));
      return res;
    }, 'Platform email sender settings updated.');
  };

  const handleDrainEmailOutbox = () => {
    if (emailDrainReason.trim().length < 10) {
      setError('Enter an outbox drain reason with at least 10 characters.');
      return;
    }
    const reason = emailDrainReason.trim();
    setEmailDrainReason('');
    runAction(
      () => platformService.drainEmailOutbox({ reason, maxBatch: 10 }),
      'Transactional email outbox drain executed.',
    );
  };

  if (loading) {
    return (
      <AppLayout title="Platform Console">
        <div className="flex h-64 items-center justify-center text-text-secondary">Loading platform console…</div>
      </AppLayout>
    );
  }

  const company = tenantDetails?.company;
  const currentSubscription = subscriptionDetails?.subscription;

  return (
    <AppLayout title="Platform Console">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm text-text-muted">Cross-tenant operations</p>
          <h1 className="mt-1 text-2xl font-semibold text-text-primary">Platform Console</h1>
          <p className="mt-1 text-sm text-text-secondary">Provision workspaces, control tenant AI execution, manage plans, and inspect platform audit trails.</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" onClick={() => setShowCreateTenant(true)} disabled={saving}>
            <span className="flex items-center gap-2"><Plus size={15} /> Provision Tenant</span>
          </Button>
          <Button onClick={loadOverview} disabled={saving}>
            <span className="flex items-center gap-2"><RefreshCw size={15} /> Refresh</span>
          </Button>
        </div>
      </div>

      {error && <div className="mb-4 rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">{error}</div>}
      {notice && <div className="mb-4 rounded-lg border border-success/30 bg-success/10 px-4 py-3 text-sm text-success">{notice}</div>}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(280px,0.85fr)_minmax(0,2fr)]">
        <Card>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold text-text-primary">Tenants</h2>
            <Badge>{tenants.length} listed</Badge>
          </div>
          <div className="relative mb-3">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search name or ID"
              className="w-full rounded-lg border border-border bg-bg py-2 pl-9 pr-3 text-sm text-text-primary outline-none focus:border-orange"
            />
          </div>
          <div className="max-h-[620px] space-y-2 overflow-y-auto">
            {filteredTenants.map((tenant) => (
              <button
                key={tenant.companyId}
                onClick={() => { setSelectedTenantId(String(tenant.companyId)); setError(''); }}
                className={`w-full rounded-lg border px-3 py-3 text-left transition-colors ${
                  Number(selectedTenantId) === tenant.companyId ? 'border-orange bg-orange/10' : 'border-border hover:bg-surface-hover'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium text-text-primary">{tenant.companyName || tenant.name}</span>
                  <div className="flex items-center gap-1">
                    {(tenant.aiSuspended || tenant.aiEnabled === false) && <Badge variant="warning">AI Off</Badge>}
                    <Badge variant={tenant.status === 'Active' ? 'success' : 'danger'}>{tenant.status}</Badge>
                  </div>
                </div>
                <div className="mt-1 flex justify-between text-xs text-text-muted">
                  <span>Tenant #{tenant.companyId} · {tenant.planCode || 'unassigned'}</span>
                  <span>{tenant.activeUserCount ?? tenant.activeUsers ?? 0} active</span>
                </div>
              </button>
            ))}
            {filteredTenants.length === 0 && <p className="py-8 text-center text-sm text-text-muted">No tenants match this search.</p>}
          </div>
        </Card>

        <div className="space-y-5">
          <Card>
            <div className="mb-4 flex items-center gap-2">
              <Building2 size={18} className="text-orange" />
              <h2 className="font-semibold text-text-primary">Tenant details &amp; Kill Switch</h2>
              {company && <Badge variant={company.status === 'Active' ? 'success' : 'danger'}>{company.status}</Badge>}
              {company && (
                <Badge variant={company.aiSuspended ? 'danger' : 'info'}>
                  {company.aiSuspended ? 'AI Suspended' : 'AI Enabled'}
                </Badge>
              )}
            </div>
            {detailsLoading ? (
              <p className="text-sm text-text-muted">Loading tenant details…</p>
            ) : !company ? (
              <p className="text-sm text-text-muted">Select a tenant to inspect lifecycle and subscription.</p>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                  <div><p className="text-xs text-text-muted">Company ID</p><p className="font-medium text-text-primary">{company.companyId}</p></div>
                  <div><p className="text-xs text-text-muted">Status</p><p className="font-medium text-text-primary">{company.status}</p></div>
                  <div><p className="text-xs text-text-muted">Active users</p><p className="font-medium text-text-primary">{company.activeUserCount}</p></div>
                  <div><p className="text-xs text-text-muted">Total users</p><p className="font-medium text-text-primary">{company.totalUserCount}</p></div>
                </div>

                <div className="mt-4 grid gap-3 md:grid-cols-[minmax(0,1fr)_auto]">
                  <input
                    value={lifecycleReason}
                    onChange={(event) => setLifecycleReason(event.target.value)}
                    placeholder="Tenant suspend/reactivate reason (10+ characters)"
                    maxLength={1000}
                    className="w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-primary outline-none focus:border-orange"
                  />
                  <Button disabled={saving || lifecycleReason.trim().length < 10} onClick={handleLifecycle}>
                    {company.status === 'Suspended' ? 'Reactivate tenant' : 'Suspend tenant'}
                  </Button>
                </div>

                <div className="mt-3 grid gap-3 md:grid-cols-[minmax(0,1fr)_auto]">
                  <input
                    value={aiKillReason}
                    onChange={(event) => setAiKillReason(event.target.value)}
                    placeholder="AI kill switch reason (10+ characters)"
                    maxLength={500}
                    className="w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-primary outline-none focus:border-orange"
                  />
                  <Button
                    variant={company.aiSuspended ? 'secondary' : 'danger'}
                    disabled={saving || aiKillReason.trim().length < 10}
                    onClick={handleAiKillSwitch}
                  >
                    <span className="flex items-center gap-1.5">
                      <ShieldAlert size={14} />
                      {company.aiSuspended ? 'Restore AI Access' : 'Suspend AI Access'}
                    </span>
                  </Button>
                </div>

                <div className="mt-5 border-t border-border pt-4">
                  <h3 className="mb-3 text-sm font-semibold text-text-primary">Lifecycle history</h3>
                  <div className="max-h-36 space-y-2 overflow-y-auto">
                    {Array.isArray(tenantDetails?.lifecycle) ? (
                      tenantDetails.lifecycle.length > 0 ? tenantDetails.lifecycle.map((event) => (
                        <div key={event.eventId} className="rounded-lg bg-bg px-3 py-2 text-xs">
                          <div className="flex justify-between gap-2">
                            <span className="font-medium text-text-primary">{event.action}</span>
                            <span className="text-text-muted">{new Date(event.createdAt).toLocaleString()}</span>
                          </div>
                          <p className="mt-1 text-text-secondary">{event.reason}</p>
                        </div>
                      )) : <p className="text-xs text-text-muted">No lifecycle events recorded.</p>
                    ) : tenantDetails?.lifecycle?.state ? (
                      <div className="rounded-lg bg-bg px-3 py-2 text-xs">
                        <div className="flex justify-between gap-2">
                          <span className="font-medium text-text-primary">{tenantDetails.lifecycle.state}</span>
                          {tenantDetails.lifecycle.updatedAt && (
                            <span className="text-text-muted">{new Date(tenantDetails.lifecycle.updatedAt).toLocaleString()}</span>
                          )}
                        </div>
                        <p className="mt-1 text-text-secondary">{tenantDetails.lifecycle.stateReason || 'Current lifecycle state'}</p>
                      </div>
                    ) : (
                      <p className="text-xs text-text-muted">No lifecycle events recorded.</p>
                    )}
                  </div>
                </div>
              </>
            )}
          </Card>

          <Card>
            <div className="mb-4 flex items-center gap-2">
              <CreditCard size={18} className="text-orange" />
              <h2 className="font-semibold text-text-primary">Tenant subscription</h2>
            </div>
            {currentSubscription ? (
              <p className="mb-3 text-sm text-text-secondary">
                Current: <span className="font-medium text-text-primary">{currentSubscription.planName}</span> · {currentSubscription.status}
              </p>
            ) : (
              <p className="mb-3 text-sm text-text-muted">No subscription assigned; feature-gated actions are denied.</p>
            )}
            <div className="grid gap-3 md:grid-cols-2">
              <label className="text-xs text-text-muted">
                Plan
                <select
                  value={assignment.planId}
                  onChange={(event) => setAssignment({ ...assignment, planId: event.target.value })}
                  className="mt-1 w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-primary"
                >
                  <option value="">Select plan</option>
                  {plans.filter((plan) => plan.isActive).map((plan) => (
                    <option key={plan.planId} value={plan.planId}>{plan.name} ({plan.code})</option>
                  ))}
                </select>
              </label>
              <label className="text-xs text-text-muted">
                Status
                <select
                  value={assignment.status}
                  onChange={(event) => setAssignment({ ...assignment, status: event.target.value })}
                  className="mt-1 w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-primary"
                >
                  {['Trial', 'Active', 'PastDue', 'Cancelled'].map((status) => <option key={status}>{status}</option>)}
                </select>
              </label>
              <label className="text-xs text-text-muted">
                Starts
                <input type="date" value={assignment.startsAt} onChange={(event) => setAssignment({ ...assignment, startsAt: event.target.value })} className="mt-1 w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-primary" />
              </label>
              <label className="text-xs text-text-muted">
                Ends (optional)
                <input type="date" value={assignment.endsAt} onChange={(event) => setAssignment({ ...assignment, endsAt: event.target.value })} className="mt-1 w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-primary" />
              </label>
              <label className="text-xs text-text-muted md:col-span-2">
                Assignment reason
                <textarea value={assignment.reason} onChange={(event) => setAssignment({ ...assignment, reason: event.target.value })} minLength={10} maxLength={1000} rows={2} className="mt-1 w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-primary" />
              </label>
            </div>
            <div className="mt-3"><Button disabled={saving || !selectedTenantId} onClick={handleAssignment}>Save subscription</Button></div>
          </Card>

          <Card>
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="font-semibold text-text-primary">Current-month usage</h2>
              <Badge>{usageSummary?.hasActiveSubscription ? usageSummary.planCode : 'No active plan'}</Badge>
            </div>
            {!usageSummary ? (
              <p className="text-sm text-text-muted">Usage is not available.</p>
            ) : (
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
                <div className="rounded-lg bg-bg p-3">
                  <p className="text-xs text-text-muted">Reserved seats</p>
                  <p className="mt-1 text-lg font-semibold text-text-primary">
                    {usageSummary.seatsReserved}{usageSummary.maxUsers == null ? ' / ∞' : ` / ${usageSummary.maxUsers}`}
                  </p>
                </div>
                <div className="rounded-lg bg-bg p-3">
                  <p className="text-xs text-text-muted">Attachment storage</p>
                  <p className="mt-1 text-lg font-semibold text-text-primary">
                    {formatBytes(usageSummary.taskAttachmentStorageBytes)}{usageSummary.maxStorageBytes == null ? ' / ∞' : ` / ${formatBytes(usageSummary.maxStorageBytes)}`}
                  </p>
                </div>
                <div className="rounded-lg bg-bg p-3">
                  <p className="text-xs text-text-muted">AI tokens</p>
                  <p className="mt-1 text-lg font-semibold text-text-primary">
                    {usageSummary.aiTokenUsageAvailable ? Number(usageSummary.aiTokensUsed).toLocaleString() : '0'}
                  </p>
                </div>
              </div>
            )}
          </Card>
        </div>
      </div>

      <div className="mt-6">
        <Card>
          <div className="mb-4 flex items-center gap-2">
            <ShieldCheck size={18} className="text-orange" />
            <h2 className="font-semibold text-text-primary">Plan catalogue and entitlements</h2>
          </div>
          <div className="space-y-3">
            {plans.map((plan) => (
              <div key={plan.planId} className="rounded-lg border border-border p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-medium text-text-primary">{plan.name}</p>
                    <p className="text-xs text-text-muted">
                      {plan.code} · {plan.maxUsers ?? 'Unlimited'} seats · BYOK (Customer API Keys)
                    </p>
                  </div>
                  <Badge variant={plan.isActive ? 'success' : 'danger'}>{plan.isActive ? 'Active' : 'Inactive'}</Badge>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {(() => {
                    const preferredOrder = [
                      'hr.modules',
                      'ai.agents',
                      'ai.byok',
                      'ai.requests_monthly',
                      'ai.tokens_monthly',
                      'security.audit_export',
                      'analytics.executive',
                    ];
                    const planCodes = (plan.features || []).map((f) => f.featureCode);
                    const ordered = [
                      ...preferredOrder.filter((c) => planCodes.includes(c)),
                      ...planCodes.filter((c) => !preferredOrder.includes(c)),
                    ];
                    const list = ordered.length > 0 ? ordered : ['hr.modules', 'ai.agents', 'ai.byok'];
                    return list.map((featureCode) => {
                      const feature = (plan.features || []).find((item) => item.featureCode === featureCode);
                      return (
                        <button
                          key={featureCode}
                          type="button"
                          disabled={saving}
                          onClick={() => toggleFeature(plan, featureCode)}
                          className={`rounded-lg border px-3 py-1.5 text-xs ${
                            feature?.isEnabled ? 'border-success/40 bg-success/10 text-success' : 'border-border text-text-secondary'
                          }`}
                        >
                          {featureCode}: {feature?.isEnabled ? 'On' : 'Off'}
                        </button>
                      );
                    });
                  })()}
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>

      {/* Transactional Email Sender, Resend Free Quotas & Contact Inquiries (Phase 2) */}
      <Card data-testid="platform-email-panel" className="mt-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2 min-w-0">
            <Mail size={18} className="text-orange mt-0.5 shrink-0" />
            <div className="min-w-0">
              <h2 className="font-semibold text-text-primary">Transactional Email Sender &amp; Resend Free Quotas</h2>
              <p className="text-xs text-text-muted">
                Configure TaskTune sender identity, monitor daily/monthly limits (100/day, 3,000/month), and review public inquiries.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={emailStatus?.providerMode === 'resend' ? 'info' : 'default'}>
              Mode: {emailStatus?.providerMode || 'disabled'}
            </Badge>
            <Badge variant={emailStatus?.apiKeyConfigured ? 'success' : 'warning'}>
              {emailStatus?.apiKeyConfigured ? 'RESEND_API_KEY: Configured' : 'RESEND_API_KEY: Missing — Live Delivery Disabled'}
            </Badge>
            <Badge variant={emailStatus?.liveEmailEnabled ? 'success' : 'danger'}>
              {emailStatus?.liveEmailEnabled ? 'Live Email Enabled' : 'Live Email Disabled'}
            </Badge>
          </div>
        </div>

        <p className="text-xs text-text-secondary rounded-lg bg-bg border border-border px-3 py-2">
          Provider API keys are never stored in D1 or accepted in forms. Set <code className="font-mono">RESEND_API_KEY</code> only via <code className="font-mono">wrangler secret put RESEND_API_KEY</code>.
        </p>

        {emailStatus?.quotas && (() => {
          const threshold = Number(emailStatus?.settings?.alertThresholdPct || 80);
          const daily = emailStatus.quotas.daily || { sent: 0, limit: 100, percentage: 0, alertSentAt: null };
          const monthly = emailStatus.quotas.monthly || { sent: 0, limit: 3000, percentage: 0, alertSentAt: null };
          const alertTriggered =
            daily.percentage >= threshold ||
            monthly.percentage >= threshold ||
            Boolean(daily.alertSentAt) ||
            Boolean(monthly.alertSentAt);
          const outboxEntries = Object.entries(emailStatus.outboxCounts || {});
          return (
            <div className="space-y-3">
              {alertTriggered && (
                <div
                  role="alert"
                  data-testid="platform-email-quota-alert"
                  className="flex items-center gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning font-medium"
                >
                  <AlertTriangle size={15} className="shrink-0" />
                  <span>
                    {threshold}% Operator Alert: Email usage reached threshold ({daily.percentage}% daily / {monthly.percentage}% monthly).
                  </span>
                </div>
              )}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {[
                  { label: 'Daily Quota', data: daily },
                  { label: 'Monthly Quota', data: monthly },
                ].map(({ label, data }) => (
                  <div key={label} className="rounded-lg bg-bg border border-border p-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-text-secondary font-medium">{label}</span>
                      <span className="font-mono text-text-primary">
                        {data.sent} / {data.limit} ({data.percentage}%)
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-surface overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          data.percentage >= threshold ? 'bg-warning' : 'bg-orange'
                        }`}
                        style={{ width: `${Math.min(100, Math.max(0, Number(data.percentage || 0)))}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
              {outboxEntries.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-text-muted">Outbox:</span>
                  {outboxEntries.map(([st, cnt]) => (
                    <Badge key={st}>{st}: {cnt}</Badge>
                  ))}
                </div>
              )}
            </div>
          );
        })()}

        <form onSubmit={handleSaveEmailSettings} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-border">
          <label className="text-xs text-text-muted">
            Sender Email
            <input
              type="email"
              value={emailForm.senderEmail}
              onChange={(e) => setEmailForm((p) => ({ ...p, senderEmail: e.target.value }))}
              placeholder="no-reply@tasktune.example"
              className="mt-1 w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-primary outline-none focus:border-orange"
            />
          </label>
          <label className="text-xs text-text-muted">
            Sender Display Name
            <input
              type="text"
              value={emailForm.senderName}
              onChange={(e) => setEmailForm((p) => ({ ...p, senderName: e.target.value }))}
              className="mt-1 w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-primary outline-none focus:border-orange"
            />
          </label>
          <label className="text-xs text-text-muted">
            Sender Domain
            <input
              type="text"
              value={emailForm.senderDomain}
              onChange={(e) => setEmailForm((p) => ({ ...p, senderDomain: e.target.value }))}
              placeholder="tasktune.example"
              className="mt-1 w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-primary outline-none focus:border-orange"
            />
          </label>
          <label className="text-xs text-text-muted">
            Support / Alert Email
            <input
              type="email"
              value={emailForm.supportEmail}
              onChange={(e) => setEmailForm((p) => ({ ...p, supportEmail: e.target.value }))}
              placeholder="support@tasktune.example"
              className="mt-1 w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-primary outline-none focus:border-orange"
            />
          </label>
          <label className="text-xs text-text-muted">
            Daily Limit
            <input
              type="number"
              min={1}
              max={100000}
              value={emailForm.dailyLimit}
              onChange={(e) => setEmailForm((p) => ({ ...p, dailyLimit: e.target.value }))}
              className="mt-1 w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-primary outline-none focus:border-orange"
            />
          </label>
          <label className="text-xs text-text-muted">
            Monthly Limit
            <input
              type="number"
              min={1}
              max={3000000}
              value={emailForm.monthlyLimit}
              onChange={(e) => setEmailForm((p) => ({ ...p, monthlyLimit: e.target.value }))}
              className="mt-1 w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-primary outline-none focus:border-orange"
            />
          </label>
          <label className="text-xs text-text-muted">
            Alert Threshold (%)
            <input
              type="number"
              min={50}
              max={99}
              value={emailForm.alertThresholdPct}
              onChange={(e) => setEmailForm((p) => ({ ...p, alertThresholdPct: e.target.value }))}
              className="mt-1 w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-primary outline-none focus:border-orange"
            />
          </label>
          <label className="text-xs text-text-muted">
            Audit Reason (10+ chars)
            <input
              type="text"
              value={emailForm.reason}
              onChange={(e) => setEmailForm((p) => ({ ...p, reason: e.target.value }))}
              placeholder="Configure verified sender identity"
              className="mt-1 w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-primary outline-none focus:border-orange"
            />
          </label>
          <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap items-center gap-2">
            <Button type="submit" data-testid="platform-email-save-btn" disabled={saving}>
              Save Sender Settings
            </Button>
          </div>
        </form>

        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] pt-3 border-t border-border">
          <input
            value={emailDrainReason}
            onChange={(e) => setEmailDrainReason(e.target.value)}
            placeholder="Manual outbox drain reason (10+ characters)"
            maxLength={500}
            className="w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-primary outline-none focus:border-orange"
          />
          <Button
            variant="secondary"
            data-testid="platform-email-drain-btn"
            disabled={saving || emailDrainReason.trim().length < 10}
            onClick={handleDrainEmailOutbox}
          >
            Drain Outbox Now
          </Button>
        </div>

        <div data-testid="platform-contact-inquiries" className="pt-3 border-t border-border space-y-2">
          <h3 className="text-sm font-semibold text-text-primary">Recent Contact Inquiries ({contactInquiries.length})</h3>
          {contactInquiries.length === 0 ? (
            <p className="text-xs text-text-muted">No contact inquiries submitted yet.</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {contactInquiries.map((inq) => (
                <div key={inq.id} className="rounded-lg bg-bg border border-border/60 p-3 text-xs space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-text-primary">
                      {inq.subject || 'General inquiry'} — {inq.name || 'Visitor'} ({inq.email})
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Badge>{inq.locale}</Badge>
                      <Badge variant={inq.status === 'Sent' ? 'success' : 'warning'}>{inq.status}</Badge>
                    </div>
                  </div>
                  {inq.companyName && <p className="text-text-muted">Company: {inq.companyName}</p>}
                  <p className="text-text-secondary break-words">{inq.message}</p>
                  <p className="text-[11px] text-text-muted">
                    {inq.createdAt ? new Date(inq.createdAt).toLocaleString() : '—'}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </Card>

      {/* Cloudflare Free-Plan Shared Budget Monitor (70% Operator Alert) */}
      <Card className="mt-6 space-y-4" data-testid="platform-free-budget">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity size={18} className="text-orange" />
            <div>
              <h2 className="font-semibold text-text-primary">Cloudflare Free-Plan Shared Budget Monitor</h2>
              <p className="text-xs text-text-muted">Tracks shared daily requests (100,000/day), D1 reads/writes, and email allowance across all tenants.</p>
            </div>
          </div>
          <Badge variant={budget?.alert70Triggered ? 'warning' : 'success'}>
            {budget?.alert70Triggered ? '70% Alert Active' : 'Within Free Budget'}
          </Badge>
        </div>

        {budget?.alert70Triggered && (
          <div
            role="alert"
            data-testid="platform-budget-alert-70"
            className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning font-medium"
          >
            <AlertTriangle size={15} className="shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              {(budget.alerts || []).map((al) => (
                <p key={al.metric}>{al.message}</p>
              ))}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {[
            {
              label: 'Worker Requests (Daily)',
              used: budget?.requests?.usedToday ?? 0,
              limit: budget?.requests?.limitDaily ?? 100000,
              pct: budget?.requests?.pct ?? 0,
            },
            {
              label: 'D1 Reads (Daily)',
              used: budget?.d1?.readsToday ?? 0,
              limit: budget?.d1?.readsLimitDaily ?? 5000000,
              pct: budget?.d1?.readsPct ?? 0,
            },
            {
              label: 'D1 Writes (Daily)',
              used: budget?.d1?.writesToday ?? 0,
              limit: budget?.d1?.writesLimitDaily ?? 100000,
              pct: budget?.d1?.writesPct ?? 0,
            },
          ].map((m) => (
            <div key={m.label} className="rounded-lg bg-bg border border-border p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-text-secondary font-medium">{m.label}</span>
                <span className="font-mono text-text-primary">
                  {Number(m.used).toLocaleString()} / {Number(m.limit).toLocaleString()} ({m.pct}%)
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-surface overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${Number(m.pct) >= 70 ? 'bg-warning' : 'bg-orange'}`}
                  style={{ width: `${Math.min(100, Math.max(0, Number(m.pct || 0)))}%` }}
                />
              </div>
            </div>
          ))}
        </div>

        {(budget?.topConsumers || []).length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
            <span>Top tenants today:</span>
            {budget.topConsumers.slice(0, 5).map((tc) => (
              <Badge key={tc.companyId}>Tenant #{tc.companyId}: {tc.requests.toLocaleString()}</Badge>
            ))}
          </div>
        )}
      </Card>

      {/* Editable Subscription Plans Manager */}
      <Card className="mt-6 space-y-4" data-testid="platform-plans-editor">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CreditCard size={18} className="text-orange" />
            <div>
              <h2 className="font-semibold text-text-primary">Editable Subscription Plans</h2>
              <p className="text-xs text-text-muted">Plans are stored as D1 data. Prices remain $0 placeholders until finalized by the owner.</p>
            </div>
          </div>
          <Button variant="secondary" onClick={() => handleOpenPlanEdit(null)} data-testid="platform-create-plan-btn">
            <span className="flex items-center gap-1.5"><Plus size={14} /> New Plan</span>
          </Button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-border text-left text-text-muted uppercase">
                <th className="py-2 px-2">Code</th>
                <th className="py-2 px-2">Name</th>
                <th className="py-2 px-2">Seats</th>
                <th className="py-2 px-2">Trial</th>
                <th className="py-2 px-2">Monthly</th>
                <th className="py-2 px-2">Paddle Price ID</th>
                <th className="py-2 px-2">Status</th>
                <th className="py-2 px-2">Action</th>
              </tr>
            </thead>
            <tbody>
              {plans.map((p) => (
                <tr key={p.planId ?? p.code} className="border-b border-border/40 text-text-secondary">
                  <td className="py-2 px-2 font-mono text-text-primary">{p.code}</td>
                  <td className="py-2 px-2 text-text-primary">{p.name}</td>
                  <td className="py-2 px-2">{p.maxUsers}</td>
                  <td className="py-2 px-2">{p.trialDays ? `${p.trialDays}d` : '—'}</td>
                  <td className="py-2 px-2 font-mono">
                    {((Number(p.monthlyPriceCents ?? p.monthlyPriceCentsPlaceholder ?? 0)) / 100).toFixed(2)} {p.currency || 'USD'}
                  </td>
                  <td className="py-2 px-2 font-mono">{p.paddleMonthlyPriceId || 'Unset'}</td>
                  <td className="py-2 px-2">
                    <Badge variant={p.isActive !== false ? 'success' : 'default'}>{p.isActive !== false ? 'Active' : 'Inactive'}</Badge>
                  </td>
                  <td className="py-2 px-2">
                    <button
                      type="button"
                      data-testid={`edit-plan-${p.code}`}
                      onClick={() => handleOpenPlanEdit(p)}
                      className="inline-flex items-center gap-1 text-orange hover:underline"
                    >
                      <Edit3 size={13} /> Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Paddle Billing & Lifecycle Reconciliation */}
      <Card className="mt-6 space-y-4" data-testid="platform-billing-reconcile">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck size={18} className="text-orange" />
            <div>
              <h2 className="font-semibold text-text-primary">Paddle Billing & Lifecycle Reconciliation</h2>
              <p className="text-xs text-text-muted">
                Merchant of Record: Paddle (Egypt individual-seller requirement; Stripe excluded). Daily sweep handles 7/3/1d warnings, 7d grace stop, 90d deletion warnings, and drift checks.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={reconciliations?.providerMode === 'disabled' ? 'default' : 'info'}>
              Provider: {reconciliations?.providerMode || 'disabled'}
            </Badge>
            <Badge variant={reconciliations?.paddleConfigured ? 'success' : 'warning'}>
              {reconciliations?.paddleConfigured ? 'Paddle API Configured' : 'Paddle Key Missing — Sandbox Pending'}
            </Badge>
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto]">
          <input
            value={reconcileReason}
            onChange={(e) => setReconcileReason(e.target.value)}
            placeholder="Manual reconciliation reason (10+ characters)"
            maxLength={500}
            className="w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-primary outline-none focus:border-orange"
          />
          <Button
            variant="secondary"
            data-testid="platform-reconcile-btn"
            disabled={saving || reconcileReason.trim().length < 10}
            onClick={handleRunReconcile}
          >
            Run Lifecycle & Reconciliation Sweep
          </Button>
        </div>

        {(reconciliations?.attentionTenants || []).length > 0 && (
          <div className="space-y-1.5">
            <h3 className="text-xs font-semibold text-text-secondary uppercase">Tenants Requiring Attention</h3>
            <div className="space-y-1.5 max-h-40 overflow-y-auto">
              {reconciliations.attentionTenants.map((t) => (
                <div key={t.companyId} className="rounded-lg bg-bg border border-border/60 px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
                  <span className="text-text-primary font-medium">{t.name} (#{t.companyId})</span>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="warning">{t.lifecycleState}</Badge>
                    {t.daysUntilDeletion90d !== null && (
                      <span className="text-text-muted">{t.daysUntilDeletion90d}d until 90d policy</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {(reconciliations?.runs || []).length > 0 && (
          <div className="space-y-1.5">
            <h3 className="text-xs font-semibold text-text-secondary uppercase">Recent Reconciliation Runs</h3>
            <div className="space-y-1 max-h-36 overflow-y-auto">
              {reconciliations.runs.slice(0, 5).map((r) => (
                <div key={r.runId} className="rounded-lg bg-bg px-3 py-1.5 text-xs flex flex-wrap items-center justify-between gap-2 text-text-secondary">
                  <span className="font-mono text-text-primary">Run #{r.runId} ({r.provider})</span>
                  <span>Checked {r.tenantsChecked} · Warnings {r.warningsSent} · Transitions {r.transitionsApplied} · Drift {r.discrepanciesFound}</span>
                  <span className="text-text-muted">{new Date(r.runAt).toLocaleString()}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* Cross-Tenant Platform Audit Logs */}
      <Card className="mt-6">
        <div className="mb-4 flex items-center gap-2">
          <FileText size={18} className="text-orange" />
          <h2 className="font-semibold text-text-primary">Platform Governance Audit Logs</h2>
        </div>
        {platformLogs.length === 0 ? (
          <p className="text-sm text-text-muted">No platform audit entries recorded yet.</p>
        ) : (
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {platformLogs.map((log) => (
              <div key={log.auditId} className="rounded-lg bg-bg px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-white">{log.action}</span>
                  <span className="text-text-muted"> · Actor #{log.actorUserId} · Tenant #{log.targetCompanyId ?? 'Platform'}</span>
                  {log.reason && <p className="text-text-secondary mt-0.5">{log.reason}</p>}
                </div>
                <span className="text-text-muted">{new Date(log.createdAt).toLocaleString()}</span>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Provision Tenant Modal */}
      <Modal
        isOpen={showCreateTenant}
        onClose={() => setShowCreateTenant(false)}
        title="Provision New Tenant Workspace"
      >
        <div className="space-y-4">
          <div>
            <label className="block text-xs text-text-secondary mb-1">Company Name *</label>
            <input
              value={newTenant.companyName}
              onChange={(e) => setNewTenant((p) => ({ ...p, companyName: e.target.value }))}
              className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-white"
              placeholder="Nova Systems LLC"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-text-secondary mb-1">Owner First Name *</label>
              <input
                value={newTenant.ownerFirstName}
                onChange={(e) => setNewTenant((p) => ({ ...p, ownerFirstName: e.target.value }))}
                className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-text-secondary mb-1">Owner Last Name *</label>
              <input
                value={newTenant.ownerLastName}
                onChange={(e) => setNewTenant((p) => ({ ...p, ownerLastName: e.target.value }))}
                className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-white"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs text-text-secondary mb-1">Owner Work Email *</label>
            <input
              type="email"
              value={newTenant.ownerEmail}
              onChange={(e) => setNewTenant((p) => ({ ...p, ownerEmail: e.target.value }))}
              className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-text-secondary mb-1">Owner Initial Password (12+ chars) *</label>
            <input
              type="password"
              minLength={12}
              value={newTenant.ownerPassword}
              onChange={(e) => setNewTenant((p) => ({ ...p, ownerPassword: e.target.value }))}
              className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-white"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-text-secondary mb-1">Plan</label>
              <select
                value={newTenant.planCode}
                onChange={(e) => setNewTenant((p) => ({ ...p, planCode: e.target.value }))}
                className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-white"
              >
                {plans.filter((p) => p.isActive && p.code !== 'legacy').map((p) => (
                  <option key={p.code} value={p.code}>{p.name} ({p.code})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-text-secondary mb-1">Subscription Status</label>
              <select
                value={newTenant.subscriptionStatus}
                onChange={(e) => setNewTenant((p) => ({ ...p, subscriptionStatus: e.target.value }))}
                className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-white"
              >
                <option value="Active">Active</option>
                <option value="Trial">Trial</option>
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setShowCreateTenant(false)} disabled={saving}>Cancel</Button>
            <Button onClick={handleCreateTenant} disabled={saving}>{saving ? 'Provisioning...' : 'Provision Tenant'}</Button>
          </div>
        </div>
      </Modal>

      {/* Create / Edit Subscription Plan Modal */}
      <Modal
        isOpen={showPlanModal}
        onClose={() => setShowPlanModal(false)}
        title={editingPlan ? `Edit Plan: ${editingPlan.code}` : 'Create Subscription Plan'}
      >
        <form onSubmit={handleSavePlan} data-testid="platform-plan-modal" className="space-y-3">
          {!editingPlan && (
            <div>
              <label className="block text-xs text-text-secondary mb-1">Plan Code *</label>
              <input
                required
                value={planForm.code}
                onChange={(e) => setPlanForm((p) => ({ ...p, code: e.target.value }))}
                placeholder="growth"
                className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-text-primary"
              />
            </div>
          )}
          <div>
            <label className="block text-xs text-text-secondary mb-1">Plan Name *</label>
            <input
              required
              data-testid="plan-form-name"
              value={planForm.name}
              onChange={(e) => setPlanForm((p) => ({ ...p, name: e.target.value }))}
              className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-text-primary"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-text-secondary mb-1">Monthly Price (cents)</label>
              <input
                type="number"
                min={0}
                data-testid="plan-form-monthly-cents"
                value={planForm.monthlyPriceCents}
                onChange={(e) => setPlanForm((p) => ({ ...p, monthlyPriceCents: e.target.value }))}
                className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-text-primary"
              />
            </div>
            <div>
              <label className="block text-xs text-text-secondary mb-1">Annual Price (cents)</label>
              <input
                type="number"
                min={0}
                value={planForm.annualPriceCents}
                onChange={(e) => setPlanForm((p) => ({ ...p, annualPriceCents: e.target.value }))}
                className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-text-primary"
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-text-secondary mb-1">Max Seats</label>
              <input
                type="number"
                min={1}
                data-testid="plan-form-max-users"
                value={planForm.maxUsers}
                onChange={(e) => setPlanForm((p) => ({ ...p, maxUsers: e.target.value }))}
                className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-text-primary"
              />
            </div>
            <div>
              <label className="block text-xs text-text-secondary mb-1">Trial Days</label>
              <input
                type="number"
                min={0}
                value={planForm.trialDays}
                onChange={(e) => setPlanForm((p) => ({ ...p, trialDays: e.target.value }))}
                className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-text-primary"
              />
            </div>
            <div>
              <label className="block text-xs text-text-secondary mb-1">Currency</label>
              <input
                maxLength={3}
                value={planForm.currency}
                onChange={(e) => setPlanForm((p) => ({ ...p, currency: e.target.value }))}
                className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-text-primary uppercase"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-text-secondary mb-1">Paddle Monthly Price ID</label>
              <input
                value={planForm.paddleMonthlyPriceId}
                onChange={(e) => setPlanForm((p) => ({ ...p, paddleMonthlyPriceId: e.target.value }))}
                placeholder="pri_..."
                className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-text-primary font-mono"
              />
            </div>
            <div>
              <label className="block text-xs text-text-secondary mb-1">Paddle Annual Price ID</label>
              <input
                value={planForm.paddleAnnualPriceId}
                onChange={(e) => setPlanForm((p) => ({ ...p, paddleAnnualPriceId: e.target.value }))}
                placeholder="pri_..."
                className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-text-primary font-mono"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs text-text-secondary mb-1">Audit Reason (10+ chars) *</label>
            <input
              required
              data-testid="plan-form-reason"
              value={planForm.reason}
              onChange={(e) => setPlanForm((p) => ({ ...p, reason: e.target.value }))}
              placeholder="Explain pricing or seat update"
              className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-text-primary"
            />
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-text-secondary">
            <input
              type="checkbox"
              checked={Boolean(planForm.isActive)}
              onChange={(e) => setPlanForm((p) => ({ ...p, isActive: e.target.checked }))}
            />
            Active for new onboarding
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setShowPlanModal(false)}>Cancel</Button>
            <Button type="submit" data-testid="plan-form-save-btn" disabled={saving}>
              {editingPlan ? 'Save Plan Changes' : 'Create Plan'}
            </Button>
          </div>
        </form>
      </Modal>
    </AppLayout>
  );
}
