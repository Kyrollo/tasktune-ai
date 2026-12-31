import { lazy, Suspense } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from './contexts/AuthContext';

import Landing from './pages/Landing';
import Login from './pages/auth/Login';
import SignUp from './pages/auth/SignUp';
import ForgotPassword from './pages/auth/ForgotPassword';
import AcceptInvitation from './pages/auth/AcceptInvitation';
import VerifyEmail from './pages/auth/VerifyEmail';
import PlatformLogin from './pages/auth/PlatformLogin';

const WorkspaceOnboarding = lazy(() => import('./pages/onboarding/WorkspaceOnboarding'));
const EmployeeDashboard = lazy(() => import('./pages/employee/Dashboard'));
const TaskDetails = lazy(() => import('./pages/employee/TaskDetails'));
const SubmitProgress = lazy(() => import('./pages/employee/SubmitProgress'));
const MyEvaluations = lazy(() => import('./pages/employee/MyEvaluations'));
const SupervisorDashboard = lazy(() => import('./pages/supervisor/Dashboard'));
const TaskReview = lazy(() => import('./pages/supervisor/TaskReview'));
const ExecutiveDashboard = lazy(() => import('./pages/executive/Dashboard'));
const Reports = lazy(() => import('./pages/executive/Reports'));
const HRDashboard = lazy(() => import('./pages/hr/Dashboard'));
const CommunicationCenter = lazy(() => import('./pages/hr/CommunicationCenter'));
const Projects = lazy(() => import('./pages/core/Projects'));
const ProjectDetails = lazy(() => import('./pages/core/ProjectDetails'));
const TasksManagement = lazy(() => import('./pages/core/TasksManagement'));
const UsersManagement = lazy(() => import('./pages/admin/UsersManagement'));
const AIControlPanel = lazy(() => import('./pages/admin/AIControlPanel'));
const RoleMatrix = lazy(() => import('./pages/admin/RoleMatrix'));
const AuditLogs = lazy(() => import('./pages/admin/AuditLogs'));
const UsageAndBilling = lazy(() => import('./pages/admin/UsageAndBilling'));
const SecurityCenter = lazy(() => import('./pages/admin/SecurityCenter'));
const PlatformConsole = lazy(() => import('./pages/admin/PlatformConsole'));
const OrgChart = lazy(() => import('./pages/shared/OrgChart'));
const EmployeeProfile = lazy(() => import('./pages/shared/EmployeeProfile'));
const Notifications = lazy(() => import('./pages/shared/Notifications'));
const KnowledgeBase = lazy(() => import('./pages/shared/KnowledgeBase'));
const AttendanceCenter = lazy(() => import('./pages/shared/AttendanceCenter'));
const LeaveCenter = lazy(() => import('./pages/shared/LeaveCenter'));
const PayrollCenter = lazy(() => import('./pages/shared/PayrollCenter'));
const HRWorkforceCenter = lazy(() => import('./pages/shared/HRWorkforceCenter'));
const Settings = lazy(() => import('./pages/shared/Settings'));
const FrozenWorkspace = lazy(() => import('./pages/shared/FrozenWorkspace'));
const LegalDocument = lazy(() => import('./pages/legal/LegalDocument'));

function PageLoader() {
  return (
    <div className="min-h-screen bg-bg flex items-center justify-center text-sm text-text-secondary">
      Loading workspace...
    </div>
  );
}

function ProtectedRoute({ children, allowedRoles, platformAdminOnly = false, allowSuspended = false }) {
  const { user, bootstrapping, getDefaultRoute, canAccessRoute, permissions, permissionsLoaded } = useAuth();
  const location = useLocation();

  if (bootstrapping) return <PageLoader />;
  if (!user) return <Navigate to={platformAdminOnly ? '/platform/login' : '/login'} replace />;
  if (!user.isPlatformAdmin && user.isWorkspaceSuspended) {
    return allowSuspended ? children : <Navigate to="/workspace-suspended" replace />;
  }
  if (allowSuspended && !user.isWorkspaceSuspended) {
    return <Navigate to={getDefaultRoute()} replace />;
  }
  if (user.requiresMfaSetup && location.pathname !== '/settings') {
    return <Navigate to="/settings" replace state={{ mfaSetupRequired: true }} />;
  }
  if (platformAdminOnly) {
    return user.isPlatformAdmin ? children : <Navigate to={getDefaultRoute()} replace />;
  }
  if (user.isPlatformAdmin && location.pathname !== '/settings') {
    return <Navigate to="/platform" replace />;
  }

  const hasRoleAccess = !allowedRoles || allowedRoles.includes(user.role);
  const canUsePermissionFallback = !!allowedRoles && !hasRoleAccess;

  if (canUsePermissionFallback && !permissionsLoaded) {
    return <PageLoader />;
  }

  const hasPermissionAccess =
    canUsePermissionFallback &&
    permissions.length > 0 &&
    canAccessRoute(location.pathname);

  if (!hasRoleAccess && !hasPermissionAccess) {
    return <Navigate to={getDefaultRoute()} replace />;
  }

  return children;
}

export default function App() {
  return (
    <Suspense fallback={<PageLoader />}>
      <Routes>
        {/* Public */}
        <Route path="/" element={<Landing />} />
        <Route path="/contact" element={<Landing focusContact />} />
        <Route path="/login" element={<Login />} />
        <Route path="/signup" element={<SignUp />} />
        <Route path="/accept-invitation" element={<AcceptInvitation />} />
        <Route path="/onboarding" element={<WorkspaceOnboarding />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ForgotPassword />} />
        <Route path="/verify-email" element={<VerifyEmail />} />
        <Route path="/terms" element={<LegalDocument type="terms" />} />
        <Route path="/privacy" element={<LegalDocument type="privacy" />} />
        <Route path="/refund" element={<LegalDocument type="refund" />} />
        <Route path="/platform/login" element={<PlatformLogin />} />

        {/* Protected */}
        <Route path="/dashboard" element={<ProtectedRoute><EmployeeDashboard /></ProtectedRoute>} />
        <Route path="/tasks/:id" element={<ProtectedRoute><TaskDetails /></ProtectedRoute>} />
        <Route path="/tasks/:id/submit" element={<ProtectedRoute><SubmitProgress /></ProtectedRoute>} />
        <Route path="/evaluations" element={<ProtectedRoute><MyEvaluations /></ProtectedRoute>} />
        <Route path="/supervisor" element={<ProtectedRoute allowedRoles={['Supervisor', 'Manager', 'CEO', 'Admin']}><SupervisorDashboard /></ProtectedRoute>} />
        <Route path="/supervisor/review/:id" element={<ProtectedRoute allowedRoles={['Supervisor', 'Manager', 'CEO', 'Admin']}><TaskReview /></ProtectedRoute>} />
        <Route path="/executive" element={<ProtectedRoute allowedRoles={['Manager', 'CEO', 'Admin']}><ExecutiveDashboard /></ProtectedRoute>} />
        <Route path="/reports" element={<ProtectedRoute allowedRoles={['Supervisor', 'Manager', 'CEO', 'HR', 'Admin']}><Reports /></ProtectedRoute>} />
        <Route path="/hr" element={<ProtectedRoute allowedRoles={['HR', 'CEO', 'Admin']}><HRDashboard /></ProtectedRoute>} />
        <Route path="/hr/communications" element={<ProtectedRoute allowedRoles={['HR', 'CEO', 'Admin']}><CommunicationCenter /></ProtectedRoute>} />
        <Route path="/projects" element={<ProtectedRoute><Projects /></ProtectedRoute>} />
        <Route path="/projects/:id" element={<ProtectedRoute><ProjectDetails /></ProtectedRoute>} />
        <Route path="/tasks-management" element={<ProtectedRoute><TasksManagement /></ProtectedRoute>} />
        <Route path="/knowledge" element={<ProtectedRoute><KnowledgeBase /></ProtectedRoute>} />
        <Route path="/leave" element={<ProtectedRoute><LeaveCenter /></ProtectedRoute>} />
        <Route path="/attendance" element={<ProtectedRoute><AttendanceCenter /></ProtectedRoute>} />
        <Route path="/workforce" element={<ProtectedRoute><HRWorkforceCenter /></ProtectedRoute>} />
        <Route path="/payroll" element={<ProtectedRoute><PayrollCenter /></ProtectedRoute>} />
        <Route path="/admin/users" element={<ProtectedRoute allowedRoles={['Admin', 'CEO']}><UsersManagement /></ProtectedRoute>} />
        <Route path="/admin/ai" element={<ProtectedRoute allowedRoles={['Admin', 'CEO']}><AIControlPanel /></ProtectedRoute>} />
        <Route path="/admin/roles" element={<ProtectedRoute allowedRoles={['Admin', 'CEO']}><RoleMatrix /></ProtectedRoute>} />
        <Route path="/admin/audit" element={<ProtectedRoute allowedRoles={['Admin', 'Manager', 'CEO']}><AuditLogs /></ProtectedRoute>} />
        <Route path="/admin/billing" element={<ProtectedRoute allowedRoles={['Admin', 'CEO']}><UsageAndBilling /></ProtectedRoute>} />
        <Route path="/admin/security" element={<ProtectedRoute allowedRoles={['Admin', 'CEO']}><SecurityCenter /></ProtectedRoute>} />
        <Route path="/platform" element={<ProtectedRoute platformAdminOnly><PlatformConsole /></ProtectedRoute>} />
        <Route path="/directory" element={<ProtectedRoute><OrgChart /></ProtectedRoute>} />
        <Route path="/profile/:id" element={<ProtectedRoute><EmployeeProfile /></ProtectedRoute>} />
        <Route path="/notifications" element={<ProtectedRoute><Notifications /></ProtectedRoute>} />
        <Route path="/settings" element={<ProtectedRoute><Settings /></ProtectedRoute>} />
        <Route path="/workspace-suspended" element={<ProtectedRoute allowSuspended><FrozenWorkspace /></ProtectedRoute>} />

        {/* Fallback */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
