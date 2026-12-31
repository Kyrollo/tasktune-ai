import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import AppLayout from '../../layouts/AppLayout';
import { Card, Badge, Button, Modal } from '../../components/ui';
import { orgChartService } from '../../services/orgChartService';
import { departmentService } from '../../services/departmentService';
import { positionService } from '../../services/positionService';
import { useAuth } from '../../contexts/AuthContext';
import { ROLE_NAME_MAP } from '../../constants/enums';
import { ChevronDown, ChevronRight, Building2, Briefcase, Plus, Edit, Trash2 } from 'lucide-react';

const normalizeRole = (role) =>
  typeof role === 'number' ? (ROLE_NAME_MAP[role] || 'Employee') : (role || 'Employee');

function DeptNode({ dept, members, level = 0, canManage, onEditDept, onDeleteDept }) {
  const [expanded, setExpanded] = useState(true);
  const navigate = useNavigate();
  const head = members.find((m) => m.id === dept.headId);

  return (
    <div className={`${level > 0 ? 'ml-6 border-l border-border/50 pl-4' : ''}`}>
      <div className="flex items-center gap-3 p-3 bg-surface rounded-lg border border-border/50 hover:border-orange/30 mb-2">
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          className="flex items-center gap-3 flex-1 min-w-0 text-left"
        >
          {members.length > 0
            ? (expanded ? <ChevronDown size={16} className="text-text-muted shrink-0" /> : <ChevronRight size={16} className="text-text-muted shrink-0" />)
            : <div className="w-4 shrink-0" />}
          <div className="p-1.5 bg-orange/10 rounded-lg shrink-0">
            <Building2 size={16} className="text-orange" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-white truncate">{dept.name}</p>
            <p className="text-xs text-text-muted truncate">
              {dept.employeeCount} members · Head: {head?.name || 'TBD'}
            </p>
          </div>
        </button>
        <Badge>{dept.employeeCount}</Badge>
        {canManage && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onEditDept(dept)}
              title="Edit department"
              aria-label="Edit department"
              className="p-1.5 rounded hover:bg-surface-hover text-text-secondary hover:text-text-primary"
            >
              <Edit size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => onDeleteDept(dept)}
              title="Delete department"
              aria-label="Delete department"
              className="p-1.5 rounded hover:bg-surface-hover text-text-secondary hover:text-danger"
            >
              <Trash2 size={14} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      {expanded && (
        <div className="ml-4 space-y-1 mb-2">
          {members.map((m) => (
            <div
              key={m.id}
              onClick={() => navigate(`/profile/${m.id}`)}
              className="flex items-center gap-3 p-2 rounded-lg hover:bg-surface-hover cursor-pointer transition-colors"
            >
              <div className="w-7 h-7 rounded-full bg-orange/20 flex items-center justify-center text-orange text-xs font-medium">
                {m.name.charAt(0)}
              </div>
              <div>
                <p className="text-sm text-white">{m.name}</p>
                <p className="text-xs text-text-muted">{m.position}</p>
              </div>
              <Badge
                variant={m.role === 'Manager' ? 'orange' : m.role === 'Supervisor' ? 'info' : 'default'}
                className="ml-auto"
              >
                {m.role}
              </Badge>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function OrgChart() {
  const { user } = useAuth();
  const canManage = ['CEO', 'Admin', 'HR', 'Manager'].includes(user?.role);

  const [orgData, setOrgData] = useState({ departments: [], users: [], ceo: null });
  const [rawDepts, setRawDepts] = useState([]);
  const [positions, setPositions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [deptModal, setDeptModal] = useState(null);
  const [deptForm, setDeptForm] = useState({ departmentName: '', description: '', parentDepartmentId: '' });

  const [posModal, setPosModal] = useState(null);
  const [posForm, setPosForm] = useState({
    positionTitle: '',
    departmentId: '',
    hierarchyLevel: 3,
    responsibilities: '',
    reportsToPositionId: '',
  });

  const loadAll = useCallback(async () => {
    try {
      const [orgRes, deptRes, posRes] = await Promise.all([
        orgChartService.getOrgChart(),
        departmentService.getDepartments().catch(() => ({ data: { items: [] } })),
        positionService.getPositions().catch(() => ({ data: { items: [] } })),
      ]);

      const payload = orgRes?.data?.data ?? orgRes?.data;
      const chartDepts = Array.isArray(payload?.departments) ? payload.departments : [];
      const apiCeo = payload?.ceo ?? null;

      const allUsers = [];
      const deptMetaById = new Map(
        (Array.isArray(deptRes?.data) ? deptRes.data : deptRes?.data?.items || []).map((d) => [d.departmentId ?? d.id, d]),
      );

      const depts = chartDepts.map((d) => {
        let rawMembers = Array.isArray(d.members) ? d.members : [];
        if (rawMembers.length === 0 && Array.isArray(d.positions)) {
          d.positions.forEach((pos) => {
            if (Array.isArray(pos.users)) rawMembers = rawMembers.concat(pos.users);
          });
        }
        const members = rawMembers.map((u) => {
          const role = normalizeRole(u.roleName ?? u.role);
          const mapped = {
            id: u.userId ?? u.id,
            name: (u.userName ?? u.fullName ?? `${u.firstName || ''} ${u.lastName || ''}`.trim()) || 'Unknown',
            role,
            position: u.position ?? u.positionTitle ?? 'N/A',
            department: d.departmentName ?? d.name ?? 'N/A',
          };
          allUsers.push(mapped);
          return mapped;
        });

        const id = d.departmentId ?? d.id;
        const meta = deptMetaById.get(id);
        return {
          id,
          name: d.departmentName ?? d.name ?? 'Unknown',
          description: d.description ?? meta?.description ?? '',
          employeeCount: members.length,
          headId: members.find((m) => ['Manager', 'Supervisor', 'HR', 'Admin'].includes(m.role))?.id ?? null,
          parentId: d.parentDepartmentId ?? meta?.parentDepartmentId ?? null,
          members,
        };
      });

      let ceoUser = null;
      if (apiCeo) {
        ceoUser = {
          id: apiCeo.userId ?? apiCeo.id,
          name: (apiCeo.fullName ?? `${apiCeo.firstName || ''} ${apiCeo.lastName || ''}`.trim()) || 'CEO',
          role: 'CEO',
          position: apiCeo.position ?? 'Chief Executive Officer',
        };
        if (!allUsers.find((u) => u.id === ceoUser.id)) {
          allUsers.unshift(ceoUser);
        }
      }

      setOrgData({ departments: depts, users: allUsers, ceo: ceoUser });
      setRawDepts(Array.isArray(deptRes?.data) ? deptRes.data : deptRes?.data?.items || []);
      setPositions(Array.isArray(posRes?.data) ? posRes.data : posRes?.data?.items || []);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load organization directory.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const openCreateDept = () => {
    setError('');
    setDeptForm({ departmentName: '', description: '', parentDepartmentId: '' });
    setDeptModal({ mode: 'create' });
  };

  const openEditDept = (dept) => {
    setError('');
    setDeptForm({
      departmentName: dept.name || '',
      description: dept.description || '',
      parentDepartmentId: dept.parentId ? String(dept.parentId) : '',
    });
    setDeptModal({ mode: 'edit', id: dept.id });
  };

  const handleSaveDept = async () => {
    if (!deptForm.departmentName.trim()) {
      setError('Department name is required.');
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const payload = {
        departmentName: deptForm.departmentName.trim(),
        description: deptForm.description.trim() || null,
        parentDepartmentId: deptForm.parentDepartmentId ? Number(deptForm.parentDepartmentId) : null,
      };
      if (deptModal.mode === 'create') {
        await departmentService.createDepartment(payload);
        setNotice(`Created department "${payload.departmentName}".`);
      } else {
        await departmentService.updateDepartment(deptModal.id, payload);
        setNotice(`Updated department "${payload.departmentName}".`);
      }
      setDeptModal(null);
      await loadAll();
    } catch (err) {
      setError(err.response?.data?.message || 'Unable to save department.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteDept = async (dept) => {
    setError('');
    setNotice('');
    try {
      await departmentService.deleteDepartment(dept.id);
      setNotice(`Removed department "${dept.name}".`);
      await loadAll();
    } catch (err) {
      setError(err.response?.data?.message || 'Unable to delete department.');
    }
  };

  const openCreatePos = () => {
    setError('');
    setPosForm({ positionTitle: '', departmentId: '', hierarchyLevel: 3, responsibilities: '', reportsToPositionId: '' });
    setPosModal({ mode: 'create' });
  };

  const openEditPos = (pos) => {
    setError('');
    setPosForm({
      positionTitle: pos.positionTitle || '',
      departmentId: pos.departmentId ? String(pos.departmentId) : '',
      hierarchyLevel: pos.hierarchyLevel ?? 3,
      responsibilities: pos.responsibilities || '',
      reportsToPositionId: pos.reportsToPositionId ? String(pos.reportsToPositionId) : '',
    });
    setPosModal({ mode: 'edit', id: pos.positionId });
  };

  const handleSavePos = async () => {
    if (!posForm.positionTitle.trim()) {
      setError('Position title is required.');
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const payload = {
        positionTitle: posForm.positionTitle.trim(),
        departmentId: posForm.departmentId ? Number(posForm.departmentId) : null,
        hierarchyLevel: Number(posForm.hierarchyLevel) || 3,
        responsibilities: posForm.responsibilities.trim() || null,
        reportsToPositionId: posForm.reportsToPositionId ? Number(posForm.reportsToPositionId) : null,
      };
      if (posModal.mode === 'create') {
        await positionService.createPosition(payload);
        setNotice(`Created position "${payload.positionTitle}".`);
      } else {
        await positionService.updatePosition(posModal.id, payload);
        setNotice(`Updated position "${payload.positionTitle}".`);
      }
      setPosModal(null);
      await loadAll();
    } catch (err) {
      setError(err.response?.data?.message || 'Unable to save position.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePos = async (pos) => {
    setError('');
    setNotice('');
    try {
      await positionService.deletePosition(pos.positionId);
      setNotice(`Removed position "${pos.positionTitle}".`);
      await loadAll();
    } catch (err) {
      setError(err.response?.data?.message || 'Unable to delete position.');
    }
  };

  if (loading) {
    return (
      <AppLayout title="Organization Chart">
        <div className="flex items-center justify-center h-64">
          <div className="text-text-secondary">Loading...</div>
        </div>
      </AppLayout>
    );
  }

  const { departments, users, ceo } = orgData;
  const deptUsers = {};
  departments.forEach((d) => { deptUsers[d.id] = d.members || []; });
  const ceoDisplay = ceo ?? users.find((u) => u.role === 'CEO') ?? null;

  return (
    <AppLayout title="Organization Chart">
      <div className="space-y-6">
        {canManage && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-text-secondary">Manage departments, reporting lines, and company-wide or department roles.</p>
            <div className="flex items-center gap-2">
              <Button variant="secondary" onClick={openCreateDept}>
                <span className="flex items-center gap-1.5"><Plus size={15} /> New Department</span>
              </Button>
              <Button onClick={openCreatePos}>
                <span className="flex items-center gap-1.5"><Plus size={15} /> New Position</span>
              </Button>
            </div>
          </div>
        )}

        {error && <div className="p-3 bg-danger/10 border border-danger/20 rounded-lg text-sm text-danger">{error}</div>}
        {notice && <div className="p-3 bg-success/10 border border-success/20 rounded-lg text-sm text-success">{notice}</div>}

        <div>
          <Card className="max-w-sm mx-auto text-center">
            <div className="w-12 h-12 rounded-full bg-orange/20 flex items-center justify-center text-orange text-lg font-bold mx-auto mb-2">
              {ceoDisplay?.name?.charAt(0) || 'C'}
            </div>
            <p className="text-white font-semibold">{ceoDisplay?.name || 'CEO'}</p>
            <p className="text-xs text-text-muted">{ceoDisplay?.position || 'Chief Executive Officer'}</p>
            <Badge variant="orange" className="mt-2">CEO</Badge>
          </Card>
          <div className="w-px h-6 bg-border/50 mx-auto" />
        </div>

        <div className="grid md:grid-cols-2 gap-4">
          {departments.map((d) => (
            <DeptNode
              key={d.id}
              dept={d}
              members={deptUsers[d.id] || []}
              level={d.parentId ? 1 : 0}
              canManage={canManage}
              onEditDept={openEditDept}
              onDeleteDept={handleDeleteDept}
            />
          ))}
        </div>

        <Card>
          <div className="flex items-center gap-2 mb-4">
            <Briefcase size={18} className="text-orange" />
            <h2 className="text-base font-semibold text-white">Positions Directory ({positions.length})</h2>
          </div>
          {positions.length === 0 ? (
            <p className="text-sm text-text-muted">No positions configured yet.</p>
          ) : (
            <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-3">
              {positions.map((pos) => (
                <div key={pos.positionId} className="p-3 rounded-lg bg-bg border border-border/50 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-white truncate">{pos.positionTitle}</p>
                    <p className="text-xs text-text-muted mt-0.5">
                      {pos.departmentName || 'Company-Wide'} · Level {pos.hierarchyLevel}
                    </p>
                    {pos.responsibilities && (
                      <p className="text-xs text-text-secondary mt-1 line-clamp-2">{pos.responsibilities}</p>
                    )}
                  </div>
                  {canManage && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditPos(pos)}
                        title="Edit position"
                        aria-label="Edit position"
                        className="p-1 text-text-muted hover:text-text-primary"
                      >
                        <Edit size={13} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeletePos(pos)}
                        title="Delete position"
                        aria-label="Delete position"
                        className="p-1 text-text-muted hover:text-danger"
                      >
                        <Trash2 size={13} aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <Card className="text-center">
            <p className="text-2xl font-bold text-orange">{users.length}</p>
            <p className="text-xs text-text-muted">Total Employees</p>
          </Card>
          <Card className="text-center">
            <p className="text-2xl font-bold text-orange">{departments.length}</p>
            <p className="text-xs text-text-muted">Departments</p>
          </Card>
          <Card className="text-center">
            <p className="text-2xl font-bold text-orange">{users.filter((u) => u.role === 'Manager').length}</p>
            <p className="text-xs text-text-muted">Managers</p>
          </Card>
          <Card className="text-center">
            <p className="text-2xl font-bold text-orange">{users.filter((u) => u.role === 'Supervisor').length}</p>
            <p className="text-xs text-text-muted">Supervisors</p>
          </Card>
        </div>
      </div>

      {/* Department Modal */}
      <Modal
        isOpen={Boolean(deptModal)}
        onClose={() => setDeptModal(null)}
        title={deptModal?.mode === 'edit' ? 'Edit Department' : 'Create Department'}
      >
        <div className="space-y-4">
          <div>
            <label className="block text-xs text-text-secondary mb-1">Department Name *</label>
            <input
              value={deptForm.departmentName}
              onChange={(e) => setDeptForm((p) => ({ ...p, departmentName: e.target.value }))}
              className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-white"
              placeholder="Platform Engineering"
            />
          </div>
          <div>
            <label className="block text-xs text-text-secondary mb-1">Parent Department</label>
            <select
              value={deptForm.parentDepartmentId}
              onChange={(e) => setDeptForm((p) => ({ ...p, parentDepartmentId: e.target.value }))}
              className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-white"
            >
              <option value="">None (Top-Level)</option>
              {rawDepts
                .filter((d) => (d.departmentId ?? d.id) !== deptModal?.id)
                .map((d) => (
                  <option key={d.departmentId ?? d.id} value={d.departmentId ?? d.id}>
                    {d.departmentName ?? d.name}
                  </option>
                ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-text-secondary mb-1">Description</label>
            <textarea
              rows={2}
              value={deptForm.description}
              onChange={(e) => setDeptForm((p) => ({ ...p, description: e.target.value }))}
              className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-white"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setDeptModal(null)} disabled={saving}>Cancel</Button>
            <Button onClick={handleSaveDept} disabled={saving}>{saving ? 'Saving...' : 'Save Department'}</Button>
          </div>
        </div>
      </Modal>

      {/* Position Modal */}
      <Modal
        isOpen={Boolean(posModal)}
        onClose={() => setPosModal(null)}
        title={posModal?.mode === 'edit' ? 'Edit Position' : 'Create Position'}
      >
        <div className="space-y-4">
          <div>
            <label className="block text-xs text-text-secondary mb-1">Position Title *</label>
            <input
              value={posForm.positionTitle}
              onChange={(e) => setPosForm((p) => ({ ...p, positionTitle: e.target.value }))}
              className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-white"
              placeholder="Staff Software Engineer"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-text-secondary mb-1">Department Scope</label>
              <select
                value={posForm.departmentId}
                onChange={(e) => setPosForm((p) => ({ ...p, departmentId: e.target.value }))}
                className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-white"
              >
                <option value="">Company-Wide (Unscoped)</option>
                {rawDepts.map((d) => (
                  <option key={d.departmentId ?? d.id} value={d.departmentId ?? d.id}>
                    {d.departmentName ?? d.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-text-secondary mb-1">Hierarchy Level (1–20)</label>
              <input
                type="number"
                min={1}
                max={20}
                value={posForm.hierarchyLevel}
                onChange={(e) => setPosForm((p) => ({ ...p, hierarchyLevel: e.target.value }))}
                className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-white"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs text-text-secondary mb-1">Reports To Position</label>
            <select
              value={posForm.reportsToPositionId}
              onChange={(e) => setPosForm((p) => ({ ...p, reportsToPositionId: e.target.value }))}
              className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-white"
            >
              <option value="">None (Top Executive)</option>
              {positions
                .filter((p) => p.positionId !== posModal?.id)
                .map((p) => (
                  <option key={p.positionId} value={p.positionId}>{p.positionTitle}</option>
                ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-text-secondary mb-1">Responsibilities</label>
            <textarea
              rows={2}
              value={posForm.responsibilities}
              onChange={(e) => setPosForm((p) => ({ ...p, responsibilities: e.target.value }))}
              className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-sm text-white"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setPosModal(null)} disabled={saving}>Cancel</Button>
            <Button onClick={handleSavePos} disabled={saving}>{saving ? 'Saving...' : 'Save Position'}</Button>
          </div>
        </div>
      </Modal>
    </AppLayout>
  );
}
