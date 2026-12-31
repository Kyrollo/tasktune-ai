import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ThemeProvider } from '../contexts/ThemeContext';
import { AuthProvider } from '../contexts/AuthContext';
import Login from '../pages/auth/Login';
import PlatformLogin from '../pages/auth/PlatformLogin';
import VerifyEmail from '../pages/auth/VerifyEmail';
import FrozenWorkspace from '../pages/shared/FrozenWorkspace';
import { authService } from '../services/authService';
import { billingService } from '../services/billingService';

vi.mock('../services/billingService', () => ({
  billingService: {
    getExportHistory: vi.fn().mockResolvedValue({ data: { items: [] } }),
    downloadTenantExport: vi.fn(),
  },
}));

vi.mock('../services/authService', () => ({
  authService: {
    login: vi.fn(),
    platformLogin: vi.fn(),
    platformLogout: vi.fn(),
    logout: vi.fn().mockResolvedValue({ data: {} }),
    verifyEmail: vi.fn(),
    resendVerification: vi.fn(),
    getSessionStatus: vi.fn().mockResolvedValue({ data: null }),
    getWorkspaces: vi.fn().mockResolvedValue({ data: { items: [] } }),
  },
}));

vi.mock('../services/api', () => ({
  default: {
    get: vi.fn().mockResolvedValue({ data: { items: [] } }),
    post: vi.fn().mockResolvedValue({ data: {} }),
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

describe('Phase 1 Auth UI (EN/AR RTL, No Demo Accounts, Platform Operator MFA, Email Verification)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('Login removes hardcoded demo accounts, validates empty input, switches EN <-> AR RTL, and prompts MFA', async () => {
    authService.login.mockResolvedValueOnce({
      data: { mfaRequired: true, message: 'MFA verification code required.' },
    });

    renderWithProviders(
      <Routes>
        <Route path="/login" element={<Login />} />
      </Routes>,
      '/login',
    );

    expect(screen.queryByText(/Quick login as demo user/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Password123!/i)).not.toBeInTheDocument();

    // Empty submit shows validation alert
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/email and password/i);

    // MFA challenge appears when server returns mfaRequired
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: 'user@company.test' } });
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: 'StrongPassword#2026!' } });
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByLabelText(/two-factor authenticator/i)).toBeInTheDocument();

    // Switch to Arabic RTL
    fireEvent.click(screen.getByTestId('login-lang-toggle'));
    expect(screen.getByText('مرحباً بعودتك')).toBeInTheDocument();
    expect(document.documentElement.getAttribute('dir')).toBe('rtl');
  });

  it('PlatformLogin calls isolated platformLogin endpoint with mandatory MFA field in EN and AR', async () => {
    authService.platformLogin.mockRejectedValueOnce({
      response: { data: { message: 'Invalid or replayed MFA code.' } },
    });

    renderWithProviders(
      <Routes>
        <Route path="/platform/login" element={<PlatformLogin />} />
      </Routes>,
      '/platform/login',
    );

    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: 'ops@tasktune.test' } });
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: 'OperatorStrong#2026!' } });
    fireEvent.change(screen.getByLabelText(/two-factor authenticator/i), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: /sign in to platform console/i }));

    await waitFor(() => {
      expect(authService.platformLogin).toHaveBeenCalledWith(
        'ops@tasktune.test',
        'OperatorStrong#2026!',
        { totpCode: '123456' },
      );
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(/Invalid or replayed MFA code/i);

    fireEvent.click(screen.getByTestId('platform-login-lang-toggle'));
    expect(screen.getByText('دخول مشغّل المنصة')).toBeInTheDocument();
  });

  it('VerifyEmail handles token success, expired error, and resend flow in EN and AR', async () => {
    authService.verifyEmail.mockRejectedValueOnce({
      response: { data: { message: 'Verification token is invalid, expired, or already used.' } },
    });
    authService.resendVerification.mockResolvedValueOnce({
      data: { message: 'If an unverified account exists for that email, a verification link has been queued.' },
    });

    renderWithProviders(
      <Routes>
        <Route path="/verify-email" element={<VerifyEmail />} />
      </Routes>,
      '/verify-email?token=expired-tok',
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(/expired/i);

    fireEvent.change(screen.getByLabelText(/^email$/i), { target: { value: 'new@company.test' } });
    fireEvent.click(screen.getByRole('button', { name: /send verification link/i }));
    expect(await screen.findByRole('status')).toHaveTextContent(/queued/i);

    authService.verifyEmail.mockResolvedValueOnce({ data: { verified: true } });
    fireEvent.change(screen.getByLabelText(/verification token/i), { target: { value: 'good-token' } });
    fireEvent.click(screen.getByRole('button', { name: /^verify email$/i }));
    expect(await screen.findByText(/Email Verified/i)).toBeInTheDocument();
  });

  it('FrozenWorkspace renders subscription renewal message for billing suspension, allows Admin export & logout, and switches AR RTL', async () => {
    const payload = {
      exportId: 7,
      recordCount: 12,
      payloadSha256: 'abc123def456',
      expiresAt: '2026-12-31T00:00:00.000Z',
    };
    billingService.getExportHistory.mockResolvedValueOnce({ data: { items: [] } });
    billingService.downloadTenantExport.mockResolvedValueOnce({
      data: new Blob([JSON.stringify(payload)], { type: 'application/json' }),
    });
    billingService.getExportHistory.mockResolvedValueOnce({
      data: { items: [{ exportId: 7, recordCount: 12, createdAt: '2026-12-30T12:00:00.000Z' }] },
    });

    sessionStorage.setItem(
      'user',
      JSON.stringify({
        userId: 1,
        companyId: 3,
        companyName: 'Frozen Sub Co',
        email: 'admin@frozen.test',
        fullName: 'Frozen Admin',
        role: 'Admin',
        lifecycleState: 'suspended',
        suspensionCategory: 'subscription',
        canExport: true,
      }),
    );

    renderWithProviders(
      <Routes>
        <Route path="/workspace-suspended" element={<FrozenWorkspace />} />
        <Route path="/login" element={<div>Login Page</div>} />
      </Routes>,
      '/workspace-suspended',
    );

    expect(screen.getByTestId('frozen-suspension-message')).toHaveTextContent(
      /Your workspace is currently suspended\. Your subscription needs to be renewed\./i,
    );
    expect(screen.queryByRole('link', { name: /billing/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('frozen-export-btn'));
    expect(await screen.findByTestId('frozen-export-result')).toHaveTextContent(/abc123def456/);
    expect(billingService.downloadTenantExport).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('frozen-lang-toggle'));
    expect(screen.getByTestId('frozen-suspension-message')).toHaveTextContent(/يلزم تجديد الاشتراك/);

    fireEvent.click(screen.getByTestId('frozen-logout-btn'));
    expect(await screen.findByText('Login Page')).toBeInTheDocument();
  });

  it('FrozenWorkspace does NOT show renewal text for security suspension and hides export button from Employees', async () => {
    sessionStorage.setItem(
      'user',
      JSON.stringify({
        userId: 2,
        companyId: 4,
        companyName: 'Security Hold Co',
        email: 'emp@hold.test',
        fullName: 'Hold Employee',
        role: 'Employee',
        lifecycleState: 'suspended',
        suspensionCategory: 'security',
        canExport: false,
      }),
    );

    renderWithProviders(
      <Routes>
        <Route path="/workspace-suspended" element={<FrozenWorkspace />} />
      </Routes>,
      '/workspace-suspended',
    );

    const msg = screen.getByTestId('frozen-suspension-message');
    expect(msg).toHaveTextContent(/security or policy review/i);
    expect(msg).not.toHaveTextContent(/subscription needs to be renewed/i);
    expect(screen.queryByTestId('frozen-export-btn')).not.toBeInTheDocument();
    expect(screen.getByTestId('frozen-export-restricted')).toBeInTheDocument();
  });
});
