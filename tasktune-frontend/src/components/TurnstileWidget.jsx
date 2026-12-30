import { useEffect, useId, useRef, useState } from 'react';
import { ShieldCheck, AlertTriangle, RefreshCw } from 'lucide-react';

/**
 * Revision 4 Phase R3/R6 — Cloudflare Turnstile Managed Widget + Accessible Local Test Adapter
 * Never performs live Turnstile script loads when mode === 'local_test' or siteKey is absent/dummy.
 * Server-side Siteverify remains mandatory; this widget only collects the challenge token.
 */
export default function TurnstileWidget({
  action = 'signup',
  siteKey = '',
  mode = 'local_test',
  onVerify,
  onExpire,
  onError,
  isAr = false,
}) {
  const widgetId = useId();
  const containerRef = useRef(null);
  const [status, setStatus] = useState('idle'); // idle | verified | expired | error
  const [message, setMessage] = useState('');

  const isLiveManaged =
    mode === 'enforce' &&
    Boolean(siteKey) &&
    !siteKey.startsWith('REPLACE_WITH_') &&
    typeof window !== 'undefined' &&
    typeof window.turnstile?.render === 'function';

  useEffect(() => {
    if (!isLiveManaged || !containerRef.current) return undefined;
    const renderedId = window.turnstile.render(containerRef.current, {
      sitekey: siteKey,
      action,
      theme: 'auto',
      callback: (token) => {
        setStatus('verified');
        setMessage(isAr ? 'تم التحقق الأمني بنجاح.' : 'Security verification complete.');
        onVerify?.(token);
      },
      'expired-callback': () => {
        setStatus('expired');
        setMessage(isAr ? 'انتهت صلاحية رمز التحقق، يرجى المحاولة مرة أخرى.' : 'Verification expired. Please verify again.');
        onVerify?.('');
        onExpire?.();
      },
      'error-callback': () => {
        setStatus('error');
        setMessage(isAr ? 'تعذر إكمال التحقق الأمني.' : 'Security verification failed. Please retry.');
        onVerify?.('');
        onError?.();
      },
    });
    return () => {
      try {
        window.turnstile?.remove?.(renderedId);
      } catch { /* ignore */ }
    };
  }, [isLiveManaged, siteKey, action, isAr, onVerify, onExpire, onError]);

  const handleLocalVerify = () => {
    const host = typeof window !== 'undefined' && window.location?.hostname ? window.location.hostname : 'localhost';
    const token = `cf-test-pass:${action}:${host}`;
    setStatus('verified');
    setMessage(isAr ? 'تم التحقق (وضع الاختبار المحلي — Turnstile).' : 'Verified (Cloudflare Turnstile local test mode).');
    onVerify?.(token);
  };

  const handleLocalReset = () => {
    setStatus('idle');
    setMessage('');
    onVerify?.('');
    onExpire?.();
  };

  if (isLiveManaged) {
    return (
      <div data-testid={`turnstile-widget-${action}`} className="space-y-1.5">
        <div ref={containerRef} id={`turnstile-${widgetId}`} />
        {message && (
          <p role="status" aria-live="polite" className="text-xs text-text-secondary">
            {message}
          </p>
        )}
      </div>
    );
  }

  return (
    <div
      data-testid={`turnstile-widget-${action}`}
      className="rounded-lg border border-border bg-bg/70 p-3 flex flex-wrap items-center justify-between gap-3"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        {status === 'verified' ? (
          <ShieldCheck size={18} className="text-success shrink-0" aria-hidden="true" />
        ) : status === 'error' || status === 'expired' ? (
          <AlertTriangle size={18} className="text-warning shrink-0" aria-hidden="true" />
        ) : (
          <ShieldCheck size={18} className="text-orange shrink-0" aria-hidden="true" />
        )}
        <div className="min-w-0">
          <p className="text-xs font-medium text-text-primary">
            {isAr ? 'التحقق من الحماية ضد الروبوتات (Cloudflare Turnstile)' : 'Bot Protection Check (Cloudflare Turnstile)'}
          </p>
          <p role="status" aria-live="polite" className="text-[11px] text-text-muted">
            {message || (isAr ? 'الوضع المُدار — التحقق الإلزامي على الخادم' : 'Managed mode — server-side Siteverify enforced')}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2">
        {status !== 'verified' ? (
          <button
            type="button"
            data-testid={`turnstile-verify-btn-${action}`}
            onClick={handleLocalVerify}
            className="px-3 py-1.5 rounded-md bg-orange hover:bg-orange-hover text-white text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-orange"
          >
            {isAr ? 'تأكيد أنك بشري' : 'Verify Human'}
          </button>
        ) : (
          <button
            type="button"
            data-testid={`turnstile-reset-btn-${action}`}
            onClick={handleLocalReset}
            aria-label={isAr ? 'إعادة التحقق' : 'Reset verification'}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-border text-xs text-text-secondary hover:text-text-primary transition-colors"
          >
            <RefreshCw size={12} />
            <span>{isAr ? 'تم التحقق' : 'Verified'}</span>
          </button>
        )}
      </div>
    </div>
  );
}
