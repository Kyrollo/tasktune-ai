import { useCallback, useEffect, useMemo, useState } from 'react';
import AppLayout from '../../layouts/AppLayout';
import { Badge, Button, Card, Modal } from '../../components/ui';
import { platformService } from '../../services/platformService';
import { formatBytes } from '../../constants/enums';
import { Search, RefreshCw, Building2, CreditCard, ShieldCheck, ShieldAlert, Plus, FileText } from 'lucide-react';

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
      const [tenantResult, planResult, logsResult] = await Promise.all([
        platformService.getTenants({ page: 1, pageSize: 100 }),
        platformService.getPlans(),
        platformService.getPlatformAuditLogs({ page: 1, pageSize: 25 }).catch(() => ({ data: { items: [] } })),
      ]);
      const rows = tenantResult.data?.items ?? [];
      setTenants(rows);
      setPlans(planResult.data?.items ?? []);
      setPlatformLogs(logsResult.data?.items ?? []);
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
      String(tenant.companyName || '').toLowerCase().includes(term) ||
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
                  <span className="truncate text-sm font-medium text-text-primary">{tenant.companyName}</span>
                  <div className="flex items-center gap-1">
                    {tenant.aiSuspended && <Badge variant="warning">AI Off</Badge>}
                    <Badge variant={tenant.status === 'Active' ? 'success' : 'danger'}>{tenant.status}</Badge>
                  </div>
                </div>
                <div className="mt-1 flex justify-between text-xs text-text-muted">
                  <span>Tenant #{tenant.companyId} · {tenant.planCode || 'unassigned'}</span>
                  <span>{tenant.activeUserCount ?? 0} active</span>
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
                    {(tenantDetails.lifecycle || []).map((event) => (
                      <div key={event.eventId} className="rounded-lg bg-bg px-3 py-2 text-xs">
                        <div className="flex justify-between gap-2">
                          <span className="font-medium text-text-primary">{event.action}</span>
                          <span className="text-text-muted">{new Date(event.createdAt).toLocaleString()}</span>
                        </div>
                        <p className="mt-1 text-text-secondary">{event.reason}</p>
                      </div>
                    ))}
                    {(tenantDetails.lifecycle || []).length === 0 && <p className="text-xs text-text-muted">No lifecycle events recorded.</p>}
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
                  {[
                    'ai.chat',
                    'ai.task_guidance',
                    'ai.progress_analysis',
                    'ai.reports',
                    'ai.email_recommendations',
                    'analytics.executive',
                    'security.audit_export',
                  ].map((featureCode) => {
                    const feature = (plan.features || []).find((item) => item.featureCode === featureCode);
                    return (
                      <button
                        key={featureCode}
                        disabled={saving}
                        onClick={() => toggleFeature(plan, featureCode)}
                        className={`rounded-lg border px-3 py-1.5 text-xs ${
                          feature?.isEnabled ? 'border-success/40 bg-success/10 text-success' : 'border-border text-text-secondary'
                        }`}
                      >
                        {featureCode}: {feature?.isEnabled ? 'On' : 'Off'}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>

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
    </AppLayout>
  );
}
