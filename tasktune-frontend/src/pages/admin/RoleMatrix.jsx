import { useState, useEffect, useMemo } from 'react';
import AppLayout from '../../layouts/AppLayout';
import { Card, Button, Badge } from '../../components/ui';
import api from '../../services/api';
import { useTheme } from '../../contexts/ThemeContext';
import { Shield, Save, Check, Minus, Lock, Search } from 'lucide-react';

const ROLE_MAP = [
  { byte: 0, name: 'Employee' },
  { byte: 1, name: 'Supervisor' },
  { byte: 2, name: 'Manager' },
  { byte: 3, name: 'HR' },
  { byte: 4, name: 'CEO' },
  { byte: 5, name: 'Admin' },
];

const PAGES = [
  'Dashboard', 'Tasks', 'Projects', 'Evaluations', 'Reports',
  'HR Communications', 'Users Management', 'Role Matrix', 'AI Control', 'Billing & Usage', 'Audit Logs', 'Settings',
];

const ANTI_LOCKOUT_PAGES = new Set(['Users Management', 'Role Matrix', 'Settings']);

const DEFAULT_ACCESS = {
  Employee:   { Dashboard: true, Tasks: true, Projects: false, Evaluations: true, Reports: false, 'HR Communications': false, 'Users Management': false, 'Role Matrix': false, 'AI Control': false, 'Billing & Usage': false, 'Audit Logs': false, Settings: true },
  Supervisor: { Dashboard: true, Tasks: true, Projects: true, Evaluations: true, Reports: true, 'HR Communications': false, 'Users Management': false, 'Role Matrix': false, 'AI Control': false, 'Billing & Usage': false, 'Audit Logs': false, Settings: true },
  Manager:    { Dashboard: true, Tasks: true, Projects: true, Evaluations: true, Reports: true, 'HR Communications': false, 'Users Management': false, 'Role Matrix': false, 'AI Control': false, 'Billing & Usage': false, 'Audit Logs': true, Settings: true },
  HR:         { Dashboard: true, Tasks: false, Projects: false, Evaluations: false, Reports: true, 'HR Communications': true, 'Users Management': false, 'Role Matrix': false, 'AI Control': false, 'Billing & Usage': false, 'Audit Logs': false, Settings: true },
  CEO:        { Dashboard: true, Tasks: true, Projects: true, Evaluations: true, Reports: true, 'HR Communications': true, 'Users Management': true, 'Role Matrix': true, 'AI Control': true, 'Billing & Usage': true, 'Audit Logs': true, Settings: true },
  Admin:      { Dashboard: true, Tasks: true, Projects: true, Evaluations: true, Reports: true, 'HR Communications': true, 'Users Management': true, 'Role Matrix': true, 'AI Control': true, 'Billing & Usage': true, 'Audit Logs': true, Settings: true },
};

const DB_RESOURCE_MAP = {
  'tasks': 'Tasks',
  'projects': 'Projects',
  'evaluations': 'Evaluations',
  'reports': 'Reports',
  'communications': 'HR Communications',
  'users': 'Users Management',
  'roles': 'Role Matrix',
  'role_permissions': 'Role Matrix',
  'ai': 'AI Control',
  'billing': 'Billing & Usage',
  'audit': 'Audit Logs',
};

const UI_TO_DB_MAP = Object.entries(DB_RESOURCE_MAP).reduce((acc, [db, ui]) => {
  acc[ui] = db;
  return acc;
}, {});

function buildMatrix(permissions) {
  const matrix = {};
  for (const role of ROLE_MAP) {
    matrix[role.name] = {};
    for (const page of PAGES) {
      matrix[role.name][page] = DEFAULT_ACCESS[role.name]?.[page] ?? false;
    }
  }
  for (const p of permissions) {
    const role = ROLE_MAP.find(r => r.byte === p.role);
    const uiResourceName = DB_RESOURCE_MAP[p.resource] || p.resource;
    
    if (role && PAGES.includes(uiResourceName) && (p.action === 'access' || p.action === 'read')) {
      matrix[role.name][uiResourceName] = p.canPerform;
    }
  }
  return matrix;
}

function matrixToPermissions(matrix) {
  const perms = [];
  for (const role of ROLE_MAP) {
    for (const page of PAGES) {
      const dbResourceName = UI_TO_DB_MAP[page] || page;
      // Skip hardcoded baseline pages from payload sync to prevent duplications if intended
      if(page === 'Dashboard' || page === 'Settings') continue;

      perms.push({
        role: role.byte,
        resource: dbResourceName,
        action: 'access',
        canPerform: matrix[role.name]?.[page] ?? false,
      });
    }
  }
  return perms;
}

export default function RoleMatrix() {
  const { t } = useTheme();
  const [matrix, setMatrix] = useState(() => buildMatrix([]));
  const [serverMatrix, setServerMatrix] = useState(null);
  const [routeSearch, setRouteSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const [permRes, matrixRes] = await Promise.allSettled([
          api.get('/role-permissions'),
          api.get('/security/permission-matrix'),
        ]);
        if (permRes.status === 'fulfilled') {
          const data = permRes.value?.data;
          const items = Array.isArray(data) ? data : data?.items || [];
          setMatrix(buildMatrix(items));
        }
        if (matrixRes.status === 'fulfilled' && matrixRes.value?.data) {
          setServerMatrix(matrixRes.value.data);
        }
      } catch (err) {
        console.error('Failed to load permissions:', err);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const filteredServerRoutes = useMemo(() => {
    const routes = serverMatrix?.routes || [];
    const term = routeSearch.trim().toLowerCase();
    return routes.filter((route) => {
      const roleMatch = roleFilter === 'ALL' || (route.allowedRoles || []).includes(roleFilter);
      if (!roleMatch) return false;
      if (!term) return true;
      return (
        String(route.pathTemplate || '').toLowerCase().includes(term) ||
        String(route.resource || '').toLowerCase().includes(term) ||
        String(route.action || '').toLowerCase().includes(term) ||
        String(route.method || '').toLowerCase().includes(term)
      );
    });
  }, [serverMatrix, routeSearch, roleFilter]);

  const toggle = (roleName, page) => {
    if (roleName === 'Admin' && ANTI_LOCKOUT_PAGES.has(page)) {
      return;
    }
    setMatrix(prev => ({
      ...prev,
      [roleName]: { ...prev[roleName], [page]: !prev[roleName][page] },
    }));
    setSaved(false);
  };

  const handleSave = async () => {
    setSaving(true);
    setError('');
    try {
      await api.put('/role-permissions', { permissions: matrixToPermissions(matrix) });
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to save permissions');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return (
    <AppLayout title="Role Permission Matrix">
      <div className="flex items-center justify-center h-64"><div className="text-text-secondary">Loading...</div></div>
    </AppLayout>
  );

  return (
    <AppLayout title="Role Permission Matrix">
      <Card>
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-2">
            <Shield size={20} className="text-orange" />
            <h3 className="text-lg font-semibold text-text-primary">{t('Permissions', 'Permissions')}</h3>
          </div>
          <div className="flex items-center gap-3">
            {error && <span className="text-sm text-danger">{error}</span>}
            {saved && <span className="text-sm text-success">Saved!</span>}
            <Button disabled={saving} onClick={handleSave}>
              <span className="flex items-center gap-2"><Save size={16} /> {saving ? 'Saving...' : 'Save Changes'}</span>
            </Button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className="text-start py-3 px-4 text-xs text-text-muted font-medium w-48">{t('Page / Feature', 'Page / Feature')}</th>
                {ROLE_MAP.map(role => (
                  <th scope="col" key={role.name} className="py-3 px-2 text-xs text-text-muted font-medium w-24 text-center">{role.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {PAGES.map(page => (
                <tr key={page} className="border-b border-border/50 hover:bg-surface-hover/50 transition-colors">
                  <td className="py-3 px-4 text-sm text-text-primary font-medium">{page}</td>
                  {ROLE_MAP.map(role => {
                    const granted = matrix[role.name]?.[page] ?? false;
                    const locked = role.name === 'Admin' && ANTI_LOCKOUT_PAGES.has(page);
                    return (
                      <td key={role.name} className="py-3 px-2">
                        <div className="flex justify-center">
                          <button
                            type="button"
                            disabled={locked}
                            aria-pressed={granted}
                            aria-label={`${role.name} — ${page}: ${granted ? 'Full access' : 'No access'}${locked ? ' (locked)' : ''}`}
                            title={locked ? 'Locked by Admin anti-lockout policy' : undefined}
                            onClick={() => toggle(role.name, page)}
                            className={`w-9 h-9 rounded-lg flex items-center justify-center transition-all ${
                              granted
                                ? 'bg-success/20 text-success hover:bg-success/30'
                                : 'bg-border/30 text-text-muted hover:bg-border/50'
                            } ${locked ? 'opacity-70 cursor-not-allowed' : ''}`}
                          >
                            {granted ? <Check size={16} strokeWidth={3} aria-hidden="true" /> : <Minus size={16} aria-hidden="true" />}
                          </button>
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="mt-4 flex flex-wrap items-center gap-6">
        <div className="flex items-center gap-2">
          <div className="w-9 h-9 rounded-lg bg-success/20 flex items-center justify-center text-success"><Check size={16} strokeWidth={3} /></div>
          <span className="text-sm text-text-secondary">Full Access</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-9 h-9 rounded-lg bg-border/30 flex items-center justify-center text-text-muted"><Minus size={16} /></div>
          <span className="text-sm text-text-secondary">No Access</span>
        </div>
      </div>

      {serverMatrix && (
        <Card data-testid="server-permission-matrix" className="mt-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2 min-w-0">
              <Lock size={18} className="text-orange mt-0.5 shrink-0" />
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-text-primary">{t('roleMatrix.serverTitle')}</h3>
                <p className="text-xs text-text-muted">{t('roleMatrix.serverDesc')}</p>
              </div>
            </div>
            <Badge variant="info">
              {filteredServerRoutes.length} {t('roleMatrix.routesShown')}
            </Badge>
          </div>

          <div
            data-testid="payroll-salary-policy"
            className="rounded-lg border border-orange/30 bg-orange/10 p-3 text-xs space-y-1"
          >
            <p className="font-semibold text-orange">{t('roleMatrix.payrollPolicyTitle')}</p>
            <p className="text-text-secondary">{t('roleMatrix.payrollPolicyDesc')}</p>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {(serverMatrix.payrollSalaryPolicy?.companyWideRoles || []).map((r) => (
                <Badge key={r} variant="success">{r} (company)</Badge>
              ))}
              <Badge variant="warning">Employee (self payslips only)</Badge>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_220px] gap-3">
            <div className="relative">
              <Search size={14} className="absolute start-3 top-1/2 -translate-y-1/2 text-text-muted" />
              <input
                data-testid="permission-matrix-search"
                type="text"
                value={routeSearch}
                onChange={(e) => setRouteSearch(e.target.value)}
                placeholder={t('roleMatrix.searchPlaceholder')}
                className="w-full rounded-lg border border-border bg-bg ps-9 pe-3 py-2 text-xs text-text-primary outline-none focus:border-orange"
              />
            </div>
            <select
              data-testid="permission-matrix-role-filter"
              aria-label={t('roleMatrix.allRoles')}
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="w-full rounded-lg border border-border bg-bg px-3 py-2 text-xs text-text-primary outline-none focus:border-orange"
            >
              <option value="ALL">{t('roleMatrix.allRoles')}</option>
              {[...(serverMatrix.roles || []), ...(serverMatrix.platformRoles || [])].map((roleName) => (
                <option key={roleName} value={roleName}>{roleName}</option>
              ))}
            </select>
          </div>

          <div className="overflow-x-auto max-h-96 overflow-y-auto border border-border rounded-lg">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-surface border-b border-border">
                <tr className="text-text-muted">
                  <th className="py-2.5 px-3 text-start font-medium">{t('roleMatrix.colMethod')}</th>
                  <th className="py-2.5 px-3 text-start font-medium">{t('roleMatrix.colRoute')}</th>
                  <th className="py-2.5 px-3 text-start font-medium">{t('roleMatrix.colScope')}</th>
                  <th className="py-2.5 px-3 text-start font-medium">{t('roleMatrix.colAllowed')}</th>
                </tr>
              </thead>
              <tbody>
                {filteredServerRoutes.map((route) => (
                  <tr key={route.id} className="border-b border-border/50 last:border-0">
                    <td className="py-2 px-3 font-mono font-semibold text-orange whitespace-nowrap">{route.method}</td>
                    <td className="py-2 px-3 font-mono text-text-primary break-all">{route.pathTemplate}</td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      <Badge>{route.scope}</Badge>
                    </td>
                    <td className="py-2 px-3 text-text-secondary">
                      {(route.allowedRoles || []).join(', ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </AppLayout>
  );
}
