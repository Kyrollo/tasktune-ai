import { useState } from 'react';
import { Link } from 'react-router-dom';
import Sidebar from '../components/Sidebar';
import ChatbotWidget from '../components/ChatbotWidget';
import TopHeader from '../components/TopHeader';
import { EntitlementBanner } from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';

export default function AppLayout({ title, children }) {
  const { user, entitlements } = useAuth();
  const { t, language } = useTheme();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const isAr = language === 'ar';

  const lcState = entitlements?.lifecycleState;
  const showLifecycleBanner =
    !user?.isPlatformAdmin &&
    ['past_due', 'cancellation_pending', 'deletion_pending'].includes(lcState);
  const showAiDisabledBanner =
    !user?.isPlatformAdmin && !showLifecycleBanner && entitlements && entitlements.aiEnabled === false;

  const isBillingAdmin = ['Admin', 'CEO'].includes(user?.role);

  return (
    <div className="min-h-screen bg-bg text-text-primary lg:flex">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:start-2 focus:z-50 focus:px-4 focus:py-2 focus:rounded-lg focus:bg-orange focus:text-white focus:text-sm focus:font-medium"
      >
        {t('Skip to main content', 'Skip to main content')}
      </a>
      <Sidebar
        collapsed={collapsed}
        onToggleCollapse={() => setCollapsed((prev) => !prev)}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />
      <div className="flex-1 flex flex-col min-h-screen min-w-0">
        <TopHeader
          title={t(title, title)}
          onOpenMobileMenu={() => setMobileOpen(true)}
          chatOpen={chatOpen}
          onToggleChat={!user?.isPlatformAdmin ? () => setChatOpen((prev) => !prev) : undefined}
        />
        <main id="main-content" className="flex-1 p-4 sm:p-6 pb-10 min-w-0 overflow-x-clip">
          <div className="max-w-[1440px] mx-auto w-full">
            {showLifecycleBanner && (
              <EntitlementBanner
                tone={lcState === 'deletion_pending' ? 'danger' : 'warning'}
                title={
                  lcState === 'past_due'
                    ? (isAr ? 'الدفعة متأخرة — مساحة العمل للقراءة فقط' : 'Workspace Past Due — Read-Only Mode')
                    : (isAr ? `حالة مساحة العمل: ${lcState}` : `Workspace Status: ${lcState}`)
                }
                message={
                  isAr
                    ? 'تم تعطيل التعديلات والذكاء الاصطناعي مؤقتًا بينما يظل تصدير البيانات واسترداد الفوترة متاحين.'
                    : 'Writes and AI execution are blocked while billing recovery and data exports remain available.'
                }
                action={
                  isBillingAdmin && (
                    <Link to="/admin/billing" className="px-3 py-1.5 rounded-lg bg-surface border border-border text-xs font-medium text-text-primary hover:bg-surface-hover">
                      {isAr ? 'إدارة الفوترة' : 'Open Billing'}
                    </Link>
                  )
                }
              />
            )}
            {showAiDisabledBanner && (
              <EntitlementBanner
                tone="info"
                title={isAr ? 'تم تعطيل الذكاء الاصطناعي لهذه المساحة' : 'AI Access Disabled'}
                message={
                  isAr
                    ? 'تم إيقاف ميزات الذكاء الاصطناعي حاليًا وفقًا لسياسة المنصة.'
                    : 'AI operations are currently disabled for this workspace by platform policy.'
                }
              />
            )}
            {children}
          </div>
        </main>
      </div>
      {!user?.isPlatformAdmin && (
        <ChatbotWidget open={chatOpen} onOpenChange={setChatOpen} hideLauncher />
      )}
    </div>
  );
}
