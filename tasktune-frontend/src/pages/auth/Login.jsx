import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import TurnstileWidget from '../../components/TurnstileWidget';
import { Zap, Eye, EyeOff, Loader2, ShieldCheck, Globe } from 'lucide-react';

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [showCompanyId, setShowCompanyId] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const [mfaRequired, setMfaRequired] = useState(false);
  const [challengeRequired, setChallengeRequired] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const { login, loading, error, setError } = useAuth();
  const { language, setLanguage, dir, t } = useTheme();
  const navigate = useNavigate();

  const ROLE_ROUTES = {
    Employee: '/dashboard',
    Supervisor: '/supervisor',
    Manager: '/executive',
    CEO: '/executive',
    HR: '/hr',
    Admin: '/admin/users',
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError(t('auth.emailPasswordRequired', 'Please enter both email and password.'));
      return;
    }
    try {
      const mfaPayload = mfaRequired && totpCode.trim()
        ? (totpCode.includes('-')
            ? { recoveryCode: totpCode.trim() }
            : { totpCode: totpCode.trim() })
        : null;
      const parsedCompanyId = companyId.trim() ? Number(companyId.trim()) : null;
      const userData = await login(
        email.trim().toLowerCase(),
        password,
        rememberMe,
        mfaPayload,
        turnstileToken || null,
        parsedCompanyId && Number.isInteger(parsedCompanyId) && parsedCompanyId > 0 ? parsedCompanyId : null,
      );
      navigate(
        userData.isPlatformAdmin
          ? '/platform'
          : userData.isWorkspaceSuspended
            ? '/workspace-suspended'
            : (ROLE_ROUTES[userData.role] || '/dashboard'),
      );
    } catch (err) {
      if (err?.mfaRequired) {
        setMfaRequired(true);
      }
      if (err?.challengeRequired) {
        setChallengeRequired(true);
        setTurnstileToken('');
      }
    }
  };

  const toggleLanguage = () => setLanguage(language === 'ar' ? 'en' : 'ar');

  return (
    <div dir={dir} className="min-h-screen bg-bg flex items-center justify-center px-4 py-8">
      <div className="w-full max-w-md">
        <div className="flex justify-end mb-4">
          <button
            type="button"
            onClick={toggleLanguage}
            data-testid="login-lang-toggle"
            className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-surface border border-border text-text-secondary hover:text-text-primary hover:border-orange transition-colors"
          >
            <Globe size={14} /> {t('auth.switchLang', 'العربية')}
          </button>
        </div>

        <div className="text-center mb-8">
          <div className="w-14 h-14 bg-orange rounded-2xl flex items-center justify-center mx-auto mb-4">
            <Zap size={28} className="text-white" />
          </div>
          <h1 className="text-2xl font-bold text-text-primary">{t('auth.welcomeBack', 'Welcome Back')}</h1>
          <p className="text-sm text-text-secondary mt-1">{t('auth.signInSubtitle', 'Sign in to TaskTune AI')}</p>
        </div>

        <div className="bg-surface border border-border rounded-xl p-6">
          {error && (
            <div role="alert" className="mb-4 p-3 bg-danger/10 border border-danger/30 rounded-lg text-danger text-sm">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            <div>
              <label htmlFor="login-email" className="block text-sm text-text-secondary mb-1.5">
                {t('auth.email', 'Email')}
              </label>
              <input
                id="login-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-orange transition-colors"
                placeholder="you@company.com"
              />
            </div>

            <div>
              <label htmlFor="login-password" className="block text-sm text-text-secondary mb-1.5">
                {t('auth.password', 'Password')}
              </label>
              <div className="relative">
                <input
                  id="login-password"
                  type={showPw ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-orange transition-colors pe-10"
                  placeholder="••••••••"
                />
                <button
                  type="button"
                  aria-label={showPw ? t('auth.hidePassword', 'Hide password') : t('auth.showPassword', 'Show password')}
                  onClick={() => setShowPw(!showPw)}
                  className="absolute end-3 top-1/2 -translate-y-1/2 text-text-muted hover:text-text-primary"
                >
                  {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <div>
              <button
                type="button"
                onClick={() => setShowCompanyId((v) => !v)}
                className="text-xs text-text-muted hover:text-text-primary transition-colors"
              >
                {t('auth.companyIdOptional', 'Workspace ID (optional, for multi-company accounts)')}
              </button>
              {showCompanyId && (
                <input
                  id="login-company-id"
                  type="number"
                  min="1"
                  value={companyId}
                  onChange={(e) => setCompanyId(e.target.value)}
                  placeholder={t('auth.companyIdPlaceholder', 'e.g. 2')}
                  className="mt-1.5 w-full bg-bg border border-border rounded-lg px-4 py-2 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-orange transition-colors"
                />
              )}
            </div>

            {mfaRequired && (
              <div className="p-3.5 rounded-xl bg-bg border border-orange/40 space-y-2">
                <label htmlFor="login-totp" className="flex items-center gap-1.5 text-xs font-semibold text-orange">
                  <ShieldCheck size={15} /> {t('auth.mfaLabel', 'Two-Factor Authenticator / Recovery Code')}
                </label>
                <input
                  id="login-totp"
                  type="text"
                  autoFocus
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder={t('auth.mfaPlaceholder', '6-digit code or XXXX-XXXX')}
                  className="w-full bg-surface border border-border rounded-lg px-3.5 py-2 text-sm text-text-primary font-mono focus:outline-none focus:border-orange"
                />
              </div>
            )}

            {challengeRequired && (
              <TurnstileWidget
                action="login_risk"
                onVerify={(tok) => setTurnstileToken(tok)}
              />
            )}

            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="w-4 h-4 rounded border-border accent-orange"
                />
                <span className="text-sm text-text-secondary">{t('auth.rememberMe', 'Remember me')}</span>
              </label>
              <button
                type="button"
                onClick={() => navigate('/forgot-password')}
                className="text-sm text-orange hover:text-orange-hover"
              >
                {t('auth.forgotPassword', 'Forgot password?')}
              </button>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-orange hover:bg-orange-hover text-white font-medium py-2.5 rounded-lg transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
            >
              {loading
                ? <><Loader2 size={16} className="animate-spin" /> {t('auth.signingIn', 'Signing in...')}</>
                : mfaRequired
                  ? t('auth.verifyAndSignIn', 'Verify & Sign In')
                  : t('auth.signIn', 'Sign In')}
            </button>
          </form>
        </div>

        <p className="text-center text-sm text-text-secondary mt-6">
          {t('auth.noAccount', "Don't have an account?")}{' '}
          <button type="button" onClick={() => navigate('/signup')} className="text-orange hover:text-orange-hover font-medium">
            {t('auth.joinViaInvite', 'Join via Invite')}
          </button>
          {' · '}
          <button type="button" onClick={() => navigate('/onboarding')} className="text-orange hover:text-orange-hover font-medium">
            {t('auth.launchWorkspace', 'Launch Workspace')}
          </button>
        </p>
        <p className="text-center text-xs text-text-muted mt-3 flex items-center justify-center gap-3 flex-wrap">
          <button type="button" onClick={() => navigate('/verify-email')} className="hover:text-text-primary transition-colors">
            {t('auth.verifyEmailLink', 'Verify Email')}
          </button>
          <span>·</span>
          <button type="button" onClick={() => navigate('/platform/login')} className="hover:text-text-primary transition-colors">
            {t('auth.operatorLoginLink', 'Operator Console Login')}
          </button>
        </p>
        <p className="text-center text-xs text-text-muted mt-2 flex items-center justify-center gap-3 flex-wrap">
          <button type="button" onClick={() => navigate('/terms')} className="hover:text-text-primary transition-colors">
            {t('Terms of Service', 'Terms of Service')}
          </button>
          <span>·</span>
          <button type="button" onClick={() => navigate('/privacy')} className="hover:text-text-primary transition-colors">
            {t('Privacy Policy', 'Privacy Policy')}
          </button>
          <span>·</span>
          <button type="button" onClick={() => navigate('/refund')} className="hover:text-text-primary transition-colors">
            {t('Refund Policy', 'Refund Policy')}
          </button>
        </p>
        <p className="text-center text-xs text-text-muted mt-3">
          &copy; 2026 TaskTune AI
        </p>
      </div>
    </div>
  );
}
