(function () {
  try {
    var raw = localStorage.getItem('tasktune-preferences');
    var prefs = raw ? JSON.parse(raw) : {};
    var theme = prefs.theme || localStorage.getItem('tasktune-theme') || 'midnight';
    if (theme === 'dark') theme = 'midnight';
    if (theme === 'system') {
      theme =
        window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
          ? 'midnight'
          : 'light';
    }
    var lang = prefs.language || 'en';
    var dir = String(lang).toLowerCase().indexOf('ar') === 0 ? 'rtl' : 'ltr';
    var scales = { sm: '14.5px', md: '16px', lg: '17.5px', xl: '19px' };
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.setAttribute('data-color-scheme', theme === 'light' ? 'light' : 'dark');
    document.documentElement.setAttribute('data-density', prefs.density || 'comfortable');
    document.documentElement.setAttribute('data-reduced-motion', prefs.reducedMotion ? 'true' : 'false');
    document.documentElement.setAttribute('dir', dir);
    document.documentElement.setAttribute('lang', lang);
    document.documentElement.style.fontSize = scales[prefs.fontScale] || '16px';
    document.documentElement.style.colorScheme = theme === 'light' ? 'light' : 'dark';
  } catch {
    // Ignore storage read errors in restricted browsing modes.
  }
})();
