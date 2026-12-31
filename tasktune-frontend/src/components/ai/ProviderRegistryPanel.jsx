import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, Button, Card } from '../ui';
import { aiRegistryService } from '../../services/aiRegistryService';
import { KeyRound, ShieldCheck, Globe, RefreshCw, Ban, CheckCircle2, AlertTriangle, Lock } from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';

const CAPABILITY_LABELS = {
  chat: 'Chat / Text',
  tools: 'Tool Calling',
  json_schema: 'Structured JSON',
  embeddings: 'Embeddings',
  rerank: 'Reranking',
  vision: 'Vision',
  stt: 'Speech-to-Text',
  tts: 'Text-to-Speech',
  image_generation: 'Image Generation',
};

const POLICY_LABELS = {
  workspace_only: 'Workspace Keys Only (Personal Prohibited)',
  workspace_preferred: 'Workspace Preferred (Personal Permitted)',
  personal_preferred: 'Personal Preferred (Workspace Permitted)',
  personal_only: 'Personal Keys Only',
  user_choice_explicit: 'Explicit User Choice Required (No Default)',
};

const FALLBACK_CATALOG = {
  capabilities: Object.keys(CAPABILITY_LABELS),
  platformManagedKeysEnabled: false,
  billingModel: 'byok',
  billingDisclosure:
    'External AI providers bill the owner of the selected API credential (Workspace or Personal User) directly. TaskTune AI does not pay inference fees and never silently switches credentials or providers.',
  providers: [
    {
      providerId: 'mistral',
      displayName: 'Mistral AI (EU)',
      protocol: 'openai_compat',
      defaultRegion: 'eu',
      supportsCustomBaseUrl: false,
      capabilities: ['chat', 'tools', 'json_schema', 'embeddings', 'vision'],
      models: [
        { modelId: 'mistral-small-latest', displayName: 'Mistral Small', capabilities: ['chat', 'tools', 'json_schema'], regionTag: 'eu' },
        { modelId: 'mistral-embed', displayName: 'Mistral Embed', capabilities: ['embeddings'], regionTag: 'eu' },
      ],
    },
    {
      providerId: 'openai',
      displayName: 'OpenAI',
      protocol: 'openai_compat',
      defaultRegion: 'us',
      supportsCustomBaseUrl: false,
      capabilities: ['chat', 'tools', 'json_schema', 'embeddings', 'vision', 'stt', 'tts', 'image_generation'],
      models: [
        { modelId: 'gpt-4o-mini', displayName: 'GPT-4o Mini', capabilities: ['chat', 'tools', 'json_schema', 'vision'], regionTag: 'us' },
        { modelId: 'whisper-1', displayName: 'Whisper STT', capabilities: ['stt'], regionTag: 'us' },
      ],
    },
    {
      providerId: 'anthropic',
      displayName: 'Anthropic',
      protocol: 'anthropic_native',
      defaultRegion: 'us',
      supportsCustomBaseUrl: false,
      capabilities: ['chat', 'tools', 'json_schema', 'vision'],
      models: [
        { modelId: 'claude-3-5-haiku-latest', displayName: 'Claude 3.5 Haiku', capabilities: ['chat', 'tools', 'json_schema', 'vision'], regionTag: 'us' },
      ],
    },
    {
      providerId: 'cohere',
      displayName: 'Cohere',
      protocol: 'cohere_native',
      defaultRegion: 'global',
      supportsCustomBaseUrl: false,
      capabilities: ['chat', 'embeddings', 'rerank'],
      models: [
        { modelId: 'rerank-v3.5', displayName: 'Cohere Rerank v3.5', capabilities: ['rerank'], regionTag: 'global' },
      ],
    },
    {
      providerId: 'custom_openai_compat',
      displayName: 'Custom OpenAI-Compatible Endpoint',
      protocol: 'openai_compat',
      defaultRegion: 'eu',
      supportsCustomBaseUrl: true,
      capabilities: Object.keys(CAPABILITY_LABELS),
      models: [
        { modelId: 'custom-chat-model', displayName: 'Custom OpenAI-Compatible Chat', capabilities: ['chat', 'tools', 'json_schema'], regionTag: 'eu' },
      ],
    },
  ],
};

function isSafeHttpsUrl(urlStr) {
  if (!urlStr) return true;
  try {
    const u = new URL(urlStr);
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || /^\d+\.\d+\.\d+\.\d+$/.test(h)) return false;
    return h.includes('.');
  } catch {
    return false;
  }
}

export default function ProviderRegistryPanel({ isAdmin = true }) {
  const { t } = useTheme();
  const [catalog, setCatalog] = useState(FALLBACK_CATALOG);
  const [policy, setPolicy] = useState({
    allowPersonalKeys: false,
    credentialSelectionPolicy: 'workspace_only',
    allowCustomBaseUrl: false,
    customHostAllowlist: [],
    allowedRegions: ['eu'],
    platformManagedKeysEnabled: false,
  });
  const [connections, setConnections] = useState([]);
  const [preference, setPreference] = useState({ preferredCredentialSource: 'workspace' });
  const [selectedCapability, setSelectedCapability] = useState('chat');
  const [selectedProviderId, setSelectedProviderId] = useState('mistral');
  const [selectedModelId, setSelectedModelId] = useState('mistral-small-latest');
  const [selectedSource, setSelectedSource] = useState('workspace');
  const [formScope, setFormScope] = useState('workspace');
  const [formLabel, setFormLabel] = useState('');
  const [formApiKey, setFormApiKey] = useState('');
  const [formBaseUrl, setFormBaseUrl] = useState('');
  const [formRegion, setFormRegion] = useState('eu');
  const [allowlistText, setAllowlistText] = useState('');
  const [rotateId, setRotateId] = useState(null);
  const [rotateKey, setRotateKey] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const loadRegistry = useCallback(async () => {
    try {
      const [catRes, polRes, connRes, prefRes] = await Promise.all([
        aiRegistryService.getCatalog().catch(() => null),
        aiRegistryService.getPolicy().catch(() => null),
        aiRegistryService.listConnections('all').catch(() => null),
        aiRegistryService.getMyPreferences().catch(() => null),
      ]);
      if (catRes?.data?.providers?.length) setCatalog(catRes.data);
      if (polRes?.data) {
        setPolicy(polRes.data);
        setAllowlistText((polRes.data.customHostAllowlist || []).join(', '));
      }
      if (Array.isArray(connRes?.data?.items)) setConnections(connRes.data.items);
      if (prefRes?.data) {
        setPreference(prefRes.data);
        if (prefRes.data.preferredCredentialSource) {
          setSelectedSource(prefRes.data.preferredCredentialSource);
        }
      }
    } catch { /* retain safe fallback */ }
  }, []);

  useEffect(() => {
    loadRegistry();
  }, [loadRegistry]);

  const capabilityProviders = useMemo(() => {
    return (catalog.providers || []).filter(
      (p) =>
        (p.capabilities || []).includes(selectedCapability) &&
        ((p.models || []).length === 0 || (p.models || []).some((m) => (m.capabilities || []).includes(selectedCapability))),
    );
  }, [catalog.providers, selectedCapability]);

  const activeProvider = useMemo(() => {
    return capabilityProviders.find((p) => p.providerId === selectedProviderId) || capabilityProviders[0] || null;
  }, [capabilityProviders, selectedProviderId]);

  const capabilityModels = useMemo(() => {
    if (!activeProvider) return [];
    return (activeProvider.models || []).filter((m) => (m.capabilities || []).includes(selectedCapability));
  }, [activeProvider, selectedCapability]);

  useEffect(() => {
    if (activeProvider && activeProvider.providerId !== selectedProviderId) {
      setSelectedProviderId(activeProvider.providerId);
    }
  }, [activeProvider, selectedProviderId]);

  useEffect(() => {
    if (capabilityModels.length > 0 && !capabilityModels.some((m) => m.modelId === selectedModelId)) {
      setSelectedModelId(capabilityModels[0].modelId);
    }
  }, [capabilityModels, selectedModelId]);

  const personalAllowed = Boolean(policy.allowPersonalKeys) && policy.credentialSelectionPolicy !== 'workspace_only';
  const effectiveSource = !personalAllowed
    ? 'workspace'
    : policy.credentialSelectionPolicy === 'personal_only'
      ? 'user'
      : selectedSource;

  const handleSavePolicy = async () => {
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const hosts = allowlistText.split(',').map((h) => h.trim()).filter(Boolean);
      const { data } = await aiRegistryService.updatePolicy({
        allowPersonalKeys: policy.allowPersonalKeys,
        credentialSelectionPolicy: policy.allowPersonalKeys ? policy.credentialSelectionPolicy : 'workspace_only',
        allowCustomBaseUrl: policy.allowCustomBaseUrl,
        customHostAllowlist: hosts,
        allowedRegions: policy.allowedRegions || ['eu'],
      });
      setPolicy(data);
      setStatusMsg('Workspace BYOK & credential policy updated.');
    } catch (err) {
      setErrorMsg(err?.response?.data?.message || 'Unable to update Workspace AI policy.');
    } finally {
      setBusy(false);
    }
  };

  const handleSavePreference = async (nextSource) => {
    setSelectedSource(nextSource);
    setErrorMsg('');
    try {
      const { data } = await aiRegistryService.updateMyPreferences({
        preferredCredentialSource: nextSource,
        preferredProviderId: activeProvider?.providerId || null,
        preferredModelId: selectedModelId || null,
      });
      setPreference(data);
      setStatusMsg(`Active billing credential source explicitly set to ${nextSource === 'workspace' ? 'Workspace credential' : 'Personal user credential'}.`);
    } catch (err) {
      setErrorMsg(err?.response?.data?.message || 'Unable to update credential source preference.');
    }
  };

  const handleCreateConnection = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setStatusMsg('');
    if (!formApiKey.trim()) {
      setErrorMsg('API key is required (stored write-only with AES-256-GCM; never revealed after saving).');
      return;
    }
    if (formBaseUrl && !isSafeHttpsUrl(formBaseUrl)) {
      setErrorMsg('Custom Base URL must use HTTPS with a public domain (localhost, private IPs, and metadata endpoints are blocked).');
      return;
    }
    setBusy(true);
    try {
      const payload = {
        providerId: activeProvider?.providerId || selectedProviderId,
        displayLabel: formLabel.trim() || `${activeProvider?.displayName || selectedProviderId} (${formScope})`,
        apiKey: formApiKey.trim(),
        baseUrl: formBaseUrl.trim() || undefined,
        regionTag: formRegion,
      };
      if (formScope === 'personal') {
        await aiRegistryService.createPersonalConnection(payload);
      } else {
        await aiRegistryService.createWorkspaceConnection(payload);
      }
      // Immediately wipe secret from React state (write-only UX!)
      setFormApiKey('');
      setFormLabel('');
      setFormBaseUrl('');
      setStatusMsg(`${formScope === 'personal' ? 'Personal' : 'Workspace'} BYOK credential saved (encrypted write-only; full secret will never be displayed).`);
      await loadRegistry();
    } catch (err) {
      setErrorMsg(err?.response?.data?.message || 'Failed to store BYOK credential.');
    } finally {
      setBusy(false);
    }
  };

  const handleRotate = async (connId) => {
    if (!rotateKey.trim()) return;
    setBusy(true);
    setErrorMsg('');
    try {
      await aiRegistryService.rotateConnection(connId, rotateKey.trim());
      setRotateId(null);
      setRotateKey('');
      setStatusMsg('Credential rotated to a new key version.');
      await loadRegistry();
    } catch (err) {
      setErrorMsg(err?.response?.data?.message || 'Failed to rotate credential.');
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (connId) => {
    setBusy(true);
    setErrorMsg('');
    try {
      await aiRegistryService.revokeConnection(connId);
      setStatusMsg('Credential revoked and ciphertext wiped.');
      await loadRegistry();
    } catch (err) {
      setErrorMsg(err?.response?.data?.message || 'Failed to revoke credential.');
    } finally {
      setBusy(false);
    }
  };

  const handleProbe = async (conn) => {
    setBusy(true);
    setErrorMsg('');
    try {
      const { data } = await aiRegistryService.probeConnection(conn.connectionId, {
        modelId: selectedModelId,
        capability: selectedCapability,
      });
      setStatusMsg(`Probe ${data.status} for ${conn.providerId}/${selectedModelId} (${selectedCapability}) in ${data.latencyMs}ms.`);
      await loadRegistry();
    } catch (err) {
      setErrorMsg(err?.response?.data?.message || 'Capability probe failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card data-testid="provider-registry-panel" className="space-y-5 border border-orange/30">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold text-text-primary flex items-center gap-2">
              <KeyRound size={18} className="text-orange shrink-0" />
              {t('ai.registry.title', 'Provider-Agnostic BYOK AI Registry')}
            </h2>
            <Badge variant="info">{t('ai.registry.byokOnlyBadge', 'BYOK Only — Platform Keys Disabled')}</Badge>
            <Badge variant="success" data-testid="active-credential-source-badge">
              {t('ai.registry.activeSource', 'Active Source')}: {effectiveSource === 'workspace' ? t('ai.registry.workspaceCred', 'Workspace Credential') : t('ai.registry.personalCred', 'Personal User Credential')}
            </Badge>
          </div>
          <p className="text-xs text-text-secondary mt-1.5" data-testid="byok-billing-disclosure">
            {t('ai.registry.billingDisclosure', catalog.billingDisclosure)}
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={loadRegistry} disabled={busy}>
          <RefreshCw size={14} className="me-1 inline" /> {t('ai.registry.refreshBtn', 'Refresh Registry')}
        </Button>
      </div>

      {errorMsg && (
        <div role="alert" className="p-3 rounded-lg bg-danger/10 border border-danger/30 text-xs text-danger flex items-center gap-2">
          <AlertTriangle size={15} className="shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}
      {statusMsg && (
        <div role="status" className="p-3 rounded-lg bg-success/10 border border-success/30 text-xs text-success flex items-center gap-2">
          <CheckCircle2 size={15} className="shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {/* Capability-Filtered Provider & Model Selector + Explicit Credential Source */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3 bg-bg/60 p-4 rounded-xl border border-border">
        <div className="min-w-0">
          <label htmlFor="registry-capability" className="block text-xs text-text-secondary mb-1">
            {t('ai.registry.capabilityLabel', 'AI Capability (9 Independent)')}
          </label>
          <select
            id="registry-capability"
            data-testid="registry-capability-select"
            value={selectedCapability}
            onChange={(e) => setSelectedCapability(e.target.value)}
            className="w-full min-w-0 bg-surface border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
          >
            {(catalog.capabilities || Object.keys(CAPABILITY_LABELS)).map((cap) => (
              <option key={cap} value={cap}>
                {t(`ai.cap.${cap}`, CAPABILITY_LABELS[cap] || cap)}
              </option>
            ))}
          </select>
        </div>

        <div className="min-w-0">
          <label htmlFor="registry-provider" className="block text-xs text-text-secondary mb-1">
            {t('ai.registry.providerLabel', 'Provider (Capability-Filtered)')}
          </label>
          <select
            id="registry-provider"
            data-testid="registry-provider-select"
            value={activeProvider?.providerId || ''}
            onChange={(e) => setSelectedProviderId(e.target.value)}
            className="w-full min-w-0 bg-surface border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
          >
            {capabilityProviders.map((p) => (
              <option key={p.providerId} value={p.providerId}>
                {p.displayName} ({p.defaultRegion.toUpperCase()})
              </option>
            ))}
          </select>
        </div>

        <div className="min-w-0">
          <label htmlFor="registry-model" className="block text-xs text-text-secondary mb-1">
            {t('ai.registry.modelLabel', 'Model (Capability-Compatible)')}
          </label>
          <select
            id="registry-model"
            data-testid="registry-model-select"
            value={selectedModelId}
            onChange={(e) => setSelectedModelId(e.target.value)}
            className="w-full min-w-0 bg-surface border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
          >
            {capabilityModels.map((m) => (
              <option key={m.modelId} value={m.modelId}>
                {m.displayName}
              </option>
            ))}
          </select>
        </div>

        <div className="min-w-0">
          <label htmlFor="registry-cred-source" className="block text-xs text-text-secondary mb-1">
            {t('ai.registry.billingSourceLabel', 'Billing Credential Source')}
          </label>
          <select
            id="registry-cred-source"
            data-testid="registry-credential-source-select"
            value={effectiveSource}
            disabled={!personalAllowed || policy.credentialSelectionPolicy === 'personal_only'}
            onChange={(e) => handleSavePreference(e.target.value)}
            className="w-full min-w-0 truncate bg-surface border border-border rounded-lg px-3 py-2 text-xs text-text-primary disabled:opacity-60"
          >
            <option value="workspace">{t('ai.registry.workspacePaysOption', 'Workspace Credential (Workspace pays provider)')}</option>
            {personalAllowed && <option value="user">{t('ai.registry.personalPaysOption', 'Personal User Credential (You pay provider)')}</option>}
          </select>
          <p className="text-[11px] text-text-muted mt-1">
            {preference.preferredCredentialSource
              ? `${t('ai.registry.savedPrefPrefix', 'Saved preference')}: ${preference.preferredCredentialSource}`
              : t('ai.registry.noSilentSwitch', 'Zero silent switching between Workspace and Personal keys.')}
          </p>
        </div>
      </div>

      {/* Workspace Admin Policy Controls */}
      {isAdmin && (
        <div className="p-4 rounded-xl border border-border bg-bg/40 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-text-primary flex items-center gap-2">
              <ShieldCheck size={15} className="text-orange shrink-0" /> {t('ai.registry.policyTitle', 'Workspace Credential & Egress Policy')}
            </h3>
            <Button size="sm" onClick={handleSavePolicy} disabled={busy} data-testid="save-ai-policy-btn">
              {t('ai.registry.savePolicyBtn', 'Save Policy')}
            </Button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                data-testid="policy-allow-personal-keys"
                className="mt-0.5 shrink-0"
                checked={Boolean(policy.allowPersonalKeys)}
                onChange={(e) =>
                  setPolicy((prev) => ({
                    ...prev,
                    allowPersonalKeys: e.target.checked,
                    credentialSelectionPolicy: e.target.checked
                      ? (prev.credentialSelectionPolicy === 'workspace_only' ? 'workspace_preferred' : prev.credentialSelectionPolicy)
                      : 'workspace_only',
                  }))
                }
              />
              <span>{t('ai.registry.permitPersonal', 'Permit Personal User BYOK Keys (never accessible to admins)')}</span>
            </label>

            <div className="min-w-0">
              <label htmlFor="policy-selection-mode" className="block text-text-secondary mb-1">
                {t('ai.registry.selectionPolicyLabel', 'Credential Selection Policy')}
              </label>
              <select
                id="policy-selection-mode"
                data-testid="policy-selection-select"
                value={policy.allowPersonalKeys ? policy.credentialSelectionPolicy : 'workspace_only'}
                disabled={!policy.allowPersonalKeys}
                onChange={(e) => setPolicy((prev) => ({ ...prev, credentialSelectionPolicy: e.target.value }))}
                className="w-full min-w-0 bg-surface border border-border rounded-lg px-2.5 py-1.5 text-xs text-text-primary"
              >
                {Object.entries(POLICY_LABELS).map(([val, lbl]) => (
                  <option key={val} value={val}>{t(`ai.policy.${val}`, lbl)}</option>
                ))}
              </select>
            </div>

            <div className="space-y-1 min-w-0">
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5 shrink-0"
                  checked={Boolean(policy.allowCustomBaseUrl)}
                  onChange={(e) => setPolicy((prev) => ({ ...prev, allowCustomBaseUrl: e.target.checked }))}
                />
                <span>{t('ai.registry.customBaseUrlOptIn', 'Opt-in Custom HTTPS Base URL Allow-List')}</span>
              </label>
              {policy.allowCustomBaseUrl && (
                <input
                  type="text"
                  dir="ltr"
                  value={allowlistText}
                  onChange={(e) => setAllowlistText(e.target.value)}
                  placeholder="llm.eu.example.com, ai.partner.eu"
                  aria-label={t('ai.registry.customBaseUrlOptIn', 'Custom HTTPS host allow-list')}
                  className="w-full bg-surface border border-border rounded-lg px-2.5 py-1 text-xs text-text-primary"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Write-Only BYOK Connection Form */}
      <form onSubmit={handleCreateConnection} className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end bg-bg/40 p-4 rounded-xl border border-border">
        <div className="min-w-0">
          <label htmlFor="byok-scope" className="block text-xs text-text-secondary mb-1">{t('ai.registry.ownerScopeLabel', 'Credential Owner Scope')}</label>
          <select
            id="byok-scope"
            data-testid="byok-scope-select"
            value={personalAllowed ? formScope : 'workspace'}
            onChange={(e) => setFormScope(e.target.value)}
            className="w-full min-w-0 bg-surface border border-border rounded-lg px-2.5 py-2 text-xs text-text-primary"
          >
            {isAdmin && <option value="workspace">{t('ai.registry.workspaceShared', 'Workspace Shared BYOK')}</option>}
            {personalAllowed && <option value="personal">{t('ai.registry.personalPrivate', 'Personal Private BYOK')}</option>}
          </select>
        </div>

        <div className="min-w-0">
          <label htmlFor="byok-label" className="block text-xs text-text-secondary mb-1">{t('ai.registry.connectionLabel', 'Connection Label')}</label>
          <input
            id="byok-label"
            type="text"
            value={formLabel}
            onChange={(e) => setFormLabel(e.target.value)}
            placeholder={t('ai.registry.connectionPlaceholder', 'EU Mistral Primary')}
            className="w-full bg-surface border border-border rounded-lg px-2.5 py-2 text-xs text-text-primary"
          />
        </div>

        <div className="min-w-0">
          <label htmlFor="byok-secret" className="block text-xs text-text-secondary mb-1 flex items-center gap-1">
            <Lock size={12} /> {t('ai.registry.apiKeyWriteOnly', 'API Key (Write-Only)')}
          </label>
          <input
            id="byok-secret"
            data-testid="byok-secret-input"
            type="password"
            dir="ltr"
            autoComplete="new-password"
            value={formApiKey}
            onChange={(e) => setFormApiKey(e.target.value)}
            placeholder={t('ai.registry.apiKeyPlaceholder', 'Encrypted AES-256-GCM; never revealed')}
            className="w-full bg-surface border border-border rounded-lg px-2.5 py-2 text-xs text-text-primary"
          />
        </div>

        <div className="min-w-0">
          <label htmlFor="byok-region" className="block text-xs text-text-secondary mb-1">{t('ai.registry.regionLabel', 'Region / Custom HTTPS URL')}</label>
          {activeProvider?.supportsCustomBaseUrl ? (
            <input
              id="byok-region"
              type="url"
              dir="ltr"
              value={formBaseUrl}
              onChange={(e) => setFormBaseUrl(e.target.value)}
              placeholder="https://llm.eu.example/v1"
              className="w-full bg-surface border border-border rounded-lg px-2.5 py-2 text-xs text-text-primary"
            />
          ) : (
            <select
              id="byok-region"
              value={formRegion}
              onChange={(e) => setFormRegion(e.target.value)}
              className="w-full min-w-0 bg-surface border border-border rounded-lg px-2.5 py-2 text-xs text-text-primary"
            >
              <option value="eu">{t('ai.registry.regionEu', 'EU (GDPR Default)')}</option>
              <option value="global">{t('ai.registry.regionGlobal', 'Global (Requires Policy Opt-in)')}</option>
              <option value="us">{t('ai.registry.regionUs', 'US (Requires Policy Opt-in)')}</option>
            </select>
          )}
        </div>

        <Button type="submit" disabled={busy} data-testid="add-byok-connection-btn" className="w-full">
          {t('ai.registry.storeKeyBtn', 'Store Encrypted Key')}
        </Button>
      </form>

      {/* Stored Connections (Write-Only Masked Fingerprints Only) */}
      <div className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-text-muted">
          {t('ai.registry.configuredTitle', 'Configured BYOK Connections')} ({connections.length})
        </h3>
        {connections.length === 0 ? (
          <p className="text-xs text-text-muted">{t('ai.registry.emptyConnections', 'No encrypted BYOK connections stored yet. Add a Workspace or Personal key above.')}</p>
        ) : (
          <div className="divide-y divide-border rounded-xl border border-border overflow-hidden">
            {connections.map((conn) => (
              <div key={conn.connectionId} className="p-3 bg-surface/60 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-text-primary">{conn.displayLabel}</span>
                    <Badge variant={conn.ownerType === 'workspace' ? 'info' : 'warning'}>
                      {conn.ownerType === 'workspace' ? 'Workspace Key' : 'Personal Key (Private)'}
                    </Badge>
                    <Badge variant={conn.status === 'active' ? 'success' : 'danger'}>{conn.status}</Badge>
                    <span className="inline-flex items-center gap-1 text-text-muted">
                      <Globe size={11} /> {String(conn.regionTag || 'eu').toUpperCase()}
                    </span>
                  </div>
                  <p className="text-text-muted font-mono">
                    {conn.providerId} · Fingerprint: {conn.keyFingerprint} · v{conn.keyVersion}
                  </p>
                </div>

                {conn.status !== 'revoked' && (
                  <div className="flex flex-wrap items-center gap-2">
                    {rotateId === conn.connectionId ? (
                      <>
                        <input
                          type="password"
                          value={rotateKey}
                          onChange={(e) => setRotateKey(e.target.value)}
                          placeholder="New API key"
                          aria-label="New API key for rotation"
                          className="bg-bg border border-border rounded px-2 py-1 text-xs"
                        />
                        <Button size="sm" onClick={() => handleRotate(conn.connectionId)} disabled={busy}>Confirm Rotate</Button>
                        <Button size="sm" variant="secondary" onClick={() => { setRotateId(null); setRotateKey(''); }}>Cancel</Button>
                      </>
                    ) : (
                      <>
                        <Button size="sm" variant="secondary" onClick={() => handleProbe(conn)} disabled={busy}>Validate</Button>
                        <Button size="sm" variant="secondary" onClick={() => setRotateId(conn.connectionId)} disabled={busy}>Rotate</Button>
                        <Button size="sm" variant="danger" onClick={() => handleRevoke(conn.connectionId)} disabled={busy}>
                          <Ban size={12} className="me-1 inline" /> Revoke
                        </Button>
                      </>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}
