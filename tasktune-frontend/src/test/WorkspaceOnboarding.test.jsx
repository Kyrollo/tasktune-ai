import { describe, expect, it, vi, beforeEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import WorkspaceOnboarding from '../pages/onboarding/WorkspaceOnboarding';
import { onboardingService } from '../services/onboardingService';

const mockEstablishSession = vi.fn();
const mockNavigate = vi.fn();

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    establishSession: mockEstablishSession,
  }),
}));

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

describe('WorkspaceOnboarding wizard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows Available Plans with Monthly/Annual toggle and BYOK messaging, and provisions workspace', async () => {
    vi.spyOn(onboardingService, 'getPlans').mockResolvedValueOnce({
      data: {
        items: [
          {
            planId: 1,
            code: 'starter',
            name: 'Starter',
            description: 'Team basics',
            monthlyPriceCents: 4900,
            annualPriceCents: 49000,
            currency: 'USD',
            maxUsers: 15,
            maxStorageBytes: 5 * 1024 * 1024 * 1024,
            byokRequired: true,
            features: [{ featureCode: 'ai.chat', isEnabled: true }],
          },
          {
            planId: 2,
            code: 'growth',
            name: 'Growth',
            description: 'BYOK multi-agent scale',
            monthlyPriceCents: 19900,
            annualPriceCents: 199000,
            currency: 'USD',
            maxUsers: 75,
            maxStorageBytes: 25 * 1024 * 1024 * 1024,
            byokRequired: true,
            features: [{ featureCode: 'ai.chat', isEnabled: true }],
          },
        ],
      },
    });
    const createSpy = vi.spyOn(onboardingService, 'createWorkspace').mockResolvedValueOnce({
      data: {
        companyId: 42,
        companyName: 'Orbit Robotics',
        planCode: 'growth',
        session: {
          accessToken: 'jwt-123',
          refreshToken: 'ref-123',
          user: { userId: 99, role: 'CEO' },
        },
      },
    });
    mockEstablishSession.mockResolvedValueOnce({ id: 99, role: 'CEO' });

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <WorkspaceOnboarding />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Available Plans')).toBeInTheDocument();
    expect(screen.getByText(/Bring Your Own Key \(BYOK\)/i)).toBeInTheDocument();
    expect(screen.queryByText(/unlimited tokens/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Annual/i }));
    await user.type(screen.getByLabelText(/Company Name/i), 'Orbit Robotics');
    await user.click(screen.getByRole('button', { name: /Continue/i }));

    await user.type(screen.getByLabelText(/First Name/i), 'Nour');
    await user.type(screen.getByLabelText(/Last Name/i), 'Adel');
    await user.type(screen.getByLabelText(/Work Email/i), 'nour@orbit.io');
    await user.type(screen.getByLabelText(/Password \(12\+ characters\)/i), 'short');
    await user.type(screen.getByLabelText(/Confirm Password/i), 'short');
    await user.click(screen.getByRole('button', { name: /Continue/i }));

    expect(screen.getByRole('alert')).toHaveTextContent(/at least 12 characters/i);

    await user.clear(screen.getByLabelText(/Password \(12\+ characters\)/i));
    await user.clear(screen.getByLabelText(/Confirm Password/i));
    await user.type(screen.getByLabelText(/Password \(12\+ characters\)/i), 'StrongPass#2026!');
    await user.type(screen.getByLabelText(/Confirm Password/i), 'StrongPass#2026!');
    await user.click(screen.getByRole('button', { name: /Continue/i }));

    await user.click(screen.getByRole('button', { name: /Launch Workspace/i }));

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          companyName: 'Orbit Robotics',
          email: 'nour@orbit.io',
          planCode: 'growth',
          billingInterval: 'annual',
        }),
      );
      expect(mockEstablishSession).toHaveBeenCalled();
      expect(mockNavigate).toHaveBeenCalledWith('/executive', { replace: true });
    });
  });
});
