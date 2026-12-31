import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import AppLayout from '../../layouts/AppLayout';
import { Card, Badge, ProgressBar, Button } from '../../components/ui';
import { taskService } from '../../services/taskService';
import { commentService } from '../../services/commentService';
import { attachmentService } from '../../services/attachmentService';
import { aiRegistryService } from '../../services/aiRegistryService';
import { useAuth } from '../../contexts/AuthContext';
import { TASK_STATUS_LABELS, TASK_PRIORITY_LABELS } from '../../constants/enums';
import {
  CheckCircle, Circle, Brain, Paperclip, MessageSquare,
  ArrowLeft, Upload, Download, Sparkles, Loader2, AlertTriangle,
  ListChecks, Clock,
  RefreshCw, Trash2, GitBranch, Plus, Edit3
} from 'lucide-react';
import TaskAiBlueprintEditor, { normalizeBlueprintData } from '../../components/ai/TaskAiBlueprintEditor';

const TASK_STATUS_MAP = TASK_STATUS_LABELS;
const TASK_PRIORITY_MAP = TASK_PRIORITY_LABELS;
const SUBTASK_STATUS_MAP = { 0: false, 1: false, 2: true }; // 2 = done

function formatTimeAgo(date) {
  const now = new Date();
  const diffMs = now - date;
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);
  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins} minutes ago`;
  if (diffHours < 24) return `${diffHours} hours ago`;
  if (diffDays < 7) return `${diffDays} days ago`;
  return date.toLocaleDateString();
}

export default function TaskDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canManageStructure = ['Supervisor', 'Manager', 'CEO', 'Admin'].includes(user?.role);
  const [task, setTask] = useState(null);
  const [subtasks, setSubtasks] = useState([]);
  const [newSubtask, setNewSubtask] = useState('');
  const [dependencies, setDependencies] = useState({ prerequisites: [], dependents: [] });
  const [availableTasks, setAvailableTasks] = useState([]);
  const [selectedDepTaskId, setSelectedDepTaskId] = useState('');
  const [depError, setDepError] = useState('');
  const [progressHistory, setProgressHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [comments, setComments] = useState([]);
  const [newComment, setNewComment] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [attachmentsEnabled, setAttachmentsEnabled] = useState(true);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef(null);

  // ── AI Guidance state ──
  const [guidance, setGuidance] = useState(null);
  const [editingGuidance, setEditingGuidance] = useState(false);
  const [savingGuidance, setSavingGuidance] = useState(false);
  const [guidanceLoading, setGuidanceLoading] = useState(false);
  const [guidanceError, setGuidanceError] = useState('');

  useEffect(() => {
    const fetchData = async () => {
      if (!id) return;
      try {
        const [taskRes, subtaskRes, progressRes, commentsRes, depRes, capsRes] = await Promise.all([
          taskService.getTask(id),
          taskService.getSubtasks(id),
          taskService.getProgress(id).catch(() => ({ data: [] })),
          commentService.getComments(id).catch(() => ({ data: [] })),
          taskService.getDependencies(id).catch(() => ({ data: { prerequisites: [], dependents: [] } })),
          aiRegistryService.getRuntimeCapabilities().catch(() => ({ data: null })),
        ]);
        const canLoadAttachments = capsRes?.data?.attachmentsEnabled === true;
        if (capsRes?.data && typeof capsRes.data.attachmentsEnabled === 'boolean') {
          setAttachmentsEnabled(capsRes.data.attachmentsEnabled);
        }
        const attachmentsRes = canLoadAttachments
          ? await attachmentService.getAttachments(id).catch(() => ({ data: [] }))
          : { data: [] };
        const t = taskRes?.data;
        if (t) {
          setTask({
            id: t.taskId ?? t.id,
            name: t.taskName ?? t.name,
            projectId: t.projectId,
            projectName: t.projectName,
            assigneeIds: t.assignedTo ? [t.assignedTo] : [],
            assignedToName: t.assignedToName,
            supervisorId: t.createdBy,
            priority: TASK_PRIORITY_MAP[t.priority] ?? 'Medium',
            status: TASK_STATUS_MAP[t.status] ?? 'Not Started',
            progress: t.completionPercentage ?? t.progress ?? 0,
            startDate: t.startDate ? (typeof t.startDate === 'string' ? t.startDate.slice(0, 10) : t.startDate) : '',
            dueDate: t.dueDate ? (typeof t.dueDate === 'string' ? t.dueDate.slice(0, 10) : t.dueDate) : '',
            submitMethod: t.submitMethod ?? 'File Upload',
            definitionOfDone: t.definitionOfDone ?? ''
          });
        }
        const subItems = (subtaskRes?.data?.items || subtaskRes?.data || [])?.map(s => ({
          id: s.subtaskId ?? s.id,
          text: s.subtaskName ?? s.text,
          done: SUBTASK_STATUS_MAP[s.status] ?? (s.status === 2)
        }));
        setSubtasks(subItems || []);

        const history = Array.isArray(progressRes?.data) ? progressRes.data : progressRes?.data?.items || [];
        setProgressHistory(history);

        const cmts = Array.isArray(commentsRes?.data) ? commentsRes.data : commentsRes?.data?.items || [];
        setComments(cmts);

        const atts = Array.isArray(attachmentsRes?.data) ? attachmentsRes.data : attachmentsRes?.data?.items || [];
        setAttachments(atts);

        setDependencies({
          prerequisites: depRes?.data?.prerequisites || depRes?.data?.items || [],
          dependents: depRes?.data?.dependents || [],
        });

        if (canManageStructure) {
          try {
            const allRes = await taskService.getTasks(1, 50);
            const allItems = allRes?.data?.items || allRes?.data || [];
            setAvailableTasks(allItems.filter((item) => (item.taskId ?? item.id) !== Number(id)));
          } catch {
            setAvailableTasks([]);
          }
        }

        // Fetch any previously cached guidance
        try {
          const guidanceRes = await taskService.getGuidance(id);
          const g = guidanceRes?.data;
          if (g && (g.guidance_text || g.guidanceText || (g.suggested_subtasks?.length ?? 0) > 0 || (g.suggestedSubtasks?.length ?? 0) > 0)) {
            setGuidance(g);
          }
        } catch { /* no cached guidance — that's fine */ }
      } catch (err) {
        console.error('Failed to load task:', err);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [id, canManageStructure]);

  const reloadSubtasks = async () => {
    const subtaskRes = await taskService.getSubtasks(id);
    const subItems = (subtaskRes?.data?.items || subtaskRes?.data || []).map(s => ({
      id: s.subtaskId ?? s.id,
      text: s.subtaskName ?? s.text,
      done: SUBTASK_STATUS_MAP[s.status] ?? (s.status === 2)
    }));
    setSubtasks(subItems);
  };

  const handleToggleSubtask = async (subId) => {
    try {
      await taskService.toggleSubtask(id, subId);
      await reloadSubtasks();
    } catch (err) {
      console.error('Failed to toggle subtask:', err);
    }
  };

  const handleAddSubtask = async () => {
    if (!newSubtask.trim()) return;
    try {
      await taskService.createSubtask(id, { subtaskName: newSubtask.trim() });
      setNewSubtask('');
      await reloadSubtasks();
    } catch (err) {
      console.error('Failed to add subtask:', err);
    }
  };

  const handleDeleteSubtask = async (subId) => {
    try {
      await taskService.deleteSubtask(id, subId);
      await reloadSubtasks();
    } catch (err) {
      console.error('Failed to delete subtask:', err);
    }
  };

  const handleAddDependency = async () => {
    if (!selectedDepTaskId) return;
    setDepError('');
    try {
      await taskService.addDependency(id, { dependsOnTaskId: Number(selectedDepTaskId), dependencyType: 0 });
      setSelectedDepTaskId('');
      const depRes = await taskService.getDependencies(id);
      setDependencies({
        prerequisites: depRes?.data?.prerequisites || depRes?.data?.items || [],
        dependents: depRes?.data?.dependents || [],
      });
    } catch (err) {
      setDepError(err.response?.data?.message || 'Unable to add task dependency.');
    }
  };

  const handleRemoveDependency = async (dependencyId) => {
    setDepError('');
    try {
      await taskService.removeDependency(id, dependencyId);
      const depRes = await taskService.getDependencies(id);
      setDependencies({
        prerequisites: depRes?.data?.prerequisites || depRes?.data?.items || [],
        dependents: depRes?.data?.dependents || [],
      });
    } catch (err) {
      setDepError(err.response?.data?.message || 'Unable to remove dependency.');
    }
  };

  const handleDownloadAttachment = async (att) => {
    const attachmentId = att.attachmentId ?? att.id;
    try {
      const response = await attachmentService.downloadAttachment(id, attachmentId);
      const blob = new Blob([response.data]);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = att.fileName ?? att.name ?? `attachment-${attachmentId}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Download failed:', err);
    }
  };

  const handleDeleteAttachment = async (att) => {
    const attachmentId = att.attachmentId ?? att.id;
    try {
      await attachmentService.deleteAttachment(id, attachmentId);
      const res = await attachmentService.getAttachments(id);
      setAttachments(Array.isArray(res?.data) ? res.data : res?.data?.items || []);
    } catch (err) {
      console.error('Delete attachment failed:', err);
    }
  };

  // ── Generate Guidance handler ──
  const handleGenerateGuidance = async () => {
    setGuidanceLoading(true);
    setGuidanceError('');
    try {
      const res = await taskService.generateGuidance(id, { ...task, subtasks });
      setGuidance(res?.data ?? null);
    } catch (err) {
      console.error('Guidance generation failed:', err);
      setGuidanceError(
        err?.response?.data?.ExceptionMessage ||
        err?.response?.data?.Message ||
        err?.response?.data?.exceptionMessage ||
        err?.response?.data?.message ||
        (typeof err?.response?.data === 'string' ? err.response.data : null) ||
        err?.message ||
        'Failed to generate guidance. Please try again.'
      );
    } finally {
      setGuidanceLoading(false);
    }
  };

  const handleSaveGuidance = async (nextBlueprint) => {
    setSavingGuidance(true);
    setGuidanceError('');
    try {
      const normalized = normalizeBlueprintData(nextBlueprint);
      const { data } = await taskService.saveGuidance(id, normalized);
      setGuidance(normalizeBlueprintData(data));
      setEditingGuidance(false);
      if (normalized.definition_of_done) {
        setTask((prev) => (prev ? { ...prev, definitionOfDone: normalized.definition_of_done } : prev));
      }
    } catch (err) {
      setGuidanceError(err?.response?.data?.message || 'Unable to save task guidance changes.');
    } finally {
      setSavingGuidance(false);
    }
  };

  const handleQuickAddSubtaskFromBlueprint = async (text) => {
    if (!text?.trim()) return;
    try {
      await taskService.createSubtask(id, { subtaskName: text.trim() });
      await reloadSubtasks();
    } catch (err) {
      console.error('Failed to add subtask from blueprint:', err);
    }
  };

  if (loading) return (
    <AppLayout title="Task Details">
      <div className="flex items-center justify-center h-64"><div className="text-text-secondary">Loading...</div></div>
    </AppLayout>
  );

  if (!task) {
    return (
      <AppLayout title="Task Not Found">
        <Card>
          <p className="text-text-secondary">Task not found.</p>
          <Button className="mt-4" onClick={() => navigate(-1)}>Go Back</Button>
        </Card>
      </AppLayout>
    );
  }

  const project = { name: task.projectName };
  const supervisor = task.supervisorId ? { name: 'Supervisor' } : null;
  const assignees = task.assigneeIds?.length ? [{ id: task.assigneeIds[0], name: task.assignedToName ?? 'Assignee', position: '' }] : [];
  const completedSubtasks = subtasks.filter(s => s.done).length;

  const statusVariant = { 'Completed': 'success', 'In Progress': 'orange', 'In Review': 'info', 'Not Started': 'default' };
  const priorityVariant = { High: 'danger', Medium: 'warning', Low: 'default' };

  return (
    <AppLayout title="Task Details">
      {/* Back button */}
      <button onClick={() => navigate(-1)} className="flex items-center gap-2 text-sm text-text-secondary hover:text-white mb-4 transition-colors">
        <ArrowLeft size={16} /> Back
      </button>

      <div className="grid lg:grid-cols-3 gap-6">
        {/* Main content */}
        <div className="lg:col-span-2 space-y-4">
          {/* Task info */}
          <Card>
            <div className="flex items-start justify-between mb-4">
              <div>
                <h2 className="text-xl font-bold text-white mb-2">{task.name}</h2>
                <div className="flex items-center gap-3 flex-wrap">
                  <Badge variant={statusVariant[task.status]}>{task.status}</Badge>
                  <Badge variant={priorityVariant[task.priority]}>{task.priority} Priority</Badge>
                  <span className="text-xs text-text-muted">{project?.name}</span>
                </div>
              </div>
              <Button onClick={() => navigate(`/tasks/${task.id}/submit`)}>Submit Progress</Button>
            </div>

            <div className="mb-4">
              <div className="flex items-center justify-between mb-1">
                <span className="text-sm text-text-secondary">Progress</span>
                <span className="text-sm font-medium text-white">{task.progress}%</span>
              </div>
              <ProgressBar value={task.progress} size="lg" />
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
              <div>
                <p className="text-text-muted text-xs">Start Date</p>
                <p className="text-white">{task.startDate}</p>
              </div>
              <div>
                <p className="text-text-muted text-xs">Due Date</p>
                <p className="text-white">{task.dueDate}</p>
              </div>
              <div>
                <p className="text-text-muted text-xs">Submit Method</p>
                <p className="text-white">{task.submitMethod}</p>
              </div>
              <div>
                <p className="text-text-muted text-xs">Supervisor</p>
                <p className="text-white">{supervisor?.name || '—'}</p>
              </div>
            </div>
          </Card>

          {/* Definition of Done */}
          <Card>
            <h3 className="text-base font-semibold text-white mb-3">Definition of Done</h3>
            <p className="text-sm text-text-secondary">{task.definitionOfDone}</p>
          </Card>

          {/* Subtasks */}
          <Card>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-base font-semibold text-white">Subtasks</h3>
              <span className="text-xs text-text-secondary">{completedSubtasks}/{subtasks.length} completed</span>
            </div>
            {subtasks.length === 0 ? (
              <p className="text-sm text-text-muted">No subtasks defined.</p>
            ) : (
              <div className="space-y-2">
                {subtasks.map(st => (
                  <div key={st.id} className="flex items-center justify-between gap-3 p-2 rounded-lg hover:bg-surface-hover">
                    <button
                      type="button"
                      onClick={() => handleToggleSubtask(st.id)}
                      className="flex items-center gap-3 text-left flex-1 min-w-0"
                    >
                      {st.done ? <CheckCircle size={18} className="text-success shrink-0" /> : <Circle size={18} className="text-text-muted shrink-0" />}
                      <span className={`text-sm truncate ${st.done ? 'text-text-muted line-through' : 'text-white'}`}>{st.text}</span>
                    </button>
                    {canManageStructure && (
                      <button
                        type="button"
                        onClick={() => handleDeleteSubtask(st.id)}
                        aria-label={`Delete subtask ${st.text}`}
                        className="p-1 text-text-muted hover:text-danger"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
            {canManageStructure && (
              <div className="mt-3 flex gap-2">
                <input
                  value={newSubtask}
                  onChange={(e) => setNewSubtask(e.target.value)}
                  placeholder="Add subtask..."
                  className="flex-1 bg-bg border border-border rounded-lg px-3 py-1.5 text-sm text-white placeholder:text-text-muted focus:outline-none focus:border-orange"
                />
                <Button onClick={handleAddSubtask} className="px-3 py-1.5">
                  <span className="flex items-center gap-1"><Plus size={14} /> Add</span>
                </Button>
              </div>
            )}
          </Card>

          {/* Dependencies */}
          <Card>
            <div className="flex items-center gap-2 mb-3">
              <GitBranch size={16} className="text-orange" />
              <h3 className="text-base font-semibold text-white">Task Dependencies</h3>
            </div>
            {depError && <p className="text-xs text-danger mb-2">{depError}</p>}
            <div className="space-y-2 mb-3">
              {dependencies.prerequisites.length === 0 ? (
                <p className="text-sm text-text-muted">No prerequisite dependencies.</p>
              ) : (
                dependencies.prerequisites.map((dep) => (
                  <div key={dep.dependencyId} className="flex items-center justify-between p-2 bg-bg rounded-lg border border-border/40 text-sm">
                    <button
                      type="button"
                      onClick={() => navigate(`/tasks/${dep.dependsOnTaskId}`)}
                      className="text-white hover:text-orange text-left truncate"
                    >
                      Depends on: {dep.dependsOnTaskName} ({TASK_STATUS_MAP[dep.dependsOnStatus] || 'Pending'})
                    </button>
                    {canManageStructure && (
                      <button
                        type="button"
                        onClick={() => handleRemoveDependency(dep.dependencyId)}
                        aria-label="Remove dependency"
                        className="text-text-muted hover:text-danger ml-2 shrink-0"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                ))
              )}
              {dependencies.dependents.length > 0 && (
                <div className="pt-2 space-y-1">
                  <p className="text-xs text-text-muted uppercase">Blocks</p>
                  {dependencies.dependents.map((blk) => (
                    <div key={blk.dependencyId} className="text-xs text-text-secondary p-2 bg-bg/60 rounded-lg">
                      Blocks task #{blk.taskId}: {blk.blockedTaskName}
                    </div>
                  ))}
                </div>
              )}
            </div>
            {canManageStructure && availableTasks.length > 0 && (
              <div className="flex gap-2">
                <select
                  value={selectedDepTaskId}
                  onChange={(e) => setSelectedDepTaskId(e.target.value)}
                  className="flex-1 bg-bg border border-border rounded-lg px-3 py-1.5 text-sm text-white focus:outline-none focus:border-orange"
                >
                  <option value="">Select prerequisite task...</option>
                  {availableTasks.map((tItem) => (
                    <option key={tItem.taskId ?? tItem.id} value={tItem.taskId ?? tItem.id}>
                      {tItem.taskName ?? tItem.name}
                    </option>
                  ))}
                </select>
                <Button onClick={handleAddDependency} className="px-3 py-1.5">Link</Button>
              </div>
            )}
          </Card>

          {/* ═══════════════ AI Guidance (full-width, main area) ═══════════════ */}
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div className="flex items-center gap-2">
                <Brain size={20} className="text-orange" />
                <h3 className="text-lg font-semibold text-text-primary">AI Task Blueprint</h3>
              </div>
              <div className="flex items-center gap-2">
                {guidance && !guidanceLoading && (
                  <button
                    type="button"
                    onClick={() => setEditingGuidance((prev) => !prev)}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-bg border border-border text-text-secondary hover:text-text-primary hover:border-orange transition-colors"
                  >
                    <Edit3 size={13} /> {editingGuidance ? 'Done Editing' : 'Edit Blueprint'}
                  </button>
                )}
                <button
                  id="generate-guidance-btn"
                  onClick={handleGenerateGuidance}
                  disabled={guidanceLoading}
                  className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all bg-orange text-white hover:bg-orange-hover disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {guidanceLoading ? (
                    <><Loader2 size={16} className="animate-spin" /> Generating…</>
                  ) : guidance ? (
                    <><RefreshCw size={15} /> Regenerate</>
                  ) : (
                    <><Sparkles size={15} /> Generate Guidance</>
                  )}
                </button>
              </div>
            </div>

            {/* Loading state */}
            {guidanceLoading && (
              <div className="flex flex-col items-center justify-center py-12 gap-4">
                <div className="relative">
                  <div className="w-16 h-16 rounded-full border-4 border-orange/20 border-t-orange animate-spin" />
                  <Brain size={24} className="text-orange absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" />
                </div>
                <div className="text-center">
                  <p className="text-white font-medium">Analyzing your task…</p>
                  <p className="text-sm text-text-muted mt-1">The AI agent is generating personalized guidance</p>
                </div>
              </div>
            )}

            {/* Error state */}
            {guidanceError && !guidanceLoading && (
              <div className="p-4 bg-red-500/10 border border-red-500/30 rounded-lg flex items-start gap-3">
                <AlertTriangle size={18} className="text-red-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-medium text-red-400">Generation Failed</p>
                  <p className="text-sm text-red-400/80 mt-1">{guidanceError}</p>
                </div>
              </div>
            )}

            {/* Empty state */}
            {!guidance && !guidanceLoading && !guidanceError && (
              <div className="flex flex-col items-center justify-center py-10 gap-3">
                <div className="w-14 h-14 rounded-full bg-orange/10 flex items-center justify-center">
                  <Sparkles size={26} className="text-orange" />
                </div>
                <p className="text-white font-medium">Get AI-powered guidance</p>
                <p className="text-sm text-text-muted text-center max-w-sm">
                  Click <strong>Generate Guidance</strong> to get a detailed breakdown, risk assessment, and actionable steps for this task.
                </p>
              </div>
            )}

            {/* ── Guidance Content (Editable Blueprint Cards) ── */}
            {guidance && !guidanceLoading && (
              <TaskAiBlueprintEditor
                data={guidance}
                editable={editingGuidance}
                onChange={setGuidance}
                onSave={handleSaveGuidance}
                saving={savingGuidance}
                onQuickCreateSubtask={canManageStructure ? handleQuickAddSubtaskFromBlueprint : undefined}
                onApplyChecklistAsDod={async (dodText) => {
                  const next = { ...normalizeBlueprintData(guidance), definition_of_done: dodText };
                  setGuidance(next);
                  await handleSaveGuidance(next);
                }}
              />
            )}
          </Card>

          {/* Comments */}
          <Card>
            <div className="flex items-center gap-2 mb-3">
              <MessageSquare size={16} className="text-orange" />
              <h3 className="text-base font-semibold text-white">Comments</h3>
            </div>
            <div className="space-y-3">
              {comments.length === 0 ? (
                <p className="text-sm text-text-muted">No comments yet.</p>
              ) : (
                comments.map((c) => {
                  const name = c.userName ?? c.userFullName ?? 'User';
                  const time = c.createdAt ? formatTimeAgo(new Date(c.createdAt)) : '';
                  return (
                    <div key={c.commentId ?? c.id ?? c.createdAt} className="p-3 bg-bg rounded-lg border border-border/50">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-sm font-medium text-white">{name}</span>
                        <span className="text-xs text-text-muted">{time}</span>
                      </div>
                      <p className="text-sm text-text-secondary">{c.content ?? c.text}</p>
                    </div>
                  );
                })
              )}
            </div>
            <div className="mt-3 flex gap-2">
              <input
                value={newComment}
                onChange={(e) => setNewComment(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && newComment.trim()) {
                    e.preventDefault();
                    commentService.addComment(id, newComment.trim()).then(() => {
                      setNewComment('');
                      commentService.getComments(id).then((res) =>
                        setComments(Array.isArray(res?.data) ? res.data : res?.data?.items || [])
                      );
                    });
                  }
                }}
                placeholder="Add a comment..."
                className="flex-1 bg-bg border border-border rounded-lg px-4 py-2 text-sm text-white placeholder:text-text-muted focus:outline-none focus:border-orange"
              />
              <Button
                onClick={() => {
                  if (!newComment.trim()) return;
                  commentService.addComment(id, newComment.trim()).then(() => {
                    setNewComment('');
                    commentService.getComments(id).then((res) =>
                      setComments(Array.isArray(res?.data) ? res.data : res?.data?.items || [])
                    );
                  });
                }}
              >
                Send
              </Button>
            </div>
          </Card>
        </div>

        {/* Right sidebar */}
        <div className="space-y-4">
          {/* Assignees */}
          <Card>
            <h3 className="text-base font-semibold text-white mb-3">Assignees</h3>
            <div className="space-y-2">
              {assignees.map(a => (
                <div key={a.id} onClick={() => navigate(`/profile/${a.id}`)} className="flex items-center gap-3 p-2 rounded-lg hover:bg-surface-hover cursor-pointer">
                  <div className="w-8 h-8 rounded-full bg-orange/20 flex items-center justify-center text-orange text-sm font-medium">{a.name.charAt(0)}</div>
                  <div>
                    <p className="text-sm text-white">{a.name}</p>
                    <p className="text-xs text-text-muted">{a.position}</p>
                  </div>
                </div>
              ))}
            </div>
          </Card>

          {/* Attachments */}
          <Card>
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Paperclip size={16} className="text-orange" />
                <h3 className="text-base font-semibold text-white">Attachments</h3>
              </div>
              {attachmentsEnabled ? (
                <button
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading}
                  className="flex items-center gap-1.5 text-xs text-orange hover:text-orange/80 transition-colors disabled:opacity-50"
                >
                  <Upload size={14} />
                  {uploading ? 'Uploading...' : 'Upload'}
                </button>
              ) : (
                <span data-testid="attachments-disabled-badge" className="text-[11px] px-2 py-0.5 rounded-full bg-warning/15 text-warning">
                  Disabled ($0)
                </span>
              )}
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setUploading(true);
                  try {
                    await attachmentService.uploadAttachment(id, file);
                    const res = await attachmentService.getAttachments(id);
                    setAttachments(Array.isArray(res?.data) ? res.data : res?.data?.items || []);
                  } catch (err) {
                    console.error('Upload failed:', err);
                  } finally {
                    setUploading(false);
                    e.target.value = '';
                  }
                }}
              />
            </div>
            <div className="space-y-2">
              {!attachmentsEnabled && (
                <p data-testid="attachments-disabled-notice" className="text-xs text-warning bg-warning/10 border border-warning/30 rounded-lg p-2.5">
                  File attachments and malware scanning are disabled in the zero-budget release until EU storage and a private scanner are approved.
                </p>
              )}
              {attachments.length === 0 ? (
                <p className="text-sm text-text-muted">No attachments uploaded yet.</p>
              ) : (
                attachments.map((att) => {
                  const attachmentId = att.attachmentId ?? att.id;
                  const name = att.fileName ?? att.name ?? 'File';
                  const size = att.fileSize ?? att.size;
                  const sizeLabel = size ? (size < 1024 ? `${size} B` : size < 1048576 ? `${(size / 1024).toFixed(1)} KB` : `${(size / 1048576).toFixed(1)} MB`) : '';
                  const uploader = att.uploadedByName ?? att.userName ?? '';
                  return (
                    <div key={attachmentId ?? name} className="flex items-center justify-between p-2 rounded-lg hover:bg-surface-hover group">
                      <div className="flex items-center gap-2 min-w-0">
                        <Paperclip size={14} className="text-text-muted shrink-0" />
                        <div className="min-w-0">
                          <p className="text-sm text-white truncate">{name}</p>
                          <p className="text-xs text-text-muted">{[sizeLabel, uploader].filter(Boolean).join(' · ')}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {attachmentId && (
                          <button
                            type="button"
                            onClick={() => handleDownloadAttachment(att)}
                            aria-label={`Download ${name}`}
                            className="text-orange hover:text-orange/80"
                          >
                            <Download size={14} />
                          </button>
                        )}
                        {attachmentId && (
                          <button
                            type="button"
                            onClick={() => handleDeleteAttachment(att)}
                            aria-label={`Delete ${name}`}
                            className="text-text-muted hover:text-danger"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </Card>

          {/* Activity Timeline */}
          <Card>
            <div className="flex items-center gap-2 mb-3">
              <Clock size={16} className="text-orange" />
              <h3 className="text-base font-semibold text-white">Activity</h3>
            </div>
            <div className="space-y-3">
              {progressHistory.length === 0 ? (
                <p className="text-sm text-text-muted">No activity recorded yet.</p>
              ) : (
                progressHistory.map((ev) => {
                  const pct = ev.completionPercentage ?? ev.CompletionPercentage ?? 0;
                  const notes = ev.notes ?? ev.Notes;
                  const text = notes ? `Progress updated to ${pct}% — ${notes}` : `Progress updated to ${pct}%`;
                  const submittedAt = ev.submittedAt ?? ev.SubmittedAt;
                  const submittedByName = ev.submittedByName ?? ev.SubmittedByName;
                  const submittedDate = submittedAt ? (typeof submittedAt === 'string' ? new Date(submittedAt) : submittedAt) : null;
                  const timeAgo = submittedDate ? formatTimeAgo(submittedDate) : '';
                  return (
                    <div key={ev.progressId ?? ev.ProgressId ?? ev.submittedAt} className="flex items-start gap-3">
                      <div className="w-1.5 h-1.5 rounded-full bg-orange mt-2 shrink-0" />
                      <div>
                        <p className="text-sm text-text-secondary">{text}</p>
                        <p className="text-xs text-text-muted">{submittedByName ? `${submittedByName} · ` : ''}{timeAgo}</p>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </Card>
        </div>
      </div>
    </AppLayout>
  );
}
