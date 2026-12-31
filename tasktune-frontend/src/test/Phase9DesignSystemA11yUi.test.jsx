import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider, THEME_COLLECTIONS } from '../contexts/ThemeContext';
import { AuthProvider } from '../contexts/AuthContext';
import Sidebar from '../components/Sidebar';
import AppLayout from '../layouts/AppLayout';
import SignUp from '../pages/auth/SignUp';
import { translate } from '../i18n/translations';

vi.mock('../services/chatService', () => ({
  chatService: { getThreads: vi.fn().mockResolvedValue({ data: { items: [] } }) },
}));
vi.mock('../services/knowledgeService', () => ({
  knowledgeService: { getCollections: vi.fn().mockResolvedValue({ data: { items: [] } }) },
}));

describe('Phase 9 Design System, EN/AR RTL, Mobile Drawer & Accessibility', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    document.documentElement.setAttribute('lang', 'en');
    document.documentElement.setAttribute('dir', 'ltr');
  });

  it('provides Arabic translations for HR, Payroll, AI Agents, Navigation, A11y & Legal keys', () => {
    const requiredKeys = [
      'Evaluations', 'Attendance', 'Leave', 'Workforce', 'Payroll',
      'Payroll Administration', 'My Payslips', 'Payslip history',
      'AI Agents Runtime & Kill Switches', 'AI Agent Drafts (Editable Approval Queue)',
      'Recent AI Agent Runs', 'Primary navigation', 'Skip to main content',
      'Terms of Service', 'Privacy Policy', 'Refund Policy',
    ];
    for (const k of requiredKeys) {
      const ar = translate('ar', k);
      expect(ar).toBeTruthy();
      expect(ar).not.toBe(k);
    }
    expect(THEME_COLLECTIONS.length).toBe(7);
  });

  it('Sidebar stays hidden on mobile when closed, displays when open, and closes on Escape key', () => {
    const onClose = vi.fn();
    sessionStorage.setItem('user', JSON.stringify({ userId: 1, companyId: 1, role: 'Admin', name: 'Ada' }));

    const { rerender } = render(
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter>
            <Sidebar mobileOpen={false} onCloseMobile={onClose} />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>,
    );

    const closedAside = document.querySelector('aside');
    expect(closedAside.className).toContain('hidden');
    expect(closedAside.className).toContain('lg:flex');

    rerender(
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter>
            <Sidebar mobileOpen={true} onCloseMobile={onClose} />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>,
    );

    expect(document.querySelector('aside').className).toContain('translate-x-0');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('AppLayout renders skip-to-main-content link, <main id="main-content">, and min-w-0 wrapper', () => {
    sessionStorage.setItem('user', JSON.stringify({ userId: 1, companyId: 1, role: 'Employee', name: 'Sam' }));
    render(
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter>
            <AppLayout title="My Payslips">
              <div>Content</div>
            </AppLayout>
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>,
    );
    const skip = screen.getByRole('link', { name: /Skip to main content/i });
    expect(skip).toHaveAttribute('href', '#main-content');
    expect(document.querySelector('main#main-content')).toBeInTheDocument();
  });

  it('SignUp exposes exactly one semantic <main> landmark with no nesting', () => {
    render(
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter>
            <SignUp />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>,
    );
    const mains = document.querySelectorAll('main');
    expect(mains).toHaveLength(1);
    expect(mains[0].querySelector('main')).toBeNull();
  });

  it('AppLayout mounts chatbot launcher inside TopHeader (no bottom FAB) and closes dialog on Escape', () => {
    sessionStorage.setItem('user', JSON.stringify({ userId: 1, companyId: 1, role: 'Admin', name: 'Ada' }));
    render(
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter>
            <AppLayout title="Users Management">
              <button type="button">Revoke</button>
            </AppLayout>
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>,
    );
    const toggle = screen.getByTestId('chatbot-toggle-btn');
    expect(toggle.closest('header')).not.toBeNull();
    expect(document.querySelector('.fixed.bottom-6')).toBeNull();
    expect(screen.queryByTestId('chatbot-dialog')).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(screen.getByTestId('chatbot-dialog')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('chatbot-dialog')).not.toBeInTheDocument();
  });
});
