import { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import {
  useTheme,
  THEME_COLLECTIONS,
  DENSITY_OPTIONS,
  FONT_SCALE_OPTIONS,
} from '../../contexts/ThemeContext';
import { SUPPORTED_LANGUAGES } from '../../i18n/translations';
import {
  Monitor, Globe, Bell, User, Palette, Laptop, Trash2,
  Check, Sparkles, Type, SlidersHorizontal, ShieldCheck, KeyRound, Copy, Mail, RefreshCw
} from 'lucide-react';
import AppLayout from '../../layouts/AppLayout';
import { settingsService } from '../../services/settingsService';
import { authService } from '../../services/authService';
import { emailService } from '../../services/emailService';

export default function Settings() {
  const { user, logout } = useAuth();
  const {
    theme, setTheme,
    density, setDensity,
    fontScale, setFontScale,
    reducedMotion, setReducedMotion,
    language, setLanguage,
    dir,
    applyServerSettings,
    t,
  } = useTheme();

  const [notifications, setNotifications] = useState({ email: true, push: true, digest: false });
  const [sessions, setSessions] = useState([]);
  const [sessionsError, setSessionsError] = useState('');
  const [mfaStatus, setMfaStatus] = useState({ enabled: false, recoveryCodesRemaining: 0 });
  const [mfaSetup, setMfaSetup] = useState(null);
  const [mfaCode, setMfaCode] = useState('');
  const [mfaRecoveryCodes, setMfaRecoveryCodes] = useState([]);
  const [mfaDisablePassword, setMfaDisablePassword] = useState('');
  const [mfaDisableCode, setMfaDisableCode] = useState('');
  const [mfaMessage, setMfaMessage] = useState('');
  const [mfaError, setMfaError] = useState('');
  const [mfaReauthenticationRequired, setMfaReauthenticationRequired] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState('');
  const mustReauthenticateForMfa = mfaReauthenticationRequired || Boolean(user?.requiresMfaSetup && mfaStatus.enabled);

  const canManageCompanyEmail = ['Admin', 'CEO'].includes(user?.role) && !user?.isPlatformAdmin;
  const [tenantEmail, setTenantEmail] = useState({
    emailDomain: '',
    replyToEmail: '',
    defaultLocale: 'en',
    verificationStatus: 'unconfigured',
    verificationRecordHost: '',
    verificationRecordValue: '',
    verifiedAt: null,
    lastCheckAt: null,
    lastCheckError: null,
    platformSenderEmail: '',
    platformSenderName: 'TaskTune AI',
  });
  const [tenantEmailOutbox, setTenantEmailOutbox] = useState([]);
  const [tenantEmailSaving, setTenantEmailSaving] = useState(false);
  const [tenantEmailVerifying, setTenantEmailVerifying] = useState(false);
  const [tenantEmailMsg, setTenantEmailMsg] = useState('');
  const [tenantEmailError, setTenantEmailError] = useState('');
  const tenantEmailDirtyRef = useRef(false);
  const tenantEmailSaveSeqRef = useRef(0);

  const loadTenantEmail = useCallback(async ({ forceSettings = false } = {}) => {
    if (!canManageCompanyEmail) return;
    const seqAtStart = tenantEmailSaveSeqRef.current;
    const [cfgRes, outboxRes] = await Promise.allSettled([
      emailService.getTenantEmailSettings(),
      emailService.getTenantEmailOutbox({ page: 1, pageSize: 10 }),
    ]);
    if (
      cfgRes.status === 'fulfilled' &&
      cfgRes.value?.data &&
      (forceSettings || (!tenantEmailDirtyRef.current && tenantEmailSaveSeqRef.current === seqAtStart))
    ) {
      setTenantEmail((prev) => ({ ...prev, ...cfgRes.value.data }));
    }
    if (outboxRes.status === 'fulfilled') {
      setTenantEmailOutbox(Array.isArray(outboxRes.value?.data?.items) ? outboxRes.value.data.items : []);
    }
  }, [canManageCompanyEmail]);

  const loadSessions = useCallback(async () => {
    const [sessResult, mfaResult] = await Promise.allSettled([
      authService.getSessions(),
      authService.getMfaStatus(),
    ]);
    if (sessResult.status === 'fulfilled') {
      const { data } = sessResult.value;
      setSessions(Array.isArray(data) ? data : data?.items || []);
      setSessionsError('');
    } else {
      setSessionsError('Unable to load active sessions.');
    }
    if (mfaResult.status === 'fulfilled') {
      setMfaStatus(mfaResult.value.data || { enabled: false, recoveryCodesRemaining: 0 });
    }
  }, []);

  useEffect(() => {
    settingsService
      .getSettings()
      .then(({ data }) => {
        const s = typeof data.settingsJson === 'string' ? JSON.parse(data.settingsJson) : data;
        applyServerSettings(s);
        if (s.notifications) setNotifications(s.notifications);
      })
      .catch(() => {});
    loadSessions();
    if (canManageCompanyEmail) {
      loadTenantEmail();
    }
  }, [applyServerSettings, loadSessions, canManageCompanyEmail, loadTenantEmail]);

  const handleSaveTenantEmail = async (e) => {
    e.preventDefault();
    setTenantEmailError('');
    setTenantEmailMsg('');
    setTenantEmailSaving(true);
    tenantEmailSaveSeqRef.current += 1;
    try {
      const { data } = await emailService.updateTenantEmailSettings({
        emailDomain: tenantEmail.emailDomain.trim().toLowerCase(),
        replyToEmail: tenantEmail.replyToEmail.trim().toLowerCase(),
        defaultLocale: tenantEmail.defaultLocale,
      });
      tenantEmailDirtyRef.current = false;
      setTenantEmail((prev) => ({ ...prev, ...data }));
      setTenantEmailMsg(t('tenantEmail.saved'));
    } catch (err) {
      setTenantEmailError(err?.response?.data?.message || 'Unable to save company email settings.');
    } finally {
      setTenantEmailSaving(false);
    }
  };

  const handleVerifyTenantDns = async () => {
    setTenantEmailError('');
    setTenantEmailMsg('');
    setTenantEmailVerifying(true);
    tenantEmailSaveSeqRef.current += 1;
    try {
      const { data } = await emailService.verifyTenantEmailDomain();
      tenantEmailDirtyRef.current = false;
      setTenantEmail((prev) => ({ ...prev, ...data }));
      if (data?.verificationStatus === 'verified') {
        setTenantEmailMsg('Domain ownership verified via DNS TXT.');
      } else {
        setTenantEmailError(data?.lastCheckError || 'DNS TXT verification failed.');
      }
    } catch (err) {
      setTenantEmailError(err?.response?.data?.message || 'Unable to verify DNS right now.');
    } finally {
      setTenantEmailVerifying(false);
    }
  };

  const handleSave = async () => {
    setSaveError('');
    try {
      await settingsService.saveSettings({
        theme,
        density,
        fontScale,
        reducedMotion,
        language,
        notifications,
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch {
      setSaveError('Failed to save');
      setTimeout(() => setSaveError(''), 3000);
    }
  };

  const handleRevokeSession = async (sessionId) => {
    try {
      await authService.revokeSession(sessionId);
      await loadSessions();
    } catch {
      setSessionsError('Failed to revoke session.');
    }
  };

  const handleRevokeAllOtherSessions = async () => {
    try {
      await authService.revokeAllOtherSessions();
      await loadSessions();
    } catch {
      setSessionsError('Failed to sign out other devices.');
    }
  };

  const handleStartMfaSetup = async () => {
    setMfaError('');
    setMfaMessage('');
    setMfaRecoveryCodes([]);
    try {
      const { data } = await authService.setupMfa();
      setMfaSetup(data);
    } catch (err) {
      setMfaError(err?.response?.data?.message || 'Unable to start authenticator setup.');
    }
  };

  const handleEnableMfa = async (e) => {
    e.preventDefault();
    setMfaError('');
    try {
      const { data } = await authService.enableMfa(mfaCode.trim());
      setMfaSetup(null);
      setMfaCode('');
      setMfaRecoveryCodes(data?.recoveryCodes || []);
      setMfaStatus({ enabled: true, recoveryCodesRemaining: data?.recoveryCodes?.length || 0 });
      setMfaReauthenticationRequired(Boolean(data?.reauthenticationRequired));
      setMfaMessage(data?.message || 'Two-factor authentication enabled.');
      await loadSessions();
    } catch (err) {
      setMfaError(err?.response?.data?.message || 'Invalid 6-digit authenticator code.');
    }
  };

  const handleDisableMfa = async (e) => {
    e.preventDefault();
    setMfaError('');
    try {
      await authService.disableMfa(mfaDisablePassword, mfaDisableCode.trim());
      setMfaDisablePassword('');
      setMfaDisableCode('');
      setMfaRecoveryCodes([]);
      setMfaMessage('Two-factor authentication disabled.');
      await loadSessions();
    } catch (err) {
      setMfaError(err?.response?.data?.message || 'Unable to disable 2FA.');
    }
  };

  return (
    <AppLayout title="Settings">
      <div className="max-w-4xl space-y-6">
        {user?.requiresMfaSetup && (
          <div role="alert" className="rounded-xl border border-orange/40 bg-orange/10 p-4 text-sm text-text-primary">
            Set up multi-factor authentication to unlock privileged features. Save the recovery codes, then sign in again with an authenticator code.
          </div>
        )}
        {/* Curated Theme Collections, Density & Typography */}
        <div className="bg-surface border border-border rounded-xl p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Palette size={18} className="text-orange" />
              <div>
                <h2 className="text-sm font-semibold text-text-primary">{t('settings.appearance')}</h2>
                <p className="text-xs text-text-muted">{t('settings.appearanceDesc')}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setTheme('system')}
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs border transition-colors ${
                theme === 'system'
                  ? 'border-orange bg-orange-light text-orange font-medium'
                  : 'border-border bg-bg text-text-secondary hover:text-text-primary'
              }`}
            >
              <Monitor size={14} /> Follow OS Theme
            </button>
          </div>

          <div>
            <p className="text-xs font-medium text-text-secondary mb-3">{t('settings.themeCollection')}</p>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {THEME_COLLECTIONS.map((collection) => {
                const selected = theme === collection.id;
                return (
                  <button
                    key={collection.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setTheme(collection.id)}
                    className={`p-3.5 rounded-xl border text-start transition-all ${
                      selected
                        ? 'border-orange bg-orange-light shadow-sm'
                        : 'border-border bg-bg hover:border-border-light hover:bg-surface-hover'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-2.5">
                      <div className="flex items-center gap-1.5">
                        {collection.swatches.map((hex, i) => (
                          <span
                            key={i}
                            className="w-4 h-4 rounded-full border border-white/20 shrink-0"
                            style={{ backgroundColor: hex }}
                          />
                        ))}
                      </div>
                      {selected && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-orange">
                          <Check size={12} /> Active
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-semibold text-text-primary">{collection.label}</p>
                    <p className="text-xs text-text-muted mt-0.5 leading-snug">{collection.description}</p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4 pt-3 border-t border-border">
            <div>
              <div className="flex items-center gap-2 mb-2">
                <SlidersHorizontal size={14} className="text-orange" />
                <p className="text-xs font-medium text-text-secondary">{t('settings.density')}</p>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {DENSITY_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDensity(opt.id)}
                    className={`px-2.5 py-2 rounded-lg text-xs border text-center transition-colors ${
                      density === opt.id
                        ? 'border-orange bg-orange-light text-orange font-medium'
                        : 'border-border bg-bg text-text-secondary hover:text-text-primary'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="flex items-center gap-2 mb-2">
                <Type size={14} className="text-orange" />
                <p className="text-xs font-medium text-text-secondary">{t('settings.fontScale')}</p>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {FONT_SCALE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setFontScale(opt.id)}
                    className={`px-2.5 py-2 rounded-lg text-xs border text-center transition-colors ${
                      fontScale === opt.id
                        ? 'border-orange bg-orange-light text-orange font-medium'
                        : 'border-border bg-bg text-text-secondary hover:text-text-primary'
                    }`}
                  >
                    {opt.id.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between pt-3 border-t border-border">
            <div className="flex items-center gap-2.5">
              <Sparkles size={15} className="text-orange" />
              <div>
                <p className="text-sm text-text-primary">{t('settings.reducedMotion')}</p>
                <p className="text-xs text-text-muted">{t('settings.reducedMotionDesc')}</p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={reducedMotion}
              aria-label={t('settings.reducedMotion')}
              onClick={() => setReducedMotion(!reducedMotion)}
              className={`relative inline-flex items-center w-11 h-6 rounded-full transition-colors ${
                reducedMotion ? 'bg-orange' : 'bg-border'
              }`}
            >
              <span
                className={`absolute start-1 h-4 w-4 rounded-full bg-white shadow transition-transform ${
                  reducedMotion ? 'translate-x-5 rtl:-translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>

        {/* Language & Direction */}
        <div className="bg-surface border border-border rounded-xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-3">
              <Globe size={18} className="text-orange" />
              <div>
                <h2 className="text-sm font-semibold text-text-primary">{t('settings.languageRegion')}</h2>
                <p className="text-xs text-text-muted">{t('settings.languageDesc')}</p>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-full text-xs font-medium bg-orange-light text-orange border border-orange/30 uppercase">
              {t('settings.directionHint')}: {dir}
            </span>
          </div>
          <label htmlFor="settings-language" className="block text-xs text-text-secondary mb-1.5">
            {t('settings.languageLabel')}
          </label>
          <select
            id="settings-language"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-text-primary focus:outline-none focus:border-orange transition-colors"
          >
            {SUPPORTED_LANGUAGES.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {lang.label} — {lang.dir.toUpperCase()}
              </option>
            ))}
          </select>
        </div>

        {/* Notifications */}
        <div className="bg-surface border border-border rounded-xl p-5">
          <div className="flex items-center gap-3 mb-4">
            <Bell size={18} className="text-orange" />
            <div>
              <h2 className="text-sm font-semibold text-text-primary">{t('settings.notifications')}</h2>
              <p className="text-xs text-text-muted">{t('settings.notificationsDesc')}</p>
            </div>
          </div>
          <div className="space-y-4">
            {[
              { key: 'email', label: 'Email Notifications', desc: 'Receive updates via email' },
              { key: 'push', label: 'Push Notifications', desc: 'Get browser push notifications' },
              { key: 'digest', label: 'Weekly Digest', desc: 'Summary of your weekly activity' },
            ].map((item) => (
              <div key={item.key} className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-text-primary">{item.label}</p>
                  <p className="text-xs text-text-muted">{item.desc}</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={Boolean(notifications[item.key])}
                  aria-label={item.label}
                  onClick={() => setNotifications((prev) => ({ ...prev, [item.key]: !prev[item.key] }))}
                  className={`relative inline-flex items-center w-11 h-6 rounded-full transition-colors ${
                    notifications[item.key] ? 'bg-orange' : 'bg-border'
                  }`}
                >
                  <span
                    className={`absolute start-1 h-4 w-4 rounded-full bg-white shadow transition-transform ${
                      notifications[item.key] ? 'translate-x-5 rtl:-translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Account */}
        <div className="bg-surface border border-border rounded-xl p-5">
          <div className="flex items-center gap-3 mb-4">
            <User size={18} className="text-orange" />
            <div>
              <h2 className="text-sm font-semibold text-text-primary">{t('settings.account')}</h2>
              <p className="text-xs text-text-muted">{t('settings.accountDesc')}</p>
            </div>
          </div>
          {user && (
            <div className="space-y-3">
              {[
                { label: 'Name', value: user.name },
                { label: 'Email', value: user.email },
                { label: 'Role', value: user.role },
              ].map((row) => (
                <div key={row.label} className="flex items-center justify-between py-2 border-b border-border last:border-0">
                  <span className="text-xs text-text-muted">{row.label}</span>
                  <span className="text-sm text-text-primary">{row.value}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Two-Factor Authentication */}
        <div className="bg-surface border border-border rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <ShieldCheck size={18} className="text-orange" />
              <div>
                <h2 className="text-sm font-semibold text-text-primary">{t('settings.mfa', 'Two-Factor Authentication (2FA)')}</h2>
                <p className="text-xs text-text-muted">{t('settings.mfaDesc', 'Protect your account with a TOTP authenticator app')}</p>
              </div>
            </div>
            <span className={`px-2.5 py-1 rounded-full text-xs font-medium border ${
              mfaStatus.enabled
                ? 'bg-success/10 text-success border-success/30'
                : 'bg-bg text-text-muted border-border'
            }`}>
              {mfaStatus.enabled ? `Enabled (${mfaStatus.recoveryCodesRemaining} recovery codes left)` : 'Disabled'}
            </span>
          </div>

          {mfaError && <p className="text-xs text-danger">{mfaError}</p>}
          {mfaMessage && <p className="text-xs text-success">{mfaMessage}</p>}

          {user?.requiresMfaSetup && mfaStatus.enabled && !mfaReauthenticationRequired && (
            <p className="text-xs text-orange">
              MFA is enabled, but this session has not completed an MFA sign-in. Sign in again to restore privileged access.
            </p>
          )}

          {mustReauthenticateForMfa && (
            <button
              type="button"
              onClick={logout}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-orange text-white text-xs font-medium hover:bg-orange-hover"
            >
              Sign in again with MFA
            </button>
          )}

          {mfaRecoveryCodes.length > 0 && (
            <div className="p-3.5 rounded-xl bg-bg border border-orange/40 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-orange">Save these single-use recovery codes now:</p>
                <button
                  type="button"
                  onClick={() => navigator.clipboard?.writeText(mfaRecoveryCodes.join('\n'))}
                  className="inline-flex items-center gap-1 text-xs text-text-secondary hover:text-text-primary"
                >
                  <Copy size={12} /> Copy
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {mfaRecoveryCodes.map((code) => (
                  <code key={code} className="px-2 py-1 rounded bg-surface border border-border text-xs font-mono text-center text-text-primary">
                    {code}
                  </code>
                ))}
              </div>
            </div>
          )}

          {!mfaStatus.enabled && !mfaSetup && (
            <button
              type="button"
              onClick={handleStartMfaSetup}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-orange/15 text-orange border border-orange/30 text-xs font-medium hover:bg-orange/25 transition-colors"
            >
              <KeyRound size={14} /> Enable TOTP Authenticator
            </button>
          )}

          {mfaSetup && (
            <form onSubmit={handleEnableMfa} className="p-4 rounded-xl bg-bg border border-border space-y-3">
              <p className="text-xs text-text-secondary">
                Add this key to Google Authenticator, Microsoft Authenticator, or 1Password:
              </p>
              <div className="p-2.5 rounded-lg bg-surface border border-border font-mono text-xs text-text-primary break-all">
                Secret: {mfaSetup.manualKey}
              </div>
              <p className="text-[11px] font-mono text-text-muted break-all">{mfaSetup.otpauthUri}</p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  required
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  placeholder="Enter 6-digit verification code"
                  className="bg-surface border border-border rounded-lg px-3 py-2 text-xs font-mono text-text-primary focus:outline-none focus:border-orange"
                />
                <button type="submit" className="px-4 py-2 rounded-lg bg-orange text-white text-xs font-medium hover:bg-orange-hover">
                  Verify &amp; Activate
                </button>
                <button type="button" onClick={() => setMfaSetup(null)} className="px-3 py-2 rounded-lg border border-border text-xs text-text-secondary">
                  Cancel
                </button>
              </div>
            </form>
          )}

          {mfaStatus.enabled && !mustReauthenticateForMfa && (
            <form onSubmit={handleDisableMfa} className="p-3.5 rounded-xl bg-bg border border-border/60 grid sm:grid-cols-3 gap-2 items-center">
              <input
                type="password"
                required
                value={mfaDisablePassword}
                onChange={(e) => setMfaDisablePassword(e.target.value)}
                placeholder="Current password"
                className="bg-surface border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
              />
              <input
                type="text"
                required
                value={mfaDisableCode}
                onChange={(e) => setMfaDisableCode(e.target.value)}
                placeholder="6-digit code or recovery code"
                className="bg-surface border border-border rounded-lg px-3 py-2 text-xs font-mono text-text-primary"
              />
              <button type="submit" className="px-3 py-2 rounded-lg bg-danger/15 text-danger border border-danger/30 text-xs font-medium hover:bg-danger/25">
                Disable 2FA
              </button>
            </form>
          )}
        </div>

        {/* Company Email Domain & Reply-To (Admin / CEO Only) */}
        {canManageCompanyEmail && (
          <div data-testid="tenant-email-settings" className="bg-surface border border-border rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <Mail size={18} className="text-orange shrink-0" />
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-text-primary">{t('tenantEmail.title')}</h2>
                  <p className="text-xs text-text-muted">{t('tenantEmail.desc')}</p>
                </div>
              </div>
              <span
                data-testid="tenant-email-status"
                className={`px-2.5 py-1 rounded-full text-xs font-medium border capitalize ${
                  tenantEmail.verificationStatus === 'verified'
                    ? 'bg-success/10 text-success border-success/30'
                    : tenantEmail.verificationStatus === 'failed'
                      ? 'bg-danger/10 text-danger border-danger/30'
                      : tenantEmail.verificationStatus === 'pending'
                        ? 'bg-warning/10 text-warning border-warning/30'
                        : 'bg-bg text-text-muted border-border'
                }`}
              >
                {tenantEmail.verificationStatus}
              </span>
            </div>

            {tenantEmailError && (
              <div role="alert" className="p-2.5 rounded-lg bg-danger/10 border border-danger/30 text-xs text-danger">
                {tenantEmailError}
              </div>
            )}
            {tenantEmailMsg && (
              <div role="status" className="p-2.5 rounded-lg bg-success/10 border border-success/30 text-xs text-success">
                {tenantEmailMsg}
              </div>
            )}

            <form onSubmit={handleSaveTenantEmail} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="tenant-email-domain" className="block text-xs text-text-secondary mb-1">
                    {t('tenantEmail.domainLabel')}
                  </label>
                  <input
                    id="tenant-email-domain"
                    type="text"
                    value={tenantEmail.emailDomain || ''}
                    onChange={(e) => {
                      tenantEmailDirtyRef.current = true;
                      setTenantEmail((prev) => ({ ...prev, emailDomain: e.target.value }));
                    }}
                    placeholder={t('tenantEmail.domainPlaceholder')}
                    className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-xs text-text-primary focus:outline-none focus:border-orange"
                  />
                </div>
                <div>
                  <label htmlFor="tenant-reply-to" className="block text-xs text-text-secondary mb-1">
                    {t('tenantEmail.replyToLabel')}
                  </label>
                  <input
                    id="tenant-reply-to"
                    type="email"
                    value={tenantEmail.replyToEmail || ''}
                    onChange={(e) => {
                      tenantEmailDirtyRef.current = true;
                      setTenantEmail((prev) => ({ ...prev, replyToEmail: e.target.value }));
                    }}
                    placeholder={t('tenantEmail.replyToPlaceholder')}
                    className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-xs text-text-primary focus:outline-none focus:border-orange"
                  />
                </div>
                <div>
                  <label htmlFor="tenant-email-locale" className="block text-xs text-text-secondary mb-1">
                    {t('tenantEmail.localeLabel')}
                  </label>
                  <select
                    id="tenant-email-locale"
                    value={tenantEmail.defaultLocale || 'en'}
                    onChange={(e) => {
                      tenantEmailDirtyRef.current = true;
                      setTenantEmail((prev) => ({ ...prev, defaultLocale: e.target.value }));
                    }}
                    className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-xs text-text-primary focus:outline-none focus:border-orange"
                  >
                    <option value="en">English (EN)</option>
                    <option value="ar">العربية (AR)</option>
                  </select>
                </div>
              </div>

              <div className="p-3 rounded-lg bg-bg border border-border text-xs">
                <p className="text-text-muted mb-1">{t('tenantEmail.senderPreview')}</p>
                <p className="font-mono text-text-primary break-all">
                  {`${user?.companyName || 'Workspace'} via ${tenantEmail.platformSenderName || 'TaskTune AI'} <${tenantEmail.platformSenderEmail || 'unconfigured'}>`}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  data-testid="tenant-email-save-btn"
                  disabled={tenantEmailSaving}
                  className="px-4 py-2 rounded-lg bg-orange hover:bg-orange-hover text-white text-xs font-medium transition-colors disabled:opacity-50"
                >
                  {tenantEmailSaving ? t('tenantEmail.saving') : t('tenantEmail.saveBtn')}
                </button>
              </div>
            </form>

            {tenantEmail.verificationRecordHost && tenantEmail.verificationRecordValue && (
              <div data-testid="tenant-email-dns-instructions" className="p-4 rounded-xl bg-bg border border-border space-y-2.5 text-xs">
                <p className="font-semibold text-text-primary">{t('tenantEmail.dnsHeading')}</p>
                <p className="text-text-muted">{t('tenantEmail.dnsHint')}</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono">
                  <div className="p-2 rounded bg-surface border border-border break-all">
                    <span className="block text-[10px] text-text-muted font-sans">Type</span>
                    TXT
                  </div>
                  <div className="p-2 rounded bg-surface border border-border break-all">
                    <span className="block text-[10px] text-text-muted font-sans">Host</span>
                    {tenantEmail.verificationRecordHost}
                  </div>
                  <div className="p-2 rounded bg-surface border border-border break-all flex items-start justify-between gap-2">
                    <span className="min-w-0 break-all">
                      <span className="block text-[10px] text-text-muted font-sans">Value</span>
                      {tenantEmail.verificationRecordValue}
                    </span>
                    <button
                      type="button"
                      onClick={() => navigator.clipboard?.writeText(tenantEmail.verificationRecordValue)}
                      aria-label="Copy TXT value"
                      className="text-text-secondary hover:text-text-primary shrink-0 mt-1"
                    >
                      <Copy size={12} />
                    </button>
                  </div>
                </div>
                {tenantEmail.lastCheckError && (
                  <p className="text-danger">{tenantEmail.lastCheckError}</p>
                )}
                <button
                  type="button"
                  data-testid="tenant-email-verify-dns-btn"
                  onClick={handleVerifyTenantDns}
                  disabled={tenantEmailVerifying}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-orange/15 text-orange border border-orange/30 font-medium hover:bg-orange/25 disabled:opacity-50"
                >
                  <RefreshCw size={12} className={tenantEmailVerifying ? 'animate-spin' : ''} />
                  <span>{tenantEmailVerifying ? t('tenantEmail.verifying') : t('tenantEmail.verifyBtn')}</span>
                </button>
              </div>
            )}

            <div data-testid="tenant-email-outbox" className="pt-3 border-t border-border space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-text-primary">{t('tenantEmail.outboxTitle')}</h3>
                  <p className="text-[11px] text-text-muted">{t('tenantEmail.outboxHint')}</p>
                </div>
                <button
                  type="button"
                  onClick={loadTenantEmail}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-border text-xs text-text-secondary hover:text-text-primary"
                >
                  <RefreshCw size={12} /> {t('common.refresh')}
                </button>
              </div>
              {tenantEmailOutbox.length === 0 ? (
                <p className="text-xs text-text-muted">{t('tenantEmail.outboxEmpty')}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-border text-text-muted">
                        <th className="py-2 pe-3 text-start font-medium">Template</th>
                        <th className="py-2 pe-3 text-start font-medium">Recipient</th>
                        <th className="py-2 pe-3 text-start font-medium">Status</th>
                        <th className="py-2 pe-3 text-start font-medium">Attempts</th>
                        <th className="py-2 text-start font-medium">Created</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tenantEmailOutbox.map((item) => (
                        <tr key={item.id} className="border-b border-border/50 last:border-0">
                          <td className="py-2 pe-3 font-mono text-text-primary">{item.templateKey}</td>
                          <td className="py-2 pe-3 text-text-secondary break-all">{item.recipientEmail}</td>
                          <td className="py-2 pe-3 text-text-primary">{item.status}</td>
                          <td className="py-2 pe-3 text-text-secondary">{item.attempts}</td>
                          <td className="py-2 text-text-muted whitespace-nowrap">
                            {item.createdAt ? new Date(item.createdAt).toLocaleString() : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Active Sessions */}
        <div className="bg-surface border border-border rounded-xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-3">
              <Laptop size={18} className="text-orange" />
              <div>
                <h2 className="text-sm font-semibold text-text-primary">{t('settings.sessions')}</h2>
                <p className="text-xs text-text-muted">{t('settings.sessionsDesc')}</p>
              </div>
            </div>
            {sessions.filter((s) => s.isActive && !s.isCurrent).length > 0 && (
              <button
                type="button"
                onClick={handleRevokeAllOtherSessions}
                className="px-3 py-1.5 rounded-lg bg-danger/10 text-danger border border-danger/30 text-xs font-medium hover:bg-danger/20"
              >
                {t('settings.revokeOthers', 'Sign Out Other Devices')}
              </button>
            )}
          </div>
          {sessionsError && <p className="text-xs text-danger mb-2">{sessionsError}</p>}
          <div className="space-y-2">
            {sessions.filter((s) => s.isActive).map((session) => (
              <div key={session.sessionId} className="flex items-center justify-between gap-3 p-3 rounded-lg bg-bg border border-border/50 text-xs">
                <div className="min-w-0">
                  <p className="text-text-primary font-medium truncate">
                    {session.userAgent || 'Browser Session'} {session.isCurrent ? '(Current)' : ''}
                  </p>
                  <p className="text-text-muted">
                    IP {session.ipAddress || 'unknown'} · Created {new Date(session.createdAt).toLocaleString()}
                  </p>
                </div>
                {!session.isCurrent && (
                  <button
                    type="button"
                    onClick={() => handleRevokeSession(session.sessionId)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-danger/10 text-danger hover:bg-danger/20 shrink-0"
                  >
                    <Trash2 size={12} /> Revoke
                  </button>
                )}
              </div>
            ))}
            {sessions.filter((s) => s.isActive).length === 0 && (
              <p className="text-xs text-text-muted">No active sessions returned.</p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3">
          {saveError && <p className="text-sm text-danger">{saveError}</p>}
          <button
            type="button"
            onClick={handleSave}
            className={`ms-auto px-6 py-2.5 rounded-lg text-sm font-medium transition-colors ${
              saved
                ? 'bg-success/20 text-success border border-success/30'
                : 'bg-orange hover:bg-orange-hover text-white'
            }`}
          >
            {saved ? t('settings.saved') : t('settings.saveButton')}
          </button>
        </div>
      </div>
    </AppLayout>
  );
}
