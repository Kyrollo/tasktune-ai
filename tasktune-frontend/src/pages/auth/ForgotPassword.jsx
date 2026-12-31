import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Zap, ArrowLeft, CheckCircle, Globe } from 'lucide-react';
import { authService } from '../../services/authService';
import { emailService } from '../../services/emailService';
import { useTheme } from '../../contexts/ThemeContext';
import TurnstileWidget from '../../components/TurnstileWidget';

export default function ForgotPassword() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { language, setLanguage, t } = useTheme();
  const isAr = language === 'ar';
  const resetToken = searchParams.get('token') || '';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [liveEmailEnabled, setLiveEmailEnabled] = useState(false);
  const [sent, setSent] = useState(false);
  const [resetComplete, setResetComplete] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    emailService
      .getRuntimeCapabilities()
      .then(({ data }) => {
        if (active) setLiveEmailEnabled(Boolean(data?.liveEmailEnabled));
      })
      .catch(() => {
        if (active) setLiveEmailEnabled(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleRequest = async (event) => {
    event.preventDefault();
    setError('');
    setLoading(true);
    try {
      await authService.forgotPassword(email.trim().toLowerCase(), turnstileToken || null, language);
      setSent(true);
    } catch {
      // Keep the response generic so the page does not disclose whether an account exists.
      setSent(true);
    } finally {
      setLoading(false);
    }
  };

  const handleReset = async (event) => {
    event.preventDefault();
    setError('');
    if (password.length < 12) {
      setError(t('forgot.errLength'));
      return;
    }
    if (password !== confirmPassword) {
      setError(t('forgot.errMismatch'));
      return;
    }

    setLoading(true);
    try {
      await authService.resetPassword(resetToken, password, confirmPassword, turnstileToken || null);
      setResetComplete(true);
    } catch (err) {
      setError(err?.response?.data?.message || t('forgot.errInvalid'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <main id="main-content" className="min-h-screen bg-bg flex items-center justify-center px-4 py-8">
      <div className="w-full max-w-md">
        <div className="flex justify-end mb-4">
          <button
            type="button"
            data-testid="forgot-lang-toggle"
            onClick={() => setLanguage(isAr ? 'en' : 'ar')}
            aria-label={isAr ? 'Switch language to English' : 'التبديل إلى اللغة العربية'}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border text-xs font-medium text-text-secondary hover:text-text-primary hover:bg-surface-hover transition-colors"
          >
            <Globe size={13} />
            <span>{t('auth.switchLang')}</span>
          </button>
        </div>

        <div className="text-center mb-8">
          <div className="w-14 h-14 bg-orange rounded-2xl flex items-center justify-center mx-auto mb-4">
            <Zap size={28} className="text-white" />
          </div>
          <h1 className="text-2xl font-bold text-text-primary">
            {resetToken ? t('forgot.titleReset') : t('forgot.titleRequest')}
          </h1>
          <p className="text-sm text-text-secondary mt-1">
            {resetToken ? t('forgot.subtitleReset') : t('forgot.subtitleRequest')}
          </p>
        </div>

        <div className="bg-surface border border-border rounded-xl p-6">
          {resetComplete ? (
            <div className="text-center py-6">
              <CheckCircle size={48} className="text-success mx-auto mb-4" />
              <h3 className="text-lg font-medium text-text-primary mb-2">{t('forgot.updatedTitle')}</h3>
              <p className="text-sm text-text-secondary mb-6">{t('forgot.updatedBody')}</p>
              <button
                type="button"
                onClick={() => navigate('/login', { replace: true })}
                className="px-6 py-2.5 bg-orange hover:bg-orange-hover text-white font-medium rounded-lg transition-colors"
              >
                {t('auth.backToLogin')}
              </button>
            </div>
          ) : sent ? (
            <div className="text-center py-6">
              <CheckCircle size={48} className="text-success mx-auto mb-4" />
              <h3 className="text-lg font-medium text-text-primary mb-2">{t('forgot.sentTitle')}</h3>
              <p className="text-sm text-text-secondary mb-6">{t('forgot.sentBody')}</p>
              <button
                type="button"
                onClick={() => navigate('/login')}
                className="px-6 py-2.5 bg-orange hover:bg-orange-hover text-white font-medium rounded-lg transition-colors"
              >
                {t('auth.backToLogin')}
              </button>
            </div>
          ) : resetToken ? (
            <form onSubmit={handleReset} className="space-y-4">
              {error && (
                <div role="alert" className="p-3 bg-danger/10 border border-danger/30 rounded-lg text-sm text-danger">
                  {error}
                </div>
              )}
              <div>
                <label htmlFor="reset-password" className="block text-sm text-text-secondary mb-1.5">
                  {t('forgot.newPassword')}
                </label>
                <input
                  id="reset-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={12}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-text-primary focus:outline-none focus:border-orange transition-colors"
                />
              </div>
              <div>
                <label htmlFor="reset-confirm-password" className="block text-sm text-text-secondary mb-1.5">
                  {t('forgot.confirmPassword')}
                </label>
                <input
                  id="reset-confirm-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={12}
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-text-primary focus:outline-none focus:border-orange transition-colors"
                />
              </div>
              <TurnstileWidget action="password_reset" isAr={isAr} onVerify={(tok) => setTurnstileToken(tok)} />
              <button
                type="submit"
                disabled={loading}
                className="w-full bg-orange hover:bg-orange-hover text-white font-medium py-2.5 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {loading ? t('forgot.updating') : t('forgot.updateBtn')}
              </button>
            </form>
          ) : (
            <form onSubmit={handleRequest} className="space-y-4">
              {error && (
                <div role="alert" className="p-3 bg-danger/10 border border-danger/30 rounded-lg text-sm text-danger">
                  {error}
                </div>
              )}
              {!liveEmailEnabled && (
                <div data-testid="disabled-email-notice" className="p-2.5 rounded-lg bg-info/10 border border-info/30 text-xs text-info">
                  {t('forgot.disabledNotice')}
                </div>
              )}
              <div>
                <label htmlFor="forgot-email" className="block text-sm text-text-secondary mb-1.5">
                  {t('forgot.emailLabel')}
                </label>
                <input
                  id="forgot-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-orange transition-colors"
                  placeholder={t('forgot.emailPlaceholder')}
                />
              </div>
              <TurnstileWidget action="password_reset" isAr={isAr} onVerify={(tok) => setTurnstileToken(tok)} />
              <button
                type="submit"
                disabled={loading}
                className="w-full bg-orange hover:bg-orange-hover text-white font-medium py-2.5 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {loading ? t('forgot.sending') : t('forgot.sendBtn')}
              </button>
            </form>
          )}
        </div>

        <button
          type="button"
          onClick={() => navigate('/login')}
          className="flex items-center gap-2 text-sm text-text-secondary hover:text-text-primary mx-auto mt-6 transition-colors"
        >
          <ArrowLeft size={16} className="rtl:rotate-180" />
          <span>{t('auth.backToLogin')}</span>
        </button>
      </div>
    </main>
  );
}
