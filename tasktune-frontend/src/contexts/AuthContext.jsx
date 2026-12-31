/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { authService } from '../services/authService';
import {
  persistAuth,
  clearAllAuthStorage,
  getAccessToken,
  purgeLegacyTokens,
  hasSessionHint,
  readStoredUserProfile,
  onAuthBroadcast,
} from '../utils/authStorage';
import api, { refreshAccessToken } from '../services/api';
import { ROLE_NAME_MAP, ROLE_BYTE_MAP } from '../constants/enums';

const AuthContext = createContext(null);

const normalizeRole = (role) =>
  typeof role === 'number' ? (ROLE_NAME_MAP[role] || 'Employee') : (role || 'Employee');

const readTokenClaims = (token) => {
  try {
    const encoded = token?.split('.')?.[1];
    if (!encoded) return false;
    const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const claims = JSON.parse(new TextDecoder().decode(bytes));
    return claims;
  } catch {
    return {};
  }
};

export const normalizeAuthUser = (u, token = getAccessToken()) => {
  if (!u) return null;
  const role = normalizeRole(u.role);
  const claims = readTokenClaims(token) || {};
  const isPlatformAdmin =
    claims.platform_admin === true ||
    claims.platform_admin === 'true' ||
    claims.scope === 'platform_admin';
  const mfaAuthenticated =
    claims.mfa === true ||
    claims.mfa === 'true' ||
    claims.mfaVerified === true;
  const requiresMfaSetup =
    (isPlatformAdmin || ['HR', 'CEO', 'Admin'].includes(role)) && !mfaAuthenticated;
  const lifecycleState = u.lifecycleState ? String(u.lifecycleState).toLowerCase() : null;
  const isWorkspaceSuspended = !isPlatformAdmin && lifecycleState === 'suspended';
  const canExport = typeof u.canExport === 'boolean' ? u.canExport : ['Admin', 'CEO'].includes(role);
  return {
    id: u.userId ?? u.id,
    companyId: u.companyId ?? claims.companyId ?? null,
    companyName: u.companyName || null,
    name: u.fullName || u.name || `${u.firstName || ''} ${u.lastName || ''}`.trim() || 'User',
    email: u.email || '',
    role,
    avatar: u.avatar || null,
    isPlatformAdmin,
    mfaAuthenticated,
    requiresMfaSetup,
    lifecycleState,
    lifecycleReason: u.lifecycleReason || null,
    suspensionCategory: u.suspensionCategory || null,
    subscriptionStatus: u.subscriptionStatus || null,
    suspendedAt: u.suspendedAt || null,
    canExport,
    isWorkspaceSuspended,
  };
};

const PAGE_NAV_MAP = {
  Dashboard: {
    Employee: { label: 'Dashboard', path: '/dashboard', icon: 'LayoutDashboard' },
    Supervisor: { label: 'Dashboard', path: '/supervisor', icon: 'LayoutDashboard' },
    Manager: { label: 'Executive Dashboard', path: '/executive', icon: 'LayoutDashboard' },
    CEO: { label: 'Executive Dashboard', path: '/executive', icon: 'LayoutDashboard' },
    HR: { label: 'HR Dashboard', path: '/hr', icon: 'LayoutDashboard' },
    Admin: { label: 'Admin Dashboard', path: '/admin/users', icon: 'LayoutDashboard' },
  },
  Tasks: { _default: { label: 'Tasks Management', path: '/tasks-management', icon: 'ListTodo' } },
  Projects: { _default: { label: 'Projects', path: '/projects', icon: 'FolderKanban' } },
  Reports: { _default: { label: 'Reports', path: '/reports', icon: 'BarChart3' } },
  'HR Communications': { _default: { label: 'Communication Center', path: '/hr/communications', icon: 'MessageSquare' } },
  'Users Management': { _default: { label: 'Users Management', path: '/admin/users', icon: 'Users' } },
  'Role Matrix': { _default: { label: 'Role Matrix', path: '/admin/roles', icon: 'Shield' } },
  'AI Control': { _default: { label: 'AI Control Panel', path: '/admin/ai', icon: 'Brain' } },
  'Audit Logs': { _default: { label: 'Audit Logs', path: '/admin/audit', icon: 'FileText' } },
  'Billing & Usage': {
    CEO: { label: 'Billing & Usage', path: '/admin/billing', icon: 'CreditCard' },
    Admin: { label: 'Billing & Usage', path: '/admin/billing', icon: 'CreditCard' },
  },
  'Security Center': {
    CEO: { label: 'Security Center', path: '/admin/security', icon: 'ShieldCheck' },
    Admin: { label: 'Security Center', path: '/admin/security', icon: 'ShieldCheck' },
  },
  'Knowledge Base': { _default: { label: 'Knowledge Base', path: '/knowledge', icon: 'BookOpen' } },
  Attendance: { _default: { label: 'Attendance', path: '/attendance', icon: 'Clock3' } },
  Leave: { _default: { label: 'Leave', path: '/leave', icon: 'CalendarDays' } },
  Workforce: { _default: { label: 'Workforce', path: '/workforce', icon: 'BriefcaseBusiness' } },
  Payroll: { _default: { label: 'Payroll', path: '/payroll', icon: 'Wallet' } },
  Evaluations: { _default: { label: 'Evaluations', path: '/evaluations', icon: 'Star' } },
  Settings: { _default: { label: 'Settings', path: '/settings', icon: 'Settings' } },
};

const PAGE_ROUTES = {
  Dashboard: {
    Employee: ['/dashboard'],
    Supervisor: ['/supervisor'],
    Manager: ['/executive'],
    CEO: ['/executive'],
    HR: ['/hr'],
    Admin: ['/admin/users'],
  },
  Tasks: { _default: ['/tasks-management'] },
  Projects: { _default: ['/projects', '/projects/'] },
  Evaluations: { _default: ['/evaluations'] },
  Reports: { _default: ['/reports'] },
  'HR Communications': { _default: ['/hr/communications'] },
  'Users Management': { _default: ['/admin/users'] },
  'Role Matrix': { _default: ['/admin/roles'] },
  'AI Control': { _default: ['/admin/ai'] },
  'Audit Logs': { _default: ['/admin/audit'] },
  'Billing & Usage': { CEO: ['/admin/billing'], Admin: ['/admin/billing'] },
  'Security Center': { CEO: ['/admin/security'], Admin: ['/admin/security'] },
  'Knowledge Base': { _default: ['/knowledge'] },
  Leave: { _default: ['/leave'] },
  Attendance: { _default: ['/attendance'] },
  Workforce: { _default: ['/workforce'] },
  Payroll: { _default: ['/payroll'] },
  Settings: { _default: ['/settings'] },
};

const ALWAYS_ACCESSIBLE = [
  '/notifications', '/directory', '/knowledge', '/evaluations', '/tasks/', '/profile/',
  '/leave', '/attendance', '/workforce', '/payroll', '/settings',
];

const DEFAULT_ROUTE = {
  Employee: '/dashboard',
  Supervisor: '/supervisor',
  Manager: '/executive',
  CEO: '/executive',
  HR: '/hr',
  Admin: '/admin/users',
};

const FALLBACK_NAV = {
  Employee: [
    { label: 'Dashboard', path: '/dashboard', icon: 'LayoutDashboard' },
    { label: 'Projects', path: '/projects', icon: 'FolderKanban' },
    { label: 'Tasks Management', path: '/tasks-management', icon: 'ListTodo' },
    { label: 'Knowledge Base', path: '/knowledge', icon: 'BookOpen' },
    { label: 'Org Directory', path: '/directory', icon: 'Building2' },
    { label: 'Notifications', path: '/notifications', icon: 'Bell' },
    { label: 'Settings', path: '/settings', icon: 'Settings' },
  ],
  Supervisor: [
    { label: 'Dashboard', path: '/supervisor', icon: 'LayoutDashboard' },
    { label: 'My Tasks', path: '/dashboard', icon: 'CheckSquare' },
    { label: 'Tasks Management', path: '/tasks-management', icon: 'ListTodo' },
    { label: 'Knowledge Base', path: '/knowledge', icon: 'BookOpen' },
    { label: 'Projects', path: '/projects', icon: 'FolderKanban' },
    { label: 'Reports', path: '/reports', icon: 'BarChart3' },
    { label: 'Org Directory', path: '/directory', icon: 'Building2' },
    { label: 'Notifications', path: '/notifications', icon: 'Bell' },
    { label: 'Settings', path: '/settings', icon: 'Settings' },
  ],
  Manager: [
    { label: 'Executive Dashboard', path: '/executive', icon: 'LayoutDashboard' },
    { label: 'Projects', path: '/projects', icon: 'FolderKanban' },
    { label: 'Tasks Management', path: '/tasks-management', icon: 'ListTodo' },
    { label: 'Knowledge Base', path: '/knowledge', icon: 'BookOpen' },
    { label: 'Reports', path: '/reports', icon: 'BarChart3' },
    { label: 'Org Directory', path: '/directory', icon: 'Building2' },
    { label: 'Audit Logs', path: '/admin/audit', icon: 'FileText' },
    { label: 'Notifications', path: '/notifications', icon: 'Bell' },
    { label: 'Settings', path: '/settings', icon: 'Settings' },
  ],
  CEO: [
    { label: 'Executive Dashboard', path: '/executive', icon: 'LayoutDashboard' },
    { label: 'Projects', path: '/projects', icon: 'FolderKanban' },
    { label: 'Tasks Management', path: '/tasks-management', icon: 'ListTodo' },
    { label: 'Knowledge Base', path: '/knowledge', icon: 'BookOpen' },
    { label: 'Reports', path: '/reports', icon: 'BarChart3' },
    { label: 'Communication Center', path: '/hr/communications', icon: 'MessageSquare' },
    { label: 'Users Management', path: '/admin/users', icon: 'Users' },
    { label: 'AI Control Panel', path: '/admin/ai', icon: 'Brain' },
    { label: 'Role Matrix', path: '/admin/roles', icon: 'Shield' },
    { label: 'Billing & Usage', path: '/admin/billing', icon: 'CreditCard' },
    { label: 'Security Center', path: '/admin/security', icon: 'ShieldCheck' },
    { label: 'Org Directory', path: '/directory', icon: 'Building2' },
    { label: 'Audit Logs', path: '/admin/audit', icon: 'FileText' },
    { label: 'Notifications', path: '/notifications', icon: 'Bell' },
    { label: 'Settings', path: '/settings', icon: 'Settings' },
  ],
  HR: [
    { label: 'HR Dashboard', path: '/hr', icon: 'LayoutDashboard' },
    { label: 'Communication Center', path: '/hr/communications', icon: 'MessageSquare' },
    { label: 'Knowledge Base', path: '/knowledge', icon: 'BookOpen' },
    { label: 'Reports', path: '/reports', icon: 'BarChart3' },
    { label: 'Org Directory', path: '/directory', icon: 'Building2' },
    { label: 'Notifications', path: '/notifications', icon: 'Bell' },
    { label: 'Settings', path: '/settings', icon: 'Settings' },
  ],
  Admin: [
    { label: 'Users Management', path: '/admin/users', icon: 'Users' },
    { label: 'Projects', path: '/projects', icon: 'FolderKanban' },
    { label: 'Tasks Management', path: '/tasks-management', icon: 'ListTodo' },
    { label: 'Knowledge Base', path: '/knowledge', icon: 'BookOpen' },
    { label: 'AI Control Panel', path: '/admin/ai', icon: 'Brain' },
    { label: 'Role Matrix', path: '/admin/roles', icon: 'Shield' },
    { label: 'Billing & Usage', path: '/admin/billing', icon: 'CreditCard' },
    { label: 'Security Center', path: '/admin/security', icon: 'ShieldCheck' },
    { label: 'Org Directory', path: '/directory', icon: 'Building2' },
    { label: 'Audit Logs', path: '/admin/audit', icon: 'FileText' },
    { label: 'Notifications', path: '/notifications', icon: 'Bell' },
    { label: 'Settings', path: '/settings', icon: 'Settings' },
  ],
};

const DB_RESOURCE_MAP = {
  tasks: 'Tasks',
  projects: 'Projects',
  evaluations: 'Evaluations',
  reports: 'Reports',
  communications: 'HR Communications',
  users: 'Users Management',
  roles: 'Role Matrix',
  role_permissions: 'Role Matrix',
  audit: 'Audit Logs',
  ai: 'AI Control',
  billing: 'Billing & Usage',
  security: 'Security Center',
  knowledge: 'Knowledge Base',
  leave: 'Leave',
  attendance: 'Attendance',
  workforce: 'Workforce',
  payroll: 'Payroll',
  settings: 'Settings',
};

function buildNavFromPermissions(role, permissions) {
  const roleByte = ROLE_BYTE_MAP[role];
  const grantedPages = new Set(['Dashboard', 'Knowledge Base', 'Settings']);

  for (const p of permissions) {
    const matchesRole = p.role === undefined || p.role === roleByte;
    if (matchesRole && (p.action === 'access' || p.action === 'read') && p.canPerform) {
      const mappedName = DB_RESOURCE_MAP[p.resource] || p.resource;
      grantedPages.add(mappedName);
    }
  }

  const nav = [];
  const addedPaths = new Set();
  for (const pageName of Object.keys(PAGE_NAV_MAP)) {
    if (!grantedPages.has(pageName)) continue;
    const item = PAGE_NAV_MAP[pageName][role] || PAGE_NAV_MAP[pageName]._default;
    if (item && !addedPaths.has(item.path)) {
      nav.push(item);
      addedPaths.add(item.path);
    }
  }
  if (!addedPaths.has('/directory')) nav.push({ label: 'Org Directory', path: '/directory', icon: 'Building2' });
  if (!addedPaths.has('/notifications')) nav.push({ label: 'Notifications', path: '/notifications', icon: 'Bell' });
  if (!addedPaths.has('/settings') && grantedPages.has('Settings')) {
    nav.push({ label: 'Settings', path: '/settings', icon: 'Settings' });
  }
  return nav;
}

function buildAllowedRoutes(role, permissions) {
  const roleByte = ROLE_BYTE_MAP[role];
  const routes = new Set(ALWAYS_ACCESSIBLE);
  for (const p of permissions) {
    const matchesRole = p.role === undefined || p.role === roleByte;
    if (matchesRole && (p.action === 'access' || p.action === 'read') && p.canPerform) {
      const mappedName = DB_RESOURCE_MAP[p.resource] || p.resource;
      const routeMap = PAGE_ROUTES[mappedName] || PAGE_ROUTES[p.resource];
      if (routeMap) {
        const pageRoutes = routeMap[role] || routeMap._default || [];
        for (const r of pageRoutes) routes.add(r);
      }
    }
  }
  return routes;
}

function readStoredUser() {
  purgeLegacyTokens();
  const profile = readStoredUserProfile();
  if (!profile) return null;
  return normalizeAuthUser(profile, getAccessToken());
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => readStoredUser());
  const [bootstrapping, setBootstrapping] = useState(() => !getAccessToken() && hasSessionHint());
  const [permissions, setPermissions] = useState([]);
  const [permissionsLoaded, setPermissionsLoaded] = useState(false);
  const [entitlements, setEntitlements] = useState(null);
  const [workspaces, setWorkspaces] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const refreshSessionStatus = useCallback(async (fallbackUser = null) => {
    try {
      const { data } = await authService.getSessionStatus();
      if (data && typeof data === 'object') {
        const merged = normalizeAuthUser({ ...(fallbackUser || {}), ...data }, getAccessToken());
        persistAuth({ accessToken: getAccessToken(), user: merged }, true);
        setUser(merged);
        return merged;
      }
      return fallbackUser;
    } catch {
      // Legacy .NET API does not implement /api/auth/session-status (404); keep existing user state.
      return fallbackUser;
    }
  }, []);

  const refreshWorkspaces = useCallback(async () => {
    try {
      const { data } = await authService.getWorkspaces();
      const items = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];
      setWorkspaces(items);
      return items;
    } catch {
      setWorkspaces([]);
      return [];
    }
  }, []);

  const refreshEntitlements = useCallback(async () => {
    try {
      const { data } = await api.get('/tenant/entitlements');
      setEntitlements(data || null);
      return data || null;
    } catch {
      setEntitlements(null);
      return null;
    }
  }, []);

  const fetchPermissions = useCallback(async (roleOverride) => {
    try {
      const { data } = await api.get('/role-permissions/me');
      const roleName = normalizeRole(data?.role || roleOverride || 'Employee');
      const roleByte = data?.roleId ?? ROLE_BYTE_MAP[roleName] ?? 0;
      const items = (Array.isArray(data) ? data : data?.items || []).map((item) => ({
        role: item.role ?? roleByte,
        resource: item.resource,
        action: item.action,
        canPerform: item.canPerform,
      }));
      setPermissions(items);
    } catch {
      setPermissions([]);
    } finally {
      setPermissionsLoaded(true);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthBroadcast((msg) => {
      if (msg?.type === 'logout') {
        clearAllAuthStorage({ broadcast: false });
        setUser(null);
        setPermissions([]);
        setEntitlements(null);
        setPermissionsLoaded(true);
      }
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        purgeLegacyTokens();
        let token = getAccessToken();
        let stored = readStoredUser();

        if (!token && hasSessionHint()) {
          try {
            const refreshed = await refreshAccessToken();
            if (cancelled) return;
            token = refreshed.accessToken;
            stored = normalizeAuthUser(refreshed.user || stored || {}, token);
          } catch {
            if (cancelled) return;
            clearAllAuthStorage({ broadcast: false });
            setUser(null);
            setPermissionsLoaded(true);
            return;
          }
        }

        if (token && stored) {
          const normalized = normalizeAuthUser(stored, token);
          setUser(normalized);
          if (normalized?.isPlatformAdmin) {
            setPermissions([]);
            setEntitlements(null);
            setWorkspaces([]);
            setPermissionsLoaded(true);
          } else if (normalized?.isWorkspaceSuspended) {
            setPermissions([]);
            setEntitlements(null);
            setWorkspaces([]);
            setPermissionsLoaded(true);
            refreshSessionStatus(normalized);
          } else {
            fetchPermissions(normalized.role);
            refreshEntitlements();
            refreshWorkspaces();
          }
        } else {
          setPermissionsLoaded(true);
        }
      } finally {
        if (!cancelled) setBootstrapping(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [fetchPermissions, refreshEntitlements, refreshWorkspaces, refreshSessionStatus]);

  const establishSession = useCallback(async (sessionData, rememberMe = true) => {
    const userData = normalizeAuthUser(sessionData?.user || sessionData, sessionData?.accessToken);
    persistAuth(
      {
        accessToken: sessionData?.accessToken,
        user: userData,
      },
      rememberMe
    );
    setUser(userData);
    setBootstrapping(false);
    if (userData?.isPlatformAdmin) {
      setPermissions([]);
      setEntitlements(null);
      setWorkspaces([]);
      setPermissionsLoaded(true);
    } else if (userData?.isWorkspaceSuspended) {
      setPermissions([]);
      setEntitlements(null);
      setWorkspaces([]);
      setPermissionsLoaded(true);
    } else {
      await Promise.all([fetchPermissions(userData?.role), refreshEntitlements(), refreshWorkspaces()]);
    }
    return userData;
  }, [fetchPermissions, refreshEntitlements, refreshWorkspaces]);

  const switchWorkspace = useCallback(async (targetCompanyId) => {
    const { data } = await authService.switchWorkspace(Number(targetCompanyId));
    return await establishSession(
      {
        accessToken: data?.accessToken,
        user: data?.user || {
          userId: data?.userId ?? user?.id,
          companyId: data?.companyId ?? Number(targetCompanyId),
          role: data?.role ?? user?.role,
          email: data?.email ?? user?.email,
          fullName: data?.fullName ?? user?.name,
        },
      },
      true,
    );
  }, [establishSession, user]);

  const login = useCallback(async (email, password, rememberMe = true, mfa = null, turnstileToken = null, companyId = null) => {
    setLoading(true);
    setError(null);
    try {
      const { data } = await authService.login(email, password, mfa, rememberMe, turnstileToken, companyId);
      if (data?.mfaRequired && !data?.accessToken) {
        const msg = data.message || 'MFA verification code required.';
        setError(msg);
        const wrapped = new Error(msg);
        wrapped.mfaRequired = true;
        throw wrapped;
      }
      return await establishSession(data, rememberMe);
    } catch (err) {
      if (err?.mfaRequired) throw err;
      const msg = err.response?.data?.message || 'Login failed. Please check your credentials.';
      setError(msg);
      const wrapped = new Error(msg);
      wrapped.mfaRequired = Boolean(err.response?.data?.mfaRequired);
      wrapped.challengeRequired = Boolean(err.response?.data?.challengeRequired || err.response?.data?.error === 'TURNSTILE_REQUIRED');
      throw wrapped;
    } finally {
      setLoading(false);
    }
  }, [establishSession]);

  const platformLogin = useCallback(async (email, password, mfa = null) => {
    setLoading(true);
    setError(null);
    try {
      const { data } = await authService.platformLogin(email, password, mfa);
      if (data?.mfaRequired && !data?.accessToken) {
        const msg = data.message || 'Platform administrator MFA verification is required.';
        setError(msg);
        const wrapped = new Error(msg);
        wrapped.mfaRequired = true;
        throw wrapped;
      }
      return await establishSession(data, false);
    } catch (err) {
      if (err?.mfaRequired) throw err;
      const msg = err.response?.data?.message || 'Operator login failed. Please check your credentials and MFA code.';
      setError(msg);
      const wrapped = new Error(msg);
      wrapped.mfaRequired = Boolean(err.response?.data?.mfaRequired);
      throw wrapped;
    } finally {
      setLoading(false);
    }
  }, [establishSession]);

  const logout = useCallback(async () => {
    try {
      if (user?.isPlatformAdmin) {
        await authService.platformLogout();
      } else {
        await authService.logout();
      }
    } catch {
      // Ignore logout transport failures and wipe local state cleanly.
    } finally {
      clearAllAuthStorage();
      setUser(null);
      setBootstrapping(false);
      setPermissions([]);
      setEntitlements(null);
      setWorkspaces([]);
      setPermissionsLoaded(false);
    }
  }, [user]);

  const hasPermission = useCallback((resource, action = 'access') => {
    if (!user) return false;
    if (user.role === 'Admin' || user.role === 'CEO') return true;
    const targetResource = String(resource || '').toLowerCase();
    const targetAction = String(action || 'access').toLowerCase();
    return permissions.some(
      (p) =>
        String(p.resource || '').toLowerCase() === targetResource &&
        String(p.action || '').toLowerCase() === targetAction &&
        Boolean(p.canPerform)
    );
  }, [user, permissions]);

  const hasFeature = useCallback((featureCode) => {
    if (!entitlements || !Array.isArray(entitlements.features)) return true;
    const match = entitlements.features.find((f) => f.featureCode === featureCode);
    return match ? Boolean(match.isEnabled ?? match.enabled) : Boolean(entitlements.hasActiveSubscription ?? true);
  }, [entitlements]);

  const getNav = useCallback(() => {
    if (!user) return [];
    if (!user.isPlatformAdmin && user.isWorkspaceSuspended) {
      return [];
    }
    if (user.requiresMfaSetup) {
      return [{ label: 'Account Settings', path: '/settings', icon: 'Settings' }];
    }
    if (user.isPlatformAdmin) {
      return [
        { label: 'Platform Console', path: '/platform', icon: 'Building2' },
        { label: 'Account Settings', path: '/settings', icon: 'Settings' },
      ];
    }
    const nav = permissions.length > 0
      ? buildNavFromPermissions(user.role, permissions)
      : [...(FALLBACK_NAV[user.role] || [])];
    const forcedByRole = {
      CEO: [
        { label: 'Communication Center', path: '/hr/communications', icon: 'MessageSquare' },
        { label: 'Users Management', path: '/admin/users', icon: 'Users' },
        { label: 'Role Matrix', path: '/admin/roles', icon: 'Shield' },
        { label: 'Billing & Usage', path: '/admin/billing', icon: 'CreditCard' },
        { label: 'Security Center', path: '/admin/security', icon: 'ShieldCheck' },
      ],
      Admin: [
        { label: 'Users Management', path: '/admin/users', icon: 'Users' },
        { label: 'Role Matrix', path: '/admin/roles', icon: 'Shield' },
        { label: 'Billing & Usage', path: '/admin/billing', icon: 'CreditCard' },
        { label: 'Security Center', path: '/admin/security', icon: 'ShieldCheck' },
      ],
    };
    for (const item of forcedByRole[user.role] || []) {
      if (!nav.some((entry) => entry.path === item.path)) nav.push(item);
    }
    // Phase 6 & 7: Enable Attendance, Leave, Workforce, Payroll (gated by hr.modules plan feature) & Evaluations.
    const hrEnabled = hasFeature('hr.modules');
    const hrPhaseItems = [
      { label: 'Evaluations', path: '/evaluations', icon: 'Star', show: true },
      { label: 'Attendance', path: '/attendance', icon: 'Clock3', show: hrEnabled },
      { label: 'Leave', path: '/leave', icon: 'CalendarDays', show: hrEnabled },
      { label: 'Workforce', path: '/workforce', icon: 'BriefcaseBusiness', show: hrEnabled },
      { label: 'Payroll', path: '/payroll', icon: 'Wallet', show: hrEnabled },
    ];
    for (const item of hrPhaseItems) {
      if (item.show && !nav.some((entry) => entry.path === item.path)) {
        nav.push({ label: item.label, path: item.path, icon: item.icon });
      }
    }
    return nav;
  }, [user, permissions, hasFeature]);

  const getDefaultRoute = useCallback(
    () => (
      user
        ? (!user.isPlatformAdmin && user.isWorkspaceSuspended
            ? '/workspace-suspended'
            : user.requiresMfaSetup
              ? '/settings'
              : user.isPlatformAdmin
                ? '/platform'
                : DEFAULT_ROUTE[user.role] || '/dashboard')
        : '/login'
    ),
    [user]
  );

  const canAccessRoute = useCallback((pathname) => {
    if (!user) return false;
    if (user.requiresMfaSetup) return pathname === '/settings';
    if (user.isPlatformAdmin) {
      return pathname === '/platform' || pathname.startsWith('/platform/') || pathname === '/settings';
    }
    if (pathname === '/platform' || pathname.startsWith('/platform/')) return false;
    if (!permissionsLoaded) return false;
    if (permissions.length === 0) return true;

    const allowedRoutes = buildAllowedRoutes(user.role, permissions);
    const forcedRoutes = {
      Manager: ['/evaluations'],
      CEO: ['/evaluations', '/hr/communications', '/admin/users', '/admin/roles', '/admin/billing', '/admin/security'],
      Admin: ['/evaluations', '/admin/users', '/admin/roles', '/admin/billing', '/admin/security'],
    };
    for (const route of forcedRoutes[user.role] || []) {
      allowedRoutes.add(route);
    }
    for (const route of allowedRoutes) {
      if (pathname === route) return true;
      if (route.endsWith('/') && pathname.startsWith(route)) return true;
    }
    return false;
  }, [user, permissions, permissionsLoaded]);

  return (
    <AuthContext.Provider
      value={{
        user,
        bootstrapping,
        login,
        platformLogin,
        logout,
        establishSession,
        getNav,
        getDefaultRoute,
        canAccessRoute,
        permissions,
        permissionsLoaded,
        entitlements,
        refreshEntitlements,
        workspaces,
        refreshWorkspaces,
        switchWorkspace,
        hasPermission,
        hasFeature,
        loading,
        error,
        setError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be inside AuthProvider');
  return ctx;
};
