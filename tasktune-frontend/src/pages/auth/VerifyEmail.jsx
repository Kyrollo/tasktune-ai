import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { authService } from '../../services/authService';
import { useTheme } from '../../contexts/ThemeContext';
import { CheckCircle, MailCheck, Loader2, Globe } from 'lucide-react';

export default function VerifyEmail() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const tokenFromUrl = searchParams.get('token') || '';
  const { language, setLanguage, dir, t } = useTheme();

  const [token, setToken] = useState(tokenFromUrl);
  const [email, setEmail] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const [verified, setVerified] = useState(false);
  const [resendDone, setResendDone] = useState(false);
  const [error, setError] = useState('');

  const submitToken = useCallback(async (rawToken) => {
    const clean = String(rawToken || '').trim();
    if (!clean) {
      setError(t('auth.verifyErrorDefault', 'This verification link is invalid, expired, or has already been used.'));
      return;
    }
    setError('');
    setVerifying(true);
    try {
      await authService.verifyEmail(clean);
      setVerified(true);
    } catch (err) {
      setError(err?.response?.data?.message || t('auth.verifyErrorDefault', 'This verification link is invalid, expired, or has already been used.'));
    } finally {
      setVerifying(false);
    }
  }, [t]);

  const didAutoVerifyRef = useRef(false);

  useEffect(() => {
    if (tokenFromUrl && !didAutoVerifyRef.current) {
      didAutoVerifyRef.current = true;
      submitToken(tokenFromUrl);
    }
  }, [tokenFromUrl, submitToken]);

  const handleVerifySubmit = (e) => {
    e.preventDefault();
    submitToken(token);
  };

  const handleResend = async (e) => {
    e.preventDefault();
    setError('');
    setResendDone(false);
    if (!email.trim() || !email.includes('@')) {
      setError(t('auth.emailPasswordRequired', 'Please enter a valid email address.'));
      return;
    }
    setResending(true);
    try {
      await authService.resendVerification(email.trim().toLowerCase());
      setResendDone(true);
    } catch {
      // Keep enumeration-resistant UX even on non-2xx responses unless rate-limited.
      setResendDone(true);
    } finally {
      setResending(false);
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
            data-testid="verify-lang-toggle"
            className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-surface border border-border text-text-secondary hover:text-text-primary hover:border-orange transition-colors"
          >
            <Globe size={14} /> {t('auth.switchLang', 'العربية')}
          </button>
        </div>

        <div className="text-center mb-8">
          <div className="w-14 h-14 bg-orange/15 border border-orange/40 rounded-2xl flex items-center justify-center mx-auto mb-4">
            <MailCheck size={28} className="text-orange" />
          </div>
          <h1 className="text-2xl font-bold text-text-primary">{t('auth.verifyTitle', 'Verify Your Email')}</h1>
          <p className="text-sm text-text-secondary mt-1">
            {t('auth.verifySubtitle', 'Confirm ownership of your email address to protect your account')}
          </p>
        </div>

        <div className="bg-surface border border-border rounded-xl p-6 space-y-6">
          {verified ? (
            <div className="text-center py-4 space-y-4">
              <CheckCircle size={48} className="text-success mx-auto" />
              <h2 className="text-lg font-semibold text-text-primary">{t('auth.verifySuccessTitle', 'Email Verified')}</h2>
              <p className="text-sm text-text-secondary">{t('auth.verifySuccessBody', 'Your email address has been verified successfully.')}</p>
              <button
                type="button"
                onClick={() => navigate('/login', { replace: true })}
                className="px-6 py-2.5 bg-orange hover:bg-orange-hover text-white font-medium rounded-lg transition-colors"
              >
                {t('auth.backToLogin', 'Back to Login')}
              </button>
            </div>
          ) : (
            <>
              {error && (
                <div role="alert" className="p-3 bg-danger/10 border border-danger/30 rounded-lg text-danger text-sm">
                  {error}
                </div>
              )}

              <form onSubmit={handleVerifySubmit} className="space-y-4">
                <div>
                  <label htmlFor="verify-token" className="block text-sm text-text-secondary mb-1.5">
                    {t('auth.verifyTokenLabel', 'Verification Token')}
                  </label>
                  <input
                    id="verify-token"
                    type="text"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    placeholder={t('auth.verifyTokenPlaceholder', 'Paste your verification token')}
                    className="w-full bg-bg border border-border rounded-lg px-4 py-2.5 text-sm text-text-primary font-mono placeholder:text-text-muted focus:outline-none focus:border-orange transition-colors"
                  />
                </div>
                <button
                  type="submit"
                  disabled={verifying}
                  className="w-full bg-orange hover:bg-orange-hover text-white font-medium py-2.5 rounded-lg transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  {verifying
                    ? <><Loader2 size={16} className="animate-spin" /> {t('auth.verifying', 'Verifying...')}</>
                    : t('auth.verifySubmit', 'Verify Email')}
                </button>
              </form>

              <div className="pt-5 border-t border-border space-y-3">
                <h2 className="text-sm font-medium text-text-primary">{t('auth.resendTitle', 'Need a new verification link?')}</h2>
                {resendDone && (
                  <div role="status" className="p-3 bg-success/10 border border-success/30 rounded-lg text-success text-xs">
                    {t('auth.resendSent', 'If an unverified account matches that email, a verification link has been queued.')}
                  </div>
                )}
                <form onSubmit={handleResend} className="space-y-3">
                  <div>
                    <label htmlFor="resend-email" className="block text-xs text-text-secondary mb-1">
                      {t('auth.email', 'Email')}
                    </label>
                    <input
                      id="resend-email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@company.com"
                      className="w-full bg-bg border border-border rounded-lg px-3.5 py-2 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-orange transition-colors"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={resending}
                    className="w-full bg-bg hover:bg-surface-hover border border-border text-text-primary text-sm font-medium py-2 rounded-lg transition-colors disabled:opacity-50"
                  >
                    {t('auth.resendSubmit', 'Send Verification Link')}
                  </button>
                </form>
              </div>
            </>
          )}
        </div>

        <p className="text-center text-sm text-text-secondary mt-6">
          <button type="button" onClick={() => navigate('/login')} className="text-orange hover:text-orange-hover font-medium">
            {t('auth.backToLogin', 'Back to Login')}
          </button>
        </p>
      </div>
    </main>
  );
}
