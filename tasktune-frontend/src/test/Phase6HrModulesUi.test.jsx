import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '../contexts/ThemeContext';
import { AuthProvider } from '../contexts/AuthContext';
import AttendanceCenter from '../pages/shared/AttendanceCenter';
import LeaveCenter from '../pages/shared/LeaveCenter';
import HRWorkforceCenter from '../pages/shared/HRWorkforceCenter';
import MyEvaluations from '../pages/employee/MyEvaluations';
import { attendanceService } from '../services/attendanceService';
import { leaveService } from '../services/leaveService';
import { hrWorkforceService } from '../services/hrWorkforceService';
import { evaluationService } from '../services/evaluationService';
import { userService } from '../services/userService';

vi.mock('../services/attendanceService', () => ({
  attendanceService: {
    getToday: vi.fn(),
    clockIn: vi.fn(),
    clockOut: vi.fn(),
    getMyTimesheet: vi.fn(),
    getTeamAttendance: vi.fn(),
    getShifts: vi.fn(),
    getCorrections: vi.fn(),
    createCorrection: vi.fn(),
    decideCorrection: vi.fn(),
    createShift: vi.fn(),
    assignShift: vi.fn(),
    generateSchedule: vi.fn(),
    reconcileMissed: vi.fn(),
  },
}));
vi.mock('../services/leaveService', () => ({
  leaveService: {
    getTypes: vi.fn(),
    getMyBalances: vi.fn(),
    getMyRequests: vi.fn(),
    getHolidays: vi.fn(),
    getCalendarSettings: vi.fn(),
    getApprovalInbox: vi.fn(),
    createRequest: vi.fn(),
    decideRequest: vi.fn(),
    cancelRequest: vi.fn(),
  },
}));
vi.mock('../services/hrWorkforceService', () => ({
  hrWorkforceService: {
    getSummary: vi.fn(),
    getApplicants: vi.fn(),
    getOnboarding: vi.fn(),
    getGoals: vi.fn(),
    getExpenses: vi.fn(),
    getAssets: vi.fn(),
    assignAsset: vi.fn(),
    getBenefitPlans: vi.fn(),
    getBenefitEnrollments: vi.fn(),
  },
}));
vi.mock('../services/evaluationService', () => ({
  evaluationService: {
    getMyEvaluations: vi.fn(),
    getEmployeeReviews: vi.fn(),
    createEmployeeReview: vi.fn(),
    acknowledgeEmployeeReview: vi.fn(),
  },
}));
vi.mock('../services/userService', () => ({
  userService: { getUsers: vi.fn().mockResolvedValue({ data: { items: [] } }) },
}));

function renderPage(node, user) {
  sessionStorage.setItem('user', JSON.stringify(user));
  return render(
    <ThemeProvider>
      <AuthProvider>
        <MemoryRouter>{node}</MemoryRouter>
      </AuthProvider>
    </ThemeProvider>,
  );
}

describe('Phase 6 HR Modules UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    localStorage.clear();
    userService.getUsers.mockResolvedValue({ data: { items: [] } });
  });

  it('AttendanceCenter renders clock-in and correction approval queue', async () => {
    attendanceService.getToday.mockResolvedValue({
      data: { workDate: '2026-12-31', timeZoneId: 'Africa/Cairo', shiftAssigned: true, canClockIn: true, canClockOut: false, shift: { shiftName: 'Day', startTime: '09:00', endTime: '17:00', breakMinutes: 60, graceMinutes: 10 } },
    });
    attendanceService.getMyTimesheet.mockResolvedValue({
      data: { items: [{ attendanceRecordId: 5, workDate: '2026-12-30', status: 'late', lateMinutes: 15, earlyLeaveMinutes: 0, workedMinutes: 420 }], summary: { recordedDays: 1, lateDays: 1, earlyLeaveDays: 0, totalWorkedMinutes: 420 } },
    });
    attendanceService.getTeamAttendance.mockResolvedValue({ data: { items: [], summary: {} } });
    attendanceService.getCorrections.mockResolvedValue({
      data: { items: [{ correctionId: 12, userId: 7, employeeName: 'Mona Dev', workDate: '2026-12-30', reason: 'VPN drop', status: 'pending' }] },
    });
    attendanceService.decideCorrection.mockResolvedValue({ data: { correctionId: 12, status: 'approved' } });

    renderPage(<AttendanceCenter />, { userId: 2, companyId: 1, role: 'Supervisor', name: 'Sam Sup' });

    expect(await screen.findByTestId('attendance-corrections-panel')).toBeInTheDocument();
    expect(screen.getByText(/Mona Dev/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('approve-correction-12'));
    await waitFor(() => {
      expect(attendanceService.decideCorrection).toHaveBeenCalledWith(12, { approve: true });
    });
  });

  it('LeaveCenter loads balances, requests and approval inbox', async () => {
    leaveService.getTypes.mockResolvedValue({ data: { items: [{ leaveTypeId: 1, code: 'annual', name: 'Annual' }] } });
    leaveService.getMyBalances.mockResolvedValue({ data: { items: [{ leaveBalanceId: 1, leaveType: 'Annual', allocatedDays: 21, carriedOverDays: 0, usedDays: 3, pendingDays: 1, availableDays: 17 }] } });
    leaveService.getMyRequests.mockResolvedValue({ data: { items: [] } });
    leaveService.getHolidays.mockResolvedValue({ data: { items: [] } });
    leaveService.getCalendarSettings.mockResolvedValue({ data: { weekendDays: [5, 6], timeZoneId: 'Africa/Cairo' } });
    leaveService.getApprovalInbox.mockResolvedValue({ data: { items: [] } });

    renderPage(<LeaveCenter />, { userId: 2, companyId: 1, role: 'Supervisor', name: 'Sam Sup' });
    expect(await screen.findByText('17.0')).toBeInTheDocument();
  });

  it('HRWorkforceCenter assigns asset via inline control without window.prompt', async () => {
    hrWorkforceService.getSummary.mockResolvedValue({ data: { applicantsInPipeline: 0, openOnboardingTasks: 0, pendingExpenseClaims: 0, activeGoals: 0, myAssignedAssets: 0 } });
    hrWorkforceService.getApplicants.mockResolvedValue({ data: { items: [] } });
    hrWorkforceService.getOnboarding.mockResolvedValue({ data: { items: [] } });
    hrWorkforceService.getGoals.mockResolvedValue({ data: { items: [] } });
    hrWorkforceService.getExpenses.mockResolvedValue({ data: { items: [] } });
    hrWorkforceService.getAssets.mockResolvedValue({ data: { items: [{ companyAssetId: 9, assetTag: 'LAP-9', name: 'ThinkPad', category: 'Hardware', status: 'available' }] } });
    hrWorkforceService.getBenefitPlans.mockResolvedValue({ data: { items: [] } });
    hrWorkforceService.getBenefitEnrollments.mockResolvedValue({ data: { items: [] } });
    hrWorkforceService.assignAsset.mockResolvedValue({ data: { companyAssetId: 9, status: 'assigned' } });

    const promptSpy = vi.spyOn(window, 'prompt');
    renderPage(<HRWorkforceCenter />, { userId: 4, companyId: 1, role: 'HR', name: 'Hana HR' });
    fireEvent.click(await screen.findByRole('button', { name: 'Assets' }));
    fireEvent.change(await screen.findByTestId('asset-assign-input-9'), { target: { value: '1' } });
    fireEvent.click(screen.getByTestId('asset-assign-btn-9'));
    await waitFor(() => expect(hrWorkforceService.assignAsset).toHaveBeenCalledWith(9, 1));
    expect(promptSpy).not.toHaveBeenCalled();
  });

  it('MyEvaluations allows evaluated employee to acknowledge periodic review', async () => {
    evaluationService.getMyEvaluations.mockResolvedValue({ data: [] });
    evaluationService.getEmployeeReviews.mockResolvedValue({
      data: {
        items: [{ reviewId: 3, employeeUserId: 1, employeeName: 'Alpha Emp', reviewerName: 'Alpha Sup', reviewPeriod: '2026-Q4', overallScore: 91, summary: 'Great quarter', status: 'submitted' }],
      },
    });
    evaluationService.acknowledgeEmployeeReview.mockResolvedValue({ data: { reviewId: 3, status: 'acknowledged' } });

    renderPage(<MyEvaluations />, { userId: 1, companyId: 1, role: 'Employee', name: 'Alpha Emp' });
    expect(await screen.findByTestId('employee-reviews-panel')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('ack-review-3'));
    await waitFor(() => expect(evaluationService.acknowledgeEmployeeReview).toHaveBeenCalledWith(3));
  });
});
