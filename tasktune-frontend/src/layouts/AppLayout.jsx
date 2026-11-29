import { useState } from 'react';
import Sidebar from '../components/Sidebar';
import ChatbotWidget from '../components/ChatbotWidget';
import TopHeader from '../components/TopHeader';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';

export default function AppLayout({ title, children }) {
  const { user } = useAuth();
  const { t } = useTheme();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="min-h-screen bg-bg text-text-primary">
      <Sidebar
        collapsed={collapsed}
        onToggleCollapse={() => setCollapsed((prev) => !prev)}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />
      <div className={`flex flex-col min-h-screen transition-all duration-300 ${collapsed ? 'lg:ms-[72px]' : 'lg:ms-[260px]'}`}>
        <TopHeader title={t(title, title)} onOpenMobileMenu={() => setMobileOpen(true)} />
        <main className="flex-1 p-4 sm:p-6 overflow-y-auto">
          <div className="max-w-[1440px] mx-auto w-full">
            {children}
          </div>
        </main>
      </div>
      {!user?.isPlatformAdmin && <ChatbotWidget />}
    </div>
  );
}
