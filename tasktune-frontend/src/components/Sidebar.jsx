import { useEffect } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import {
  LayoutDashboard, Star, Building2, Bell, CheckSquare, ListTodo, BriefcaseBusiness,
  FolderKanban, BarChart3, Brain, Shield, ShieldCheck, Users, FileText,
  MessageSquare, ChevronLeft, ChevronRight, LogOut, Zap, Settings,
  CreditCard, BookOpen, CalendarDays, Clock3, Wallet, X
} from 'lucide-react';

const iconMap = {
  LayoutDashboard, Star, Building2, Bell, CheckSquare, ListTodo, BriefcaseBusiness,
  FolderKanban, BarChart3, Brain, Shield, ShieldCheck, Users, FileText,
  MessageSquare, Settings, CreditCard, BookOpen, CalendarDays, Clock3, Wallet,
};

export default function Sidebar({ collapsed = false, onToggleCollapse, mobileOpen = false, onCloseMobile }) {
  const { user, logout, getNav } = useAuth();
  const { isRtl, t } = useTheme();
  const navigate = useNavigate();
  const navItems = getNav();

  useEffect(() => {
    if (!mobileOpen || !onCloseMobile) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onCloseMobile();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen, onCloseMobile]);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 bg-black/60 z-30 lg:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}
      <aside
        aria-label={t('Primary navigation', 'Primary navigation')}
        className={`fixed top-0 start-0 lg:sticky lg:top-0 lg:shrink-0 h-screen bg-surface border-e border-border flex-col z-40 transition-all duration-300 ${
          collapsed ? 'lg:w-[72px]' : 'lg:w-[260px]'
        } w-[260px] ${
          mobileOpen
            ? 'flex translate-x-0'
            : `hidden lg:flex ${isRtl ? 'translate-x-full' : '-translate-x-full'} lg:translate-x-0`
        }`}
      >
        <div className="h-16 flex items-center justify-between gap-3 px-5 border-b border-border shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 bg-orange rounded-lg flex items-center justify-center shrink-0">
              <Zap size={18} className="text-white" />
            </div>
            {!collapsed && <span className="text-lg font-bold text-text-primary tracking-tight truncate">{t('TaskTune AI')}</span>}
          </div>
          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation menu"
              className="lg:hidden p-1.5 text-text-secondary hover:text-text-primary rounded-lg hover:bg-surface-hover"
            >
              <X size={18} />
            </button>
          )}
        </div>

        <nav aria-label={t('Primary navigation', 'Primary navigation')} className="flex-1 overflow-y-auto py-4 px-3">
          <div className="space-y-1">
            {navItems.map((item) => {
              const Icon = iconMap[item.icon] || LayoutDashboard;
              return (
                <NavLink
                  key={item.path}
                  to={item.path}
                  aria-label={t(item.label, item.label)}
                  title={collapsed ? t(item.label, item.label) : undefined}
                  onClick={() => onCloseMobile?.()}
                  className={({ isActive }) =>
                    `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors ${
                      isActive
                        ? 'bg-orange-light text-orange font-medium'
                        : 'text-text-secondary hover:bg-surface-hover hover:text-text-primary'
                    }`
                  }
                >
                  <Icon size={20} className="shrink-0" />
                  {!collapsed && <span className="truncate">{t(item.label, item.label)}</span>}
                </NavLink>
              );
            })}
          </div>
        </nav>

        <div className="border-t border-border p-3 space-y-2">
          {!collapsed && user && (
            <div className="flex items-center gap-3 px-3 py-2">
              <div className="w-8 h-8 rounded-full bg-orange/20 flex items-center justify-center text-orange text-sm font-medium shrink-0">
                {user.name.charAt(0)}
              </div>
              <div className="min-w-0">
                <p className="text-sm font-medium text-text-primary truncate">{user.name}</p>
                <p className="text-xs text-text-muted truncate">{user.role}</p>
              </div>
            </div>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleLogout}
              aria-label={t('Logout', 'Logout')}
              title={collapsed ? t('Logout', 'Logout') : undefined}
              className="flex items-center gap-2 px-3 py-2 text-sm text-text-secondary hover:text-danger rounded-lg hover:bg-surface-hover transition-colors flex-1"
            >
              <LogOut size={18} className="rtl:rotate-180" />
              {!collapsed && <span>{t('Logout', 'Logout')}</span>}
            </button>
            {onToggleCollapse && (
              <button
                type="button"
                onClick={onToggleCollapse}
                aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                className="hidden lg:inline-flex p-2 text-text-secondary hover:text-text-primary rounded-lg hover:bg-surface-hover transition-colors"
              >
                {isRtl
                  ? (collapsed ? <ChevronLeft size={18} /> : <ChevronRight size={18} />)
                  : (collapsed ? <ChevronRight size={18} /> : <ChevronLeft size={18} />)}
              </button>
            )}
          </div>
        </div>
      </aside>
    </>
  );
}
