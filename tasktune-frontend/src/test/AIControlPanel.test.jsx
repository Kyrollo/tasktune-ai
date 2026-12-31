import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AIControlPanel from '../pages/admin/AIControlPanel';
import { ThemeProvider } from '../contexts/ThemeContext';
import api from '../services/api';
import { billingService } from '../services/billingService';

vi.mock('../layouts/AppLayout', () => ({
  default: ({ title, children }) => (
    <div>
      <h1>{title}</h1>
      {children}
    </div>
  ),
}));

describe('AIControlPanel screen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(billingService, 'getSummary').mockResolvedValue({
      data: {
        company: { companyId: 1, aiSuspended: false },
        usage: { aiTokensUsed: 4200 },
      },
    });
    vi.spyOn(api, 'get').mockImplementation((url) => {
      if (url === '/ai/models' || url === '/ai/models?refresh=true') {
        return Promise.resolve({
          data: {
            systemManagedTuning: true,
            dynamicOnly: true,
            providers: [
              {
                provider: 'groq',
                label: 'Groq Cloud',
                hasConfiguredKey: true,
                requiresApiKey: false,
                fetchedLive: true,
                models: [
                  { id: 'openai/gpt-oss-120b', label: 'openai/gpt-oss-120b', isLatest: true },
                  { id: 'llama-3.3-70b-versatile', label: 'llama-3.3-70b-versatile', isLatest: false },
                ],
              },
              {
                provider: 'openai',
                label: 'OpenAI',
                hasConfiguredKey: true,
                requiresApiKey: false,
                fetchedLive: true,
                models: [
                  { id: 'gpt-5.4', label: 'gpt-5.4', isLatest: true },
                  { id: 'gpt-4o-mini', label: 'gpt-4o-mini', isLatest: false },
                ],
              },
            ],
          },
        });
      }
      if (url === '/ai/config') {
        return Promise.resolve({
          data: {
            companyId: 1,
            enabled: true,
            features: { chatAssistant: true },
            agents: [
              {
                key: 'chat_assistant',
                name: 'TaskTune AI Assistant',
                provider: 'groq',
                model: 'openai/gpt-oss-120b',
                hasApiKey: true,
                enabled: true,
                providerKeys: [
                  {
                    keyId: 'key_groq_primary_1',
                    label: 'Primary Groq',
                    provider: 'groq',
                    maskedHint: 'gsk_12...abcd',
                    hasSecret: true,
                    isPrimary: true,
                    enabled: true,
                  },
                ],
              },
            ],
          },
        });
      }
      if (url === '/ai/usage-by-key') {
        return Promise.resolve({
          data: {
            keys: [
              {
                keyId: 'key_groq_primary_1',
                label: 'Primary Groq',
                maskedHint: 'gsk_12...abcd',
                provider: 'groq',
                agents: ['chat_assistant'],
                requestsTotal: 7,
                requestsSucceeded: 7,
                requestsFailed: 0,
                inputTokens: 3000,
                outputTokens: 1200,
                totalTokens: 4200,
                monthTokens: 4200,
                estimatedCostUsd: 0.0029,
                enabled: true,
                isPrimary: true,
              },
            ],
            byAgent: [
              {
                agentCode: 'chat_assistant',
                keyId: 'key_groq_primary_1',
                label: 'Primary Groq',
                maskedHint: 'gsk_12...abcd',
                provider: 'groq',
                requestsTotal: 7,
                requestsSucceeded: 7,
                requestsFailed: 0,
                inputTokens: 3000,
                outputTokens: 1200,
                totalTokens: 4200,
              },
            ],
          },
        });
      }
      return Promise.resolve({ data: { items: [], usage: { monthActions: 3, totalActions: 9 } } });
    });
  });

  it('uses live dynamic models, supports custom model input, omits Temperature/Max Tokens, and shows per-key consumption', async () => {
    const putSpy = vi.spyOn(api, 'put').mockResolvedValueOnce({
      data: {
        message: 'AI configuration updated successfully.',
        config: {
          companyId: 1,
          enabled: true,
          features: { chatAssistant: true },
          agents: [
            {
              key: 'chat_assistant',
              name: 'TaskTune AI Assistant',
              provider: 'openai',
              model: 'my-custom-openai-model',
              hasApiKey: true,
              enabled: true,
              providerKeys: [
                {
                  keyId: 'key_groq_primary_1',
                  label: 'Primary Groq',
                  provider: 'groq',
                  maskedHint: 'gsk_12...abcd',
                  hasSecret: true,
                  isPrimary: true,
                  enabled: true,
                },
              ],
            },
          ],
        },
      },
    });

    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <MemoryRouter>
          <AIControlPanel />
        </MemoryRouter>
      </ThemeProvider>,
    );

    const providerSelect = await screen.findByLabelText(/Provider/i, { selector: '#provider-chat_assistant' });
    const modelSelect = screen.getByLabelText(/Model/i, { selector: '#model-chat_assistant' });

    expect(screen.queryByLabelText(/Temperature/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Max Tokens/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Monthly Token Quota/i)).not.toBeInTheDocument();
    expect(screen.getByText(/BYOK AI Telemetry/i)).toBeInTheDocument();
    expect(screen.getByText(/API Key Consumption/i)).toBeInTheDocument();
    expect(screen.getByText(/7 reqs • 4,200 tokens on this agent/i)).toBeInTheDocument();
    expect(modelSelect.value).toBe('openai/gpt-oss-120b');

    await user.selectOptions(providerSelect, 'openai');
    expect(modelSelect.value).toBe('gpt-5.4');

    await user.selectOptions(modelSelect, '__custom__');
    const customInput = screen.getByLabelText(/TaskTune AI Assistant custom model ID/i);
    await user.clear(customInput);
    await user.type(customInput, 'my-custom-openai-model');

    await user.click(screen.getByRole('button', { name: /Save Configuration/i }));

    await waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith(
        '/ai/config',
        expect.objectContaining({
          agents: expect.objectContaining({
            chat_assistant: expect.objectContaining({
              provider: 'openai',
              model: 'my-custom-openai-model',
              replaceApiKeys: true,
            }),
          }),
        }),
      );
    });
  });

  it('adds multiple API keys per agent, discovers live models dynamically, and sends apiKeys pool on save', async () => {
    const discoverSpy = vi.spyOn(api, 'post').mockResolvedValueOnce({
      data: {
        provider: 'groq',
        fetchedLive: true,
        models: [
          { id: 'qwen/qwen3-32b', label: 'qwen/qwen3-32b', isLatest: true },
          { id: 'openai/gpt-oss-120b', label: 'openai/gpt-oss-120b', isLatest: true },
        ],
      },
    });
    const putSpy = vi.spyOn(api, 'put').mockResolvedValueOnce({
      data: {
        message: 'Saved.',
        config: {
          companyId: 1,
          enabled: true,
          features: { chatAssistant: true },
          agents: [],
        },
      },
    });

    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <MemoryRouter>
          <AIControlPanel />
        </MemoryRouter>
      </ThemeProvider>,
    );

    const labelInput = await screen.findByLabelText(/TaskTune AI Assistant API key label/i);
    const keyInput = screen.getByLabelText(/TaskTune AI Assistant new API key/i);
    await user.type(labelInput, 'Backup Groq Pool');
    await user.type(keyInput, 'gsk_test_fixture_backup_9876');

    const addButtons = screen.getAllByRole('button', { name: /Add Key/i });
    await user.click(addButtons[0]);

    await waitFor(() => {
      expect(discoverSpy).toHaveBeenCalledWith('/ai/models/discover', expect.objectContaining({
        provider: 'groq',
        agentKey: 'chat_assistant',
        apiKey: 'gsk_test_fixture_backup_9876',
        forceRefresh: true,
      }));
    });

    expect(await screen.findByText('Backup Groq Pool')).toBeInTheDocument();
    const discoveredOptions = await screen.findAllByRole('option', { name: /qwen\/qwen3-32b \(Latest\)/i });
    expect(discoveredOptions.length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: /Save Configuration/i }));

    await waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith(
        '/ai/config',
        expect.objectContaining({
          agents: expect.objectContaining({
            chat_assistant: expect.objectContaining({
              replaceApiKeys: true,
              apiKeys: expect.arrayContaining([
                expect.objectContaining({ keyId: 'key_groq_primary_1', apiKey: null, isPrimary: true }),
                expect.objectContaining({ label: 'Backup Groq Pool', apiKey: 'gsk_test_fixture_backup_9876', isPrimary: false }),
              ]),
            }),
          }),
        }),
      );
    });
  });

  it('supports all 11 providers, custom Provider Base URL, and lists all discovered models unfiltered', async () => {
    const manyModels = Array.from({ length: 12 }, (_, idx) => ({
      id: `custom-model-${idx + 1}`,
      label: `Custom Model ${idx + 1}`,
      isLatest: idx < 3,
      category: 'chat',
    }));

    vi.spyOn(api, 'get').mockImplementation((url) => {
      if (url === '/ai/models' || url === '/ai/models?refresh=true') {
        return Promise.resolve({
          data: {
            providers: [
              { provider: 'custom', label: 'Custom OpenAI-Compatible Provider', requiresBaseUrl: true, fetchedLive: true, models: manyModels },
            ],
          },
        });
      }
      if (url === '/ai/config') {
        return Promise.resolve({
          data: {
            companyId: 1,
            enabled: true,
            features: { chatAssistant: true },
            agents: [{ key: 'chat_assistant', name: 'TaskTune AI Assistant', provider: 'groq', model: '', enabled: true, providerKeys: [] }],
          },
        });
      }
      return Promise.resolve({ data: { keys: [], byAgent: [], items: [], usage: { monthActions: 0, totalActions: 0 } } });
    });

    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <MemoryRouter>
          <AIControlPanel />
        </MemoryRouter>
      </ThemeProvider>,
    );

    const providerSelect = await screen.findByLabelText(/Provider/i, { selector: '#provider-chat_assistant' });
    expect(providerSelect.querySelectorAll('option').length).toBe(11);

    await user.selectOptions(providerSelect, 'custom');
    const baseUrlInput = await screen.findByLabelText(/TaskTune AI Assistant provider base URL/i);
    expect(baseUrlInput).toBeInTheDocument();

    const modelSelect = screen.getByLabelText(/Model/i, { selector: '#model-chat_assistant' });
    for (let i = 1; i <= 12; i += 1) {
      expect(modelSelect.querySelector(`option[value="custom-model-${i}"]`)).not.toBeNull();
    }
  });

  it('renders Arabic localized titles and card descriptions when language is ar', async () => {
    localStorage.setItem('tasktune-preferences', JSON.stringify({ language: 'ar', theme: 'midnight' }));
    render(
      <ThemeProvider>
        <MemoryRouter>
          <AIControlPanel />
        </MemoryRouter>
      </ThemeProvider>,
    );

    expect(await screen.findByText(/سجل مزودي الذكاء الاصطناعي/i)).toBeInTheDocument();
    expect(screen.getByText(/إعدادات الذكاء الاصطناعي في تاسك تيون/i)).toBeInTheDocument();
    expect(screen.getByText(/نماذج الوكلاء ومجموعة مفاتيح الطوارئ/i)).toBeInTheDocument();
    expect(screen.getByText(/توصيات الذكاء الاصطناعي وإرشادات التنفيذ/i)).toBeInTheDocument();
    expect(screen.queryByText(/Provider-Agnostic BYOK AI Registry/i)).not.toBeInTheDocument();
  });
});
