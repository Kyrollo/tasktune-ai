import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ThemeProvider } from '../contexts/ThemeContext';
import { AuthProvider } from '../contexts/AuthContext';
import RoleMatrix from '../pages/admin/RoleMatrix';
import api from '../services/api';

vi.mock('../services/api', () => ({
  default: {
    get: vi.fn(),
    put: vi.fn().mockResolvedValue({ data: {} }),
  },
  refreshAccessToken: vi.fn(),
}));

vi.mock('../services/authService', () => ({
  authService: {
    getSessionStatus: vi.fn().mockResolvedValue({ data: null }),
    getWorkspaces: vi.fn().mockResolvedValue({ data: { items: [] } }),
    logout: vi.fn().mockResolvedValue({ data: {} }),
  },
}));

describe('Phase 3 Server Permission Matrix UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.setItem(
      'user',
      JSON.stringify({ userId: 1, companyId: 1, name: 'Admin', email: 'admin@alpha.test', role: 'Admin' }),
    );
    api.get.mockImplementation((url) => {
      if (url === '/role-permissions') return Promise.resolve({ data: { items: [] } });
      if (url === '/security/permission-matrix') {
        return Promise.resolve({
          data: {
            version: 'phase3-v1',
            roles: ['Employee', 'Supervisor', 'Manager', 'HR', 'CEO', 'Admin'],
            platformRoles: ['PlatformSuperAdmin', 'PlatformAdmin', 'PlatformSupportReadOnly'],
            scopes: ['public', 'self', 'team', 'department', 'company', 'platform'],
            payrollSalaryPolicy: {
              companyWideRoles: ['HR', 'Admin'],
              selfOnlyRoles: ['Employee', 'Supervisor', 'Manager', 'CEO'],
              crossCompanyAllowed: false,
            },
            routes: [
              { id: 't.users.create', method: 'POST', pathTemplate: '/api/users', resource: 'users', action: 'create', scope: 'company', allowedRoles: ['Admin'] },
              { id: 't.billing.summary', method: 'GET', pathTemplate: '/api/billing/summary', resource: 'billing', action: 'read_summary', scope: 'company', allowedRoles: ['CEO', 'Admin'] },
              { id: 't.tasks.list', method: 'GET', pathTemplate: '/api/tasks', resource: 'tasks', action: 'read', scope: 'team', allowedRoles: ['Employee', 'Supervisor', 'Manager', 'HR', 'CEO', 'Admin'] },
            ],
          },
        });
      }
      return Promise.resolve({ data: { items: [] } });
    });
  });

  it('renders server-enforced permission matrix, payroll policy, and filters routes by search & role', async () => {
    render(
      <MemoryRouter initialEntries={['/admin/roles']}>
        <ThemeProvider>
          <AuthProvider>
            <Routes>
              <Route path="/admin/roles" element={<RoleMatrix />} />
            </Routes>
          </AuthProvider>
        </ThemeProvider>
      </MemoryRouter>,
    );

    const card = await screen.findByTestId('server-permission-matrix');
    expect(card).toBeInTheDocument();
    expect(screen.getByTestId('payroll-salary-policy')).toHaveTextContent(/HR, Company Admin/i);
    expect(card).toHaveTextContent('/api/billing/summary');
    expect(card).toHaveTextContent('/api/users');

    // Filter by Employee -> hides Admin/CEO-only routes
    fireEvent.change(screen.getByTestId('permission-matrix-role-filter'), { target: { value: 'Employee' } });
    expect(card).toHaveTextContent('/api/tasks');
    expect(card).not.toHaveTextContent('/api/billing/summary');

    // Search filter
    fireEvent.change(screen.getByTestId('permission-matrix-role-filter'), { target: { value: 'ALL' } });
    fireEvent.change(screen.getByTestId('permission-matrix-search'), { target: { value: 'billing' } });
    expect(card).toHaveTextContent('/api/billing/summary');
    expect(card).not.toHaveTextContent('/api/tasks');
  });
});

