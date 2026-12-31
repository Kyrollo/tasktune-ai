import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { ShieldCheck, Eye, EyeOff, Loader2, Globe } from 'lucide-react';

export default function PlatformLogin() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [showPw, setShowPw] = useState(false);
  const { platformLogin, loading, error, setError } = useAuth();
  const { language, setLanguage, dir, t } = useTheme();
  const navigate = useNavigate();

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError(t('auth.emailPasswordRequired', 'Please enter both email and password.'));
      return;
    }
    try {
      const mfaPayload = totpCode.trim()
        ? (totpCode.includes('-')
            ? { recoveryCode: totpCode.trim() }
            : { totpCode: totpCode.trim() })
        : null;
      await platformLogin(email.trim().toLowerCase(), password, mfaPayload);
      navigate('/platform', { replace: true });
    } catch {
      // Error surfaced via AuthContext error state.
    }
  };

  const toggleLanguage = () => setLanguage(language === 'ar' ? 'en' : 'ar');

  return (
    <main id="main-content" dir={dir} className="min-h-screen bg-bg flex items-center justify-center px-4 py-8">
      <div className="w-full max-w-md">
        <div className="flex justify-end mb-4">
          <button
            type="button"
            onClick={toggleLanguage}
            data-testid="platform-login-lang-toggle"
            className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-surface border border-border text-text-secondary hover:text-text-primary hover:border-orange transition-colors"
          >
            <Globe size={14} /> {t('auth.switchLang', 'العربية')}
          </button>
        </div>

        <div className="text-center mb-8">
          <div className="w-14 h-14 bg-orange/15 border border-orange/40 rounded-2xl flex items-center justify-center mx-auto mb-4">
            <ShieldCheck size={28} className="text-orange" />
          </div>
          <h1 className="text-2xl font-bold text-text-primary">{t('auth.platformTitle', 'Platform Operator Sign In')}</h1>
          <p className="text-sm text-text-secondary mt-1">
            {t('auth.platformSubtitle', 'Isolated control-plane login with mandatory MFA')}
          </p>
        </div>

        <div className="bg-surface border border-border rounded-xl p-6">
          {error && (
            <div role="alert" className="mb-4 p-3 bg-danger/10 border border-danger/30 rounded-lg text-danger text-sm">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            <div>
              <label htmlFor="platform-email" className="block text-sm text-text-secondary mb-1.5">
                {t('auth.email', 'Email')}
              </label>
              <input
                id="platform-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-orange transition-colors"
                placeholder="operator@tasktune.ai"
              />
            </div>

            <div>
              <label htmlFor="platform-password" className="block text-sm text-text-secondary mb-1.5">
                {t('auth.password', 'Password')}
              </label>
              <div className="relative">
                <input
                  id="platform-password"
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

            <div className="p-3.5 rounded-xl bg-bg border border-orange/40 space-y-2">
              <label htmlFor="platform-totp" className="flex items-center gap-1.5 text-xs font-semibold text-orange">
                <ShieldCheck size={15} /> {t('auth.mfaLabel', 'Two-Factor Authenticator / Recovery Code')}
              </label>
              <p className="text-xs text-text-muted">
                {t('auth.platformMfaHint', 'Enter your 6-digit authenticator code or recovery code to sign in.')}
              </p>
              <input
                id="platform-totp"
                type="text"
                inputMode="text"
                autoComplete="one-time-code"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                placeholder={t('auth.mfaPlaceholder', '6-digit code or XXXX-XXXX')}
                className="w-full bg-surface border border-border rounded-lg px-3.5 py-2 text-sm text-text-primary font-mono focus:outline-none focus:border-orange"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-orange hover:bg-orange-hover text-white font-medium py-2.5 rounded-lg transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
            >
              {loading
                ? <><Loader2 size={16} className="animate-spin" /> {t('auth.signingIn', 'Signing in...')}</>
                : t('auth.platformSignIn', 'Sign In to Platform Console')}
            </button>
          </form>
        </div>

        <p className="text-center text-sm text-text-secondary mt-6">
          <button type="button" onClick={() => navigate('/login')} className="text-orange hover:text-orange-hover font-medium">
            {t('auth.platformBackToUserLogin', 'Back to workspace sign in')}
          </button>
        </p>
      </div>
    </main>
  );
}
