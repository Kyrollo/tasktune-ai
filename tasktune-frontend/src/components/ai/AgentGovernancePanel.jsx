import { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Card } from '../ui';
import { agentService } from '../../services/agentService';
import { useTheme } from '../../contexts/ThemeContext';
import { Bot, Check, Edit3, RefreshCw, ShieldAlert, ShieldCheck, X } from 'lucide-react';

const statusTone = (status) =>
  ({
    completed: 'success',
    approved: 'success',
    pending: 'warning',
    refused: 'warning',
    failed: 'danger',
    timed_out: 'danger',
    killed: 'danger',
    rejected: 'default',
  }[status] || 'default');

export default function AgentGovernancePanel() {
  const { t } = useTheme();
  const [controls, setControls] = useState([]);
  const [globalKillSwitch, setGlobalKillSwitch] = useState(false);
  const [tenantAiSuspended, setTenantAiSuspended] = useState(false);
  const [runs, setRuns] = useState([]);
  const [drafts, setDrafts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [editTitle, setEditTitle] = useState('');
  const [editBody, setEditBody] = useState('');
  const [editSubject, setEditSubject] = useState('');
  const [editSubtasks, setEditSubtasks] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [ctrlRes, runsRes, draftsRes] = await Promise.all([
        agentService.getControls(),
        agentService.getRuns({ pageSize: 20 }),
        agentService.getDrafts({ pageSize: 20 }),
      ]);
      setControls(ctrlRes.data?.items || []);
      setGlobalKillSwitch(Boolean(ctrlRes.data?.globalKillSwitch));
      setTenantAiSuspended(Boolean(ctrlRes.data?.tenantAiSuspended));
      setRuns(runsRes.data?.items || []);
      setDrafts(draftsRes.data?.items || []);
    } catch (e) {
      setError(e.response?.data?.message || 'Agent governance data could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleToggleKillSwitch = async (agent) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await agentService.updateKillSwitch(agent.agentKey, {
        isEnabled: !agent.isEnabled,
        expectedVersion: agent.version ?? 0,
      });
      setNotice(`${agent.label} ${agent.isEnabled ? 'disabled' : 'enabled'}.`);
      await loadAll();
    } catch (e) {
      setError(e.response?.data?.message || 'Could not update kill switch.');
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (draft) => {
    setEditingId(draft.draftId);
    setEditTitle(draft.title || '');
    setEditSubject(draft.payload?.subject || '');
    setEditBody(draft.payload?.body || draft.payload?.summary || draft.payload?.guidanceText || '');
    setEditSubtasks(Array.isArray(draft.payload?.suggestedSubtasks) ? draft.payload.suggestedSubtasks.join('\n') : '');
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditTitle('');
    setEditSubject('');
    setEditBody('');
    setEditSubtasks('');
  };

  const saveDraft = async (draft) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      let payloadPatch = {};
      if (draft.draftType === 'email_send') {
        payloadPatch = { subject: editSubject, body: editBody };
      } else if (draft.draftType === 'report_publish') {
        payloadPatch = { title: editTitle, summary: editBody };
      } else if (draft.draftType === 'task_subtasks_apply') {
        payloadPatch = {
          guidanceText: editBody,
          suggestedSubtasks: editSubtasks.split('\n').map((s) => s.trim()).filter(Boolean),
        };
      }
      await agentService.updateDraft(draft.draftId, {
        title: editTitle,
        payload: payloadPatch,
        expectedVersion: draft.version,
      });
      setNotice(`Draft #${draft.draftId} updated.`);
      cancelEdit();
      await loadAll();
    } catch (e) {
      setError(e.response?.data?.message || 'Could not save draft changes.');
    } finally {
      setBusy(false);
    }
  };

  const approveDraft = async (draft) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await agentService.approveDraft(draft.draftId);
      setNotice(`Draft #${draft.draftId} approved and applied.`);
      await loadAll();
    } catch (e) {
      setError(e.response?.data?.message || 'Could not approve draft.');
    } finally {
      setBusy(false);
    }
  };

  const rejectDraft = async (draft) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await agentService.rejectDraft(draft.draftId, 'Rejected during human review');
      setNotice(`Draft #${draft.draftId} rejected.`);
      await loadAll();
    } catch (e) {
      setError(e.response?.data?.message || 'Could not reject draft.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid="agent-governance-panel" className="space-y-4">
      <Card>
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Bot size={20} className="mt-0.5 text-orange shrink-0" />
            <div>
              <h3 className="text-base font-semibold text-text-primary">{t('AI Agents Runtime & Kill Switches', 'AI Agents Runtime & Kill Switches')}</h3>
              <p className="text-xs text-text-muted">
                {t('ai.gov.desc', 'Companies supply their own BYOK AI API keys; provider failures are surfaced directly without mock fallback. Exactly 5 single-job agents are permitted; sending mail or changing data requires approval of an editable draft.')}
              </p>
            </div>
          </div>
          <Button variant="secondary" size="sm" onClick={loadAll} disabled={loading}>
            <RefreshCw size={14} className="me-1.5" />
            {t('common.refresh', 'Refresh')}
          </Button>
        </div>

        {(globalKillSwitch || tenantAiSuspended) && (
          <div role="alert" className="mb-3 flex items-center gap-2 rounded-lg border border-danger/30 bg-danger/10 p-2.5 text-xs text-danger">
            <ShieldAlert size={16} />
            <span>
              {globalKillSwitch
                ? t('ai.gov.globalKillActive', 'Platform global AI agents kill switch is active.')
                : t('ai.gov.tenantSuspended', 'AI operations are suspended for this workspace.')}
            </span>
          </div>
        )}
        {error && <div role="alert" className="mb-3 rounded-lg border border-danger/30 bg-danger/10 p-2.5 text-xs text-danger">{error}</div>}
        {notice && <div role="status" className="mb-3 rounded-lg border border-success/30 bg-success/10 p-2.5 text-xs text-success">{notice}</div>}

        {loading ? (
          <p className="py-6 text-center text-xs text-text-secondary">{t('ai.gov.loading', 'Loading agent governance…')}</p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {controls.map((agent) => (
              <div key={agent.agentKey} data-testid={`agent-card-${agent.agentKey}`} className="rounded-lg border border-border bg-bg p-3 flex flex-col justify-between gap-3">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-text-primary">{agent.label}</p>
                    <Badge variant={agent.isEnabled ? 'success' : 'danger'}>
                      {agent.isEnabled ? t('ai.gov.enabled', 'Enabled') : t('ai.gov.disabled', 'Disabled')}
                    </Badge>
                  </div>
                  <p className="mt-1 text-[11px] font-mono text-text-muted">{agent.agentKey}</p>
                  <p className="mt-1.5 text-xs text-text-secondary">{agent.job}</p>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {(agent.allowedTools || []).map((tool) => (
                      <span key={tool} className="rounded border border-border px-1.5 py-0.5 text-[10px] font-mono text-text-muted">
                        {tool}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 border-t border-border/50 pt-2">
                  <span className="text-[11px] text-text-muted">
                    {t('ai.gov.timeout', 'Timeout')} {Math.round(Number(agent.maxTimeoutMs || 15000) / 1000)}s · {t('ai.gov.maxTok', 'Max')} {agent.maxTokensPerRun} tok
                  </span>
                  <Button
                    size="sm"
                    variant={agent.isEnabled ? 'danger' : 'primary'}
                    disabled={busy}
                    data-testid={`agent-kill-switch-${agent.agentKey}`}
                    onClick={() => handleToggleKillSwitch(agent)}
                  >
                    {agent.isEnabled ? t('ai.gov.disableBtn', 'Disable') : t('ai.gov.enableBtn', 'Enable')}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card data-testid="agent-drafts-panel">
          <div className="mb-3 flex items-center gap-2">
            <ShieldCheck size={18} className="text-orange" />
            <h3 className="text-base font-semibold text-text-primary">{t('AI Agent Drafts (Editable Approval Queue)', 'AI Agent Drafts (Editable Approval Queue)')}</h3>
          </div>
          <div className="space-y-2.5">
            {drafts.map((d) => {
              const isEditing = editingId === d.draftId;
              return (
                <div key={d.draftId} data-testid={`draft-row-${d.draftId}`} className="rounded-lg border border-border bg-bg p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-text-primary truncate">#{d.draftId} · {d.title}</p>
                      <p className="text-[11px] text-text-muted">{d.agentKey} · {d.draftType} · v{d.version}</p>
                    </div>
                    <Badge variant={statusTone(d.status)}>{d.status}</Badge>
                  </div>

                  {isEditing ? (
                    <div className="space-y-2 border-t border-border/50 pt-2">
                      <label className="block text-xs text-text-secondary">
                        Title
                        <input
                          data-testid={`draft-title-input-${d.draftId}`}
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          className="mt-1 w-full rounded border border-border bg-surface px-2.5 py-1.5 text-sm text-text-primary"
                        />
                      </label>
                      {d.draftType === 'email_send' && (
                        <label className="block text-xs text-text-secondary">
                          Email Subject
                          <input
                            data-testid={`draft-subject-input-${d.draftId}`}
                            value={editSubject}
                            onChange={(e) => setEditSubject(e.target.value)}
                            className="mt-1 w-full rounded border border-border bg-surface px-2.5 py-1.5 text-sm text-text-primary"
                          />
                        </label>
                      )}
                      <label className="block text-xs text-text-secondary">
                        {d.draftType === 'task_subtasks_apply' ? 'Guidance Text' : 'Content / Body'}
                        <textarea
                          data-testid={`draft-body-input-${d.draftId}`}
                          rows={3}
                          value={editBody}
                          onChange={(e) => setEditBody(e.target.value)}
                          className="mt-1 w-full rounded border border-border bg-surface px-2.5 py-1.5 text-sm text-text-primary"
                        />
                      </label>
                      {d.draftType === 'task_subtasks_apply' && (
                        <label className="block text-xs text-text-secondary">
                          Suggested Subtasks (one per line)
                          <textarea
                            rows={3}
                            value={editSubtasks}
                            onChange={(e) => setEditSubtasks(e.target.value)}
                            className="mt-1 w-full rounded border border-border bg-surface px-2.5 py-1.5 text-sm text-text-primary"
                          />
                        </label>
                      )}
                      <div className="flex gap-2">
                        <Button size="sm" disabled={busy} data-testid={`save-draft-${d.draftId}`} onClick={() => saveDraft(d)}>Save draft</Button>
                        <Button size="sm" variant="secondary" disabled={busy} onClick={cancelEdit}>Cancel</Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <p className="text-xs text-text-secondary line-clamp-3">
                        {d.payload?.subject ? `${d.payload.subject} — ` : ''}
                        {d.payload?.body || d.payload?.summary || d.payload?.guidanceText || (d.payload?.suggestedSubtasks || []).join(', ')}
                      </p>
                      {d.status === 'pending' && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          <Button size="sm" variant="secondary" disabled={busy} data-testid={`edit-draft-${d.draftId}`} onClick={() => startEdit(d)}>
                            <Edit3 size={13} className="me-1" />
                            Edit
                          </Button>
                          <Button size="sm" disabled={busy} data-testid={`approve-draft-${d.draftId}`} onClick={() => approveDraft(d)}>
                            <Check size={13} className="me-1" />
                            Approve &amp; apply
                          </Button>
                          <Button size="sm" variant="danger" disabled={busy} data-testid={`reject-draft-${d.draftId}`} onClick={() => rejectDraft(d)}>
                            <X size={13} className="me-1" />
                            Reject
                          </Button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}
            {!drafts.length && <p className="py-6 text-center text-xs text-text-muted">{t('ai.gov.noDrafts', 'No pending or reviewed agent drafts yet.')}</p>}
          </div>
        </Card>

        <Card data-testid="agent-runs-panel">
          <h3 className="mb-3 text-base font-semibold text-text-primary">{t('Recent AI Agent Runs', 'Recent AI Agent Runs')}</h3>
          <div className="space-y-2">
            {runs.map((r) => (
              <div key={r.runId} data-testid={`run-row-${r.runId}`} className="rounded-lg border border-border bg-bg p-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-text-primary">#{r.runId} · {r.agentKey}</span>
                  <Badge variant={statusTone(r.status)}>{r.status}</Badge>
                </div>
                <p className="mt-1 truncate text-text-secondary">{r.inputSummary}</p>
                <p className="mt-1 text-[11px] text-text-muted">
                  {r.provider ? `${r.provider}/${r.model} · ` : ''}
                  {r.inputTokens + r.outputTokens} tok · {r.latencyMs}ms · {r.locale.toUpperCase()}
                  {r.refusalCode ? ` · ${r.refusalCode}` : ''}
                  {r.errorCode ? ` · ${r.errorCode}` : ''}
                </p>
              </div>
            ))}
            {!runs.length && <p className="py-6 text-center text-xs text-text-muted">{t('ai.gov.noRuns', 'No agent runs recorded yet.')}</p>}
          </div>
        </Card>
      </div>
    </div>
  );
}
