import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldAlert, Download, LogOut, Globe, Lock, Loader2, CheckCircle2, AlertCircle } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { billingService } from '../../services/billingService';
import { aiRegistryService } from '../../services/aiRegistryService';

export default function FrozenWorkspace() {
  const { user, logout } = useAuth();
  const { language, setLanguage, dir, t } = useTheme();
  const navigate = useNavigate();

  const [exporting, setExporting] = useState(false);
  const [exportResult, setExportResult] = useState(null);
  const [exportError, setExportError] = useState('');
  const [history, setHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [billingCheckoutEnabled, setBillingCheckoutEnabled] = useState(false);

  const canExport = Boolean(user?.canExport);
  const category = user?.suspensionCategory || 'administrative';

  useEffect(() => {
    let cancelled = false;
    aiRegistryService
      .getRuntimeCapabilities()
      .then(({ data }) => {
        if (!cancelled) setBillingCheckoutEnabled(data?.billingCheckoutEnabled === true);
      })
      .catch(() => {
        if (!cancelled) setBillingCheckoutEnabled(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!canExport) return;
    let cancelled = false;
    setHistoryLoading(true);
    billingService
      .getExportHistory()
      .then(({ data }) => {
        if (!cancelled) {
          setHistory(Array.isArray(data?.items) ? data.items : []);
        }
      })
      .catch(() => {
        if (!cancelled) setHistory([]);
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [canExport]);

  const titleText =
    category === 'subscription'
      ? t('frozen.titleSubscription', 'Workspace Suspended — Subscription Required')
      : category === 'security'
        ? t('frozen.titleSecurity', 'Workspace Suspended — Security Review')
        : t('frozen.titleAdmin', 'Workspace Suspended');

  const messageText =
    category === 'subscription'
      ? t('frozen.msgSubscription', 'Your workspace is currently suspended. Your subscription needs to be renewed.')
      : category === 'security'
        ? t('frozen.msgSecurity', 'Your workspace is currently suspended due to a security or policy review. Normal workspace operations are unavailable.')
        : t('frozen.msgAdmin', 'Your workspace is currently suspended by platform administration. Normal workspace operations are unavailable.');

  const handleExport = async () => {
    if (!canExport || exporting) return;
    setExporting(true);
    setExportError('');
    setExportResult(null);
    try {
      const { data } = await billingService.downloadTenantExport();
      const blob = data instanceof Blob ? data : new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const text = await blob.text();
      let parsed = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }

      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const dlUrl = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = dlUrl;
        anchor.download = `tasktune-export-company-${user?.companyId || 'workspace'}.json`;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(dlUrl);
      }

      setExportResult({
        exportId: parsed?.exportId ?? null,
        recordCount: parsed?.recordCount ?? null,
        payloadSha256: parsed?.payloadSha256 ?? null,
        expiresAt: parsed?.expiresAt ?? null,
      });

      try {
        const hist = await billingService.getExportHistory();
        setHistory(Array.isArray(hist?.data?.items) ? hist.data.items : []);
      } catch {
        // Keep export success visible even if history reload fails.
      }
    } catch (err) {
      setExportError(
        err?.response?.data?.message ||
          t('frozen.exportFailed', 'Unable to export workspace data right now. Please try again.'),
      );
    } finally {
      setExporting(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const toggleLanguage = () => setLanguage(language === 'ar' ? 'en' : 'ar');

  return (
    <main id="main-content" dir={dir} className="min-h-screen bg-bg text-text-primary flex items-center justify-center px-4 py-8">
      <div className="w-full max-w-2xl min-w-0">
        <div className="flex justify-end mb-4">
          <button
            type="button"
            onClick={toggleLanguage}
            data-testid="frozen-lang-toggle"
            className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-surface border border-border text-text-secondary hover:text-text-primary hover:border-orange transition-colors"
          >
            <Globe size={14} /> {t('auth.switchLang', 'العربية')}
          </button>
        </div>

        <section
          aria-labelledby="frozen-workspace-heading"
          className="bg-surface border border-danger/40 rounded-2xl p-6 sm:p-8 shadow-sm space-y-6"
        >
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 shrink-0 rounded-xl bg-danger/10 border border-danger/30 flex items-center justify-center">
              <ShieldAlert size={24} className="text-danger" />
            </div>
            <div className="min-w-0 space-y-1.5">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-danger/10 text-danger border border-danger/20">
                <Lock size={12} /> {t('frozen.badge', 'Frozen Workspace — Export Only')}
              </span>
              <h1 id="frozen-workspace-heading" className="text-xl sm:text-2xl font-bold text-text-primary break-words">
                {titleText}
              </h1>
              {user?.companyName && (
                <p className="text-sm text-text-secondary break-words">
                  {user.companyName}
                  {user?.email ? ` · ${user.email}` : ''}
                  {user?.role ? ` (${user.role})` : ''}
                </p>
              )}
            </div>
          </div>

          <div
            role="alert"
            data-testid="frozen-suspension-message"
            className="p-4 rounded-xl bg-danger/10 border border-danger/30 text-sm text-text-primary space-y-1.5"
          >
            <p className="font-semibold">{messageText}</p>
            <p className="text-text-secondary">
              {t(
                'frozen.unavailableBody',
                'Normal workspace operations — including dashboards, projects, tasks, AI tools, invitations, and account changes — are currently unavailable.',
              )}
            </p>
          </div>

          <div className="rounded-xl bg-bg border border-border p-4 sm:p-5 space-y-4">
            <h2 className="text-sm font-semibold text-text-primary">
              {t('frozen.exportHeading', 'Authorized Data Export')}
            </h2>

            {canExport ? (
              <>
                <p className="text-xs sm:text-sm text-text-secondary">
                  {t(
                    'frozen.exportHint',
                    'As a workspace administrator, you may download an authenticated, tenant-scoped JSON export of your company data while the workspace is frozen.',
                  )}
                </p>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={handleExport}
                    disabled={exporting}
                    data-testid="frozen-export-btn"
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-orange hover:bg-orange-hover text-white text-sm font-medium transition-colors disabled:opacity-50"
                  >
                    {exporting ? (
                      <>
                        <Loader2 size={16} className="animate-spin" />
                        {t('frozen.exporting', 'Preparing export...')}
                      </>
                    ) : (
                      <>
                        <Download size={16} />
                        {t('frozen.exportButton', 'Export Workspace Data')}
                      </>
                    )}
                  </button>
                  {category === 'subscription' && billingCheckoutEnabled && (
                    <button
                      type="button"
                      onClick={() => navigate('/admin/billing')}
                      data-testid="frozen-renew-btn"
                      className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-surface border border-orange text-orange hover:bg-orange/10 text-sm font-medium transition-colors"
                    >
                      {t('frozen.renewSubscription', 'Renew Subscription')}
                    </button>
                  )}
                </div>

                {exportError && (
                  <div role="alert" className="flex items-start gap-2 p-3 rounded-lg bg-danger/10 border border-danger/30 text-danger text-xs sm:text-sm">
                    <AlertCircle size={16} className="shrink-0 mt-0.5" />
                    <span dir="auto">{exportError}</span>
                  </div>
                )}

                {exportResult && (
                  <div
                    role="status"
                    data-testid="frozen-export-result"
                    className="p-3 rounded-lg bg-surface border border-border text-xs space-y-1 text-text-secondary"
                  >
                    <p className="flex items-center gap-1.5 font-semibold text-text-primary">
                      <CheckCircle2 size={14} className="text-green-500" />
                      {t('frozen.exportReady', 'Data export generated and downloaded.')}
                    </p>
                    {exportResult.recordCount !== null && (
                      <p>
                        {t('frozen.records', 'Records')}: <span className="font-mono text-text-primary">{exportResult.recordCount}</span>
                      </p>
                    )}
                    {exportResult.payloadSha256 && (
                      <p className="break-all">
                        SHA-256: <span className="font-mono text-text-primary">{exportResult.payloadSha256}</span>
                      </p>
                    )}
                    {exportResult.expiresAt && (
                      <p>
                        {t('frozen.expiresAt', 'Export record expires')}:{' '}
                        <span className="font-mono text-text-primary">{new Date(exportResult.expiresAt).toLocaleString()}</span>
                      </p>
                    )}
                  </div>
                )}

                <div className="pt-2 border-t border-border space-y-2">
                  <h3 className="text-xs font-semibold text-text-secondary uppercase tracking-wide">
                    {t('frozen.historyTitle', 'Recent Exports')}
                  </h3>
                  {historyLoading ? (
                    <p className="text-xs text-text-muted">{t('common.loading', 'Loading...')}</p>
                  ) : history.length === 0 ? (
                    <p className="text-xs text-text-muted">{t('frozen.noHistory', 'No exports recorded yet.')}</p>
                  ) : (
                    <ul className="space-y-1.5" data-testid="frozen-export-history">
                      {history.slice(0, 5).map((item) => (
                        <li
                          key={item.exportId}
                          className="flex flex-wrap items-center justify-between gap-2 text-xs p-2 rounded-lg bg-surface border border-border"
                        >
                          <span className="font-mono text-text-primary">#{item.exportId} · {item.recordCount} {t('frozen.records', 'records')}</span>
                          <span className="text-text-muted">{item.createdAt ? new Date(item.createdAt).toLocaleString() : ''}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </>
            ) : (
              <p data-testid="frozen-export-restricted" className="text-sm text-text-secondary">
                {t(
                  'frozen.exportRestricted',
                  'Only an authorized Workspace Admin or CEO can export company data while this workspace is frozen. Please contact your workspace administrator.',
                )}
              </p>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 pt-2 border-t border-border flex-wrap">
            <span className="text-xs text-text-muted">
              {user?.suspendedAt
                ? `${t('frozen.suspendedSince', 'Suspended at')}: ${new Date(user.suspendedAt).toLocaleString()}`
                : t('frozen.onlyExportLogout', 'Only authorized data export and sign out are available.')}
            </span>
            <button
              type="button"
              onClick={handleLogout}
              data-testid="frozen-logout-btn"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-bg border border-border hover:border-orange text-sm font-medium text-text-primary transition-colors"
            >
              <LogOut size={16} />
              {t('Logout', 'Logout')}
            </button>
          </div>
        </section>
      </div>
    </main>
  );
}
