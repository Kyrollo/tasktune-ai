import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AuthProvider, normalizeAuthUser, useAuth } from '../contexts/AuthContext';
import { ThemeProvider } from '../contexts/ThemeContext';
import { Input, Select } from '../components/ui';
import AcceptInvitation from '../pages/auth/AcceptInvitation';
import Landing from '../pages/Landing';
import { authService } from '../services/authService';
import { persistAuth } from '../utils/authStorage';

const makeJwt = (claims) => `hdr.${btoa(JSON.stringify(claims))}.sig`;

function NavProbe() {
  const { getNav } = useAuth();
  return <div data-testid="nav-paths">{getNav().map((n) => n.path).join(',')}</div>;
}

describe('Phase F SaaS UI, AuthContext & Accessibility', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    document.documentElement.setAttribute('lang', 'en');
    document.documentElement.setAttribute('dir', 'ltr');
  });

  it('normalizes Worker scope=platform_admin with mfaVerified correctly', () => {
    const okAdmin = normalizeAuthUser(
      { userId: 1, role: 'Admin', email: 'ops@test' },
      makeJwt({ scope: 'platform_admin', mfaVerified: true, companyId: 0 }),
    );
    expect(okAdmin.isPlatformAdmin).toBe(true);
    expect(okAdmin.mfaAuthenticated).toBe(true);
    expect(okAdmin.requiresMfaSetup).toBe(false);

    const noMfaAdmin = normalizeAuthUser(
      { userId: 1, role: 'Admin', email: 'ops@test' },
      makeJwt({ scope: 'platform_admin', mfaVerified: false, companyId: 0 }),
    );
    expect(noMfaAdmin.isPlatformAdmin).toBe(true);
    expect(noMfaAdmin.requiresMfaSetup).toBe(true);
  });

  it('hides excluded post-MVP HR modules and deferred v1.1 Evaluations from active nav', () => {
    persistAuth({
      accessToken: makeJwt({ sub: 1, companyId: 1, role: 'Admin', mfa: true }),
      user: { userId: 1, companyId: 1, role: 'Admin', fullName: 'Ada' },
    }, false);
    render(
      <AuthProvider>
        <NavProbe />
      </AuthProvider>,
    );
    const paths = screen.getByTestId('nav-paths').textContent;
    for (const hidden of ['/leave', '/attendance', '/workforce', '/payroll', '/evaluations']) {
      expect(paths).not.toContain(hidden);
    }
    expect(paths).toContain('/projects');
  });

  it('links Input and Select labels cleanly via htmlFor/id and exposes validation alerts', () => {
    render(
      <div>
        <Input label="Workspace Name" error="Required field" />
        <Select label="Plan Profile" options={[{ value: 'minimal', label: 'Minimal' }]} error="Select a plan" />
      </div>,
    );
    const input = screen.getByLabelText('Workspace Name');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    const select = screen.getByLabelText('Plan Profile');
    expect(select).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getAllByRole('alert')).toHaveLength(2);
  });

  it('AcceptInvitation submits token + password and maps 409 already-accepted errors cleanly', async () => {
    const spy = vi.spyOn(authService, 'acceptInvitation')
      .mockRejectedValueOnce({ response: { status: 409, data: { message: 'Already accepted.' } } });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/accept-invitation?token=inv_abc123']}>
        <ThemeProvider>
          <AuthProvider>
            <AcceptInvitation />
          </AuthProvider>
        </ThemeProvider>
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText(/First Name/i), 'Sam');
    await user.type(screen.getByLabelText(/Last Name/i), 'Lee');
    await user.type(screen.getByLabelText(/^Password \(12\+/i), 'StrongPass#2026!');
    await user.type(screen.getByLabelText(/Confirm Password/i), 'StrongPass#2026!');
    await user.click(screen.getByRole('button', { name: /Accept & Join/i }));

    await waitFor(() => {
      expect(spy).toHaveBeenCalledWith(expect.objectContaining({ token: 'inv_abc123', firstName: 'Sam', lastName: 'Lee' }));
      expect(screen.getByRole('alert')).toHaveTextContent(/Already accepted/i);
    });
  });

  it('Landing omits excluded HR/Free Trial claims and toggles EN/LTR <-> AR/RTL cleanly', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <ThemeProvider>
          <Landing />
        </ThemeProvider>
      </MemoryRouter>,
    );

    expect(screen.queryByText(/Start Free Trial/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Payroll/i)).not.toBeInTheDocument();
    expect(document.documentElement.getAttribute('dir')).toBe('ltr');

    await user.click(screen.getByTestId('landing-lang-toggle'));
    expect(document.documentElement.getAttribute('dir')).toBe('rtl');
    expect(document.documentElement.getAttribute('lang')).toBe('ar');
  });
});
