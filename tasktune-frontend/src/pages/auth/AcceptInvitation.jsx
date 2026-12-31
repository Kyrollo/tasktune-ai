import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Zap, UserPlus, Loader2, AlertTriangle, Globe } from 'lucide-react';
import { authService } from '../../services/authService';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { Button, Input } from '../../components/ui';
import TurnstileWidget from '../../components/TurnstileWidget';

export default function AcceptInvitation() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { establishSession } = useAuth();
  const { language, setLanguage, t } = useTheme();
  const isAr = language === 'ar';

  const [token, setToken] = useState(searchParams.get('token') || '');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!token.trim()) {
      setError(isAr ? 'رمز الدعوة مطلوب.' : 'Invitation token is required.');
      return;
    }
    if (password.length < 12) {
      setError(isAr ? 'يجب أن تتكون كلمة المرور من 12 حرفًا على الأقل.' : 'Password must be at least 12 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setError(isAr ? 'كلمتا المرور غير متطابقتين.' : 'Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const { data } = await authService.acceptInvitation({
        token: token.trim(),
        firstName: firstName.trim() || undefined,
        lastName: lastName.trim() || undefined,
        password,
        ...(turnstileToken ? { turnstileToken } : {}),
      });
      await establishSession({
        accessToken: data?.accessToken,
        user: data?.user || {
          userId: data?.userId,
          companyId: data?.companyId,
          role: data?.role || 'Employee',
          email: data?.email || '',
          fullName: `${firstName} ${lastName}`.trim() || data?.email || 'Member',
        },
      }, true);
      navigate('/dashboard', { replace: true });
    } catch (err) {
      const status = err.response?.status;
      if (status === 410 || status === 404) {
        setError(err.response?.data?.message || (isAr ? 'انتهت صلاحية الدعوة أو غير صالحة.' : 'Invitation is invalid or has expired.'));
      } else if (status === 409) {
        setError(err.response?.data?.message || (isAr ? 'تم استخدام هذه الدعوة بالفعل.' : 'This invitation has already been accepted.'));
      } else {
        setError(err.response?.data?.message || (isAr ? 'تعذر قبول الدعوة.' : 'Failed to accept invitation.'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main id="main-content" className="min-h-screen bg-bg text-text-primary flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md bg-surface border border-border rounded-xl p-6 sm:p-8 shadow-sm">
        <div className="flex items-start justify-between gap-3 mb-6">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 bg-orange rounded-xl flex items-center justify-center shrink-0">
              <Zap size={20} className="text-white" />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl font-bold text-text-primary">{t('Accept Workspace Invitation', 'Accept Workspace Invitation')}</h1>
              <p className="text-xs text-text-muted">{isAr ? 'انضم إلى مساحة عمل فريقك' : 'Join your team workspace securely'}</p>
            </div>
          </div>
          <button
            type="button"
            data-testid="accept-invite-lang-toggle"
            onClick={() => setLanguage(isAr ? 'en' : 'ar')}
            aria-label={isAr ? 'Switch language to English' : 'التبديل إلى اللغة العربية'}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-border text-xs font-medium text-text-secondary hover:text-text-primary hover:bg-surface-hover transition-colors shrink-0"
          >
            <Globe size={13} />
            <span>{isAr ? 'EN' : 'العربية'}</span>
          </button>
        </div>

        {error && (
          <div role="alert" className="mb-4 flex items-start gap-2 rounded-lg border border-danger/40 bg-danger/10 p-3 text-sm text-danger">
            <AlertTriangle size={16} className="shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <Input
            label={isAr ? 'رمز الدعوة' : 'Invitation Token'}
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="inv_..."
            required
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label={isAr ? 'الاسم الأول' : 'First Name'}
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              required
            />
            <Input
              label={isAr ? 'اسم العائلة' : 'Last Name'}
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              required
            />
          </div>
          <Input
            label={isAr ? 'كلمة المرور (12 حرفًا فأكثر)' : 'Password (12+ characters)'}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            required
          />
          <Input
            label={isAr ? 'تأكيد كلمة المرور' : 'Confirm Password'}
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            autoComplete="new-password"
            required
          />
          <TurnstileWidget action="invitation_accept" isAr={isAr} onVerify={(tok) => setTurnstileToken(tok)} />
          <Button type="submit" disabled={submitting} className="w-full inline-flex items-center justify-center gap-2">
            {submitting ? <Loader2 size={16} className="animate-spin" /> : <UserPlus size={16} />}
            <span>{isAr ? 'قبول الدعوة والانضمام' : 'Accept & Join Workspace'}</span>
          </Button>
        </form>

        <p className="mt-5 text-center text-xs text-text-secondary">
          {isAr ? 'لديك حساب بالفعل؟ ' : 'Already have an account? '}
          <Link to="/login" className="text-orange hover:underline">{isAr ? 'تسجيل الدخول' : 'Sign In'}</Link>
        </p>
      </div>
    </main>
  );
}
