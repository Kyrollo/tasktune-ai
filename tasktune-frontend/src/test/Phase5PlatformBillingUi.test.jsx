import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PlatformConsole from '../pages/admin/PlatformConsole';
import UsageAndBilling from '../pages/admin/UsageAndBilling';
import { platformService } from '../services/platformService';
import { billingService } from '../services/billingService';
import { aiRegistryService } from '../services/aiRegistryService';
import api from '../services/api';

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    refreshEntitlements: vi.fn(),
  }),
}));

vi.mock('../layouts/AppLayout', () => ({
  default: ({ title, children }) => (
    <div>
      <h1>{title}</h1>
      {children}
    </div>
  ),
}));

describe('Phase 5 Platform Console & Paddle Billing UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('PlatformConsole displays Free-plan 70% budget alert, editable plans modal, and Paddle reconciliation sweep', async () => {
    vi.spyOn(platformService, 'getTenants').mockResolvedValue({ data: { items: [{ companyId: 1, name: 'Alpha', status: 'Active', lifecycleState: 'active', planCode: 'starter', activeUsers: 5 }] } });
    vi.spyOn(platformService, 'getTenant').mockResolvedValue({ data: { company: { companyId: 1, name: 'Alpha', status: 'Active' }, lifecycle: { state: 'active', aiEnabled: true } } });
    vi.spyOn(platformService, 'getSubscription').mockResolvedValue({ data: { subscription: { planId: 202, status: 'Active' }, events: [] } });
    vi.spyOn(platformService, 'getTenantUsage').mockResolvedValue({ data: { activeUsers: 5, projects: 1, tasks: 2 } });
    vi.spyOn(platformService, 'getPlans').mockResolvedValue({
      data: {
        items: [
          { planId: 201, code: 'trial', name: 'Trial (14 Days)', maxUsers: 10, trialDays: 14, monthlyPriceCents: 0, annualPriceCents: 0, currency: 'USD', isActive: true, version: 1 },
          { planId: 202, code: 'starter', name: 'Starter', maxUsers: 10, trialDays: 0, monthlyPriceCents: 1500, annualPriceCents: 15000, currency: 'USD', isActive: true, version: 1, paddleMonthlyPriceId: 'pri_starter_mo' },
        ],
      },
    });
    vi.spyOn(platformService, 'getPlatformAuditLogs').mockResolvedValue({ data: { items: [] } });
    vi.spyOn(platformService, 'getEmailSettings').mockResolvedValue({ data: null });
    vi.spyOn(platformService, 'getContactInquiries').mockResolvedValue({ data: { items: [] } });
    vi.spyOn(platformService, 'getUsageBudget').mockResolvedValue({
      data: {
        alert70Triggered: true,
        alerts: [{ metric: 'worker_requests_daily', message: 'Daily Worker requests reached 72% of Cloudflare Free budget (72000/100000).' }],
        requests: { usedToday: 72000, limitDaily: 100000, pct: 72 },
        d1: { readsToday: 1000, readsLimitDaily: 5000000, readsPct: 0, writesToday: 50, writesLimitDaily: 100000, writesPct: 0.1 },
        topConsumers: [{ companyId: 1, requests: 72000 }],
      },
    });
    vi.spyOn(platformService, 'getBillingReconciliations').mockResolvedValue({
      data: {
        providerMode: 'disabled',
        paddleConfigured: false,
        runs: [],
        attentionTenants: [{ companyId: 3, name: 'Frozen Co', lifecycleState: 'suspended', daysUntilDeletion90d: 45 }],
      },
    });
    const updateSpy = vi.spyOn(platformService, 'updatePlan').mockResolvedValue({ data: { planId: 202, version: 2 } });

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <PlatformConsole />
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('platform-budget-alert-70')).toHaveTextContent(/72%/);
    expect(screen.getByTestId('platform-billing-reconcile')).toHaveTextContent(/Stripe excluded/i);
    expect(screen.getByText(/45d until 90d policy/i)).toBeInTheDocument();

    await user.click(screen.getByTestId('edit-plan-starter'));
    const priceInput = await screen.findByTestId('plan-form-monthly-cents');
    await user.clear(priceInput);
    await user.type(priceInput, '1900');
    await user.type(screen.getByTestId('plan-form-reason'), 'Adjust starter pricing for launch');
    await user.click(screen.getByTestId('plan-form-save-btn'));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(
        202,
        expect.objectContaining({ monthlyPriceCents: 1900, expectedVersion: 1, reason: 'Adjust starter pricing for launch' }),
      );
    });
  });

  it('UsageAndBilling shows Paddle past-due 7-day grace banner and disabled checkout notice', async () => {
    vi.spyOn(billingService, 'getSummary').mockResolvedValue({
      data: {
        providerMode: 'disabled',
        checkoutEnabled: false,
        pastDueGraceDaysRemaining: 5,
        company: { companyId: 1, companyName: 'Grace Corp', lifecycleState: 'past_due', aiSuspended: false },
        subscription: { planCode: 'starter', planName: 'Starter', status: 'PastDue', billingInterval: 'monthly', priceCents: 0, currency: 'USD', maxUsers: 10, maxStorageBytes: 1073741824 },
        usage: { seatsReserved: 2, taskAttachmentStorageBytes: 0, aiTokensUsed: 0 },
        invoices: [],
      },
    });
    vi.spyOn(billingService, 'getExportHistory').mockResolvedValue({ data: { items: [] } });
    vi.spyOn(billingService, 'getPlans').mockResolvedValue({ data: { items: [] } });
    vi.spyOn(aiRegistryService, 'getRuntimeCapabilities').mockResolvedValue({ data: { attachmentsEnabled: false, liveEmailEnabled: false } });
    vi.spyOn(api, 'get').mockResolvedValue({ data: { keys: [] } });

    render(
      <MemoryRouter>
        <UsageAndBilling />
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('past-due-grace-banner')).toHaveTextContent(/5 day\(s\) remaining/i);
    expect(screen.getByTestId('paddle-billing-panel')).toHaveTextContent(/BILLING_PROVIDER=disabled/i);
    expect(screen.queryByText(/Stripe Test Mode/i)).not.toBeInTheDocument();
  });
});

