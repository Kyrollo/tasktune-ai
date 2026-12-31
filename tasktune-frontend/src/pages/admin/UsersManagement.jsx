import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AppLayout from '../../layouts/AppLayout';
import { Card, Badge, Button, Modal } from '../../components/ui';
import { userService } from '../../services/userService';
import { departmentService } from '../../services/departmentService';
import { positionService } from '../../services/positionService';
import { ROLE_NAME_MAP, ROLE_BYTE_MAP } from '../../constants/enums';
import { useTheme } from '../../contexts/ThemeContext';
import { Search, UserPlus, Edit, Trash2, RotateCcw, Mail, ArrowUpRight, Shield } from 'lucide-react';

const normalizeUser = (u) => ({
  id: u.userId || u.id,
  firstName: u.firstName || (u.fullName ? u.fullName.split(' ')[0] : ''),
  lastName: u.lastName || (u.fullName ? u.fullName.split(' ').slice(1).join(' ') : ''),
  name: u.fullName || `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.name || 'Unknown',
  email: u.email || '',
  phone: u.phone || '',
  role: typeof u.role === 'number' ? (ROLE_NAME_MAP[u.role] || 'Employee') : (u.role || 'Employee'),
  status: u.isActive !== undefined ? (u.isActive ? 'Active' : 'Inactive') : (u.status || 'Active'),
  isActive: u.isActive !== undefined ? Boolean(u.isActive) : (u.status !== 'Inactive'),
  departmentId: u.departmentId ?? '',
  positionId: u.positionId ?? '',
  department: u.departmentName || u.department?.departmentName || u.department || 'N/A',
  position: u.positionTitle || u.position?.positionTitle || u.position || 'N/A',
});

export default function UsersManagement() {
  const navigate = useNavigate();
  const { language, t } = useTheme();
  const [users, setUsers] = useState([]);
  const [invitations, setInvitations] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [positions, setPositions] = useState([]);
  const [includeInactive, setIncludeInactive] = useState(true);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('All');

  const [showCreate, setShowCreate] = useState(false);
  const [formData, setFormData] = useState({ email: '', role: 0, departmentId: '', positionId: '' });
  const [editingUser, setEditingUser] = useState(null);
  const [editForm, setEditForm] = useState({ firstName: '', lastName: '', phone: '', departmentId: '', positionId: '' });
  const [submitting, setSubmitting] = useState(false);
  const [createError, setCreateError] = useState('');
  const [seatLimitHit, setSeatLimitHit] = useState(false);
  const [actionMessage, setActionMessage] = useState('');
  const [actionError, setActionError] = useState('');
  const [permissionUser, setPermissionUser] = useState(null);
  const [permissionOpen, setPermissionOpen] = useState(false);
  const [permissionLoading, setPermissionLoading] = useState(false);
  const [permissionSaving, setPermissionSaving] = useState(false);
  const [permissionItems, setPermissionItems] = useState([]);
  const [permissionError, setPermissionError] = useState('');
  const [permissionForm, setPermissionForm] = useState({
    resource: 'employees', action: 'read', canPerform: true,
    scope: 'selected', scopeResourceId: '', expiresAt: '', reason: '',
  });

  const roles = ['All', 'Employee', 'Supervisor', 'Manager', 'CEO', 'HR', 'Admin'];
  const statusVariant = { Active: 'success', Inactive: 'danger' };

  const loadAll = useCallback(async () => {
    try {
      const [usersRes, deptsRes, posRes, invRes] = await Promise.all([
        userService.getUsers(1, 100, includeInactive),
        departmentService.getDepartments().catch(() => ({ data: [] })),
        positionService.getPositions().catch(() => ({ data: { items: [] } })),
        userService.getInvitations(1, 50).catch(() => ({ data: { items: [] } })),
      ]);
      const rawUsers = Array.isArray(usersRes.data) ? usersRes.data : usersRes.data?.items || [];
      setUsers(rawUsers.map(normalizeUser));
      const depts = Array.isArray(deptsRes.data) ? deptsRes.data : deptsRes.data?.items || [];
      setDepartments(depts.map((d) => ({ id: d.departmentId ?? d.id, name: d.departmentName ?? d.name })));
      const posItems = Array.isArray(posRes.data) ? posRes.data : posRes.data?.items || [];
      setPositions(posItems.map((p) => ({ id: p.positionId ?? p.id, title: p.positionTitle, departmentId: p.departmentId })));
      setInvitations(invRes.data?.items || []);
    } catch (err) {
      setActionError(err.response?.data?.message || 'Failed to load workspace users.');
    } finally {
      setLoading(false);
    }
  }, [includeInactive]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleCreateUser = async () => {
    if (!formData.email.trim()) {
      setCreateError('An email address is required.');
      return;
    }
    try {
      setSubmitting(true);
      setCreateError('');
      setSeatLimitHit(false);
      setActionMessage('');
      await userService.createInvitation({
        email: formData.email.trim().toLowerCase(),
        role: Number(formData.role),
        departmentId: formData.departmentId ? Number(formData.departmentId) : null,
        positionId: formData.positionId ? Number(formData.positionId) : null,
        locale: language,
      });
      setActionMessage('Invitation sent. The person can finish account creation via their one-time link.');
      setShowCreate(false);
      setFormData({ email: '', role: 0, departmentId: '', positionId: '' });
      await loadAll();
    } catch (err) {
      if (err.response?.status === 409) {
        setSeatLimitHit(true);
      }
      setCreateError(err.response?.data?.message || 'Failed to send invitation.');
    } finally {
      setSubmitting(false);
    }
  };

  const openEditModal = (u) => {
    setActionError('');
    setEditingUser(u);
    setEditForm({
      firstName: u.firstName || '',
      lastName: u.lastName || '',
      phone: u.phone || '',
      departmentId: u.departmentId ? String(u.departmentId) : '',
      positionId: u.positionId ? String(u.positionId) : '',
    });
  };

  const handleSaveEdit = async () => {
    if (!editingUser) return;
    setSubmitting(true);
    setActionError('');
    try {
      await userService.updateUser(editingUser.id, {
        firstName: editForm.firstName.trim(),
        lastName: editForm.lastName.trim(),
        phone: editForm.phone.trim() || null,
        departmentId: editForm.departmentId ? Number(editForm.departmentId) : null,
        positionId: editForm.positionId ? Number(editForm.positionId) : null,
      });
      setEditingUser(null);
      setActionMessage(`Updated profile details for ${editForm.firstName.trim()}.`);
      await loadAll();
    } catch (err) {
      setActionError(err.response?.data?.message || 'Failed to update user.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeactivate = async (u) => {
    setActionError('');
    setActionMessage('');
    try {
      await userService.deactivateUser(u.id);
      setActionMessage(`Deactivated ${u.name}.`);
      await loadAll();
    } catch (err) {
      setActionError(err.response?.data?.message || 'Unable to deactivate user.');
    }
  };

  const handleReactivate = async (u) => {
    setActionError('');
    setActionMessage('');
    setSeatLimitHit(false);
    try {
      await userService.reactivateUser(u.id);
      setActionMessage(`Reactivated ${u.name}.`);
      await loadAll();
    } catch (err) {
      if (err.response?.status === 409) setSeatLimitHit(true);
      setActionError(err.response?.data?.message || 'Unable to reactivate user.');
    }
  };

  const handleRevokeInvite = async (tokenId) => {
    setActionError('');
    try {
      await userService.revokeInvitation(tokenId);
      setActionMessage('Invitation revoked.');
      await loadAll();
    } catch (err) {
      setActionError(err.response?.data?.message || 'Failed to revoke invitation.');
    }
  };

  const loadPermissionOverrides = async (userId) => {
    const { data } = await userService.getPermissionOverrides(userId);
    setPermissionItems(Array.isArray(data?.items) ? data.items : []);
  };

  const openPermissionManager = async (person) => {
    setPermissionUser(person);
    setPermissionOpen(true);
    setPermissionLoading(true);
    setPermissionError('');
    setPermissionForm({
      resource: 'employees', action: 'read', canPerform: true,
      scope: 'selected', scopeResourceId: '', expiresAt: '', reason: '',
    });
    try {
      await loadPermissionOverrides(person.id);
    } catch (err) {
      setPermissionError(err.response?.data?.message || 'Unable to load individual permissions.');
    } finally {
      setPermissionLoading(false);
    }
  };

  const savePermission = async () => {
    if (!permissionUser) return;
    if (permissionForm.scope === 'selected' && !permissionForm.scopeResourceId) {
      setPermissionError('Choose the employee record this permission applies to.');
      return;
    }
    setPermissionSaving(true);
    setPermissionError('');
    try {
      const expiresAt = permissionForm.expiresAt
        ? new Date(`${permissionForm.expiresAt}T23:59:59.000Z`).toISOString()
        : null;
      await userService.savePermissionOverrides(permissionUser.id, [{
        resource: permissionForm.resource,
        action: permissionForm.action,
        canPerform: permissionForm.canPerform,
        scope: permissionForm.scope,
        scopeResourceId: permissionForm.scope === 'selected' ? Number(permissionForm.scopeResourceId) : null,
        expiresAt,
        reason: permissionForm.reason.trim() || null,
      }]);
      await loadPermissionOverrides(permissionUser.id);
      setPermissionError('');
    } catch (err) {
      setPermissionError(err.response?.data?.message || 'Unable to save the permission.');
    } finally {
      setPermissionSaving(false);
    }
  };

  const removePermission = async (overrideId) => {
    if (!permissionUser) return;
    try {
      await userService.deletePermissionOverride(permissionUser.id, overrideId);
      await loadPermissionOverrides(permissionUser.id);
    } catch (err) {
      setPermissionError(err.response?.data?.message || 'Unable to revoke the permission.');
    }
  };

  const filtered = users.filter(
    (u) =>
      (roleFilter === 'All' || u.role === roleFilter) &&
      ((u.name || '').toLowerCase().includes(search.toLowerCase()) ||
        (u.email || '').toLowerCase().includes(search.toLowerCase())),
  );

  if (loading) {
    return (
      <AppLayout title="Users Management">
        <div className="flex items-center justify-center h-64">
          <div className="text-text-secondary">Loading...</div>
        </div>
      </AppLayout>
    );
  }

  return (
    <AppLayout title="Users Management">
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            {roles.map((r) => (
              <button
                key={r}
                onClick={() => setRoleFilter(r)}
                className={`px-3 py-1.5 rounded-lg text-xs ${
                  roleFilter === r
                    ? 'bg-orange text-white'
                    : 'bg-surface border border-border text-text-secondary hover:text-white'
                }`}
              >
                {r}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs text-text-secondary cursor-pointer">
              <input
                type="checkbox"
                checked={includeInactive}
                onChange={(e) => setIncludeInactive(e.target.checked)}
                className="accent-orange"
              />
              Show inactive
            </label>
            <div className="relative">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search users..."
                className="pl-9 pr-4 py-2 bg-surface border border-border rounded-lg text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-orange"
              />
            </div>
            <Button onClick={() => { setActionMessage(''); setCreateError(''); setSeatLimitHit(false); setShowCreate(true); }}>
              <span className="flex items-center gap-2"><UserPlus size={16} /> Invite User</span>
            </Button>
          </div>
        </div>

        {actionMessage && <div className="p-3 bg-success/10 border border-success/20 rounded-lg text-sm text-success">{actionMessage}</div>}
        {actionError && (
          <div className="p-3 bg-danger/10 border border-danger/20 rounded-lg text-sm text-danger flex flex-wrap items-center justify-between gap-2">
            <span>{actionError}</span>
            {seatLimitHit && (
              <Link to="/admin/billing" className="inline-flex items-center gap-1 underline font-medium">
                Upgrade Plan <ArrowUpRight size={14} />
              </Link>
            )}
          </div>
        )}

        <Card>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-border">
                  <th className="text-left py-3 px-4 text-xs text-text-muted font-medium">User</th>
                  <th className="text-left py-3 px-4 text-xs text-text-muted font-medium">Email</th>
                  <th className="text-left py-3 px-4 text-xs text-text-muted font-medium">Role</th>
                  <th className="text-left py-3 px-4 text-xs text-text-muted font-medium">Department</th>
                  <th className="text-left py-3 px-4 text-xs text-text-muted font-medium">Status</th>
                  <th className="text-left py-3 px-4 text-xs text-text-muted font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((u) => (
                  <tr key={u.id} className="border-b border-border/50 hover:bg-surface-hover transition-colors">
                    <td className="py-3 px-4">
                      <button type="button" onClick={() => navigate(`/profile/${u.id}`)} className="flex items-center gap-3 text-left">
                        <div className="w-8 h-8 rounded-full bg-orange/20 flex items-center justify-center text-orange text-sm font-medium">
                          {u.name.charAt(0)}
                        </div>
                        <div>
                          <p className="text-sm text-text-primary font-medium">{u.name}</p>
                          <p className="text-xs text-text-muted">{u.position}</p>
                        </div>
                      </button>
                    </td>
                    <td className="py-3 px-4 text-sm text-text-secondary">{u.email}</td>
                    <td className="py-3 px-4"><Badge>{u.role}</Badge></td>
                    <td className="py-3 px-4 text-sm text-text-secondary">{u.department}</td>
                    <td className="py-3 px-4"><Badge variant={statusVariant[u.status]}>{u.status}</Badge></td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openEditModal(u)}
                          title={t('Edit user', 'Edit user')}
                          aria-label={t('Edit user', 'Edit user')}
                          className="p-1.5 rounded hover:bg-surface-hover text-text-secondary hover:text-text-primary"
                        >
                          <Edit size={14} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openPermissionManager(u)}
                          title={t('Manage individual permissions', 'Manage individual permissions')}
                          aria-label={t('Manage individual permissions', 'Manage individual permissions')}
                          className="p-1.5 rounded hover:bg-surface-hover text-text-secondary hover:text-orange"
                        >
                          <Shield size={14} aria-hidden="true" />
                        </button>
                        {u.isActive ? (
                          <button
                            type="button"
                            onClick={() => handleDeactivate(u)}
                            title={t('Deactivate user', 'Deactivate user')}
                            aria-label={t('Deactivate user', 'Deactivate user')}
                            className="p-1.5 rounded hover:bg-surface-hover text-text-secondary hover:text-danger"
                          >
                            <Trash2 size={14} aria-hidden="true" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleReactivate(u)}
                            title={t('Reactivate user', 'Reactivate user')}
                            aria-label={t('Reactivate user', 'Reactivate user')}
                            className="p-1.5 rounded hover:bg-surface-hover text-text-secondary hover:text-success"
                          >
                            <RotateCcw size={14} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {filtered.length === 0 && (
              <p className="text-sm text-text-muted text-center py-6">No users found.</p>
            )}
          </div>
        </Card>

        {invitations.length > 0 && (
          <Card>
            <div className="flex items-center gap-2 mb-3">
              <Mail size={16} className="text-orange" />
              <h2 className="text-base font-semibold text-white">Pending Invitations ({invitations.length})</h2>
            </div>
            <div className="space-y-2">
              {invitations.map((inv) => (
                <div key={inv.accountSecurityTokenId} className="flex flex-wrap items-center justify-between gap-3 p-3 bg-bg rounded-lg border border-border/50 text-sm">
                  <div>
                    <p className="text-white font-medium">{inv.email}</p>
                    <p className="text-xs text-text-muted">
                      Role: {ROLE_NAME_MAP[inv.invitedRole] || 'Employee'} · Expires {new Date(inv.expiresAt).toLocaleString()}
                    </p>
                  </div>
                  <Button variant="danger" onClick={() => handleRevokeInvite(inv.accountSecurityTokenId)}>
                    Revoke
                  </Button>
                </div>
              ))}
            </div>
          </Card>
        )}
      </div>

      {/* Invitation Modal */}
      <Modal
        isOpen={showCreate}
        onClose={() => { setShowCreate(false); setCreateError(''); }}
        title="Invite a User"
      >
        <div className="space-y-4">
          {createError && (
            <div className="p-3 bg-danger/10 border border-danger/20 rounded-lg text-sm text-danger space-y-1">
              <p>{createError}</p>
              {seatLimitHit && (
                <Link to="/admin/billing" className="inline-flex items-center gap-1 underline font-medium">
                  Upgrade Workspace Plan <ArrowUpRight size={14} />
                </Link>
              )}
            </div>
          )}
          <div>
            <label className="block text-sm text-text-secondary mb-1.5">Work Email *</label>
            <input
              type="email"
              value={formData.email}
              onChange={(e) => setFormData((prev) => ({ ...prev, email: e.target.value }))}
              className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-text-primary focus:outline-none focus:border-orange"
              placeholder="person@company.com"
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm text-text-secondary mb-1.5">Role</label>
              <select
                value={formData.role}
                onChange={(e) => setFormData((prev) => ({ ...prev, role: e.target.value }))}
                className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-text-primary focus:outline-none focus:border-orange"
              >
                {roles.filter((role) => role !== 'All').map((role) => (
                  <option key={role} value={ROLE_BYTE_MAP[role] ?? 0}>{role}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm text-text-secondary mb-1.5">Department</label>
              <select
                value={formData.departmentId}
                onChange={(e) => setFormData((prev) => ({ ...prev, departmentId: e.target.value }))}
                className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-text-primary focus:outline-none focus:border-orange"
              >
                <option value="">Company-Wide</option>
                {departments.map((department) => (
                  <option key={department.id} value={department.id}>{department.name}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-3">
            <Button variant="secondary" onClick={() => setShowCreate(false)} disabled={submitting}>Cancel</Button>
            <Button onClick={handleCreateUser} disabled={submitting}>{submitting ? 'Sending...' : 'Send Invitation'}</Button>
          </div>
        </div>
      </Modal>

      {/* Edit User Modal */}
      <Modal
        isOpen={Boolean(editingUser)}
        onClose={() => setEditingUser(null)}
        title={`Edit ${editingUser?.name || 'User'}`}
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-text-secondary mb-1">First Name</label>
              <input
                value={editForm.firstName}
                onChange={(e) => setEditForm((p) => ({ ...p, firstName: e.target.value }))}
                className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-text-secondary mb-1">Last Name</label>
              <input
                value={editForm.lastName}
                onChange={(e) => setEditForm((p) => ({ ...p, lastName: e.target.value }))}
                className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-white"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs text-text-secondary mb-1">Phone</label>
            <input
              value={editForm.phone}
              onChange={(e) => setEditForm((p) => ({ ...p, phone: e.target.value }))}
              className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-white"
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-text-secondary mb-1">Department</label>
              <select
                value={editForm.departmentId}
                onChange={(e) => setEditForm((p) => ({ ...p, departmentId: e.target.value, positionId: '' }))}
                className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-white"
              >
                <option value="">Unassigned</option>
                {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs text-text-secondary mb-1">Position</label>
              <select
                value={editForm.positionId}
                onChange={(e) => setEditForm((p) => ({ ...p, positionId: e.target.value }))}
                className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-white"
              >
                <option value="">Unassigned</option>
                {positions
                  .filter((pos) => !editForm.departmentId || pos.departmentId == null || String(pos.departmentId) === editForm.departmentId)
                  .map((pos) => <option key={pos.id} value={pos.id}>{pos.title}</option>)}
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-3">
            <Button variant="secondary" onClick={() => setEditingUser(null)} disabled={submitting}>Cancel</Button>
            <Button onClick={handleSaveEdit} disabled={submitting}>{submitting ? 'Saving...' : 'Save Changes'}</Button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={permissionOpen}
        onClose={() => { setPermissionOpen(false); setPermissionUser(null); setPermissionItems([]); }}
        title={`Individual Permissions — ${permissionUser?.name || ''}`}
        size="lg"
      >
        <div className="space-y-4">
          <p className="text-sm text-text-secondary">
            These overrides apply to this account only. A selected-record override can grant or deny access to one employee page.
            Denials take precedence over role permissions.
          </p>
          {permissionError && (
            <div role="alert" className="p-3 rounded-lg border border-danger/20 bg-danger/10 text-sm text-danger">
              {permissionError}
            </div>
          )}
          {permissionLoading ? (
            <div className="py-6 text-center text-sm text-text-secondary">Loading permissions…</div>
          ) : (
            <>
              <div className="grid md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-text-secondary mb-1">Module</label>
                  <select value={permissionForm.resource} onChange={(e) => setPermissionForm((v) => ({ ...v, resource: e.target.value }))}
                    className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm">
                    {['employees','tasks','projects','reports','attendance','leave','payroll','hr_cases','documents','org_chart','permissions','integrations'].map((value) => <option key={value} value={value}>{value.replaceAll('_',' ')}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-text-secondary mb-1">Action</label>
                  <select value={permissionForm.action} onChange={(e) => setPermissionForm((v) => ({ ...v, action: e.target.value }))}
                    className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm">
                    {['read','create','update','delete','approve','export','manage'].map((value) => <option key={value}>{value}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-text-secondary mb-1">Decision</label>
                  <select value={String(permissionForm.canPerform)} onChange={(e) => setPermissionForm((v) => ({ ...v, canPerform: e.target.value === 'true' }))}
                    className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm">
                    <option value="true">Grant permission</option>
                    <option value="false">Explicitly deny permission</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-text-secondary mb-1">Access scope</label>
                  <select value={permissionForm.scope} onChange={(e) => setPermissionForm((v) => ({ ...v, scope: e.target.value, scopeResourceId: '' }))}
                    className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm">
                    <option value="self">Own record</option>
                    <option value="team">Reporting team</option>
                    <option value="department">Department</option>
                    <option value="company">Entire company</option>
                    <option value="selected">One selected employee</option>
                  </select>
                </div>
                {permissionForm.scope === 'selected' && (
                  <div>
                    <label className="block text-xs text-text-secondary mb-1">Selected employee</label>
                    <select value={permissionForm.scopeResourceId} onChange={(e) => setPermissionForm((v) => ({ ...v, scopeResourceId: e.target.value }))}
                      className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm">
                      <option value="">Choose employee…</option>
                      {users.filter((candidate) => candidate.id !== permissionUser?.id).map((candidate) => (
                        <option key={candidate.id} value={candidate.id}>{candidate.name} — {candidate.department}</option>
                      ))}
                    </select>
                  </div>
                )}
                <div>
                  <label className="block text-xs text-text-secondary mb-1">Expires on (optional)</label>
                  <input type="date" value={permissionForm.expiresAt} onChange={(e) => setPermissionForm((v) => ({ ...v, expiresAt: e.target.value }))}
                    className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm" />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs text-text-secondary mb-1">Reason / approval reference</label>
                  <input value={permissionForm.reason} onChange={(e) => setPermissionForm((v) => ({ ...v, reason: e.target.value }))}
                    maxLength={500} placeholder="Why is this access required?"
                    className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm" />
                </div>
              </div>
              <div className="flex justify-end">
                <Button onClick={savePermission} disabled={permissionSaving}>
                  {permissionSaving ? 'Saving…' : 'Save individual permission'}
                </Button>
              </div>
              <div className="border-t border-border pt-4">
                <h4 className="text-sm font-semibold text-text-primary mb-3">Current overrides ({permissionItems.length})</h4>
                {permissionItems.length === 0 ? (
                  <p className="text-sm text-text-muted">No individual overrides configured. Role-level permissions apply.</p>
                ) : (
                  <div className="space-y-2 max-h-64 overflow-y-auto">
                    {permissionItems.map((item) => (
                      <div key={item.permissionOverrideId} className="flex items-center gap-3 p-3 bg-bg border border-border rounded-lg">
                        <div className="flex-1 min-w-0">
                          <p className="text-sm text-text-primary font-medium">{item.resource} · {item.action}</p>
                          <p className="text-xs text-text-muted">
                            {item.scope}{item.scopeResourceId ? ` · employee #${item.scopeResourceId}` : ''}
                            {item.expiresAt ? ` · expires ${new Date(item.expiresAt).toLocaleDateString()}` : ' · no expiry'}
                          </p>
                        </div>
                        <Badge variant={item.isExpired ? 'default' : item.canPerform ? 'success' : 'danger'}>
                          {item.isExpired ? 'Expired' : item.canPerform ? 'Granted' : 'Denied'}
                        </Badge>
                        <button type="button" onClick={() => removePermission(item.permissionOverrideId)} title={t('Revoke override', 'Revoke override')} aria-label={t('Revoke override', 'Revoke override')}
                          className="p-1.5 rounded hover:bg-surface-hover text-text-secondary hover:text-danger">
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </Modal>
    </AppLayout>
  );
}
