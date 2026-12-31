import { useCallback, useEffect, useMemo, useState } from 'react';
import AppLayout from '../../layouts/AppLayout';
import { Badge, Button, Card } from '../../components/ui';
import ProviderRegistryPanel from '../../components/ai/ProviderRegistryPanel';
import AgentGovernancePanel from '../../components/ai/AgentGovernancePanel';
import api from '../../services/api';
import { billingService } from '../../services/billingService';
import { useTheme } from '../../contexts/ThemeContext';
import {
  Activity,
  Brain,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  Sliders,
  Star,
  ToggleLeft,
  ToggleRight,
  Trash2,
} from 'lucide-react';

const CUSTOM_MODEL_OPTION = '__custom__';

const FEATURE_DEFS = [
  { key: 'taskGuidance', name: 'Task Guidance', description: 'AI recommendations, guidance, and subtasks for tasks.' },
  { key: 'autoEvaluation', name: 'Auto Evaluation', description: 'AI-assisted evaluation and feedback workflows.' },
  { key: 'riskDetection', name: 'Risk Detection', description: 'Progress analysis and delivery risk detection.' },
  { key: 'performanceInsights', name: 'Performance Insights', description: 'Insights and recommendations from tracked work data.' },
  { key: 'smartSuggestions', name: 'Smart Suggestions', description: 'Structured AI suggestions inside task and work flows.' },
  { key: 'chatAssistant', name: 'Chat Assistant', description: 'TaskTune AI Assistant in the web chat.' },
  { key: 'reportGeneration', name: 'Report Generation', description: 'AI report generation with PDF export.' },
  { key: 'emailAssistant', name: 'Email Assistant', description: 'AI-generated communication recommendations.' },
];

const DEFAULT_AGENT_ORDER = [
  { key: 'chat_assistant', name: 'TaskTune AI Assistant' },
  { key: 'task_guidance', name: 'Task Guidance' },
  { key: 'progress_tracking', name: 'Progress Tracking' },
  { key: 'report_generation', name: 'Report Generation' },
  { key: 'email_assistant', name: 'Email Assistant' },
];

const ALLOWED_PROVIDERS = [
  { value: 'groq', label: 'Groq Cloud', requiresBaseUrl: false, defaultBaseUrl: 'https://api.groq.com/openai/v1', apiKeyPlaceholder: 'gsk_...' },
  { value: 'openai', label: 'OpenAI', requiresBaseUrl: false, defaultBaseUrl: 'https://api.openai.com/v1', apiKeyPlaceholder: 'sk-...' },
  { value: 'anthropic', label: 'Anthropic Claude', requiresBaseUrl: false, defaultBaseUrl: 'https://api.anthropic.com/v1', apiKeyPlaceholder: 'sk-ant-...' },
  { value: 'gemini', label: 'Google Gemini', requiresBaseUrl: false, defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', apiKeyPlaceholder: 'AIza...' },
  { value: 'mistral', label: 'Mistral AI', requiresBaseUrl: false, defaultBaseUrl: 'https://api.mistral.ai/v1', apiKeyPlaceholder: 'mistral-...' },
  { value: 'openrouter', label: 'OpenRouter', requiresBaseUrl: false, defaultBaseUrl: 'https://openrouter.ai/api/v1', apiKeyPlaceholder: 'sk-or-...' },
  { value: 'together', label: 'Together AI', requiresBaseUrl: false, defaultBaseUrl: 'https://api.together.xyz/v1', apiKeyPlaceholder: 'tok_...' },
  { value: 'deepseek', label: 'DeepSeek', requiresBaseUrl: false, defaultBaseUrl: 'https://api.deepseek.com/v1', apiKeyPlaceholder: 'sk-...' },
  { value: 'azure_openai', label: 'Azure OpenAI', requiresBaseUrl: true, defaultBaseUrl: '', baseUrlPlaceholder: 'https://<resource>.openai.azure.com/openai/v1', apiKeyPlaceholder: 'Azure OpenAI Key' },
  { value: 'ollama', label: 'Ollama (Self-Hosted)', requiresBaseUrl: true, defaultBaseUrl: 'http://localhost:11434/v1', baseUrlPlaceholder: 'http://localhost:11434/v1', apiKeyPlaceholder: 'ollama (or API key)' },
  { value: 'custom', label: 'Custom OpenAI-Compatible', requiresBaseUrl: true, defaultBaseUrl: '', baseUrlPlaceholder: 'https://api.example.com/v1', apiKeyPlaceholder: 'Provider API key' },
];

const PROVIDER_META = new Map(ALLOWED_PROVIDERS.map((p) => [p.value, p]));

function getProviderMeta(provider) {
  return PROVIDER_META.get(String(provider || '').toLowerCase()) || ALLOWED_PROVIDERS[0];
}

function providerDisplayName(provider) {
  const key = String(provider || '').toLowerCase();
  return PROVIDER_META.get(key)?.label || (key ? key.toUpperCase() : 'Groq Cloud');
}

function maskKeyPreview(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return `${trimmed.slice(0, 2)}****`;
  return `${trimmed.slice(0, 6)}...${trimmed.slice(-4)}`;
}

function createEmptyProviderCatalog() {
  return Object.fromEntries(
    ALLOWED_PROVIDERS.map((p) => [
      p.value,
      {
        provider: p.value,
        label: p.label,
        requiresBaseUrl: Boolean(p.requiresBaseUrl),
        defaultBaseUrl: p.defaultBaseUrl || '',
        hasConfiguredKey: false,
        requiresApiKey: p.value !== 'ollama',
        fetchedLive: false,
        fetchedAtUtc: null,
        error: '',
        models: [],
      },
    ]),
  );
}

function mergeProviderCatalog(prevCatalog, apiProviders) {
  const next = {};
  for (const [k, v] of Object.entries(prevCatalog || createEmptyProviderCatalog())) {
    next[k] = { ...v, models: [...(v?.models || [])] };
  }
  if (!Array.isArray(apiProviders)) return next;

  for (const entry of apiProviders) {
    const prov = String(entry?.provider || '').toLowerCase();
    if (!prov) continue;
    const rawModels = Array.isArray(entry.models) ? entry.models : [];
    const normalizedModels = rawModels
      .filter((m) => m && m.id)
      .map((m) => ({
        id: String(m.id),
        label: String(m.label || m.id),
        created: Number(m.created || 0),
        ownedBy: m.ownedBy || '',
        isLatest: Boolean(m.isLatest),
        category: String(m.category || 'chat').toLowerCase(),
      }));

    next[prov] = {
      ...(next[prov] || {}),
      provider: prov,
      label: entry.label || providerDisplayName(prov),
      requiresBaseUrl: Boolean(entry.requiresBaseUrl ?? getProviderMeta(prov).requiresBaseUrl),
      defaultBaseUrl: entry.defaultBaseUrl ?? getProviderMeta(prov).defaultBaseUrl ?? '',
      hasConfiguredKey: Boolean(entry.hasConfiguredKey),
      requiresApiKey: Boolean(entry.requiresApiKey ?? (prov !== 'ollama')),
      fetchedLive: Boolean(entry.fetchedLive),
      fetchedAtUtc: entry.fetchedAtUtc || null,
      error: entry.error || '',
      models: normalizedModels,
    };
  }
  return next;
}

function ensurePrimaryKeyForProvider(keys, provider) {
  const matchingEnabledIndices = keys
    .map((k, idx) => ({ k, idx }))
    .filter(({ k }) => (k.provider || 'groq') === provider && k.enabled !== false);

  if (matchingEnabledIndices.length === 0) return keys;
  const hasPrimary = matchingEnabledIndices.some(({ k }) => k.isPrimary);
  if (hasPrimary) return keys;

  const firstIdx = matchingEnabledIndices[0].idx;
  return keys.map((k, idx) => (idx === firstIdx ? { ...k, isPrimary: true } : k));
}

const DEFAULT_CONFIG = {
  companyId: 0,
  enabled: true,
  features: FEATURE_DEFS.reduce((acc, feature) => ({ ...acc, [feature.key]: true }), {}),
  agents: DEFAULT_AGENT_ORDER.map((agent) => ({
    key: agent.key,
    name: agent.name,
    provider: 'groq',
    model: '',
    providerBaseUrl: '',
    providerKeys: [],
    hasApiKey: false,
    managedEndpoint: true,
    systemManagedTuning: true,
    enabled: true,
  })),
};

function normalizeConfig(raw) {
  const features = FEATURE_DEFS.reduce(
    (acc, feature) => ({
      ...acc,
      [feature.key]: raw?.features?.[feature.key] ?? DEFAULT_CONFIG.features[feature.key],
    }),
    {},
  );

  const incomingList = Array.isArray(raw?.agents)
    ? raw.agents
    : Object.values(raw?.agents || {});
  const incomingAgents = new Map(incomingList.map((agent) => [agent.key, agent]));

  const mergedAgents = DEFAULT_AGENT_ORDER.map((agent) => {
    const incoming = incomingAgents.get(agent.key) || {};
    const provider = ALLOWED_PROVIDERS.some((p) => p.value === incoming.provider)
      ? incoming.provider
      : 'groq';

    let providerKeys = Array.isArray(incoming.providerKeys)
      ? incoming.providerKeys.map((k) => ({
          keyId: k.keyId || '',
          label: k.label || `${providerDisplayName(k.provider || provider)} Key`,
          provider: ALLOWED_PROVIDERS.some((p) => p.value === k.provider) ? k.provider : provider,
          apiKey: '',
          maskedHint: k.maskedHint || 'Stored Key',
          hasSecret: Boolean(k.hasSecret ?? true),
          isPrimary: Boolean(k.isPrimary),
          enabled: k.enabled !== false,
          createdAt: k.createdAt || null,
        }))
      : [];

    if (providerKeys.length === 0 && incoming.hasApiKey) {
      providerKeys = [
        {
          keyId: '',
          label: `Primary ${providerDisplayName(provider)} Key`,
          provider,
          apiKey: '',
          maskedHint: 'Stored Key',
          hasSecret: true,
          isPrimary: true,
          enabled: true,
          createdAt: null,
        },
      ];
    }

    providerKeys = ensurePrimaryKeyForProvider(providerKeys, provider);

    return {
      ...DEFAULT_CONFIG.agents.find((item) => item.key === agent.key),
      ...incoming,
      key: agent.key,
      name: incoming.name || agent.name,
      provider,
      model: incoming.model || '',
      providerBaseUrl: String(incoming.providerBaseUrl || '').trim(),
      providerKeys,
      hasApiKey: providerKeys.some((k) => k.enabled && (k.hasSecret || Boolean(k.apiKey))),
      managedEndpoint: true,
      systemManagedTuning: true,
    };
  });

  return {
    companyId: raw?.companyId ?? 0,
    enabled: raw?.enabled ?? true,
    features,
    agents: mergedAgents,
  };
}

function foldDraftsIntoConfig(config, keyDrafts) {
  return {
    ...config,
    agents: config.agents.map((agent) => {
      const draft = keyDrafts[agent.key];
      const draftSecret = draft?.apiKey?.trim();
      if (!draftSecret) return agent;

      const sameProviderKeys = agent.providerKeys.filter((k) => (k.provider || agent.provider) === agent.provider);
      const hasPrimaryEnabled = sameProviderKeys.some((k) => k.isPrimary && k.enabled !== false);
      const added = {
        keyId: '',
        label: draft?.label?.trim() || `${providerDisplayName(agent.provider)} Key #${sameProviderKeys.length + 1}`,
        provider: agent.provider,
        apiKey: draftSecret,
        maskedHint: maskKeyPreview(draftSecret),
        hasSecret: false,
        isPrimary: !hasPrimaryEnabled,
        enabled: true,
        createdAt: new Date().toISOString(),
      };
      return {
        ...agent,
        providerKeys: ensurePrimaryKeyForProvider([...agent.providerKeys, added], agent.provider),
        hasApiKey: true,
      };
    }),
  };
}

function buildPayload(config, keyDrafts) {
  const folded = foldDraftsIntoConfig(config, keyDrafts);
  return {
    companyId: folded.companyId || 0,
    enabled: folded.enabled,
    features: folded.features,
    agents: Object.fromEntries(
      folded.agents.map((agent) => [
        agent.key,
        {
          key: agent.key,
          name: agent.name,
          provider: agent.provider,
          providerBaseUrl: String(agent.providerBaseUrl || '').trim(),
          model: String(agent.model || '').trim(),
          replaceApiKeys: true,
          apiKeys: (agent.providerKeys || []).map((k) => ({
            keyId: k.keyId || '',
            label: String(k.label || '').trim() || 'API Key',
            provider: k.provider || agent.provider,
            apiKey: k.apiKey ? String(k.apiKey).trim() : null,
            maskedHint: k.maskedHint || '',
            isPrimary: Boolean(k.isPrimary),
            enabled: k.enabled !== false,
            createdAt: k.createdAt || new Date().toISOString(),
          })),
          baseUrl: '',
          endpoint: '',
          enabled: Boolean(agent.enabled),
        },
      ]),
    ),
  };
}

export default function AIControlPanel() {
  const { t } = useTheme();
  const [config, setConfig] = useState(DEFAULT_CONFIG);
  const [providerCatalog, setProviderCatalog] = useState(createEmptyProviderCatalog);
  const [customModelMode, setCustomModelMode] = useState({});
  const [modelSearch, setModelSearch] = useState({});
  const [chatOnlyFilter, setChatOnlyFilter] = useState({});
  const [keyDrafts, setKeyDrafts] = useState({});
  const [discoveringKey, setDiscoveringKey] = useState('');
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [actionLogs, setActionLogs] = useState([]);
  const [usageStats, setUsageStats] = useState({ monthActions: 0, totalActions: 0 });
  const [usageByKey, setUsageByKey] = useState({ keys: [], byAgent: [] });
  const [billingSummary, setBillingSummary] = useState(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [saveError, setSaveError] = useState(false);

  const activeAgents = useMemo(() => config.agents.filter((agent) => agent.enabled).length, [config.agents]);

  const byAgentKeyStats = useMemo(() => {
    const map = new Map();
    for (const row of usageByKey.byAgent || []) {
      map.set(`${row.agentCode}:${row.keyId}`, row);
    }
    return map;
  }, [usageByKey.byAgent]);

  const globalKeyStats = useMemo(() => {
    const map = new Map();
    for (const row of usageByKey.keys || []) {
      map.set(row.keyId, row);
    }
    return map;
  }, [usageByKey.keys]);

  const loadAll = useCallback(async (forceModelRefresh = false) => {
    const modelsEndpoint = forceModelRefresh ? '/ai/models?refresh=true' : '/ai/models';
    const [configRes, modelsRes, usageByKeyRes, logsRes, summaryRes] = await Promise.all([
      api.get('/ai/config').catch(() => ({ data: null })),
      api.get(modelsEndpoint).catch(() => ({ data: null })),
      api.get('/ai/usage-by-key').catch(() => ({ data: { keys: [], byAgent: [] } })),
      api.get('/ai/logs?page=1&pageSize=20').catch(() => ({ data: { items: [], usage: {} } })),
      billingService.getSummary().catch(() => ({ data: null })),
    ]);

    const nextCatalog = mergeProviderCatalog(createEmptyProviderCatalog(), modelsRes.data?.providers);
    const normalized = normalizeConfig(configRes.data);
    setProviderCatalog(nextCatalog);
    setConfig(normalized);
    setUsageByKey({
      keys: usageByKeyRes.data?.keys || [],
      byAgent: usageByKeyRes.data?.byAgent || [],
    });
    setBillingSummary(summaryRes.data || null);

    const logs = logsRes.data?.items || [];
    setUsageStats(logsRes.data?.usage || { monthActions: logs.length, totalActions: logs.length });
    setActionLogs(
      logs.map((log) => ({
        id: log.aiLogId ?? log.id,
        action: log.actionTypeName ?? 'AI Action',
        timestamp: log.timestamp,
        modelVersion: log.modelVersion,
        userName: log.userName,
        taskName: log.taskName,
        outputPreview: log.outputPreview,
      })),
    );
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        await loadAll(false);
      } catch (error) {
        console.error('Failed to load AI control panel data:', error);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [loadAll]);

  const discoverModelsForAgent = useCallback(
    async (agentKey, provider, overrideApiKey = null, keyId = null, autoSelectNewest = false, overrideBaseUrl = null) => {
      setDiscoveringKey(agentKey);
      setSaveError(false);
      try {
        const currentAgent = config.agents.find((a) => a.key === agentKey);
        const resolvedBaseUrl = String(overrideBaseUrl ?? currentAgent?.providerBaseUrl ?? '').trim() || null;
        const { data } = await api.post('/ai/models/discover', {
          provider,
          agentKey,
          apiKey: overrideApiKey || null,
          keyId: keyId || null,
          providerBaseUrl: resolvedBaseUrl,
          forceRefresh: true,
        });
        const liveModels = Array.isArray(data?.models) ? data.models : [];
        setProviderCatalog((prev) =>
          mergeProviderCatalog(prev, [
            {
              provider,
              label: providerDisplayName(provider),
              hasConfiguredKey: true,
              requiresApiKey: false,
              fetchedLive: true,
              fetchedAtUtc: data?.fetchedAtUtc || new Date().toISOString(),
              error: '',
              models: liveModels,
            },
          ]),
        );

        if (liveModels.length > 0 && autoSelectNewest) {
          setConfig((prev) => ({
            ...prev,
            agents: prev.agents.map((a) => {
              if (a.key !== agentKey) return a;
              const keepsCurrent = liveModels.some((m) => m.id === a.model);
              return keepsCurrent ? a : { ...a, model: liveModels[0].id };
            }),
          }));
        }

        setSaveMessage(
          liveModels.length > 0
            ? `Fetched ${liveModels.length} live ${providerDisplayName(provider)} models.`
            : `${providerDisplayName(provider)} returned 0 models.`,
        );
      } catch (error) {
        setSaveError(true);
        setSaveMessage(error.response?.data?.message || `Unable to fetch live ${providerDisplayName(provider)} models.`);
      } finally {
        setDiscoveringKey('');
      }
    },
    [config.agents],
  );

  const handleRefreshAllModels = async () => {
    setRefreshingAll(true);
    setSaveError(false);
    setSaveMessage('');
    try {
      const { data } = await api.get('/ai/models?refresh=true');
      setProviderCatalog((prev) => mergeProviderCatalog(prev, data?.providers));
      setSaveMessage('Refreshed live provider model lists.');
    } catch (error) {
      setSaveError(true);
      setSaveMessage(error.response?.data?.message || 'Unable to refresh live provider models.');
    } finally {
      setRefreshingAll(false);
    }
  };

  const handleRefreshUsage = async () => {
    try {
      const [usageRes, summaryRes] = await Promise.all([
        api.get('/ai/usage-by-key'),
        billingService.getSummary().catch(() => ({ data: null })),
      ]);
      setUsageByKey({
        keys: usageRes.data?.keys || [],
        byAgent: usageRes.data?.byAgent || [],
      });
      if (summaryRes.data) setBillingSummary(summaryRes.data);
    } catch (error) {
      console.error('Failed to refresh API key consumption:', error);
    }
  };

  const toggleFeature = (featureKey) => {
    setHasUnsavedChanges(true);
    setConfig((prev) => ({
      ...prev,
      features: {
        ...prev.features,
        [featureKey]: !prev.features[featureKey],
      },
    }));
  };

  const updateAgent = (agentKey, field, value) => {
    setHasUnsavedChanges(true);
    setConfig((prev) => ({
      ...prev,
      agents: prev.agents.map((agent) => (agent.key === agentKey ? { ...agent, [field]: value } : agent)),
    }));
  };

  const handleProviderChange = (agent, nextProvider) => {
    setHasUnsavedChanges(true);
    const providerEntry = providerCatalog[nextProvider];
    const providerMeta = getProviderMeta(nextProvider);
    const nextModels = providerEntry?.models || [];
    const agentHasKeyForNext =
      agent.providerKeys.some((k) => (k.provider || agent.provider) === nextProvider && k.enabled) ||
      Boolean(keyDrafts[agent.key]?.apiKey?.trim());

    setCustomModelMode((prev) => ({ ...prev, [agent.key]: false }));
    setModelSearch((prev) => ({ ...prev, [agent.key]: '' }));
    const nextBaseUrl = providerMeta.requiresBaseUrl
      ? (agent.provider === nextProvider ? agent.providerBaseUrl : (providerMeta.defaultBaseUrl || ''))
      : '';
    setConfig((prev) => ({
      ...prev,
      agents: prev.agents.map((item) => {
        if (item.key !== agent.key) return item;
        const keepsModel = nextModels.some((m) => m.id === item.model);
        return {
          ...item,
          provider: nextProvider,
          providerBaseUrl: nextBaseUrl,
          model: keepsModel ? item.model : nextModels[0]?.id || '',
        };
      }),
    }));

    if (nextModels.length === 0 && (providerEntry?.hasConfiguredKey || agentHasKeyForNext || nextProvider === 'ollama')) {
      discoverModelsForAgent(agent.key, nextProvider, keyDrafts[agent.key]?.apiKey?.trim() || null, null, true, nextBaseUrl);
    }
  };

  const handleModelSelect = (agentKey, selectedValue) => {
    if (selectedValue === CUSTOM_MODEL_OPTION) {
      setCustomModelMode((prev) => ({ ...prev, [agentKey]: true }));
      return;
    }
    setCustomModelMode((prev) => ({ ...prev, [agentKey]: false }));
    updateAgent(agentKey, 'model', selectedValue);
  };

  const updateDraft = (agentKey, field, value) => {
    setKeyDrafts((prev) => ({
      ...prev,
      [agentKey]: { label: '', apiKey: '', ...(prev[agentKey] || {}), [field]: value },
    }));
  };

  const handleAddKey = (agent, applyToAllForProvider = false) => {
    const draft = keyDrafts[agent.key] || {};
    const secret = String(draft.apiKey || '').trim();
    if (!secret) {
      setSaveError(true);
      setSaveMessage(`Enter an API key for ${agent.name} before clicking Add Key.`);
      return;
    }

    const customLabel = String(draft.label || '').trim();
    setHasUnsavedChanges(true);
    setSaveError(false);

    setConfig((prev) => ({
      ...prev,
      agents: prev.agents.map((item) => {
        const shouldAdd = applyToAllForProvider ? item.provider === agent.provider : item.key === agent.key;
        if (!shouldAdd) return item;

        const sameProvCount = item.providerKeys.filter((k) => (k.provider || item.provider) === agent.provider).length;
        const hasPrimaryEnabled = item.providerKeys.some(
          (k) => (k.provider || item.provider) === agent.provider && k.isPrimary && k.enabled !== false,
        );
        const newEntry = {
          keyId: '',
          label: customLabel || `${providerDisplayName(agent.provider)} Key #${sameProvCount + 1}`,
          provider: agent.provider,
          apiKey: secret,
          maskedHint: maskKeyPreview(secret),
          hasSecret: false,
          isPrimary: !hasPrimaryEnabled,
          enabled: true,
          createdAt: new Date().toISOString(),
        };
        const updatedKeys = ensurePrimaryKeyForProvider([...item.providerKeys, newEntry], agent.provider);
        return {
          ...item,
          providerKeys: updatedKeys,
          hasApiKey: updatedKeys.some((k) => k.enabled && (k.hasSecret || Boolean(k.apiKey))),
        };
      }),
    }));

    setKeyDrafts((prev) => ({ ...prev, [agent.key]: { label: '', apiKey: '' } }));
    setSaveMessage(
      applyToAllForProvider
        ? `Added key to all ${providerDisplayName(agent.provider)} agents. Click Save Configuration to encrypt and store.`
        : `Added key to ${agent.name}. Click Save Configuration to encrypt and store.`,
    );

    discoverModelsForAgent(agent.key, agent.provider, secret, null, !agent.model, agent.providerBaseUrl);
  };

  const handleSetPrimaryKey = (agentKey, provider, targetIndex) => {
    setHasUnsavedChanges(true);
    setConfig((prev) => ({
      ...prev,
      agents: prev.agents.map((item) => {
        if (item.key !== agentKey) return item;
        const updatedKeys = item.providerKeys.map((k, idx) => {
          if ((k.provider || item.provider) !== provider) return k;
          return {
            ...k,
            isPrimary: idx === targetIndex,
            enabled: idx === targetIndex ? true : k.enabled,
          };
        });
        return {
          ...item,
          providerKeys: updatedKeys,
          hasApiKey: updatedKeys.some((k) => k.enabled && (k.hasSecret || Boolean(k.apiKey))),
        };
      }),
    }));
  };

  const handleToggleKeyEnabled = (agentKey, provider, targetIndex) => {
    setHasUnsavedChanges(true);
    setConfig((prev) => ({
      ...prev,
      agents: prev.agents.map((item) => {
        if (item.key !== agentKey) return item;
        const toggled = item.providerKeys.map((k, idx) => {
          if (idx !== targetIndex) return k;
          const nextEnabled = !(k.enabled !== false);
          return {
            ...k,
            enabled: nextEnabled,
            isPrimary: nextEnabled ? k.isPrimary : false,
          };
        });
        const updatedKeys = ensurePrimaryKeyForProvider(toggled, provider);
        return {
          ...item,
          providerKeys: updatedKeys,
          hasApiKey: updatedKeys.some((k) => k.enabled && (k.hasSecret || Boolean(k.apiKey))),
        };
      }),
    }));
  };

  const handleRemoveKey = (agentKey, provider, targetIndex) => {
    setHasUnsavedChanges(true);
    setConfig((prev) => ({
      ...prev,
      agents: prev.agents.map((item) => {
        if (item.key !== agentKey) return item;
        const filtered = item.providerKeys.filter((_, idx) => idx !== targetIndex);
        const updatedKeys = ensurePrimaryKeyForProvider(filtered, provider);
        return {
          ...item,
          providerKeys: updatedKeys,
          hasApiKey: updatedKeys.some((k) => k.enabled && (k.hasSecret || Boolean(k.apiKey))),
        };
      }),
    }));
  };

  const handleSave = async () => {
    for (const agent of config.agents) {
      if (customModelMode[agent.key] && !String(agent.model || '').trim()) {
        setSaveError(true);
        setSaveMessage(`Enter a custom model ID for ${agent.name} before saving.`);
        return;
      }
      const hasEnabledKeyForAgent = (agent.providerKeys || []).some(
        (k) => (k.provider || agent.provider) === agent.provider && k.enabled !== false,
      ) || Boolean(keyDrafts[agent.key]?.apiKey?.trim());
      const hasLiveModelsForProvider = (providerCatalog[agent.provider]?.models?.length || 0) > 0;
      if (agent.enabled && hasEnabledKeyForAgent && hasLiveModelsForProvider && !String(agent.model || '').trim()) {
        setSaveError(true);
        setSaveMessage(`Select a model for ${agent.name} before saving.`);
        return;
      }
    }

    setSaving(true);
    setSaveMessage('');
    setSaveError(false);
    try {
      const payload = buildPayload(config, keyDrafts);
      const { data } = await api.put('/ai/config', payload);
      const saved = normalizeConfig(data?.config || config);
      setConfig(saved);
      setKeyDrafts({});
      setHasUnsavedChanges(false);

      const [modelsRes, usageRes] = await Promise.all([
        api.get('/ai/models?refresh=true').catch(() => ({ data: null })),
        api.get('/ai/usage-by-key').catch(() => ({ data: { keys: [], byAgent: [] } })),
      ]);
      if (modelsRes.data?.providers) {
        setProviderCatalog((prev) => mergeProviderCatalog(prev, modelsRes.data.providers));
      }
      if (usageRes.data) {
        setUsageByKey({
          keys: usageRes.data.keys || [],
          byAgent: usageRes.data.byAgent || [],
        });
      }

      setSaveError(false);
      setSaveMessage('Configuration and multi-key pool saved with envelope encryption.');
    } catch (error) {
      console.error('Failed to save AI configuration:', error);
      setSaveError(true);
      setSaveMessage(error.response?.data?.message || 'Failed to save configuration.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <AppLayout title="AI Control Panel">
        <div className="flex items-center justify-center h-64">
          <div className="text-text-secondary">{t('ai.loading', 'Loading AI configuration...')}</div>
        </div>
      </AppLayout>
    );
  }

  const aiUsed = Number(billingSummary?.usage?.aiTokensUsed ?? 0);
  const totalConfiguredKeys = config.agents.reduce(
    (sum, a) => sum + a.providerKeys.filter((k) => (k.provider || a.provider) === a.provider && k.enabled !== false).length,
    0,
  );

  return (
    <AppLayout title="AI Control Panel">
      <div className="space-y-6 pb-20">
        <ProviderRegistryPanel isAdmin />
        <div className="grid lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-4">
          {billingSummary?.company?.aiSuspended && (
            <div className="p-4 rounded-xl border border-danger/30 bg-danger/10 flex items-start gap-3 text-sm text-danger">
              <ShieldAlert size={18} className="shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">{t('ai.suspendedTitle', 'Workspace AI Execution Suspended')}</p>
                <p className="text-xs mt-1">{billingSummary.company.aiSuspensionReason || t('ai.suspendedDesc', 'Platform governance disabled AI calls for this workspace.')}</p>
              </div>
            </div>
          )}

          <Card>
            <div className="flex items-start justify-between gap-4 mb-5">
              <div className="flex items-center gap-2 min-w-0">
                <Brain size={20} className="text-orange shrink-0" />
                <div className="min-w-0">
                  <h3 className="text-lg font-semibold text-text-primary">{t('ai.configTitle', 'TaskTune AI Configuration (BYOK)')}</h3>
                  <p className="text-xs text-text-muted">{t('ai.configDesc', 'Provider-agnostic BYOK configuration supporting OpenAI-compatible and native providers. External providers bill the owner of the selected credential directly; platform-managed keys remain disabled.')}</p>
                </div>
              </div>
              <button
                type="button"
                aria-label={t('ai.toggleAllFeatures', 'Toggle AI execution')}
                onClick={() => {
                  setHasUnsavedChanges(true);
                  setConfig((prev) => ({ ...prev, enabled: !prev.enabled }));
                }}
                className="focus:outline-none shrink-0"
              >
                {config.enabled ? <ToggleRight size={36} className="text-orange" /> : <ToggleLeft size={36} className="text-text-muted" />}
              </button>
            </div>

            <div className="grid md:grid-cols-2 gap-3">
              {FEATURE_DEFS.map((feature) => (
                <div key={feature.key} className="flex items-center justify-between p-4 bg-bg rounded-lg border border-border/50">
                  <div className="pe-4 min-w-0">
                    <p className="text-sm font-medium text-text-primary">{t(`ai.feature.${feature.key}.name`, feature.name)}</p>
                    <p className="text-xs text-text-muted mt-1">{t(`ai.feature.${feature.key}.desc`, feature.description)}</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean(config.features[feature.key])}
                    aria-label={t(`ai.feature.${feature.key}.name`, feature.name)}
                    onClick={() => toggleFeature(feature.key)}
                    className="focus:outline-none shrink-0"
                  >
                    {config.features[feature.key] ? <ToggleRight size={32} className="text-orange" aria-hidden="true" /> : <ToggleLeft size={32} className="text-text-muted" aria-hidden="true" />}
                  </button>
                </div>
              ))}
            </div>
          </Card>

          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div className="flex items-center gap-2 min-w-0">
                <Settings size={20} className="text-orange shrink-0" />
                <div className="min-w-0">
                  <h3 className="text-lg font-semibold text-text-primary">{t('ai.modelsPoolTitle', 'Agent Models & Multi-Key Failover Pool')}</h3>
                  <p className="text-xs text-text-muted">{t('ai.modelsPoolDesc', "Models are fetched dynamically from your selected provider's API. Temperature and max tokens are system-managed.")}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="secondary" type="button" onClick={handleRefreshAllModels} disabled={refreshingAll}>
                  <span className="flex items-center gap-1.5 text-xs">
                    <RefreshCw size={13} className={refreshingAll ? 'animate-spin' : ''} />
                    {refreshingAll ? t('ai.syncing', 'Syncing...') : t('ai.refreshAllModels', 'Refresh All Live Models')}
                  </span>
                </Button>
                <Badge variant="success">{t('ai.activeAgents', 'Active Agents')}: {activeAgents}/5</Badge>
              </div>
            </div>

            <div className="space-y-4">
              {config.agents.map((agent) => {
                const providerInfo = providerCatalog[agent.provider] || createEmptyProviderCatalog().groq;
                const providerMeta = getProviderMeta(agent.provider);
                const providerModels = providerInfo.models || [];
                const chatModels = providerModels.filter((m) => (m.category || 'chat') === 'chat');
                const chatOnly = Boolean(chatOnlyFilter[agent.key]);
                const query = String(modelSearch[agent.key] || '').trim().toLowerCase();
                const categoryFiltered = chatOnly ? chatModels : providerModels;
                const filteredModels = query
                  ? categoryFiltered.filter(
                      (m) =>
                        m.id.toLowerCase().includes(query) ||
                        m.label.toLowerCase().includes(query) ||
                        (m.ownedBy || '').toLowerCase().includes(query),
                    )
                  : categoryFiltered;
                const latestModels = filteredModels.filter((m) => m.isLatest);
                const olderModels = filteredModels.filter((m) => !m.isLatest);
                const isCustom = Boolean(customModelMode[agent.key]);
                const modelInLiveList = providerModels.some((m) => m.id === agent.model);
                const selectValue = isCustom ? CUSTOM_MODEL_OPTION : agent.model || '';
                const draft = keyDrafts[agent.key] || { label: '', apiKey: '' };

                const visibleKeys = (agent.providerKeys || [])
                  .map((k, idx) => ({ entry: k, index: idx }))
                  .filter(({ entry }) => (entry.provider || agent.provider) === agent.provider);

                return (
                  <div key={agent.key} className="p-4 rounded-xl bg-bg border border-border/50">
                    <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-semibold text-text-primary">{agent.name}</p>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-surface border border-border text-[11px] text-text-secondary">
                            <Lock size={11} className="text-success" /> Managed Endpoint
                          </span>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-surface border border-border text-[11px] text-text-muted">
                            <Sliders size={11} className="text-orange" /> System-Managed Tuning
                          </span>
                        </div>
                        <p className="text-xs text-text-muted">{agent.key}</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={Boolean(agent.enabled)}
                        aria-label={`${agent.name} (${agent.key})`}
                        onClick={() => updateAgent(agent.key, 'enabled', !agent.enabled)}
                        className="focus:outline-none shrink-0"
                      >
                        {agent.enabled ? <ToggleRight size={32} className="text-orange" aria-hidden="true" /> : <ToggleLeft size={32} className="text-text-muted" aria-hidden="true" />}
                      </button>
                    </div>

                    <div className="grid md:grid-cols-2 gap-4">
                      <div>
                        <label htmlFor={`provider-${agent.key}`} className="block text-sm text-text-secondary mb-1.5">Provider</label>
                        <select
                          id={`provider-${agent.key}`}
                          value={agent.provider}
                          onChange={(e) => handleProviderChange(agent, e.target.value)}
                          className="w-full bg-surface border border-border rounded-lg px-4 py-2.5 text-sm text-text-primary focus:outline-none focus:border-orange"
                        >
                          {ALLOWED_PROVIDERS.map((opt) => (
                            <option key={opt.value} value={opt.value}>{opt.label}</option>
                          ))}
                        </select>
                        {providerMeta.requiresBaseUrl && (
                          <div className="mt-2.5">
                            <label htmlFor={`provider-base-url-${agent.key}`} className="block text-xs text-text-secondary mb-1">
                              Provider Base URL
                            </label>
                            <input
                              id={`provider-base-url-${agent.key}`}
                              aria-label={`${agent.name} provider base URL`}
                              type="url"
                              value={agent.providerBaseUrl || ''}
                              onChange={(e) => updateAgent(agent.key, 'providerBaseUrl', e.target.value)}
                              placeholder={providerMeta.baseUrlPlaceholder || 'https://api.example.com/v1'}
                              className="w-full bg-surface border border-border rounded-lg px-3 py-2 text-xs text-text-primary focus:outline-none focus:border-orange"
                            />
                          </div>
                        )}
                      </div>

                      <div>
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                          <label htmlFor={`model-${agent.key}`} className="block text-sm text-text-secondary">
                            Model {providerModels.length > 0 ? <span className="text-xs text-text-muted">({providerModels.length} available)</span> : null}
                          </label>
                          <div className="flex items-center gap-2">
                            {providerModels.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setChatOnlyFilter((prev) => ({ ...prev, [agent.key]: !prev[agent.key] }))}
                                className={`px-2 py-0.5 rounded text-[11px] border transition-colors ${
                                  chatOnly
                                    ? 'bg-orange/15 text-orange border-orange/40'
                                    : 'bg-surface text-text-muted border-border hover:text-text-primary'
                                }`}
                              >
                                {chatOnly ? `Chat (${chatModels.length})` : `All (${providerModels.length})`}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={discoveringKey === agent.key}
                              onClick={() =>
                                discoverModelsForAgent(
                                  agent.key,
                                  agent.provider,
                                  draft.apiKey?.trim() || null,
                                  null,
                                  false,
                                  agent.providerBaseUrl,
                                )
                              }
                              className="text-xs text-orange hover:underline disabled:opacity-50"
                            >
                              {discoveringKey === agent.key ? 'Fetching live models...' : 'Sync Latest Models'}
                            </button>
                          </div>
                        </div>

                        {providerModels.length > 6 && (
                          <div className="relative mb-2">
                            <Search size={13} className="absolute start-3 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none" />
                            <input
                              type="text"
                              aria-label={`${agent.name} filter all models`}
                              value={modelSearch[agent.key] || ''}
                              onChange={(e) => setModelSearch((prev) => ({ ...prev, [agent.key]: e.target.value }))}
                              placeholder="Filter all models..."
                              className="w-full bg-surface border border-border rounded-lg ps-8 pe-3 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus:border-orange"
                            />
                          </div>
                        )}

                        <select
                          id={`model-${agent.key}`}
                          value={selectValue}
                          onChange={(e) => handleModelSelect(agent.key, e.target.value)}
                          className="w-full bg-surface border border-border rounded-lg px-4 py-2.5 text-sm text-text-primary focus:outline-none focus:border-orange"
                        >
                          {providerModels.length === 0 && !agent.model && (
                            <option value="">Add a {providerDisplayName(agent.provider)} key &amp; sync models...</option>
                          )}
                          {!isCustom && agent.model && !modelInLiveList && (
                            <option value={agent.model}>{agent.model} (Current)</option>
                          )}
                          {latestModels.length > 0 && (
                            <optgroup label={`Recommended / Latest (${latestModels.length})`}>
                              {latestModels.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.label} (Latest){m.category && m.category !== 'chat' ? ` [${m.category}]` : ''}
                                </option>
                              ))}
                            </optgroup>
                          )}
                          {olderModels.length > 0 && (
                            <optgroup label={`All Provider Models (${olderModels.length})`}>
                              {olderModels.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.label}{m.category && m.category !== 'chat' ? ` [${m.category}]` : ''}
                                </option>
                              ))}
                            </optgroup>
                          )}
                          <option value={CUSTOM_MODEL_OPTION}>Custom model (type ID)...</option>
                        </select>
                        {isCustom && (
                          <input
                            id={`custom-model-${agent.key}`}
                            aria-label={`${agent.name} custom model ID`}
                            type="text"
                            value={agent.model}
                            onChange={(e) => updateAgent(agent.key, 'model', e.target.value)}
                            placeholder={`Enter custom ${agent.provider} model ID`}
                            className="mt-2 w-full bg-surface border border-orange/60 rounded-lg px-4 py-2 text-sm text-text-primary focus:outline-none focus:border-orange"
                          />
                        )}
                        <p className="text-[11px] text-text-muted mt-1">
                          {providerInfo.fetchedLive
                            ? `Live from ${providerDisplayName(agent.provider)} API (showing ${filteredModels.length} of ${providerModels.length} models, sorted newest first)`
                            : providerInfo.requiresApiKey
                              ? `Add a ${providerDisplayName(agent.provider)} API key below to load live available models.`
                              : providerInfo.error || `Click Sync Latest Models to query ${providerDisplayName(agent.provider)} API.`}
                        </p>
                      </div>

                      <div className="md:col-span-2 pt-2 border-t border-border/40 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-medium text-text-secondary">
                            API Keys &amp; Failover Pool ({providerDisplayName(agent.provider)})
                          </span>
                          <span className="text-[11px] text-text-muted">
                            Runs Primary first and automatically fails over on 401/403/429/5xx.
                          </span>
                        </div>

                        {visibleKeys.length > 0 ? (
                          <div className="space-y-2">
                            {visibleKeys.map(({ entry, index }) => {
                              const agentStats = entry.keyId ? byAgentKeyStats.get(`${agent.key}:${entry.keyId}`) : null;
                              const globalStats = entry.keyId ? globalKeyStats.get(entry.keyId) : null;
                              const reqs = agentStats ? agentStats.requestsTotal : 0;
                              const toks = agentStats ? Number(agentStats.totalTokens || 0) : 0;
                              const globalToks = globalStats ? Number(globalStats.totalTokens || 0) : 0;

                              return (
                                <div
                                  key={entry.keyId || `${agent.key}-draft-${index}`}
                                  className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-surface border border-border/60"
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="text-xs font-medium text-text-primary">{entry.label}</span>
                                      <span className="text-[11px] font-mono text-text-muted">{entry.maskedHint || 'Encrypted'}</span>
                                      {entry.isPrimary && <Badge variant="orange">Primary</Badge>}
                                      {!entry.enabled && <Badge variant="warning">Disabled</Badge>}
                                      {entry.apiKey && !entry.hasSecret && <Badge variant="info">Unsaved</Badge>}
                                    </div>
                                    <div className="text-[11px] text-text-muted mt-0.5">
                                      {entry.keyId
                                        ? `${reqs} reqs • ${toks.toLocaleString()} tokens on this agent${globalToks > toks ? ` (${globalToks.toLocaleString()} org total)` : ''}`
                                        : 'Save configuration to begin tracking this key'}
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    {!entry.isPrimary && entry.enabled !== false && (
                                      <button
                                        type="button"
                                        onClick={() => handleSetPrimaryKey(agent.key, agent.provider, index)}
                                        className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] bg-bg border border-border text-text-secondary hover:text-orange hover:border-orange"
                                      >
                                        <Star size={11} /> Set Primary
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => handleToggleKeyEnabled(agent.key, agent.provider, index)}
                                      className="px-2 py-1 rounded text-[11px] bg-bg border border-border text-text-secondary hover:text-text-primary"
                                    >
                                      {entry.enabled !== false ? 'Disable' : 'Enable'}
                                    </button>
                                    <button
                                      type="button"
                                      aria-label={`Remove ${entry.label}`}
                                      onClick={() => handleRemoveKey(agent.key, agent.provider, index)}
                                      className="p-1 rounded text-text-muted hover:text-danger"
                                    >
                                      <Trash2 size={14} />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="p-2.5 rounded-lg bg-surface border border-dashed border-border text-xs text-text-muted">
                            No {providerDisplayName(agent.provider)} keys configured for this agent yet. Add one below.
                          </div>
                        )}

                        <div className="grid sm:grid-cols-12 gap-2 items-center">
                          <input
                            type="text"
                            aria-label={`${agent.name} API key label`}
                            value={draft.label}
                            onChange={(e) => updateDraft(agent.key, 'label', e.target.value)}
                            placeholder="Key label (e.g. Backup Key)"
                            className="sm:col-span-4 bg-surface border border-border rounded-lg px-3 py-2 text-xs text-text-primary focus:outline-none focus:border-orange"
                          />
                          <input
                            id={`apikey-${agent.key}`}
                            aria-label={`${agent.name} new API key`}
                            type="password"
                            value={draft.apiKey}
                            onChange={(e) => updateDraft(agent.key, 'apiKey', e.target.value)}
                            placeholder={`Paste ${providerDisplayName(agent.provider)} API key...`}
                            className="sm:col-span-5 bg-surface border border-border rounded-lg px-3 py-2 text-xs text-text-primary focus:outline-none focus:border-orange"
                          />
                          <div className="sm:col-span-3 flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleAddKey(agent, false)}
                              className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-lg text-xs font-medium bg-orange/15 text-orange hover:bg-orange/25 border border-orange/30"
                            >
                              <Plus size={13} /> Add Key
                            </button>
                            <button
                              type="button"
                              title={`Add to all ${providerDisplayName(agent.provider)} agents`}
                              onClick={() => handleAddKey(agent, true)}
                              className="px-2.5 py-2 rounded-lg text-[11px] font-medium bg-surface border border-border text-text-secondary hover:text-text-primary"
                            >
                              All
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 mt-5">
              <div className={`text-sm ${saveError ? 'text-danger' : hasUnsavedChanges ? 'text-orange' : 'text-text-secondary'}`}>
                {saveMessage || (hasUnsavedChanges ? t('ai.unsavedHint', 'You have unsaved configuration changes — click Save Configuration.') : t('ai.encryptedHint', 'Changes are stored encrypted at rest for this tenant.'))}
              </div>
              <Button onClick={handleSave} disabled={saving}>
                <span className="flex items-center gap-2">
                  <RefreshCw size={16} className={saving ? 'animate-spin' : ''} />
                  {saving ? t('ai.saving', 'Saving...') : t('ai.saveConfigBtn', 'Save Configuration')}
                </span>
              </Button>
            </div>
          </Card>

          <Card>
            <div className="flex items-center gap-2 mb-4">
              <Activity size={20} className="text-orange" />
              <h3 className="text-lg font-semibold text-text-primary">{t('ai.actionLogsTitle', 'AI Action Logs')}</h3>
            </div>

            <div className="space-y-2">
              {actionLogs.length === 0 && (
                <p className="text-sm text-text-muted text-center py-4">{t('ai.noActionLogs', 'No AI action logs recorded yet.')}</p>
              )}

              {actionLogs.map((log) => (
                <div key={log.id} className="p-3 bg-bg rounded-lg border border-border/50">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm text-text-primary">{log.action}</p>
                      <p className="text-xs text-text-muted">{new Date(log.timestamp).toLocaleString()}</p>
                      <p className="text-xs text-text-secondary mt-1 truncate">
                        {[log.userName, log.taskName, log.modelVersion].filter(Boolean).join(' • ')}
                      </p>
                      {log.outputPreview && <p className="text-xs text-text-muted mt-1 line-clamp-2">{log.outputPreview}</p>}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <div className="flex items-center gap-2 mb-3">
              <Brain size={18} className="text-orange" />
              <h3 className="text-base font-semibold text-text-primary">{t('ai.summaryTitle', 'Configuration Summary')}</h3>
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between p-3 bg-bg rounded-lg">
                <span className="text-sm text-text-secondary">{t('ai.enabledFeatures', 'Enabled Features')}</span>
                <span className="text-sm text-text-primary">{Object.values(config.features).filter(Boolean).length}/{FEATURE_DEFS.length}</span>
              </div>
              <div className="flex items-center justify-between p-3 bg-bg rounded-lg">
                <span className="text-sm text-text-secondary">{t('ai.agentsWithKey', 'Agents With Active Key')}</span>
                <span className="text-sm text-text-primary">{config.agents.filter((agent) => agent.hasApiKey).length}/{config.agents.length}</span>
              </div>
              <div className="flex items-center justify-between p-3 bg-bg rounded-lg">
                <span className="text-sm text-text-secondary">{t('ai.totalActiveKeys', 'Total Active Keys')}</span>
                <span className="text-sm text-text-primary">{totalConfiguredKeys}</span>
              </div>
              <div className="flex items-center justify-between p-3 bg-bg rounded-lg">
                <span className="text-sm text-text-secondary">{t('ai.tuningMode', 'Tuning Mode')}</span>
                <span className="text-xs text-orange font-medium">{t('ai.systemManaged', 'System-Managed')}</span>
              </div>
            </div>
          </Card>

          <Card>
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <KeyRound size={18} className="text-orange" />
                <h3 className="text-base font-semibold text-text-primary">{t('ai.telemetryTitle', 'BYOK AI Telemetry')}</h3>
              </div>
              <button
                type="button"
                onClick={handleRefreshUsage}
                className="text-xs text-orange hover:underline"
              >
                {t('common.refresh', 'Refresh')}
              </button>
            </div>
            <div className="space-y-3">
              <div className="p-3 bg-bg rounded-lg space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-text-muted">{t('ai.tokensLogged', 'Provider Tokens Logged')}</span>
                  <span className="text-white font-medium">{aiUsed.toLocaleString()}</span>
                </div>
                <p className="text-xs text-text-muted">
                  {t('ai.tokensLoggedDesc', 'Billed directly by your selected AI provider accounts via your configured BYOK keys.')}
                </p>
              </div>
              <div className="p-3 bg-bg rounded-lg">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs text-text-muted">{t('ai.last30Days', 'Last 30 Days')}</span>
                  <span className="text-sm text-text-primary font-medium">{usageStats.monthActions}</span>
                </div>
                <p className="text-xs text-text-muted">{t('ai.last30DaysDesc', 'AI actions recorded from backend logs.')}</p>
              </div>
              <div className="p-3 bg-bg rounded-lg">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs text-text-muted">{t('ai.totalLoggedActions', 'Total Logged Actions')}</span>
                  <span className="text-sm text-text-primary font-medium">{usageStats.totalActions}</span>
                </div>
                <p className="text-xs text-text-muted">{t('ai.totalLoggedActionsDesc', 'Includes chat, guidance, reports, email, and config changes.')}</p>
              </div>
            </div>
          </Card>

          <Card>
            <div className="flex items-center gap-2 mb-3">
              <Activity size={18} className="text-orange" />
              <h3 className="text-base font-semibold text-text-primary">{t('ai.keyConsumptionTitle', 'API Key Consumption')}</h3>
            </div>
            {(usageByKey.keys || []).length === 0 ? (
              <p className="text-xs text-text-muted">
                {t('ai.keyConsumptionEmpty', 'No per-key token consumption recorded yet. Add API keys and run AI actions to track consumption per key.')}
              </p>
            ) : (
              <div className="space-y-2.5">
                {usageByKey.keys.map((item) => (
                  <div key={item.keyId} className="p-3 rounded-lg bg-bg border border-border/50 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-text-primary truncate">{item.label}</p>
                        <p className="text-[11px] font-mono text-text-muted">
                          {item.provider.toUpperCase()} {item.maskedHint ? `• ${item.maskedHint}` : ''}
                        </p>
                      </div>
                      <Badge variant={item.enabled ? 'success' : 'warning'}>
                        {item.requestsSucceeded}/{item.requestsTotal} OK
                      </Badge>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-[11px] pt-1 border-t border-border/30">
                      <div>
                        <span className="text-text-muted block">Total Tokens</span>
                        <span className="text-text-primary font-medium">{Number(item.totalTokens || 0).toLocaleString()}</span>
                      </div>
                      <div>
                        <span className="text-text-muted block">In / Out</span>
                        <span className="text-text-secondary">
                          {Number(item.inputTokens || 0).toLocaleString()} / {Number(item.outputTokens || 0).toLocaleString()}
                        </span>
                      </div>
                      <div>
                        <span className="text-text-muted block">Est. Cost</span>
                        <span className="text-text-secondary">${Number(item.estimatedCostUsd || 0).toFixed(4)}</span>
                      </div>
                    </div>
                    {item.requestsFailed > 0 && (
                      <p className="text-[11px] text-warning">
                        {item.requestsFailed} failed/failover attempt(s){item.lastErrorCode ? ` (${item.lastErrorCode})` : ''}
                      </p>
                    )}
                    {Array.isArray(item.agents) && item.agents.length > 0 && (
                      <p className="text-[11px] text-text-muted truncate">
                        Agents: {item.agents.join(', ')}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
        </div>
        <div className="mt-6">
          <AgentGovernancePanel />
        </div>
      </div>
    </AppLayout>
  );
}
