import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ThemeProvider } from '../contexts/ThemeContext';
import { AuthProvider } from '../contexts/AuthContext';
import Landing from '../pages/Landing';
import ForgotPassword from '../pages/auth/ForgotPassword';
import Settings from '../pages/shared/Settings';
import PlatformConsole from '../pages/admin/PlatformConsole';
import { emailService } from '../services/emailService';
import { authService } from '../services/authService';
import { platformService } from '../services/platformService';

vi.mock('../services/emailService', () => ({
  emailService: {
    submitContactInquiry: vi.fn(),
    getRuntimeCapabilities: vi.fn(),
    getTenantEmailSettings: vi.fn(),
    updateTenantEmailSettings: vi.fn(),
    verifyTenantEmailDomain: vi.fn(),
    getTenantEmailOutbox: vi.fn(),
  },
}));

vi.mock('../services/authService', () => ({
  authService: {
    forgotPassword: vi.fn(),
    resetPassword: vi.fn(),
    getSessions: vi.fn().mockResolvedValue({ data: { items: [] } }),
    getMfaStatus: vi.fn().mockResolvedValue({ data: { enabled: false, recoveryCodesRemaining: 0 } }),
    getSessionStatus: vi.fn().mockResolvedValue({ data: null }),
    getWorkspaces: vi.fn().mockResolvedValue({ data: { items: [] } }),
    logout: vi.fn().mockResolvedValue({ data: {} }),
  },
}));

vi.mock('../services/settingsService', () => ({
  settingsService: {
    getSettings: vi.fn().mockResolvedValue({ data: { settingsJson: '{}' } }),
    saveSettings: vi.fn().mockResolvedValue({ data: {} }),
  },
}));

vi.mock('../services/platformService', () => ({
  platformService: {
    getTenants: vi.fn(),
    getPlans: vi.fn(),
    getPlatformAuditLogs: vi.fn(),
    getTenant: vi.fn(),
    getSubscription: vi.fn(),
    getTenantUsage: vi.fn(),
    getEmailSettings: vi.fn(),
    updateEmailSettings: vi.fn(),
    drainEmailOutbox: vi.fn(),
    getContactInquiries: vi.fn(),
    getUsageBudget: vi.fn().mockResolvedValue({ data: null }),
    getBillingReconciliations: vi.fn().mockResolvedValue({ data: null }),
  },
}));

vi.mock('../services/api', () => ({
  default: {
    get: vi.fn().mockResolvedValue({ data: { items: [] } }),
    post: vi.fn().mockResolvedValue({ data: {} }),
    put: vi.fn().mockResolvedValue({ data: {} }),
  },
  refreshAccessToken: vi.fn(),
}));

function renderWithProviders(ui, initialEntry = '/') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <ThemeProvider>
        <AuthProvider>{ui}</AuthProvider>
      </ThemeProvider>
    </MemoryRouter>,
  );
}

describe('Phase 2 Email, Domain, Contact Form & Platform Quota UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    if (!Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = vi.fn();
    } else {
      vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
    }
  });

  it('Landing contact form shows honest DeliveryDisabled vs Sent states, handles 429 rate limits, and switches AR RTL', async () => {
    emailService.submitContactInquiry
      .mockResolvedValueOnce({ data: { accepted: true, deliveryStatus: 'DeliveryDisabled' } })
      .mockRejectedValueOnce({ response: { status: 429, data: { message: 'Too many requests' } } })
      .mockResolvedValueOnce({ data: { accepted: true, deliveryStatus: 'Sent' } });

    renderWithProviders(
      <Routes>
        <Route path="/" element={<Landing />} />
      </Routes>,
      '/',
    );

    // 1. Disabled delivery is reported honestly (never claims sent)
    fireEvent.change(screen.getByLabelText(/work email/i), { target: { value: 'visitor@example.test' } });
    fireEvent.change(screen.getByLabelText(/^message \*/i), { target: { value: 'Hello TaskTune team!' } });
    fireEvent.click(screen.getByTestId('contact-submit-btn'));

    const status = await screen.findByTestId('contact-status');
    expect(status).toHaveAttribute('data-delivery-status', 'DeliveryDisabled');
    expect(status).toHaveTextContent(/Live email delivery is currently disabled/i);
    expect(emailService.submitContactInquiry).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'visitor@example.test',
        message: 'Hello TaskTune team!',
        locale: 'en',
      }),
    );

    // 2. HTTP 429 shows rate-limit error message
    fireEvent.change(screen.getByLabelText(/work email/i), { target: { value: 'visitor@example.test' } });
    fireEvent.change(screen.getByLabelText(/^message \*/i), { target: { value: 'Second try' } });
    fireEvent.click(screen.getByTestId('contact-submit-btn'));
    expect(await screen.findByTestId('contact-error')).toHaveTextContent(/Too many contact submissions/i);

    // 3. Switch to Arabic RTL and verify Sent message in Arabic with locale='ar'
    fireEvent.click(screen.getByTestId('landing-lang-toggle'));
    expect(document.documentElement.getAttribute('dir')).toBe('rtl');
    fireEvent.change(screen.getByLabelText(/البريد الإلكتروني للعمل/i), { target: { value: 'arabic@example.test' } });
    fireEvent.change(screen.getByLabelText(/^الرسالة \*/i), { target: { value: 'مرحبا بفريق تاسك تيون' } });
    fireEvent.click(screen.getByTestId('contact-submit-btn'));

    await waitFor(() => {
      expect(emailService.submitContactInquiry).toHaveBeenLastCalledWith(
        expect.objectContaining({ email: 'arabic@example.test', locale: 'ar' }),
      );
    });
    expect(await screen.findByTestId('contact-status')).toHaveTextContent(/تم إرسال رسالتك/);
  });

  it('ForgotPassword hides disabled-email notice when liveEmailEnabled=true, toggles AR RTL, and passes locale', async () => {
    emailService.getRuntimeCapabilities.mockResolvedValueOnce({ data: { liveEmailEnabled: true } });
    authService.forgotPassword.mockResolvedValueOnce({ data: { message: 'queued' } });

    renderWithProviders(
      <Routes>
        <Route path="/forgot-password" element={<ForgotPassword />} />
      </Routes>,
      '/forgot-password',
    );

    await waitFor(() => {
      expect(emailService.getRuntimeCapabilities).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByTestId('disabled-email-notice')).not.toBeInTheDocument();
    expect(screen.getByTestId('turnstile-widget-password_reset')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('forgot-lang-toggle'));
    expect(document.documentElement.getAttribute('dir')).toBe('rtl');
    expect(screen.getByText('إعادة تعيين كلمة المرور')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/البريد الإلكتروني/i), { target: { value: 'user@alpha.test' } });
    fireEvent.click(screen.getByRole('button', { name: /إرسال رابط إعادة التعيين/i }));

    await waitFor(() => {
      expect(authService.forgotPassword).toHaveBeenCalledWith('user@alpha.test', null, 'ar');
    });
    expect(await screen.findByText('تحقق من بريدك الإلكتروني')).toBeInTheDocument();
  });

  it('ForgotPassword shows disabled-email notice when liveEmailEnabled=false and completes password reset with token', async () => {
    emailService.getRuntimeCapabilities.mockResolvedValueOnce({ data: { liveEmailEnabled: false } });
    renderWithProviders(
      <Routes>
        <Route path="/forgot-password" element={<ForgotPassword />} />
      </Routes>,
      '/forgot-password',
    );
    expect(await screen.findByTestId('disabled-email-notice')).toBeInTheDocument();

    emailService.getRuntimeCapabilities.mockResolvedValueOnce({ data: { liveEmailEnabled: true } });
    authService.resetPassword.mockResolvedValueOnce({ data: { message: 'ok' } });
    renderWithProviders(
      <Routes>
        <Route path="/reset-password" element={<ForgotPassword />} />
        <Route path="/login" element={<div>Login View</div>} />
      </Routes>,
      '/reset-password?token=valid-reset-tok',
    );

    fireEvent.change(screen.getByLabelText(/^New Password$/i), { target: { value: 'NewStrongPass#2026!' } });
    fireEvent.change(screen.getByLabelText(/^Confirm New Password$/i), { target: { value: 'NewStrongPass#2026!' } });
    fireEvent.click(screen.getByRole('button', { name: /Update Password/i }));

    expect(await screen.findByText(/Password Updated/i)).toBeInTheDocument();
    expect(authService.resetPassword).toHaveBeenCalledWith('valid-reset-tok', 'NewStrongPass#2026!', 'NewStrongPass#2026!', null);
  });

  it('Settings displays Company Email Domain & DNS card for Admin and hides it from Employee', async () => {
    // 1. Employee does NOT see card and triggers zero tenant email API requests
    sessionStorage.setItem(
      'user',
      JSON.stringify({ userId: 2, companyId: 1, companyName: 'Alpha Co', name: 'Emp User', email: 'emp@alpha.test', role: 'Employee' }),
    );
    const { unmount } = renderWithProviders(
      <Routes>
        <Route path="/settings" element={<Settings />} />
      </Routes>,
      '/settings',
    );
    await waitFor(() => expect(authService.getSessions).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('tenant-email-settings')).not.toBeInTheDocument();
    expect(emailService.getTenantEmailSettings).not.toHaveBeenCalled();
    expect(emailService.getTenantEmailOutbox).not.toHaveBeenCalled();
    unmount();

    // 2. Admin sees card, saves domain/reply-to, verifies DNS TXT, and views metadata-only outbox
    sessionStorage.setItem(
      'user',
      JSON.stringify({ userId: 1, companyId: 1, companyName: 'Alpha Co', name: 'Admin User', email: 'admin@alpha.test', role: 'Admin' }),
    );
    emailService.getTenantEmailSettings.mockResolvedValueOnce({
      data: {
        emailDomain: '',
        replyToEmail: '',
        defaultLocale: 'en',
        verificationStatus: 'unconfigured',
        verificationRecordHost: '',
        verificationRecordValue: '',
        platformSenderEmail: 'no-reply@tasktune.test',
        platformSenderName: 'TaskTune AI',
      },
    });
    emailService.getTenantEmailOutbox.mockResolvedValueOnce({
      data: {
        items: [
          {
            id: 42,
            templateKey: 'invitation',
            recipientEmail: 'invitee@alpha.test',
            status: 'Sent',
            attempts: 1,
            createdAt: '2026-12-30T12:00:00.000Z',
          },
        ],
      },
    });
    emailService.updateTenantEmailSettings.mockResolvedValueOnce({
      data: {
        emailDomain: 'alpha.example',
        replyToEmail: 'team@alpha.example',
        defaultLocale: 'ar',
        verificationStatus: 'pending',
        verificationRecordHost: '_tasktune-verify.alpha.example',
        verificationRecordValue: 'tasktune-verify=tok123',
        platformSenderEmail: 'no-reply@tasktune.test',
        platformSenderName: 'TaskTune AI',
      },
    });
    emailService.verifyTenantEmailDomain.mockResolvedValueOnce({
      data: {
        emailDomain: 'alpha.example',
        replyToEmail: 'team@alpha.example',
        defaultLocale: 'ar',
        verificationStatus: 'verified',
        verificationRecordHost: '_tasktune-verify.alpha.example',
        verificationRecordValue: 'tasktune-verify=tok123',
        lastCheckError: null,
        platformSenderEmail: 'no-reply@tasktune.test',
        platformSenderName: 'TaskTune AI',
      },
    });

    renderWithProviders(
      <Routes>
        <Route path="/settings" element={<Settings />} />
      </Routes>,
      '/settings',
    );

    expect(await screen.findByTestId('tenant-email-settings')).toBeInTheDocument();
    expect(screen.getByTestId('tenant-email-outbox')).toHaveTextContent('invitee@alpha.test');

    fireEvent.change(screen.getByLabelText(/company email domain/i), { target: { value: 'alpha.example' } });
    fireEvent.change(screen.getByLabelText(/reply-to address/i), { target: { value: 'team@alpha.example' } });
    fireEvent.change(screen.getByLabelText(/default email language/i), { target: { value: 'ar' } });
    fireEvent.click(screen.getByTestId('tenant-email-save-btn'));

    expect(await screen.findByTestId('tenant-email-dns-instructions')).toHaveTextContent('_tasktune-verify.alpha.example');
    expect(screen.getByTestId('tenant-email-status')).toHaveTextContent('pending');

    fireEvent.click(screen.getByTestId('tenant-email-verify-dns-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('tenant-email-status')).toHaveTextContent('verified');
    });
  });

  it('PlatformConsole renders email quota alert at 80%, excludes any API key input, updates sender, drains outbox, and lists inquiries', async () => {
    sessionStorage.setItem(
      'user',
      JSON.stringify({ userId: 1, companyId: 0, name: 'Ops', email: 'ops@tasktune.test', role: 'Admin', isPlatformAdmin: true }),
    );
    platformService.getTenants.mockResolvedValue({ data: { items: [{ companyId: 1, companyName: 'Alpha Co', status: 'Active', activeUserCount: 2 }] } });
    platformService.getPlans.mockResolvedValue({ data: { items: [] } });
    platformService.getPlatformAuditLogs.mockResolvedValue({ data: { items: [] } });
    platformService.getTenant.mockResolvedValue({ data: { company: { companyId: 1, status: 'Active', activeUserCount: 2, totalUserCount: 2 } } });
    platformService.getSubscription.mockResolvedValue({ data: { subscription: null } });
    platformService.getTenantUsage.mockResolvedValue({ data: { seatsReserved: 2, maxUsers: 10, taskAttachmentStorageBytes: 0, aiTokensUsed: 0 } });
    platformService.getEmailSettings.mockResolvedValue({
      data: {
        settings: {
          senderEmail: 'no-reply@tasktune.test',
          senderName: 'TaskTune AI',
          senderDomain: 'tasktune.test',
          supportEmail: 'support@tasktune.test',
          dailyLimit: 100,
          monthlyLimit: 3000,
          alertThresholdPct: 80,
        },
        providerMode: 'resend',
        apiKeyConfigured: true,
        liveEmailEnabled: true,
        quotas: {
          daily: { sent: 82, limit: 100, percentage: 82, alertSentAt: '2026-12-30T10:00:00.000Z' },
          monthly: { sent: 200, limit: 3000, percentage: 6.7, alertSentAt: null },
        },
        outboxCounts: { Sent: 82, Queued: 3 },
      },
    });
    platformService.getContactInquiries.mockResolvedValue({
      data: {
        items: [
          {
            id: 9,
            name: 'Nadia Lead',
            email: 'nadia@lead.test',
            companyName: 'Nile Co',
            subject: 'Enterprise pricing',
            message: 'Interested in TaskTune AI.',
            locale: 'en',
            status: 'Sent',
            createdAt: '2026-12-30T11:00:00.000Z',
          },
        ],
        total: 1,
      },
    });
    platformService.updateEmailSettings.mockResolvedValueOnce({ data: { senderEmail: 'hello@tasktune.test' } });
    platformService.drainEmailOutbox.mockResolvedValueOnce({ data: { drained: 3, sent: 3 } });

    renderWithProviders(
      <Routes>
        <Route path="/platform" element={<PlatformConsole />} />
      </Routes>,
      '/platform',
    );

    const panel = await screen.findByTestId('platform-email-panel');
    expect(panel).toBeInTheDocument();
    expect(screen.getByTestId('platform-email-quota-alert')).toHaveTextContent(/80% Operator Alert/i);
    expect(panel.querySelector('input[type="password"]')).toBeNull();
    expect(screen.queryByLabelText(/api key/i)).not.toBeInTheDocument();
    expect(screen.getByTestId('platform-contact-inquiries')).toHaveTextContent('nadia@lead.test');

    // Save sender settings with required audit reason
    fireEvent.change(screen.getByLabelText(/Sender Email/i), { target: { value: 'hello@tasktune.test' } });
    fireEvent.change(screen.getByLabelText(/Audit Reason/i), { target: { value: 'Update verified TaskTune sender email' } });
    fireEvent.click(screen.getByTestId('platform-email-save-btn'));

    await waitFor(() => {
      expect(platformService.updateEmailSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          senderEmail: 'hello@tasktune.test',
          reason: 'Update verified TaskTune sender email',
        }),
      );
    });

    // Drain outbox manually with audit reason
    fireEvent.change(screen.getByPlaceholderText(/Manual outbox drain reason/i), {
      target: { value: 'Operator draining queued test messages' },
    });
    fireEvent.click(screen.getByTestId('platform-email-drain-btn'));
    await waitFor(() => {
      expect(platformService.drainEmailOutbox).toHaveBeenCalledWith({
        reason: 'Operator draining queued test messages',
        maxBatch: 10,
      });
    });
  });
});
