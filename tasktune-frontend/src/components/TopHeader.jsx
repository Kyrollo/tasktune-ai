import { useState, useEffect } from 'react';
import { Bell, Search, Menu, Globe, MessageCircle } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { useNavigate } from 'react-router-dom';
import { notificationService } from '../services/notificationService';
import { searchService } from '../services/searchService';

function flattenSearchResults(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.items)) return data.items;

  const tasks = Array.isArray(data?.tasks)
    ? data.tasks.map((t) => ({ id: t.id, title: t.name, type: 'Task', url: `/tasks/${t.id}` }))
    : [];
  const projects = Array.isArray(data?.projects)
    ? data.projects.map((p) => ({ id: p.id, title: p.name, type: 'Project', url: `/projects/${p.id}` }))
    : [];
  const users = Array.isArray(data?.users)
    ? data.users.map((u) => ({ id: u.id, title: u.name, type: u.email ? `User · ${u.email}` : 'User', url: `/profile/${u.id}` }))
    : [];

  return [...tasks, ...projects, ...users];
}

export default function TopHeader({ title, onOpenMobileMenu, chatOpen = false, onToggleChat }) {
  const { user, workspaces = [], switchWorkspace } = useAuth();
  const { t, language, setLanguage } = useTheme();
  const isAr = language === 'ar';
  const navigate = useNavigate();
  const [unreadCount, setUnreadCount] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [showResults, setShowResults] = useState(false);

  const handleWorkspaceChange = async (e) => {
    const nextId = Number(e.target.value);
    if (!nextId || nextId === Number(user?.companyId) || typeof switchWorkspace !== 'function') return;
    try {
      const switched = await switchWorkspace(nextId);
      const role = switched?.role || user?.role;
      if (role === 'Admin') navigate('/admin/users');
      else if (role === 'CEO' || role === 'Manager') navigate('/executive');
      else if (role === 'HR') navigate('/hr');
      else if (role === 'Supervisor') navigate('/supervisor');
      else navigate('/dashboard');
    } catch {
      // Leave current workspace active on switch failure
    }
  };

  useEffect(() => {
    const fetchCount = async () => {
      try {
        const { data } = await notificationService.getNotifications();
        const items = Array.isArray(data) ? data : data?.items || [];
        setUnreadCount(items.filter((n) => !n.isRead && n.isRead !== true && n.isRead !== 1).length);
      } catch {
        setUnreadCount(0);
      }
    };
    if (user && !user.isPlatformAdmin) fetchCount();
    const interval = setInterval(() => { if (user && !user.isPlatformAdmin) fetchCount(); }, 30000);
    return () => clearInterval(interval);
  }, [user]);

  const handleSearch = async (query) => {
    setSearchQuery(query);
    if (query.trim().length < 2) {
      setSearchResults([]);
      setShowResults(false);
      return;
    }
    try {
      const { data } = await searchService.search(query.trim());
      const results = flattenSearchResults(data);
      setSearchResults(results.slice(0, 10));
      setShowResults(true);
    } catch {
      setSearchResults([]);
    }
  };

  return (
    <header className="h-16 bg-surface border-b border-border flex items-center justify-between gap-2 sm:gap-3 px-4 sm:px-6 shrink-0 min-w-0">
      <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
        {onOpenMobileMenu && (
          <button
            type="button"
            onClick={onOpenMobileMenu}
            aria-label="Open navigation menu"
            className="lg:hidden p-2 text-text-secondary hover:text-text-primary rounded-lg hover:bg-surface-hover"
          >
            <Menu size={20} />
          </button>
        )}
        <h1 className="text-lg sm:text-xl font-semibold text-text-primary truncate">{t(title, title)}</h1>
      </div>

      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        <button
          type="button"
          data-testid="lang-toggle"
          onClick={() => setLanguage(isAr ? 'en' : 'ar')}
          aria-label={isAr ? 'Switch language to English' : 'التبديل إلى اللغة العربية'}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-border text-xs font-medium text-text-secondary hover:text-text-primary hover:bg-surface-hover transition-colors"
        >
          <Globe size={14} />
          <span>{isAr ? 'EN' : 'العربية'}</span>
        </button>
        {user && !user.isPlatformAdmin && workspaces.length > 0 && (
          <select
            data-testid="workspace-switcher"
            aria-label={t('Switch workspace', 'Switch workspace')}
            value={String(user.companyId ?? workspaces[0]?.companyId ?? '')}
            onChange={handleWorkspaceChange}
            className="hidden md:block max-w-[135px] xl:max-w-[180px] truncate bg-bg border border-border rounded-lg px-2.5 py-1.5 text-xs text-text-primary focus:outline-none focus:border-orange"
          >
            {workspaces.map((ws) => (
              <option key={ws.companyId} value={String(ws.companyId)}>
                {ws.companyName || ws.name || `Workspace ${ws.companyId}`}
              </option>
            ))}
          </select>
        )}
        {user?.isPlatformAdmin ? (
          <span className="hidden sm:inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-orange/15 text-orange border border-orange/30">
            {t('Platform Owner Console')}
          </span>
        ) : (
          <>
            <div className="relative hidden xl:block">
              <Search size={16} className="absolute start-3 top-1/2 -translate-y-1/2 text-text-muted" />
              <input
                type="text"
                placeholder={t('Search tasks, projects, users...')}
                value={searchQuery}
                onChange={(e) => handleSearch(e.target.value)}
                onBlur={() => setTimeout(() => setShowResults(false), 200)}
                onFocus={() => searchQuery.trim().length >= 2 && setShowResults(true)}
                className="bg-bg border border-border rounded-lg ps-9 pe-4 py-2 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-orange w-56 2xl:w-72 transition-colors"
              />
              {showResults && searchResults.length > 0 && (
                <div className="absolute top-full start-0 end-0 mt-1 bg-surface border border-border rounded-lg shadow-lg z-50 max-h-72 overflow-y-auto">
                  {searchResults.map((r, i) => (
                    <button
                      key={`${r.type}-${r.id}-${i}`}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => { setShowResults(false); setSearchQuery(''); navigate(r.url || '#'); }}
                      className="w-full text-start px-4 py-2.5 hover:bg-surface-hover transition-colors border-b border-border/30 last:border-0"
                    >
                      <p className="text-sm text-text-primary truncate">{r.title || r.name || 'Result'}</p>
                      <p className="text-xs text-text-muted truncate">{r.type || 'Item'}</p>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => navigate('/notifications')}
              aria-label={t('Notifications')}
              className="relative p-2 text-text-secondary hover:text-text-primary rounded-lg hover:bg-surface-hover transition-colors"
            >
              <Bell size={20} />
              {unreadCount > 0 && (
                <span className="absolute -top-0.5 -end-0.5 w-4 h-4 bg-orange text-[10px] text-white rounded-full flex items-center justify-center font-medium">
                  {unreadCount}
                </span>
              )}
            </button>

            {onToggleChat && (
              <button
                type="button"
                data-testid="chatbot-toggle-btn"
                onClick={onToggleChat}
                aria-label={t('Open chatbot', 'Open chatbot')}
                aria-expanded={Boolean(chatOpen)}
                className={`relative p-2 rounded-lg transition-colors ${
                  chatOpen
                    ? 'bg-orange text-white'
                    : 'text-orange bg-orange/10 hover:bg-orange/20'
                }`}
              >
                <MessageCircle size={19} />
                <span className="absolute -top-0.5 -end-0.5 h-2.5 w-2.5 rounded-full bg-info border border-surface" />
              </button>
            )}
          </>
        )}

        {user && (
          <button
            type="button"
            onClick={() => navigate(user.isPlatformAdmin ? '/settings' : `/profile/${user.id}`)}
            aria-label={t('Open profile', 'Open profile') + `: ${user.name}`}
            className="flex items-center gap-3 text-start hover:opacity-90 transition-opacity"
          >
            <div className="w-8 h-8 rounded-full bg-orange/20 flex items-center justify-center text-orange text-sm font-medium">
              {user.name.charAt(0)}
            </div>
            <div className="hidden xl:block max-w-[130px]">
              <p className="text-sm font-medium text-text-primary truncate">{user.name}</p>
              <p className="text-xs text-text-muted truncate">{user.isPlatformAdmin ? 'Platform Owner' : user.role}</p>
            </div>
          </button>
        )}
      </div>
    </header>
  );
}
