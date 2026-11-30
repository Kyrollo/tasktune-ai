import { describe, expect, it } from 'vitest';
import { normalizeAuthUser } from '../contexts/AuthContext';

const tokenFor = (claims) => `header.${btoa(JSON.stringify(claims))}.signature`;

describe('privileged MFA session routing state', () => {
  it.each(['Admin', 'CEO', 'HR'])('requires MFA setup for privileged role %s without assurance', (role) => {
    const user = normalizeAuthUser({ userId: 1, role }, tokenFor({ mfa: false }));

    expect(user.requiresMfaSetup).toBe(true);
    expect(user.mfaAuthenticated).toBe(false);
  });

  it('allows a privileged user with an MFA-authenticated session', () => {
    const user = normalizeAuthUser({ userId: 2, role: 'Admin' }, tokenFor({ mfa: true }));

    expect(user.requiresMfaSetup).toBe(false);
    expect(user.mfaAuthenticated).toBe(true);
  });

  it('does not require privileged MFA for an employee role', () => {
    const user = normalizeAuthUser({ userId: 3, role: 'Employee' }, tokenFor({ mfa: false }));

    expect(user.requiresMfaSetup).toBe(false);
  });

  it('requires MFA for a configured platform admin regardless of role', () => {
    const user = normalizeAuthUser({ userId: 4, role: 'Employee' }, tokenFor({ platform_admin: true, mfa: false }));

    expect(user.requiresMfaSetup).toBe(true);
    expect(user.isPlatformAdmin).toBe(true);
  });
});
