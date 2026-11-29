import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import UsageAndBilling from '../pages/admin/UsageAndBilling';
import api from '../services/api';
import { billingService } from '../services/billingService';

const mockRefreshEntitlements = vi.fn();

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    refreshEntitlements: mockRefreshEntitlements,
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

describe('UsageAndBilling screen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('displays live tenant metering, BYOK per-key consumption without Available Plans, and saves billing profile', async () => {
    vi.spyOn(billingService, 'getSummary').mockResolvedValue({
      data: {
        company: { companyId: 1, companyName: 'TaskTune Demo Corp', aiSuspended: false },
        subscription: {
          planCode: 'growth',
          planName: 'Growth',
          status: 'Active',
          billingInterval: 'monthly',
          priceCents: 19900,
          currency: 'USD',
          maxUsers: 75,
          maxStorageBytes: 26843545600,
          cancelAtPeriodEnd: false,
          endsAt: '2027-11-01T00:00:00Z',
        },
        usage: {
          seatsReserved: 10,
          taskAttachmentStorageBytes: 2048,
          aiTokensUsed: 12500,
        },
        customer: {
          billingEmail: 'billing@tasktune.ai',
          companyLegalName: 'TaskTune Demo Corp Inc.',
          taxId: 'US-94-3829104',
        },
        invoices: [
          {
            invoiceId: 1,
            invoiceNumber: 'INV-2026-0001',
            planCode: 'growth',
            billingInterval: 'monthly',
            amountCents: 19900,
            currency: 'USD',
            status: 'Paid',
            issuedAt: '2026-11-15T00:00:00Z',
          },
        ],
      },
    });

    vi.spyOn(api, 'get').mockImplementation((url) => {
      if (url === '/ai/usage-by-key') {
        return Promise.resolve({
          data: {
            keys: [
              {
                keyId: 'key_groq_main',
                label: 'Primary Groq',
                maskedHint: 'gsk_aa...1111',
                provider: 'groq',
                requestsTotal: 12,
                requestsSucceeded: 12,
                requestsFailed: 0,
                totalTokens: 10000,
                monthTokens: 10000,
                estimatedCostUsd: 0.0068,
              },
              {
                keyId: 'key_openai_backup',
                label: 'Backup OpenAI',
                maskedHint: 'sk-bb...2222',
                provider: 'openai',
                requestsTotal: 4,
                requestsSucceeded: 3,
                requestsFailed: 1,
                totalTokens: 2500,
                monthTokens: 2500,
                estimatedCostUsd: 0.0045,
              },
            ],
          },
        });
      }
      return Promise.resolve({ data: {} });
    });

    vi.spyOn(billingService, 'getExportHistory').mockResolvedValue({ data: { items: [] } });
    const upsertSpy = vi.spyOn(billingService, 'upsertCustomer').mockResolvedValueOnce({ data: { message: 'Saved' } });

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <UsageAndBilling />
      </MemoryRouter>,
    );

    expect(await screen.findByText('INV-2026-0001')).toBeInTheDocument();
    expect(screen.getByText(/10 \/ 75/)).toBeInTheDocument();
    expect(screen.getByText(/12,500 tokens processed/i)).toBeInTheDocument();
    expect(screen.getByText(/Consumption by API Key/i)).toBeInTheDocument();
    expect(screen.getByText('Primary Groq')).toBeInTheDocument();
    expect(screen.getByText('Backup OpenAI')).toBeInTheDocument();
    expect(screen.getByText(/10,000 tokens/i)).toBeInTheDocument();
    expect(screen.getByText(/3\/4 reqs \(1 err\)/i)).toBeInTheDocument();
    expect(screen.queryByText(/Available Plans/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Monthly AI Tokens/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Save Billing Details/i }));

    await waitFor(() => {
      expect(upsertSpy).toHaveBeenCalledWith({
        billingEmail: 'billing@tasktune.ai',
        companyLegalName: 'TaskTune Demo Corp Inc.',
        taxId: 'US-94-3829104',
      });
    });
  });
});
