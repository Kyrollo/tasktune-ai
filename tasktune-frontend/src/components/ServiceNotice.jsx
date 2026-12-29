import { useEffect, useState } from 'react';

const notices = {
  'quota-warn-70': 'You have used at least 70% of today’s request allowance.',
  'quota-shed-85': 'Daily usage is high. Some AI features are temporarily unavailable.',
  'quota-critical-95': 'Daily request limit reached. Try again later.',
  FEATURE_DISABLED_ZERO_COST_PILOT: 'Attachments are unavailable on this plan.',
  ADMIN_ASSISTED_RECOVERY_ONLY: 'Contact your administrator to recover your account.',
};

export default function ServiceNotice() {
  const [code, setCode] = useState('');
  useEffect(() => {
    const receive = event => {
      if (Object.hasOwn(notices, event.detail)) setCode(event.detail);
    };
    window.addEventListener('tasktune:service-notice', receive);
    return () => window.removeEventListener('tasktune:service-notice', receive);
  }, []);
  if (!code) return null;
  return (
    <aside className="fixed inset-x-4 bottom-4 z-[100] mx-auto flex max-w-xl items-center justify-between gap-4 rounded-lg bg-slate-900 px-4 py-3 text-sm text-white shadow-lg">
      <span role="status">{notices[code]}</span>
      <button type="button" className="p-2 underline" onClick={() => setCode('')}>Dismiss</button>
    </aside>
  );
}
