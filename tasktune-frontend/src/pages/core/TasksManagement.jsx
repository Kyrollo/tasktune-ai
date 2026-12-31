import { Fragment, useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import AppLayout from '../../layouts/AppLayout';
import { Card, Badge, Button, ProgressBar, Modal } from '../../components/ui';
import { taskService } from '../../services/taskService';
import { projectService } from '../../services/projectService';
import { userService } from '../../services/userService';
import { useAuth } from '../../contexts/AuthContext';
import {
  Plus, Search, ListTodo, LayoutGrid, Sparkles,
  AlertTriangle, ListChecks, X, Save,
  Check, Eye
} from 'lucide-react';
import TaskAiBlueprintEditor, { normalizeBlueprintData } from '../../components/ai/TaskAiBlueprintEditor';

import { TASK_STATUS_LABELS, TASK_PRIORITY_LABELS } from '../../constants/enums';

const TASK_STATUS_MAP = TASK_STATUS_LABELS;
const TASK_PRIORITY_MAP = TASK_PRIORITY_LABELS;
const PRIORITY_TO_BYTE = { Low: 0, Medium: 1, High: 2, Critical: 3 };

export default function TasksManagement() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const canManageTasks = ['Supervisor', 'Manager', 'CEO', 'Admin'].includes(user?.role);
  const [tasks, setTasks] = useState([]);
  const [projects, setProjects] = useState([]);
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('All');
  const [search, setSearch] = useState('');
  const [view, setView] = useState('list');
  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [newTask, setNewTask] = useState({
    taskName: '', description: '', definitionOfDone: '', projectId: '', priority: 1,
    assignedTo: '', startDate: '', dueDate: ''
  });

  // ── AI Recommendation state ──
  const [aiLoading, setAiLoading] = useState(false);
  const [aiRecommendation, setAiRecommendation] = useState(null);
  const [aiError, setAiError] = useState('');
  const [showAiPanel, setShowAiPanel] = useState(false);
  const [selectedSubtasks, setSelectedSubtasks] = useState([]);

  // ── Expanded AI detail view for saved tasks ──
  const [expandedAiTaskId, setExpandedAiTaskId] = useState(null);
  const [savingAiForTask, setSavingAiForTask] = useState(null);

  const statuses = ['All', 'Not Started', 'In Progress', 'In Review', 'Completed'];

  useEffect(() => {
    const fetchData = async () => {
      try {
        const [{ data: taskRes }, { data: projRes }] = await Promise.all([
          taskService.getTasks(1, 100),
          projectService.getProjects(1, 100),
        ]);
        const taskItems = (taskRes?.items || taskRes?.Items || [])?.map(t => ({
          id: t.taskId ?? t.id,
          name: t.taskName ?? t.name,
          description: t.description ?? '',
          projectId: t.projectId,
          assigneeIds: t.assignedTo ? [t.assignedTo] : [],
          supervisorId: t.createdBy,
          priority: TASK_PRIORITY_MAP[t.priority] ?? 'Medium',
          status: TASK_STATUS_MAP[t.status] ?? 'Not Started',
          progress: t.completionPercentage ?? t.progress ?? 0,
          version: t.version ?? 1,
          startDate: t.startDate ? (typeof t.startDate === 'string' ? t.startDate.slice(0, 10) : t.startDate) : '',
          dueDate: t.dueDate ? (typeof t.dueDate === 'string' ? t.dueDate.slice(0, 10) : t.dueDate) : '',
          submitMethod: t.submitMethod ?? 'File Upload',
          definitionOfDone: t.definitionOfDone ?? '',
          aiRecommendation: t.aiRecommendation ?? null,
        }));
        setTasks(taskItems || []);
        const projItems = (projRes?.items || projRes?.Items || [])?.map(p => ({
          id: p.projectId ?? p.id,
          name: p.projectName ?? p.name
        }));
        setProjects(projItems || []);
        try {
          const { data: userRes } = await userService.getAssignableUsers();
          const userItems = (Array.isArray(userRes) ? userRes : userRes?.items || userRes?.Items || [])?.map(u => ({
            id: u.userId ?? u.id,
            name: u.fullName ?? (`${u.firstName || ''} ${u.lastName || ''}`.trim() || u.name)
          }));
          setUsers(userItems || []);
        } catch {
          console.warn('Could not load assignable users');
        }
      } catch (err) {
        console.error('Failed to load tasks:', err);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, []);

  // ── AI Recommend handler ──
  const handleGetRecommendation = async () => {
    if (!newTask.taskName) return;
    setAiLoading(true);
    setAiError('');
    setAiRecommendation(null);
    setShowAiPanel(true);
    try {
      const res = await taskService.getTaskRecommendation({
        taskName: newTask.taskName,
        description: newTask.description || '',
        definitionOfDone: newTask.description || '',
        projectName: projects.find((project) => project.id === Number(newTask.projectId))?.name || '',
        projectId: newTask.projectId ? Number(newTask.projectId) : 0,
        priority: Number(newTask.priority),
        dueDate: newTask.dueDate || new Date().toISOString().slice(0, 10),
      });
      const normalized = normalizeBlueprintData(res?.data);
      setAiRecommendation(normalized);
      if (normalized?.suggested_subtasks) {
        setSelectedSubtasks(normalized.suggested_subtasks.map((_, i) => i));
      }
    } catch (err) {
      console.error('AI recommendation failed:', err);
      setAiError(
        err.response?.data?.exceptionMessage ||
        err.response?.data?.message ||
        'Failed to get AI recommendation. Make sure the agent is running.'
      );
    } finally {
      setAiLoading(false);
    }
  };

  const handleToggleSubtaskSelection = (arg) => {
    if (arg === 'all') {
      setSelectedSubtasks((aiRecommendation?.suggested_subtasks || []).map((_, i) => i));
      return;
    }
    if (arg === 'none') {
      setSelectedSubtasks([]);
      return;
    }
    setSelectedSubtasks(prev =>
      prev.includes(arg) ? prev.filter(i => i !== arg) : [...prev, arg]
    );
  };

  const applyAiDescription = (text) => {
    const val = text || aiRecommendation?.guidance_text;
    if (val) {
      setNewTask(prev => ({ ...prev, description: val }));
    }
  };

  // ── Apply all AI recommendation fields to the task form ──
  const handleApplyAiRecommendation = () => {
    if (!aiRecommendation) return;
    const baseDesc = aiRecommendation.guidance_text || newTask.description || '';
    const nextDesc = aiRecommendation.estimated_time && !baseDesc.includes(aiRecommendation.estimated_time)
      ? `${baseDesc}\n\nEstimated Time: ${aiRecommendation.estimated_time}`.trim()
      : baseDesc;
    const nextDod = aiRecommendation.definition_of_done ||
      aiRecommendation.success_criteria?.completion_checklist?.join('; ') ||
      newTask.definitionOfDone;

    setNewTask(prev => ({
      ...prev,
      description: nextDesc || prev.description,
      definitionOfDone: nextDod || prev.definitionOfDone,
    }));
    if (aiRecommendation.suggested_subtasks?.length) {
      setSelectedSubtasks(aiRecommendation.suggested_subtasks.map((_, i) => i));
    }
  };

  // ── Toggle expanded AI card for a task ──
  const toggleExpandedAi = (taskId) => {
    setExpandedAiTaskId(prev => prev === taskId ? null : taskId);
  };

  // ── Accept & Save AI recommendation to a task ──
  const handleAcceptAiRecommendation = async (task) => {
    if (!task.aiRecommendation) return;
    setSavingAiForTask(task.id);
    try {
      const ai = task.aiRecommendation;
      // Build description from guidance text
      const descParts = [];
      if (ai.guidance_text) descParts.push(ai.guidance_text);
      if (ai.estimated_time) descParts.push(`\nEstimated Time: ${ai.estimated_time}`);
      if (ai.risk_factors?.length) descParts.push(`\nRisks: ${ai.risk_factors.join('; ')}`);
      if (ai.success_criteria?.completion_checklist?.length) {
        descParts.push(`\nChecklist: ${ai.success_criteria.completion_checklist.join('; ')}`);
      }
      const descStr = descParts.join('\n');

      // Update task with AI data
      await taskService.updateTask(task.id, {
        projectId: task.projectId,
        taskName: task.name,
        description: descStr,
        priority: PRIORITY_TO_BYTE[task.priority] ?? 1,
        assignedTo: task.assigneeIds?.[0] || 0,
        startDate: task.startDate || new Date().toISOString().slice(0, 10),
        dueDate: task.dueDate || new Date().toISOString().slice(0, 10),
        submitMethod: task.submitMethod || 'File Upload',
        definitionOfDone: ai.success_criteria?.completion_checklist?.join('; ') || null,
        aiRecommendation: ai,
        expectedVersion: task.version ?? 1,
      });

      // Create subtasks from AI suggestions
      if (ai.suggested_subtasks?.length) {
        for (let i = 0; i < ai.suggested_subtasks.length; i++) {
          try {
            await taskService.createSubtask(task.id, {
              subtaskName: ai.suggested_subtasks[i],
              description: null,
              orderIndex: i,
            });
          } catch (e) {
            console.warn('Failed to create subtask:', e);
          }
        }
      }

      // Mark the task as having saved AI recommendation
      setTasks(prev => prev.map(t =>
        t.id === task.id
          ? { ...t, aiRecommendation: { ...ai, _saved: true }, description: descStr }
          : t
      ));
    } catch (err) {
      console.error('Failed to save AI recommendation:', err);
      setError(err?.response?.status === 409
        ? 'Task was modified by another user. Please refresh and try again.'
        : (err?.response?.data?.message || 'Failed to update task.'));
    } finally {
      setSavingAiForTask(null);
    }
  };

  const handleCreateTask = async () => {
    setError('');
    // Validate required fields and show error instead of silently returning
    const missing = [];
    if (!newTask.taskName) missing.push('Task Name');
    if (!newTask.projectId) missing.push('Project');
    if (!newTask.assignedTo) missing.push('Assignee');
    if (!newTask.dueDate) missing.push('Due Date');
    if (missing.length > 0) {
      setError(`Please fill in: ${missing.join(', ')}`);
      return;
    }
    setCreating(true);

    // Capture AI recommendation in a local variable before any state resets
    const capturedAiRec = aiRecommendation ? { ...aiRecommendation } : null;
    const capturedTaskName = newTask.taskName;

    try {
      const subtasksPayload = selectedSubtasks.length > 0 && capturedAiRec?.suggested_subtasks
        ? selectedSubtasks.map((idx, orderIndex) => ({
          subtaskName: capturedAiRec.suggested_subtasks[idx],
          description: null,
          orderIndex
        }))
        : undefined;

      // If AI recommendation was accepted, include guidance as description
      const finalDescription = newTask.description || (capturedAiRec?.guidance_text ?? null);

      const createRes = await taskService.createTask({
        projectId: Number(newTask.projectId),
        taskName: newTask.taskName,
        description: finalDescription,
        priority: Number(newTask.priority),
        assignedTo: Number(newTask.assignedTo),
        startDate: newTask.startDate || new Date().toISOString().slice(0, 10),
        dueDate: newTask.dueDate,
        subtasks: subtasksPayload,
        definitionOfDone: newTask.definitionOfDone ||
          capturedAiRec?.definition_of_done ||
          capturedAiRec?.success_criteria?.completion_checklist?.join('; ') ||
          null,
        aiRecommendation: capturedAiRec,
      });

      const newTaskId = createRes?.data?.taskId ?? createRes?.data?.id;
      if (newTaskId && capturedAiRec) {
        await taskService.saveGuidance(newTaskId, capturedAiRec).catch(() => {});
      }

      // Close modal and reset form first
      setShowCreate(false);
      resetCreateForm();

      const { data: taskRes } = await taskService.getTasks(1, 100);
      let aiAttached = false;
      const taskItems = (taskRes?.items || taskRes?.Items || [])?.map(t => {
        const mapped = {
          id: t.taskId ?? t.id,
          name: t.taskName ?? t.name,
          description: t.description ?? '',
          projectId: t.projectId,
          assigneeIds: t.assignedTo ? [t.assignedTo] : [],
          supervisorId: t.createdBy,
          priority: TASK_PRIORITY_MAP[t.priority] ?? 'Medium',
          status: TASK_STATUS_MAP[t.status] ?? 'Not Started',
          progress: t.completionPercentage ?? t.progress ?? 0,
          version: t.version ?? 1,
          startDate: t.startDate ? (typeof t.startDate === 'string' ? t.startDate.slice(0, 10) : t.startDate) : '',
          dueDate: t.dueDate ? (typeof t.dueDate === 'string' ? t.dueDate.slice(0, 10) : t.dueDate) : '',
          submitMethod: t.submitMethod ?? 'File Upload',
          definitionOfDone: t.definitionOfDone ?? '',
          aiRecommendation: t.aiRecommendation ?? null,
        };
        // Attach AI recommendation to the just-created task (use == for type-safe comparison)
        if (capturedAiRec && !aiAttached) {
          if (newTaskId && mapped.id == newTaskId) {
            mapped.aiRecommendation = capturedAiRec;
            aiAttached = true;
          } else if (!newTaskId && mapped.name === capturedTaskName) {
            // Fallback: match by name if ID wasn't returned
            mapped.aiRecommendation = capturedAiRec;
            aiAttached = true;
          }
        }
        return mapped;
      });

      // Last-resort fallback: attach to the last task if nothing matched
      if (capturedAiRec && !aiAttached && taskItems.length > 0) {
        taskItems[taskItems.length - 1].aiRecommendation = capturedAiRec;
      }

      setTasks(taskItems || []);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to create task');
    } finally {
      setCreating(false);
    }
  };

  const resetCreateForm = () => {
    setNewTask({ taskName: '', description: '', definitionOfDone: '', projectId: '', priority: 1, assignedTo: '', startDate: '', dueDate: '' });
    setAiRecommendation(null);
    setAiError('');
    setShowAiPanel(false);
    setSelectedSubtasks([]);
  };

  const handleUpdateTaskBlueprint = (taskId, nextBlueprint) => {
    setTasks(prev => prev.map(item =>
      item.id === taskId ? { ...item, aiRecommendation: nextBlueprint } : item
    ));
  };

  const filtered = tasks.filter(t =>
    (filter === 'All' || t.status === filter) &&
    t.name.toLowerCase().includes(search.toLowerCase())
  );

  if (loading) return (
    <AppLayout title="Tasks Management">
      <div className="flex items-center justify-center h-64"><div className="text-text-secondary">Loading...</div></div>
    </AppLayout>
  );

  const statusVariant = { 'Not Started': 'default', 'In Progress': 'warning', 'In Review': 'info', 'Completed': 'success' };
  const priorityVariant = { Low: 'default', Medium: 'warning', High: 'danger', Critical: 'danger' };

  return (
    <AppLayout title="Tasks Management">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between mb-6 gap-3">
        <div className="flex items-center gap-2">
          {statuses.map(s => (
            <button key={s} onClick={() => setFilter(s)} className={`px-3 py-1.5 rounded-lg text-xs ${filter === s ? 'bg-orange text-white' : 'bg-surface border border-border text-text-secondary hover:text-white'}`}>{s}</button>
          ))}
        </div>
        <div className="flex items-center gap-3">
          <div className="relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search tasks..." className="pl-9 pr-4 py-2 bg-surface border border-border rounded-lg text-sm text-white placeholder:text-text-muted focus:outline-none focus:border-orange" />
          </div>
          <div className="flex bg-surface border border-border rounded-lg overflow-hidden">
            <button type="button" aria-label="List view" aria-pressed={view === 'list'} onClick={() => setView('list')} className={`p-2 ${view === 'list' ? 'bg-orange text-white' : 'text-text-secondary'}`}><ListTodo size={16} aria-hidden="true" /></button>
            <button type="button" aria-label="Grid view" aria-pressed={view === 'grid'} onClick={() => setView('grid')} className={`p-2 ${view === 'grid' ? 'bg-orange text-white' : 'text-text-secondary'}`}><LayoutGrid size={16} aria-hidden="true" /></button>
          </div>
          {canManageTasks && (
            <Button onClick={() => { setError(''); setShowCreate(true); }}><span className="flex items-center gap-2"><Plus size={16} /> New Task</span></Button>
          )}
        </div>
      </div>

      {/* List View */}
      {view === 'list' ? (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-border">
                  <th className="text-left py-3 px-4 text-xs text-text-muted font-medium">Task</th>
                  <th className="text-left py-3 px-4 text-xs text-text-muted font-medium">Project</th>
                  <th className="text-left py-3 px-4 text-xs text-text-muted font-medium">Assignee</th>
                  <th className="text-left py-3 px-4 text-xs text-text-muted font-medium">Status</th>
                  <th className="text-left py-3 px-4 text-xs text-text-muted font-medium">Priority</th>
                  <th className="text-left py-3 px-4 text-xs text-text-muted font-medium">Progress</th>
                  <th className="text-left py-3 px-4 text-xs text-text-muted font-medium">Due</th>
                  <th className="text-left py-3 px-4 text-xs text-text-muted font-medium">AI</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(t => {
                  const project = projects.find(p => p.id === t.projectId);
                  const assignee = users.find(u => t.assigneeIds.includes(u.id));
                  const isExpanded = expandedAiTaskId === t.id;
                  return (
                    <Fragment key={t.id}>
                      <tr className={`border-b ${isExpanded ? 'border-purple-500/30 bg-purple-500/5' : 'border-border/50'} hover:bg-surface-hover cursor-pointer transition-colors group`}>
                        <td className="py-3 px-4 text-sm text-white" onClick={() => navigate(`/tasks/${t.id}`)}>{t.name}</td>
                        <td className="py-3 px-4 text-sm text-text-secondary" onClick={() => navigate(`/tasks/${t.id}`)}>{project?.name}</td>
                        <td className="py-3 px-4" onClick={() => navigate(`/tasks/${t.id}`)}><span className="text-sm text-text-secondary">{assignee?.name}</span></td>
                        <td className="py-3 px-4" onClick={() => navigate(`/tasks/${t.id}`)}><Badge variant={statusVariant[t.status]}>{t.status}</Badge></td>
                        <td className="py-3 px-4" onClick={() => navigate(`/tasks/${t.id}`)}><Badge variant={priorityVariant[t.priority]}>{t.priority}</Badge></td>
                        <td className="py-3 px-4 w-32" onClick={() => navigate(`/tasks/${t.id}`)}><ProgressBar value={t.progress} size="sm" /></td>
                        <td className="py-3 px-4 text-sm text-text-muted whitespace-nowrap" onClick={() => navigate(`/tasks/${t.id}`)}>{t.dueDate}</td>
                        <td className="py-3 px-4">
                          {t.aiRecommendation ? (
                            <button
                              onClick={(e) => { e.stopPropagation(); toggleExpandedAi(t.id); }}
                              className={`flex items-center gap-1 text-xs transition-all px-2 py-1 rounded-full ${t.aiRecommendation._saved
                                  ? 'text-green-400 bg-green-500/10 hover:bg-green-500/20'
                                  : isExpanded
                                    ? 'text-purple-300 bg-purple-500/20 ring-1 ring-purple-500/40'
                                    : 'text-purple-400 hover:text-purple-300 bg-purple-500/10'
                                }`}
                              title={t.aiRecommendation._saved ? 'AI Recommendation Saved' : isExpanded ? 'Collapse AI Panel' : 'Expand AI Recommendation'}
                            >
                              {t.aiRecommendation._saved ? <Check size={12} /> : <Sparkles size={12} />}
                              {t.aiRecommendation._saved ? 'Saved' : isExpanded ? 'Hide' : 'AI'}
                            </button>
                          ) : (
                            <span className="text-text-muted/30 text-xs">—</span>
                          )}
                        </td>
                      </tr>
                      {/* ── Expanded AI Row ── */}
                      {isExpanded && t.aiRecommendation && (
                        <tr key={`${t.id}-ai`}>
                          <td colSpan={8} className="p-0">
                            <div className="border-b border-purple-500/20 bg-gradient-to-b from-purple-500/5 to-transparent">
                              <div className="p-5">
                                {/* Header bar */}
                                <div className="flex items-center justify-between mb-4">
                                  <div className="flex items-center gap-3">
                                    <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-purple-500 to-indigo-500 flex items-center justify-center shadow-lg shadow-purple-500/20">
                                      <Sparkles size={16} className="text-white" />
                                    </div>
                                    <div>
                                      <h4 className="text-sm font-semibold text-white">AI Recommendation</h4>
                                      <p className="text-[11px] text-text-muted">Generated insights for "{t.name}"</p>
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    {!t.aiRecommendation._saved && (
                                      <button
                                        onClick={() => handleAcceptAiRecommendation(t)}
                                        disabled={savingAiForTask === t.id}
                                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-gradient-to-r from-green-600 to-emerald-600 hover:from-green-500 hover:to-emerald-500 text-white shadow-lg shadow-green-500/20 transition-all disabled:opacity-50"
                                      >
                                        {savingAiForTask === t.id ? (
                                          <><span className="animate-spin inline-block w-3 h-3 border-2 border-white/30 border-t-white rounded-full" /> Saving...</>
                                        ) : (
                                          <><Save size={12} /> Accept & Save</>
                                        )}
                                      </button>
                                    )}
                                    {t.aiRecommendation._saved && (
                                      <span className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-green-500/10 text-green-400 border border-green-500/20">
                                        <Check size={12} /> Recommendation Saved
                                      </span>
                                    )}
                                    <button
                                      type="button"
                                      aria-label="Close AI analysis"
                                      onClick={() => toggleExpandedAi(null)}
                                      className="p-1.5 rounded-lg text-text-muted hover:text-text-primary hover:bg-surface-hover transition-colors"
                                    >
                                      <X size={14} aria-hidden="true" />
                                    </button>
                                  </div>
                                </div>

                                {/* Two-column layout: Task summary + AI details */}
                                <div className="flex gap-5">
                                  {/* Left: Task Summary Card */}
                                  <div className="w-[260px] shrink-0">
                                    <div className="rounded-xl bg-surface border border-border p-4 space-y-3">
                                      <h5 className="text-xs font-semibold text-text-muted uppercase tracking-wider">Task Summary</h5>
                                      <div className="space-y-2.5">
                                        <div>
                                          <span className="text-[10px] text-text-muted uppercase tracking-wider">Name</span>
                                          <p className="text-sm text-white font-medium mt-0.5">{t.name}</p>
                                        </div>
                                        {t.description && (
                                          <div>
                                            <span className="text-[10px] text-text-muted uppercase tracking-wider">Description</span>
                                            <p className="text-xs text-text-secondary mt-0.5 line-clamp-3">{t.description}</p>
                                          </div>
                                        )}
                                        <div className="grid grid-cols-2 gap-2">
                                          <div>
                                            <span className="text-[10px] text-text-muted uppercase tracking-wider">Status</span>
                                            <div className="mt-1"><Badge variant={statusVariant[t.status]}>{t.status}</Badge></div>
                                          </div>
                                          <div>
                                            <span className="text-[10px] text-text-muted uppercase tracking-wider">Priority</span>
                                            <div className="mt-1"><Badge variant={priorityVariant[t.priority]}>{t.priority}</Badge></div>
                                          </div>
                                        </div>
                                        <div className="grid grid-cols-2 gap-2">
                                          <div>
                                            <span className="text-[10px] text-text-muted uppercase tracking-wider">Project</span>
                                            <p className="text-xs text-text-secondary mt-0.5">{project?.name || '—'}</p>
                                          </div>
                                          <div>
                                            <span className="text-[10px] text-text-muted uppercase tracking-wider">Assignee</span>
                                            <p className="text-xs text-text-secondary mt-0.5">{assignee?.name || '—'}</p>
                                          </div>
                                        </div>
                                        <div className="grid grid-cols-2 gap-2">
                                          <div>
                                            <span className="text-[10px] text-text-muted uppercase tracking-wider">Due Date</span>
                                            <p className="text-xs text-text-secondary mt-0.5">{t.dueDate || '—'}</p>
                                          </div>
                                          <div>
                                            <span className="text-[10px] text-text-muted uppercase tracking-wider">Progress</span>
                                            <div className="mt-1"><ProgressBar value={t.progress} size="sm" /></div>
                                          </div>
                                        </div>
                                      </div>
                                      <button
                                        onClick={() => navigate(`/tasks/${t.id}`)}
                                        className="w-full mt-2 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-orange/10 text-orange hover:bg-orange/20 transition-colors"
                                      >
                                        <Eye size={12} /> View Full Task
                                      </button>
                                    </div>
                                  </div>

                                  {/* Right: Editable AI Recommendation Blueprint */}
                                  <div className="flex-1 min-w-0 overflow-y-auto max-h-[480px] pe-1">
                                    <TaskAiBlueprintEditor
                                      data={t.aiRecommendation}
                                      editable={!t.aiRecommendation._saved}
                                      onChange={(next) => handleUpdateTaskBlueprint(t.id, next)}
                                      onSave={() => handleAcceptAiRecommendation(t)}
                                      saving={savingAiForTask === t.id}
                                    />
                                  </div>
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          {filtered.length === 0 && <p className="text-sm text-text-muted text-center py-6">No tasks match your filters.</p>}
        </Card>
      ) : (
        /* Grid View */
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map(t => {
            const project = projects.find(p => p.id === t.projectId);
            const assignee = users.find(u => t.assigneeIds.includes(u.id));
            const isExpanded = expandedAiTaskId === t.id;
            return (
              <div key={t.id} className={`transition-all duration-300 ${isExpanded ? 'md:col-span-2 lg:col-span-3' : ''}`}>
                <Card className={`hover:border-orange/30 cursor-pointer transition-all relative ${isExpanded ? 'border-purple-500/30 ring-1 ring-purple-500/20' : ''}`} onClick={() => !isExpanded && navigate(`/tasks/${t.id}`)}>
                  <div className="flex items-center justify-between mb-2">
                    <Badge variant={statusVariant[t.status]}>{t.status}</Badge>
                    <div className="flex items-center gap-2">
                      {t.aiRecommendation && (
                        <button
                          onClick={(e) => { e.stopPropagation(); toggleExpandedAi(t.id); }}
                          className={`flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full transition-all ${t.aiRecommendation._saved
                              ? 'text-green-400 bg-green-500/10 hover:bg-green-500/20'
                              : isExpanded
                                ? 'text-purple-300 bg-purple-500/20 ring-1 ring-purple-500/40'
                                : 'text-purple-400 hover:text-purple-300 bg-purple-500/10'
                            }`}
                        >
                          {t.aiRecommendation._saved ? <Check size={10} /> : <Sparkles size={10} />}
                          {t.aiRecommendation._saved ? 'Saved' : isExpanded ? 'Hide' : 'AI'}
                        </button>
                      )}
                      <Badge variant={priorityVariant[t.priority]}>{t.priority}</Badge>
                    </div>
                  </div>
                  <h3 className="text-sm font-semibold text-white mb-1">{t.name}</h3>
                  <p className="text-xs text-text-muted mb-3">{project?.name}</p>
                  <ProgressBar value={t.progress} size="sm" />
                  <div className="flex items-center justify-between mt-3 pt-2 border-t border-border/50 text-xs text-text-muted">
                    <span>{assignee?.name}</span>
                    <span>{t.dueDate}</span>
                  </div>

                  {/* ── Expanded AI Panel for Grid ── */}
                  {isExpanded && t.aiRecommendation && (
                    <div className="mt-4 pt-4 border-t border-purple-500/20" onClick={(e) => e.stopPropagation()}>
                      {/* Header */}
                      <div className="flex items-center justify-between mb-4">
                        <div className="flex items-center gap-2">
                          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-purple-500 to-indigo-500 flex items-center justify-center shadow-lg shadow-purple-500/20">
                            <Sparkles size={14} className="text-white" />
                          </div>
                          <div>
                            <h4 className="text-xs font-semibold text-white">AI Recommendation</h4>
                            <p className="text-[10px] text-text-muted">Generated insights</p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          {!t.aiRecommendation._saved && (
                            <button
                              onClick={() => handleAcceptAiRecommendation(t)}
                              disabled={savingAiForTask === t.id}
                              className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-gradient-to-r from-green-600 to-emerald-600 hover:from-green-500 hover:to-emerald-500 text-white transition-all disabled:opacity-50"
                            >
                              {savingAiForTask === t.id ? (
                                <><span className="animate-spin inline-block w-3 h-3 border-2 border-white/30 border-t-white rounded-full" /> Saving...</>
                              ) : (
                                <><Save size={11} /> Accept</>
                              )}
                            </button>
                          )}
                          {t.aiRecommendation._saved && (
                            <span className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-green-500/10 text-green-400 border border-green-500/20">
                              <Check size={11} /> Saved
                            </span>
                          )}
                        </div>
                      </div>

                      {/* AI Content */}
                      <div className="max-h-[440px] overflow-y-auto pe-1">
                        <TaskAiBlueprintEditor
                          data={t.aiRecommendation}
                          editable={!t.aiRecommendation._saved}
                          onChange={(next) => handleUpdateTaskBlueprint(t.id, next)}
                          onSave={() => handleAcceptAiRecommendation(t)}
                          saving={savingAiForTask === t.id}
                        />
                      </div>

                      {/* Footer: View Task */}
                      <div className="mt-3 pt-3 border-t border-border/50 flex justify-end">
                        <button
                          onClick={() => navigate(`/tasks/${t.id}`)}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-orange/10 text-orange hover:bg-orange/20 transition-colors"
                        >
                          <Eye size={12} /> View Full Task
                        </button>
                      </div>
                    </div>
                  )}
                </Card>
              </div>
            );
          })}
        </div>
      )}

      {/* ════════════════ Create Task Modal ════════════════ */}
      <Modal
        isOpen={showCreate}
        onClose={() => { setShowCreate(false); resetCreateForm(); }}
        title="Create Task"
        size={showAiPanel ? 'full' : 'lg'}
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Task Details Form */}
          <div className={`space-y-4 ${showAiPanel ? 'lg:col-span-5' : 'lg:col-span-12'}`}>
            <div>
              <label htmlFor="create-task-name" className="block text-sm font-medium text-text-secondary mb-1.5">Task Name *</label>
              <input
                id="create-task-name"
                value={newTask.taskName}
                onChange={e => setNewTask(prev => ({ ...prev, taskName: e.target.value }))}
                className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-orange"
                placeholder="Enter task name..."
              />
            </div>

            <div>
              <label htmlFor="create-task-desc" className="block text-sm font-medium text-text-secondary mb-1.5">Description</label>
              <textarea
                id="create-task-desc"
                rows={3}
                value={newTask.description}
                onChange={e => setNewTask(prev => ({ ...prev, description: e.target.value }))}
                className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-orange resize-y"
                placeholder="Describe scope, goals, and constraints..."
              />
            </div>

            <div>
              <label htmlFor="create-task-dod" className="block text-sm font-medium text-text-secondary mb-1.5">Definition of Done</label>
              <input
                id="create-task-dod"
                value={newTask.definitionOfDone}
                onChange={e => setNewTask(prev => ({ ...prev, definitionOfDone: e.target.value }))}
                className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-orange"
                placeholder="Acceptance criteria for task completion..."
              />
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="create-task-project" className="block text-sm font-medium text-text-secondary mb-1.5">Project *</label>
                <select
                  id="create-task-project"
                  value={newTask.projectId}
                  onChange={e => setNewTask(prev => ({ ...prev, projectId: e.target.value }))}
                  className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-text-primary focus:outline-none focus:border-orange"
                >
                  <option value="">Select project...</option>
                  {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="create-task-priority" className="block text-sm font-medium text-text-secondary mb-1.5">Priority</label>
                <select
                  id="create-task-priority"
                  value={newTask.priority}
                  onChange={e => setNewTask(prev => ({ ...prev, priority: e.target.value }))}
                  className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-text-primary focus:outline-none focus:border-orange"
                >
                  <option value={0}>Low</option>
                  <option value={1}>Medium</option>
                  <option value={2}>High</option>
                  <option value={3}>Critical</option>
                </select>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="create-task-assignee" className="block text-sm font-medium text-text-secondary mb-1.5">Assignee *</label>
                <select
                  id="create-task-assignee"
                  value={newTask.assignedTo}
                  onChange={e => setNewTask(prev => ({ ...prev, assignedTo: e.target.value }))}
                  className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-text-primary focus:outline-none focus:border-orange"
                >
                  <option value="">Select assignee...</option>
                  {users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="create-task-due" className="block text-sm font-medium text-text-secondary mb-1.5">Due Date *</label>
                <input
                  id="create-task-due"
                  type="date"
                  value={newTask.dueDate}
                  onChange={e => setNewTask(prev => ({ ...prev, dueDate: e.target.value }))}
                  className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-text-primary focus:outline-none focus:border-orange"
                />
              </div>
            </div>

            <div>
              <label htmlFor="create-task-start" className="block text-sm font-medium text-text-secondary mb-1.5">Start Date</label>
              <input
                id="create-task-start"
                type="date"
                value={newTask.startDate}
                onChange={e => setNewTask(prev => ({ ...prev, startDate: e.target.value }))}
                className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-text-primary focus:outline-none focus:border-orange"
              />
            </div>

            {selectedSubtasks.length > 0 && aiRecommendation && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-orange-light border border-orange/30">
                <ListChecks size={14} className="text-orange shrink-0" />
                <span className="text-xs text-text-primary font-medium">
                  {selectedSubtasks.length} subtask{selectedSubtasks.length > 1 ? 's' : ''} will be created with this task
                </span>
              </div>
            )}

            {error && <p className="text-sm text-danger">{error}</p>}

            {/* Responsive Action Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-border">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  id="ai-recommend-btn"
                  type="button"
                  variant="secondary"
                  onClick={handleGetRecommendation}
                  disabled={!newTask.taskName || aiLoading}
                >
                  <span className="flex items-center gap-2">
                    <Sparkles size={15} className="text-orange" />
                    {aiLoading ? 'Analyzing...' : 'AI Recommend'}
                  </span>
                </Button>
                {aiRecommendation && !aiLoading && (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={handleApplyAiRecommendation}
                    className="border-success/40 text-success hover:bg-success/10"
                  >
                    <span className="flex items-center gap-1.5">
                      <Check size={15} /> Apply AI to Form
                    </span>
                  </Button>
                )}
              </div>

              <div className="flex items-center gap-2 ms-auto">
                <Button variant="ghost" onClick={() => { setShowCreate(false); resetCreateForm(); }} disabled={creating}>
                  Cancel
                </Button>
                <Button onClick={handleCreateTask} disabled={creating}>
                  {creating ? 'Creating...' : 'Create Task'}
                </Button>
              </div>
            </div>
          </div>

          {/* Right: Editable AI Recommendation Blueprint Panel */}
          {showAiPanel && (
            <div className="lg:col-span-7 border-t lg:border-t-0 lg:border-s border-border pt-4 lg:pt-0 lg:ps-5 max-h-[70vh] overflow-y-auto">
              <div className="flex items-center justify-between mb-4 sticky top-0 bg-surface pb-3 z-10 border-b border-border">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-orange-light border border-orange/30 flex items-center justify-center">
                    <Sparkles size={14} className="text-orange" />
                  </div>
                  <div>
                    <h4 className="text-sm font-semibold text-text-primary">Editable AI Task Blueprint</h4>
                    <p className="text-[11px] text-text-muted">Edit any subtask, indicator, risk, or checklist item before creating.</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAiPanel(false)}
                  aria-label="Hide AI blueprint"
                  className="text-text-muted hover:text-text-primary transition-colors p-1.5 rounded-lg hover:bg-surface-hover"
                >
                  <X size={15} />
                </button>
              </div>

              {aiLoading && (
                <div className="flex flex-col items-center justify-center py-16 text-center">
                  <div className="w-12 h-12 rounded-full border-[3px] border-orange/20 border-t-orange animate-spin mb-4" />
                  <p className="text-sm font-semibold text-text-primary">Generating Task Blueprint...</p>
                  <p className="text-xs text-text-muted mt-1">Analyzing scope, phases, subtasks &amp; completion gates</p>
                </div>
              )}

              {aiError && !aiLoading && (
                <div className="p-4 rounded-lg bg-danger/10 border border-danger/30">
                  <div className="flex items-center gap-2 mb-1">
                    <AlertTriangle size={14} className="text-danger" />
                    <p className="text-sm text-danger font-medium">Recommendation Failed</p>
                  </div>
                  <p className="text-xs text-danger/80 mt-1">{aiError}</p>
                  <button type="button" onClick={handleGetRecommendation} className="mt-3 text-xs text-orange hover:underline">
                    ↻ Retry
                  </button>
                </div>
              )}

              {aiRecommendation && !aiLoading && (
                <TaskAiBlueprintEditor
                  data={aiRecommendation}
                  editable={true}
                  onChange={setAiRecommendation}
                  onApplyDescription={applyAiDescription}
                  onApplyChecklistAsDod={(dodText) => setNewTask((prev) => ({ ...prev, definitionOfDone: dodText }))}
                  showSubtaskCheckboxes={true}
                  selectedSubtasks={selectedSubtasks}
                  onToggleSubtaskSelect={handleToggleSubtaskSelection}
                />
              )}
            </div>
          )}
        </div>
      </Modal>

      {/* AI Recommendation view is now inline - no separate modal needed */}
    </AppLayout>
  );
}
