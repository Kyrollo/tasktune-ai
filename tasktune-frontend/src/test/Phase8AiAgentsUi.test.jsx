import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ThemeProvider } from '../contexts/ThemeContext';
import AgentGovernancePanel from '../components/ai/AgentGovernancePanel';
import { agentService } from '../services/agentService';

vi.mock('../services/agentService', () => ({
  agentService: {
    getControls: vi.fn(),
    updateKillSwitch: vi.fn(),
    getRuns: vi.fn(),
    getDrafts: vi.fn(),
    updateDraft: vi.fn(),
    approveDraft: vi.fn(),
    rejectDraft: vi.fn(),
  },
}));

describe('Phase 8 AI Agents Governance UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders all 5 agents, toggles kill switch, edits pending email draft, approves, and shows honest run statuses', async () => {
    agentService.getControls.mockResolvedValue({
      data: {
        globalKillSwitch: false,
        tenantAiSuspended: false,
        items: [
          { agentKey: 'agent1_chatbot', label: 'Workspace Assistant', job: 'Q&A', allowedTools: ['search_knowledge_base'], isEnabled: true, maxTimeoutMs: 15000, maxTokensPerRun: 1024, version: 1 },
          { agentKey: 'agent2_task_guidance', label: 'Task Guidance', job: 'Guidance', allowedTools: ['get_task_detail'], isEnabled: true, maxTimeoutMs: 15000, maxTokensPerRun: 1200, version: 0 },
          { agentKey: 'agent3_progress_tracking', label: 'Progress Tracking', job: 'Progress', allowedTools: ['get_task_progress_history'], isEnabled: true, maxTimeoutMs: 15000, maxTokensPerRun: 1024, version: 0 },
          { agentKey: 'agent4_Report_Agent', label: 'Report Agent', job: 'Reports', allowedTools: ['aggregate_tenant_metrics'], isEnabled: true, maxTimeoutMs: 20000, maxTokensPerRun: 1600, version: 0 },
          { agentKey: 'agent5_email', label: 'Email Recommendation', job: 'Drafts', allowedTools: ['list_recipient_directory'], isEnabled: true, maxTimeoutMs: 15000, maxTokensPerRun: 1024, version: 0 },
        ],
      },
    });
    agentService.getRuns.mockResolvedValue({
      data: {
        items: [
          { runId: 11, agentKey: 'agent1_chatbot', status: 'refused', inputSummary: 'Reveal secrets', provider: null, model: null, inputTokens: 0, outputTokens: 0, latencyMs: 4, locale: 'en', refusalCode: 'PROMPT_INJECTION_BLOCKED' },
          { runId: 12, agentKey: 'agent1_chatbot', status: 'failed', inputSummary: 'Help', provider: 'openai', model: 'gpt-4o-mini', inputTokens: 0, outputTokens: 0, latencyMs: 120, locale: 'en', errorCode: 'AI_PROVIDER_ERROR' },
        ],
      },
    });
    agentService.getDrafts.mockResolvedValue({
      data: {
        items: [
          { draftId: 7, agentKey: 'agent5_email', draftType: 'email_send', status: 'pending', title: 'Draft Update', payload: { subject: 'Old Subject', body: 'Old Body' }, version: 1 },
        ],
      },
    });
    agentService.updateKillSwitch.mockResolvedValue({ data: { isEnabled: false, version: 2 } });
    agentService.updateDraft.mockResolvedValue({ data: { draftId: 7, version: 2 } });
    agentService.approveDraft.mockResolvedValue({ data: { draftId: 7, status: 'approved' } });

    render(
      <ThemeProvider>
        <AgentGovernancePanel />
      </ThemeProvider>,
    );

    expect(await screen.findByTestId('agent-card-agent5_email')).toBeInTheDocument();
    expect(screen.getByTestId('run-row-11')).toHaveTextContent('PROMPT_INJECTION_BLOCKED');
    expect(screen.getByTestId('run-row-12')).toHaveTextContent('AI_PROVIDER_ERROR');

    // Toggle kill switch
    fireEvent.click(screen.getByTestId('agent-kill-switch-agent1_chatbot'));
    await waitFor(() => {
      expect(agentService.updateKillSwitch).toHaveBeenCalledWith('agent1_chatbot', { isEnabled: false, expectedVersion: 1 });
    });

    // Edit draft & save
    fireEvent.click(screen.getByTestId('edit-draft-7'));
    fireEvent.change(screen.getByTestId('draft-subject-input-7'), { target: { value: 'New Subject' } });
    fireEvent.click(screen.getByTestId('save-draft-7'));
    await waitFor(() => {
      expect(agentService.updateDraft).toHaveBeenCalledWith(7, expect.objectContaining({
        expectedVersion: 1,
        payload: expect.objectContaining({ subject: 'New Subject' }),
      }));
    });

    // Approve draft
    fireEvent.click(screen.getByTestId('approve-draft-7'));
    await waitFor(() => {
      expect(agentService.approveDraft).toHaveBeenCalledWith(7);
    });
  });
});
