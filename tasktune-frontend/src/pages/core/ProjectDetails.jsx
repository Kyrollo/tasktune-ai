import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import AppLayout from '../../layouts/AppLayout';
import { Card, Badge, ProgressBar, Button, Modal } from '../../components/ui';
import { projectService } from '../../services/projectService';
import { userService } from '../../services/userService';
import { useAuth } from '../../contexts/AuthContext';
import { FolderKanban, Calendar, User as UserIcon, ArrowLeft, Edit3, Trash2 } from 'lucide-react';

const STATUS_MAP = { 0: 'Planning', 1: 'Active', 2: 'Completed' };
const TASK_STATUS_MAP = { 0: 'Not Started', 1: 'In Progress', 2: 'Completed', 3: 'In Review' };

export default function ProjectDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEditProject = ['Supervisor', 'Manager', 'CEO', 'Admin'].includes(user?.role);
  const [project, setProject] = useState(null);
  const [users, setUsers] = useState([]);
  const [usersMap, setUsersMap] = useState({});
  const [loading, setLoading] = useState(true);
  const [showEdit, setShowEdit] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [editForm, setEditForm] = useState({
    projectName: '',
    description: '',
    managerId: '',
    startDate: '',
    endDate: '',
    status: 1,
  });

  const loadProject = async () => {
    const { data } = await projectService.getProject(id);
    setProject(data);
    return data;
  };

  useEffect(() => {
    const fetchData = async () => {
      try {
        await loadProject();
        try {
          let userItems = [];
          if (['Admin', 'CEO', 'HR'].includes(user?.role)) {
            const { data: userRes } = await userService.getUsers(1, 100);
            userItems = userRes?.items || userRes?.Items || [];
          } else if (['Supervisor', 'Manager'].includes(user?.role)) {
            const { data: assignRes } = await userService.getAssignableUsers();
            userItems = Array.isArray(assignRes) ? assignRes : (assignRes?.items || assignRes?.Items || []);
          }
          const normalized = userItems.map(u => ({
            id: u.userId ?? u.id,
            name: u.fullName ?? (`${u.firstName || ''} ${u.lastName || ''}`.trim() || u.name || 'Unknown'),
          }));
          setUsers(normalized);
          const map = {};
          normalized.forEach(u => { map[u.id] = u.name; });
          setUsersMap(map);
        } catch (err) {
          console.error('Failed to load project members:', err);
        }
      } catch (err) {
        console.error('Failed to load project details:', err);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, user?.role]);

  const openEditModal = () => {
    setError('');
    setEditForm({
      projectName: project?.projectName ?? '',
      description: project?.description ?? '',
      managerId: project?.managerId ? String(project.managerId) : '',
      startDate: project?.startDate ? String(project.startDate).slice(0, 10) : '',
      endDate: project?.endDate ? String(project.endDate).slice(0, 10) : '',
      status: Number(project?.status ?? 1),
    });
    setShowEdit(true);
  };

  const handleSaveEdit = async () => {
    setError('');
    if (!editForm.projectName.trim()) {
      setError('Project name is required.');
      return;
    }
    setSaving(true);
    try {
      await projectService.updateProject(id, {
        projectName: editForm.projectName.trim(),
        description: editForm.description || null,
        managerId: editForm.managerId ? Number(editForm.managerId) : null,
        startDate: editForm.startDate || null,
        endDate: editForm.endDate || null,
        status: Number(editForm.status),
        expectedVersion: Number(project?.version ?? 1),
      });
      await loadProject();
      setShowEdit(false);
    } catch (err) {
      if (err?.response?.status === 409) {
        setError('This project was modified by another user. Refreshed to latest version — please review and save again.');
        await loadProject().catch(() => {});
      } else {
        setError(err?.response?.data?.message || 'Failed to update project.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!window.confirm(`Delete project "${project?.projectName}"?`)) return;
    setError('');
    try {
      await projectService.deleteProject(id);
      navigate('/projects');
    } catch (err) {
      setError(err?.response?.data?.message || 'Cannot delete project.');
    }
  };

  if (loading) return <AppLayout title="Project Details"><div className="flex items-center justify-center p-8 text-text-secondary">Loading...</div></AppLayout>;
  if (!project) return <AppLayout title="Project Details"><div className="p-8 text-center text-text-secondary">Project not found</div></AppLayout>;

  const tasks = project.tasks || [];
  const completedTasks = tasks.filter(t => t.status === 2).length;
  const progressPct = tasks.length > 0 ? Math.round((completedTasks / tasks.length) * 100) : 0;

  return (
    <AppLayout title="Project Details">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Button variant="secondary" onClick={() => navigate('/projects')}><ArrowLeft size={16} className="inline mr-2"/> Back to Projects</Button>
        {canEditProject && (
          <div className="flex items-center gap-2">
            <Button variant="secondary" data-testid="edit-project-btn" onClick={openEditModal}>
              <span className="inline-flex items-center gap-1.5"><Edit3 size={15} /> Edit Project</span>
            </Button>
            <Button variant="danger" data-testid="delete-project-btn" onClick={handleDelete}>
              <span className="inline-flex items-center gap-1.5"><Trash2 size={15} /> Delete</span>
            </Button>
          </div>
        )}
      </div>

      {error && !showEdit && (
        <div className="mb-4 p-3 rounded-lg bg-danger/10 border border-danger/30 text-sm text-danger">{error}</div>
      )}

      <Card className="mb-6 xl:w-2/3">
        <div className="flex justify-between items-start mb-4">
          <div>
            <h1 className="text-2xl font-bold text-white mb-2 flex items-center gap-2">
              <FolderKanban size={24} className="text-orange" /> {project.projectName}
            </h1>
            <p className="text-text-secondary">{project.description || 'No description provided.'}</p>
          </div>
          <Badge variant={project.status === 2 ? 'success' : project.status === 1 ? 'orange' : 'secondary'}>
            {STATUS_MAP[project.status] || 'Unknown'}
          </Badge>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          <div className="p-3 bg-bg rounded-lg">
            <p className="text-xs text-text-muted flex items-center gap-1"><UserIcon size={12}/> Manager</p>
            <p className="font-medium text-white">{project.managerName || usersMap[project.managerId] || 'Unknown'}</p>
          </div>
          <div className="p-3 bg-bg rounded-lg">
            <p className="text-xs text-text-muted flex items-center gap-1"><Calendar size={12}/> Start Date</p>
            <p className="font-medium text-white">{project.startDate || '—'}</p>
          </div>
          <div className="p-3 bg-bg rounded-lg">
            <p className="text-xs text-text-muted flex items-center gap-1"><Calendar size={12}/> Due Date</p>
            <p className="font-medium text-white">{project.endDate || '—'}</p>
          </div>
          <div className="p-3 bg-bg rounded-lg">
            <p className="text-xs text-text-muted">Version</p>
            <p className="font-medium text-white" data-testid="project-version">v{project.version ?? 1}</p>
          </div>
        </div>

        <div>
          <div className="flex justify-between mb-1">
            <span className="text-sm font-medium text-text-secondary">Overall Progress</span>
            <span className="text-sm font-bold text-white">{progressPct}%</span>
          </div>
          <ProgressBar value={progressPct} color="bg-orange" />
          <p className="text-xs text-text-muted mt-2">{completedTasks} of {tasks.length} tasks completed</p>
        </div>
      </Card>

      <h2 className="text-xl font-bold text-white mb-4">Tasks Breakdown</h2>

      {tasks.length === 0 ? (
        <Card><p className="text-center text-text-muted py-4">No tasks allocated to this project.</p></Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {tasks.map(task => (
            <Card key={task.taskId || task.id} className="border-l-4" style={{borderLeftColor: task.status === 2 ? '#22C55E' : task.status === 1 ? '#F97316' : '#6B7280'}}>
              <h3 className="font-semibold text-white mb-2">{task.taskName}</h3>
              <div className="flex justify-between text-sm mb-2">
                <span className="text-text-muted">Status</span>
                <span className="font-medium text-white">{TASK_STATUS_MAP[task.status] || 'Unknown'}</span>
              </div>
              <div className="flex justify-between text-sm mb-2">
                <span className="text-text-muted">Assigned To</span>
                <span className="font-medium text-text-secondary">{task.assignedToName || usersMap[task.assignedTo] || `User #${task.assignedTo}`}</span>
              </div>
              {task.dueDate && (
                <div className="flex justify-between text-sm">
                  <span className="text-text-muted">Due Date</span>
                  <span className="text-text-secondary">{task.dueDate}</span>
                </div>
              )}
              <Button className="mt-4 w-full" onClick={() => navigate(`/tasks/${task.taskId || task.id}`)}>
                Open Task
              </Button>
            </Card>
          ))}
        </div>
      )}

      <Modal isOpen={showEdit} onClose={() => setShowEdit(false)} title="Edit Project">
        <div className="space-y-4">
          <div>
            <label className="block text-sm text-text-secondary mb-1.5">Project Name *</label>
            <input
              value={editForm.projectName}
              onChange={e => setEditForm(prev => ({ ...prev, projectName: e.target.value }))}
              className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-white focus:outline-none focus:border-orange"
            />
          </div>
          <div>
            <label className="block text-sm text-text-secondary mb-1.5">Description</label>
            <textarea
              rows={3}
              value={editForm.description}
              onChange={e => setEditForm(prev => ({ ...prev, description: e.target.value }))}
              className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-white focus:outline-none focus:border-orange resize-none"
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm text-text-secondary mb-1.5">Start Date</label>
              <input
                type="date"
                value={editForm.startDate}
                onChange={e => setEditForm(prev => ({ ...prev, startDate: e.target.value }))}
                className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-white focus:outline-none focus:border-orange"
              />
            </div>
            <div>
              <label className="block text-sm text-text-secondary mb-1.5">End Date</label>
              <input
                type="date"
                value={editForm.endDate}
                onChange={e => setEditForm(prev => ({ ...prev, endDate: e.target.value }))}
                className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-white focus:outline-none focus:border-orange"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm text-text-secondary mb-1.5">Status</label>
              <select
                value={editForm.status}
                onChange={e => setEditForm(prev => ({ ...prev, status: Number(e.target.value) }))}
                className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-white focus:outline-none focus:border-orange"
              >
                <option value={0}>Planning</option>
                <option value={1}>Active</option>
                <option value={2}>Completed</option>
              </select>
            </div>
            <div>
              <label className="block text-sm text-text-secondary mb-1.5">Project Manager</label>
              <select
                value={editForm.managerId}
                onChange={e => setEditForm(prev => ({ ...prev, managerId: e.target.value }))}
                className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-white focus:outline-none focus:border-orange"
              >
                <option value="">Unassigned</option>
                {users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            </div>
          </div>
          {error && <p data-testid="edit-project-error" className="text-sm text-danger">{error}</p>}
          <div className="flex justify-end gap-3">
            <Button variant="secondary" onClick={() => setShowEdit(false)} disabled={saving}>Cancel</Button>
            <Button data-testid="save-project-btn" onClick={handleSaveEdit} disabled={saving}>{saving ? 'Saving...' : 'Save Changes'}</Button>
          </div>
        </div>
      </Modal>
    </AppLayout>
  );
}
