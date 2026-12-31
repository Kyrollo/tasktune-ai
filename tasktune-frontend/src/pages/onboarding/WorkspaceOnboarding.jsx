import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Zap, Building2, UserCheck, Sparkles, Check, ArrowRight, ArrowLeft, Loader2, KeyRound } from 'lucide-react';
import { onboardingService } from '../../services/onboardingService';
import TurnstileWidget from '../../components/TurnstileWidget';
import { useAuth } from '../../contexts/AuthContext';
import { formatBytes, formatCurrencyCents } from '../../constants/enums';

const FEATURE_LABELS = {
  'ai.chat': 'AI Chat Assistant',
  'ai.task_guidance': 'AI Task Guidance',
  'ai.progress_analysis': 'AI Progress & Risk Analysis',
  'ai.reports': 'AI Report Generation',
  'ai.email_recommendations': 'AI Email Recommendations',
  'analytics.executive': 'Executive Analytics',
  'security.audit_export': 'Audit & ZIP Compliance Exports',
};

const FALLBACK_PLANS = [
  {
    planId: 101,
    code: 'minimal',
    name: 'Minimal (Placeholder Profile)',
    description: 'Configurable minimal engineering profile (not final commercial pricing).',
    monthlyPriceCents: 0,
    annualPriceCents: 0,
    currency: 'USD',
    isPlaceholderPricing: true,
    maxUsers: 5,
    maxStorageBytes: 100 * 1024 * 1024,
    byokRequired: true,
    features: [
      { featureCode: 'ai.chat', isEnabled: true },
      { featureCode: 'ai.task_guidance', isEnabled: true },
    ],
  },
  {
    planId: 102,
    code: 'default',
    name: 'Default (Placeholder Profile)',
    description: 'Configurable default workspace profile with BYOK AI assistance.',
    monthlyPriceCents: 0,
    annualPriceCents: 0,
    currency: 'USD',
    isPlaceholderPricing: true,
    maxUsers: 25,
    maxStorageBytes: 5 * 1024 * 1024 * 1024,
    byokRequired: true,
    recommended: true,
    features: [
      { featureCode: 'ai.chat', isEnabled: true },
      { featureCode: 'ai.task_guidance', isEnabled: true },
      { featureCode: 'ai.progress_analysis', isEnabled: true },
      { featureCode: 'ai.reports', isEnabled: true },
    ],
  },
  {
    planId: 103,
    code: 'max',
    name: 'Max (Placeholder Profile)',
    description: 'Configurable high-capacity profile for scale & isolation testing.',
    monthlyPriceCents: 0,
    annualPriceCents: 0,
    currency: 'USD',
    isPlaceholderPricing: true,
    maxUsers: 250,
    maxStorageBytes: 100 * 1024 * 1024 * 1024,
    byokRequired: true,
    features: Object.keys(FEATURE_LABELS).map((featureCode) => ({ featureCode, isEnabled: true })),
  },
];

export default function WorkspaceOnboarding() {
  const navigate = useNavigate();
  const { establishSession } = useAuth();
  const [step, setStep] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [plans, setPlans] = useState(FALLBACK_PLANS);
  const [billingInterval, setBillingInterval] = useState('monthly');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [form, setForm] = useState({
    companyName: '',
    initialDepartment: 'Engineering & Product',
    firstName: '',
    lastName: '',
    email: '',
    password: '',
    confirmPassword: '',
    planCode: 'default',
  });

  useEffect(() => {
    let active = true;
    onboardingService
      .getPlans()
      .then((res) => {
        const items = res?.data?.items;
        if (active && Array.isArray(items) && items.length > 0) {
          setPlans(
            items.map((p) => ({
              ...p,
              recommended: p.code === 'default' || p.code === 'growth',
            })),
          );
          const preferred = items.find((p) => p.code === 'default') || items.find((p) => p.code === 'growth') || items[0];
          if (preferred?.code) {
            setForm((prev) => ({ ...prev, planCode: preferred.code }));
          }
        }
      })
      .catch(() => {
        // Retain fallback plan catalog if offline or unauthenticated preload fails.
      });
    return () => {
      active = false;
    };
  }, []);

  const updateField = (key, value) => {
    setError('');
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const validateStep = (targetStep) => {
    if (targetStep === 0) {
      if (!form.companyName.trim()) {
        setError('Company name is required.');
        return false;
      }
      if (form.companyName.trim().length > 150) {
        setError('Company name must be 150 characters or fewer.');
        return false;
      }
    }
    if (targetStep === 1) {
      if (!form.firstName.trim() || !form.lastName.trim() || !form.email.trim()) {
        setError('First name, last name, and work email are required.');
        return false;
      }
      if (form.password.length < 12) {
        setError('Password must be at least 12 characters.');
        return false;
      }
      if (form.password !== form.confirmPassword) {
        setError('Password and confirmation do not match.');
        return false;
      }
    }
    return true;
  };

  const handleNext = () => {
    if (validateStep(step)) {
      setStep((s) => Math.min(2, s + 1));
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!validateStep(0) || !validateStep(1)) return;
    setSubmitting(true);
    setError('');
    try {
      const { data } = await onboardingService.createWorkspace({
        companyName: form.companyName.trim(),
        initialDepartment: form.initialDepartment.trim() || 'Product & Operations',
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        email: form.email.trim().toLowerCase(),
        password: form.password,
        confirmPassword: form.confirmPassword,
        planCode: form.planCode,
        billingInterval,
        ...(turnstileToken ? { turnstileToken } : {}),
      });

      if (data?.session?.accessToken) {
        await establishSession(data.session, true);
        navigate('/executive', { replace: true });
      } else if (data?.accessToken) {
        await establishSession(
          {
            accessToken: data.accessToken,
            user: data.user || {
              userId: data.ownerUserId ?? data.userId,
              companyId: data.companyId,
              role: data.role || 'Admin',
              email: form.email.trim().toLowerCase(),
              fullName: `${form.firstName.trim()} ${form.lastName.trim()}`.trim(),
            },
          },
          true,
        );
        navigate('/admin/users', { replace: true });
      } else {
        navigate('/login', { replace: true });
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Unable to provision workspace. Check your inputs and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main id="main-content" className="min-h-screen bg-bg flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-3xl">
        <div className="text-center mb-8">
          <Link to="/" className="inline-flex items-center gap-3 mb-4">
            <div className="w-11 h-11 bg-orange rounded-xl flex items-center justify-center">
              <Zap size={22} className="text-white" />
            </div>
            <span className="text-xl font-bold text-white">TaskTune AI</span>
          </Link>
          <h1 className="text-3xl font-bold text-white">Create Your Company Workspace</h1>
          <p className="text-sm text-text-secondary mt-1">
            Launch an isolated multi-tenant workspace on a configurable placeholder profile.
          </p>
        </div>

        <div className="flex items-center justify-center gap-3 mb-6">
          {[
            { idx: 0, label: 'Workspace', icon: Building2 },
            { idx: 1, label: 'Founder Account', icon: UserCheck },
            { idx: 2, label: 'Plan & Launch', icon: Sparkles },
          ].map((item) => {
            const Icon = item.icon;
            const active = step === item.idx;
            const done = step > item.idx;
            return (
              <div
                key={item.label}
                className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium border ${
                  active
                    ? 'border-orange bg-orange/10 text-orange'
                    : done
                      ? 'border-success/40 bg-success/10 text-success'
                      : 'border-border bg-surface text-text-muted'
                }`}
              >
                {done ? <Check size={14} /> : <Icon size={14} />}
                <span>{item.label}</span>
              </div>
            );
          })}
        </div>

        <form onSubmit={handleSubmit} className="bg-surface border border-border rounded-xl p-6 space-y-6">
          {error && (
            <div role="alert" className="p-3 bg-danger/10 border border-danger/30 rounded-lg text-sm text-danger">
              {error}
            </div>
          )}

          {step === 0 && (
            <div className="space-y-4">
              <div>
                <label htmlFor="companyName" className="block text-sm text-text-secondary mb-1.5">
                  Company Name
                </label>
                <input
                  id="companyName"
                  type="text"
                  required
                  value={form.companyName}
                  onChange={(e) => updateField('companyName', e.target.value)}
                  placeholder="Acme Robotics Inc."
                  className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-white placeholder:text-text-muted focus:outline-none focus:border-orange"
                />
              </div>
              <div>
                <label htmlFor="initialDepartment" className="block text-sm text-text-secondary mb-1.5">
                  First Operational Department
                </label>
                <input
                  id="initialDepartment"
                  type="text"
                  value={form.initialDepartment}
                  onChange={(e) => updateField('initialDepartment', e.target.value)}
                  placeholder="Engineering & Product"
                  className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-white placeholder:text-text-muted focus:outline-none focus:border-orange"
                />
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label htmlFor="firstName" className="block text-sm text-text-secondary mb-1.5">First Name</label>
                <input
                  id="firstName"
                  type="text"
                  required
                  value={form.firstName}
                  onChange={(e) => updateField('firstName', e.target.value)}
                  placeholder="Layla"
                  className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-white focus:outline-none focus:border-orange"
                />
              </div>
              <div>
                <label htmlFor="lastName" className="block text-sm text-text-secondary mb-1.5">Last Name</label>
                <input
                  id="lastName"
                  type="text"
                  required
                  value={form.lastName}
                  onChange={(e) => updateField('lastName', e.target.value)}
                  placeholder="Hassan"
                  className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-white focus:outline-none focus:border-orange"
                />
              </div>
              <div className="md:col-span-2">
                <label htmlFor="workEmail" className="block text-sm text-text-secondary mb-1.5">Work Email</label>
                <input
                  id="workEmail"
                  type="email"
                  required
                  value={form.email}
                  onChange={(e) => updateField('email', e.target.value)}
                  placeholder="founder@company.io"
                  className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-white focus:outline-none focus:border-orange"
                />
              </div>
              <div>
                <label htmlFor="password" className="block text-sm text-text-secondary mb-1.5">
                  Password (12+ characters)
                </label>
                <input
                  id="password"
                  type="password"
                  required
                  minLength={12}
                  value={form.password}
                  onChange={(e) => updateField('password', e.target.value)}
                  className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-white focus:outline-none focus:border-orange"
                />
              </div>
              <div>
                <label htmlFor="confirmPassword" className="block text-sm text-text-secondary mb-1.5">
                  Confirm Password
                </label>
                <input
                  id="confirmPassword"
                  type="password"
                  required
                  minLength={12}
                  value={form.confirmPassword}
                  onChange={(e) => updateField('confirmPassword', e.target.value)}
                  className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-white focus:outline-none focus:border-orange"
                />
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              {(() => {
                const chosen = plans.find((p) => p.code === form.planCode) || plans[0];
                const cents = billingInterval === 'annual' ? chosen?.annualPriceCents : chosen?.monthlyPriceCents;
                return (
                  <div className="rounded-xl border border-orange/40 bg-orange/5 p-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-xs uppercase tracking-wide text-orange font-semibold">Selected Plan</p>
                      <h3 className="text-lg font-bold text-white mt-0.5">
                        {chosen?.name} · {formatCurrencyCents(cents ?? 0, chosen?.currency || 'USD')}{' '}
                        <span className="text-xs font-normal text-text-secondary">/ {billingInterval === 'annual' ? 'year' : 'month'}</span>
                      </h3>
                      <p className="text-xs text-text-muted mt-1">
                        {chosen?.maxUsers == null ? 'Unlimited seats' : `Up to ${chosen.maxUsers} seats`} · {formatBytes(chosen?.maxStorageBytes)} storage · BYOK AI (Bring Your Own API Key)
                      </p>
                    </div>
                    <div className="text-xs text-text-secondary">
                      Placeholder profile (D5) active upon launch. Live checkout is disabled in zero-budget mode.
                    </div>
                  </div>
                );
              })()}
              <TurnstileWidget
                action="workspace_onboarding"
                onVerify={(tok) => setTurnstileToken(tok)}
              />
            </div>
          )}

          <div className="flex items-center justify-between pt-2 border-t border-border">
            {step > 0 ? (
              <button
                type="button"
                onClick={() => setStep((s) => s - 1)}
                className="px-4 py-2 rounded-lg border border-border text-sm text-text-secondary hover:text-white flex items-center gap-2"
              >
                <ArrowLeft size={15} /> Back
              </button>
            ) : (
              <Link to="/login" className="text-sm text-text-secondary hover:text-white">
                Already have an account? Sign in
              </Link>
            )}

            {step < 2 ? (
              <button
                key="onboarding-continue"
                type="button"
                onClick={handleNext}
                className="px-5 py-2.5 bg-orange hover:bg-orange-hover text-white text-sm font-medium rounded-lg flex items-center gap-2"
              >
                Continue <ArrowRight size={15} />
              </button>
            ) : (
              <button
                key="onboarding-launch"
                type="submit"
                disabled={submitting}
                className="px-6 py-2.5 bg-orange hover:bg-orange-hover text-white text-sm font-medium rounded-lg disabled:opacity-50 flex items-center gap-2"
              >
                {submitting ? <><Loader2 size={16} className="animate-spin" /> Creating Workspace...</> : 'Launch Workspace'}
              </button>
            )}
          </div>
        </form>

        {/* Available Plans Catalog (BYOK) */}
        <section aria-label="Available Plans" className="mt-8 bg-surface border border-border rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-white">Available Plans</h2>
              <p className="text-xs text-text-muted mt-0.5 flex items-center gap-1.5">
                <KeyRound size={13} className="text-orange" />
                Bring Your Own Key (BYOK): Connect any supported OpenAI-compatible or native AI provider — your provider bills the credential owner directly.
              </p>
            </div>
            <div className="inline-flex rounded-lg border border-border bg-bg p-1">
              {['monthly', 'annual'].map((interval) => (
                <button
                  key={interval}
                  type="button"
                  onClick={() => setBillingInterval(interval)}
                  className={`px-3 py-1 rounded-md text-xs font-medium capitalize transition-colors ${
                    billingInterval === interval ? 'bg-orange text-white' : 'text-text-secondary hover:text-white'
                  }`}
                >
                  {interval === 'annual' ? 'Annual (2 mo free)' : 'Monthly'}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {plans.map((plan) => {
              const selected = form.planCode === plan.code;
              const cents = billingInterval === 'annual' ? plan.annualPriceCents : plan.monthlyPriceCents;
              const enabledFeatures = (plan.features || []).filter((f) => f.isEnabled);
              return (
                <button
                  key={plan.code}
                  type="button"
                  onClick={() => updateField('planCode', plan.code)}
                  className={`p-4 rounded-xl border text-left transition-all flex flex-col justify-between ${
                    selected ? 'border-orange bg-orange/10' : 'border-border bg-bg hover:border-border-light'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-semibold text-white">{plan.name}</span>
                      {(plan.recommended || plan.code === 'growth') && (
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-orange/20 text-orange font-medium">
                          Popular
                        </span>
                      )}
                    </div>
                    <p className="text-lg font-bold text-orange mb-1">
                      {formatCurrencyCents(cents, plan.currency || 'USD')}
                      <span className="text-xs text-text-muted font-normal"> / {billingInterval === 'annual' ? 'year' : 'month'}</span>
                    </p>
                    <p className="text-xs text-text-secondary mb-2">{plan.description}</p>
                    <p className="text-xs text-text-muted mb-3">
                      {plan.maxUsers == null ? 'Unlimited seats' : `Up to ${plan.maxUsers} seats`} · {formatBytes(plan.maxStorageBytes)} storage · BYOK AI
                    </p>
                    <ul className="space-y-1 text-xs text-text-secondary">
                      {enabledFeatures.slice(0, 5).map((f) => (
                        <li key={f.featureCode} className="flex items-center gap-1.5">
                          <Check size={12} className="text-success shrink-0" />
                          <span>{FEATURE_LABELS[f.featureCode] || f.featureCode}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="mt-4 pt-2 border-t border-border/50 text-xs font-medium text-orange">
                    {selected ? 'Selected for workspace' : `Select ${plan.name}`}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      </div>
    </main>
  );
}
