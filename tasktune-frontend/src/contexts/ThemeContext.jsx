/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { getLanguageDirection, translate } from '../i18n/translations';

const ThemeContext = createContext(null);

export const THEME_COLLECTIONS = [
  {
    id: 'midnight',
    label: 'Midnight Obsidian',
    description: 'Deep carbon canvas with high-energy amber accents',
    mode: 'dark',
    swatches: ['#0A0A0A', '#111111', '#F97316', '#FFFFFF'],
  },
  {
    id: 'graphite',
    label: 'Nordic Graphite',
    description: 'Cool slate surfaces paired with indigo focus rings',
    mode: 'dark',
    swatches: ['#0B1120', '#162032', '#6366F1', '#F8FAFC'],
  },
  {
    id: 'light',
    label: 'Daylight Clean',
    description: 'Crisp porcelain workspace for bright offices',
    mode: 'light',
    swatches: ['#F5F7FA', '#FFFFFF', '#EA580C', '#0F172A'],
  },
  {
    id: 'ocean',
    label: 'Deep Ocean',
    description: 'Maritime navy tones with cyan precision highlights',
    mode: 'dark',
    swatches: ['#06131F', '#0C2135', '#0EA5E9', '#F0F9FF'],
  },
  {
    id: 'forest',
    label: 'Emerald Canopy',
    description: 'Restful pine palette with emerald accent clarity',
    mode: 'dark',
    swatches: ['#061510', '#0D241C', '#10B981', '#ECFDF5'],
  },
  {
    id: 'sunset',
    label: 'Dusk Violet',
    description: 'Warm plum backdrop with rose-amber emphasis',
    mode: 'dark',
    swatches: ['#150C17', '#231426', '#F43F5E', '#FFF1F2'],
  },
  {
    id: 'high-contrast',
    label: 'High Contrast (AAA)',
    description: 'Maximum legibility pitch-black canvas & gold focus',
    mode: 'dark',
    swatches: ['#000000', '#0A0A0A', '#FACC15', '#FFFFFF'],
  },
];

export const DENSITY_OPTIONS = [
  { id: 'compact', label: 'Compact', desc: 'More data visible per screen' },
  { id: 'comfortable', label: 'Comfortable', desc: 'Balanced spacing for daily work' },
  { id: 'spacious', label: 'Spacious', desc: 'Generous breathing room' },
];

export const FONT_SCALE_OPTIONS = [
  { id: 'sm', label: 'Compact (90%)', rootPx: '14.5px' },
  { id: 'md', label: 'Default (100%)', rootPx: '16px' },
  { id: 'lg', label: 'Large (110%)', rootPx: '17.5px' },
  { id: 'xl', label: 'Extra Large (120%)', rootPx: '19px' },
];

const PREF_STORAGE_KEY = 'tasktune-preferences';
const LEGACY_THEME_KEY = 'tasktune-theme';

export function normalizeThemeId(value) {
  const v = String(value || '').trim().toLowerCase();
  if (!v || v === 'dark') return 'midnight';
  if (v === 'system') return 'system';
  return THEME_COLLECTIONS.some((c) => c.id === v) ? v : 'midnight';
}

function getSystemTheme() {
  if (typeof window === 'undefined' || !window.matchMedia) return 'midnight';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'midnight' : 'light';
}

function readInitialPreferences() {
  try {
    const raw = localStorage.getItem(PREF_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        theme: normalizeThemeId(parsed.theme),
        density: DENSITY_OPTIONS.some((d) => d.id === parsed.density) ? parsed.density : 'comfortable',
        fontScale: FONT_SCALE_OPTIONS.some((f) => f.id === parsed.fontScale) ? parsed.fontScale : 'md',
        reducedMotion: Boolean(parsed.reducedMotion),
        language: String(parsed.language || 'en'),
      };
    }
    const legacy = localStorage.getItem(LEGACY_THEME_KEY);
    if (legacy) {
      return {
        theme: normalizeThemeId(legacy),
        density: 'comfortable',
        fontScale: 'md',
        reducedMotion: false,
        language: 'en',
      };
    }
  } catch {
    // ignore storage read errors in restricted contexts
  }
  return {
    theme: 'midnight',
    density: 'comfortable',
    fontScale: 'md',
    reducedMotion: false,
    language: 'en',
  };
}

export function ThemeProvider({ children }) {
  const [prefs, setPrefs] = useState(readInitialPreferences);

  const resolvedTheme = prefs.theme === 'system' ? getSystemTheme() : normalizeThemeId(prefs.theme);
  const dir = getLanguageDirection(prefs.language);

  useEffect(() => {
    try {
      localStorage.setItem(PREF_STORAGE_KEY, JSON.stringify(prefs));
      localStorage.setItem(LEGACY_THEME_KEY, prefs.theme);
    } catch {
      // ignore write errors
    }

    const root = document.documentElement;
    const scaleEntry = FONT_SCALE_OPTIONS.find((f) => f.id === prefs.fontScale) || FONT_SCALE_OPTIONS[1];
    root.setAttribute('data-theme', resolvedTheme);
    root.setAttribute('data-color-scheme', resolvedTheme === 'light' ? 'light' : 'dark');
    root.setAttribute('data-density', prefs.density);
    root.setAttribute('data-reduced-motion', prefs.reducedMotion ? 'true' : 'false');
    root.setAttribute('dir', dir);
    root.setAttribute('lang', prefs.language || 'en');
    root.style.fontSize = scaleEntry.rootPx;
    root.style.colorScheme = resolvedTheme === 'light' ? 'light' : 'dark';
  }, [prefs, resolvedTheme, dir]);

  useEffect(() => {
    if (prefs.theme !== 'system' || typeof window === 'undefined' || !window.matchMedia) return;
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => {
      const next = getSystemTheme();
      document.documentElement.setAttribute('data-theme', next);
      document.documentElement.setAttribute('data-color-scheme', next === 'light' ? 'light' : 'dark');
      document.documentElement.style.colorScheme = next === 'light' ? 'light' : 'dark';
    };
    mql.addEventListener('change', handler);
    return () => mql.removeEventListener('change', handler);
  }, [prefs.theme]);

  const setTheme = useCallback(
    (nextTheme) =>
      setPrefs((prev) => ({
        ...prev,
        theme: normalizeThemeId(typeof nextTheme === 'function' ? nextTheme(prev.theme) : nextTheme),
      })),
    [],
  );

  const setDensity = useCallback(
    (density) =>
      setPrefs((prev) => ({
        ...prev,
        density: DENSITY_OPTIONS.some((d) => d.id === density) ? density : 'comfortable',
      })),
    [],
  );

  const setFontScale = useCallback(
    (fontScale) =>
      setPrefs((prev) => ({
        ...prev,
        fontScale: FONT_SCALE_OPTIONS.some((f) => f.id === fontScale) ? fontScale : 'md',
      })),
    [],
  );

  const setReducedMotion = useCallback(
    (reducedMotion) => setPrefs((prev) => ({ ...prev, reducedMotion: Boolean(reducedMotion) })),
    [],
  );

  const setLanguage = useCallback(
    (language) => setPrefs((prev) => ({ ...prev, language: String(language || 'en') })),
    [],
  );

  const applyServerSettings = useCallback((s) => {
    if (!s || typeof s !== 'object') return;
    setPrefs((prev) => ({
      theme: s.theme ? normalizeThemeId(s.theme) : prev.theme,
      density: DENSITY_OPTIONS.some((d) => d.id === s.density) ? s.density : prev.density,
      fontScale: FONT_SCALE_OPTIONS.some((f) => f.id === s.fontScale) ? s.fontScale : prev.fontScale,
      reducedMotion: typeof s.reducedMotion === 'boolean' ? s.reducedMotion : prev.reducedMotion,
      language: s.language ? String(s.language) : prev.language,
    }));
  }, []);

  const toggleTheme = useCallback(() => {
    setPrefs((prev) => ({
      ...prev,
      theme: resolvedTheme === 'light' ? 'midnight' : 'light',
    }));
  }, [resolvedTheme]);

  const t = useCallback(
    (key, fallback) => translate(prefs.language, key, fallback),
    [prefs.language],
  );

  return (
    <ThemeContext.Provider
      value={{
        theme: prefs.theme,
        resolvedTheme,
        density: prefs.density,
        fontScale: prefs.fontScale,
        reducedMotion: prefs.reducedMotion,
        language: prefs.language,
        dir,
        isRtl: dir === 'rtl',
        setTheme,
        setDensity,
        setFontScale,
        setReducedMotion,
        setLanguage,
        applyServerSettings,
        toggleTheme,
        t,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export const useTheme = () => {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be inside ThemeProvider');
  return ctx;
};
