import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ProviderRegistryPanel from '../components/ai/ProviderRegistryPanel';
import { ThemeProvider } from '../contexts/ThemeContext';
import TurnstileWidget from '../components/TurnstileWidget';
import UsageAndBilling from '../pages/admin/UsageAndBilling';
import { aiRegistryService } from '../services/aiRegistryService';
import { billingService } from '../services/billingService';
import api from '../services/api';

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    refreshEntitlements: vi.fn(),
  }),
}));

vi.mock('../layouts/AppLayout', () => ({
  default: ({ title, children }) => (
    <div>
      <h1>{title}</h1>
      {children}
    </div>
  ),
}));

describe('Revision 4 Phase R6 Frontend Alignment', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('ProviderRegistryPanel filters models by independent capability, enforces write-only secret masking, shows explicit billing disclosure & Workspace policy restrictions', async () => {
    vi.spyOn(aiRegistryService, 'getCatalog').mockResolvedValue({
      data: {
        capabilities: ['chat', 'tools', 'json_schema', 'embeddings', 'rerank', 'vision', 'stt', 'tts', 'image_generation'],
        platformManagedKeysEnabled: false,
        billingModel: 'byok',
        billingDisclosure: 'External AI providers bill the owner of the selected API credential (Workspace or Personal User) directly.',
        providers: [
          {
            providerId: 'mistral',
            displayName: 'Mistral AI (EU)',
            defaultRegion: 'eu',
            supportsCustomBaseUrl: false,
            capabilities: ['chat', 'tools', 'json_schema', 'embeddings'],
            models: [
              { modelId: 'mistral-small-latest', displayName: 'Mistral Small', capabilities: ['chat', 'tools', 'json_schema'] },
              { modelId: 'mistral-embed', displayName: 'Mistral Embed', capabilities: ['embeddings'] },
            ],
          },
          {
            providerId: 'cohere',
            displayName: 'Cohere',
            defaultRegion: 'global',
            supportsCustomBaseUrl: false,
            capabilities: ['rerank'],
            models: [{ modelId: 'rerank-v3.5', displayName: 'Cohere Rerank v3.5', capabilities: ['rerank'] }],
          },
          {
            providerId: 'custom_openai_compat',
            displayName: 'Custom OpenAI-Compatible',
            defaultRegion: 'eu',
            supportsCustomBaseUrl: true,
            capabilities: ['chat'],
            models: [{ modelId: 'custom-chat', displayName: 'Custom Chat', capabilities: ['chat'] }],
          },
        ],
      },
    });
    vi.spyOn(aiRegistryService, 'getPolicy').mockResolvedValue({
      data: {
        allowPersonalKeys: false,
        credentialSelectionPolicy: 'workspace_only',
        allowCustomBaseUrl: false,
        customHostAllowlist: [],
        allowedRegions: ['eu'],
      },
    });
    vi.spyOn(aiRegistryService, 'listConnections').mockResolvedValue({
      data: {
        items: [
          {
            connectionId: 7,
            ownerType: 'workspace',
            providerId: 'mistral',
            displayLabel: 'EU Mistral Shared',
            regionTag: 'eu',
            keyFingerprint: 'sha256:****9f3a',
            keyVersion: 1,
            status: 'active',
          },
        ],
      },
    });
    vi.spyOn(aiRegistryService, 'getMyPreferences').mockResolvedValue({
      data: { preferredCredentialSource: null },
    });
    const createWsSpy = vi.spyOn(aiRegistryService, 'createWorkspaceConnection').mockResolvedValue({
      data: { connectionId: 8, keyFingerprint: 'sha256:****beef', status: 'active' },
    });
    const revokeSpy = vi.spyOn(aiRegistryService, 'revokeConnection').mockResolvedValue({
      data: { connectionId: 7, status: 'revoked' },
    });

    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <ProviderRegistryPanel isAdmin />
      </ThemeProvider>,
    );

    expect(await screen.findByTestId('byok-billing-disclosure')).toHaveTextContent(/bill the owner of the selected API credential/i);
    expect(screen.getByTestId('active-credential-source-badge')).toHaveTextContent(/Workspace Credential/i);
    expect(screen.getByText(/sha256:\*\*\*\*9f3a/i)).toBeInTheDocument();

    // Workspace-only policy disables credential source switching
    expect(screen.getByTestId('registry-credential-source-select')).toBeDisabled();

    // Switching capability to 'rerank' filters provider list strictly to Cohere
    await user.selectOptions(screen.getByTestId('registry-capability-select'), 'rerank');
    await waitFor(() => {
      expect(screen.getByTestId('registry-provider-select').value).toBe('cohere');
      expect(screen.getByTestId('registry-model-select').value).toBe('rerank-v3.5');
    });

    // Switch back to chat and store a new write-only key -> secret is cleared from DOM immediately
    await user.selectOptions(screen.getByTestId('registry-capability-select'), 'chat');
    const secretInput = screen.getByTestId('byok-secret-input');
    expect(secretInput).toHaveAttribute('type', 'password');
    await user.type(secretInput, 'sk-super-secret-never-shown-9999');
    await user.click(screen.getByTestId('add-byok-connection-btn'));

    await waitFor(() => {
      expect(createWsSpy).toHaveBeenCalledWith(expect.objectContaining({ apiKey: 'sk-super-secret-never-shown-9999' }));
      expect(secretInput.value).toBe('');
    });
    expect(screen.queryByText(/sk-super-secret-never-shown-9999/)).not.toBeInTheDocument();

    // Revoke works
    await user.click(screen.getByRole('button', { name: /Revoke/i }));
    await waitFor(() => expect(revokeSpy).toHaveBeenCalledWith(7));
  });

  it('TurnstileWidget supports accessible local test verification and Arabic RTL labels', async () => {
    const onVerify = vi.fn();
    const user = userEvent.setup();
    render(<TurnstileWidget action="workspace_onboarding" isAr onVerify={onVerify} />);

    expect(screen.getByText(/Cloudflare Turnstile/i)).toBeInTheDocument();
    const btn = screen.getByTestId('turnstile-verify-btn-workspace_onboarding');
    await user.click(btn);
    expect(onVerify).toHaveBeenCalledWith(expect.stringMatching(/^cf-test-pass:workspace_onboarding:/));
    expect(screen.getByTestId('turnstile-reset-btn-workspace_onboarding')).toBeInTheDocument();
  });

  it('UsageAndBilling shows honest disabled banners in zero-budget mode', async () => {
    vi.spyOn(billingService, 'getSummary').mockResolvedValue({
      data: {
        providerMode: 'disabled',
        checkoutEnabled: false,
        company: { companyId: 1, companyName: 'EU Free Corp', aiSuspended: false },
        subscription: { planCode: 'default', planName: 'Default Profile', status: 'Active', billingInterval: 'monthly', priceCents: 0, currency: 'USD', maxUsers: 25, maxStorageBytes: 0, cancelAtPeriodEnd: false },
        usage: { seatsReserved: 2, taskAttachmentStorageBytes: 0, aiTokensUsed: 0 },
        invoices: [],
      },
    });
    vi.spyOn(billingService, 'getExportHistory').mockResolvedValue({ data: { items: [] } });
    vi.spyOn(api, 'get').mockResolvedValue({ data: { keys: [] } });
    vi.spyOn(aiRegistryService, 'getRuntimeCapabilities').mockResolvedValue({
      data: { attachmentsEnabled: false, liveEmailEnabled: false, billingProvider: 'disabled' },
    });

    render(
      <MemoryRouter>
        <UsageAndBilling />
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('billing-mode-banner')).toHaveTextContent(/Zero-Budget Mode — Live billing and checkout are disabled/i);
    expect(screen.getByTestId('disabled-attachments-badge')).toBeInTheDocument();
    expect(screen.getByTestId('disabled-email-badge')).toBeInTheDocument();
  });
});
