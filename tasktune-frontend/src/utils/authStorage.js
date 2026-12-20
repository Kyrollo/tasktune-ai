/**
 * Hardened authentication state storage (Phase 5):
 * - Short-lived JWT access tokens live strictly in JS module memory (never written to localStorage/sessionStorage).
 * - Long-lived refresh tokens live strictly in the backend's HttpOnly; SameSite=Strict; Path=/api/auth cookie.
 * - Legacy Web Storage token keys ('accessToken', 'refreshToken') are actively purged on initialization.
 * - Non-sensitive UI user metadata + session hint ('tt_session_active') are kept in localStorage/sessionStorage
 *   to trigger silent HttpOnly-cookie refresh on reload, with BroadcastChannel multi-tab logout sync.
 */

let inMemoryAccessToken = null;
const SESSION_HINT_KEY = 'tt_session_active';
const USER_PROFILE_KEY = 'user';
const CHANNEL_NAME = 'tasktune-auth';

let authChannel = null;
try {
  if (typeof BroadcastChannel !== 'undefined') {
    authChannel = new BroadcastChannel(CHANNEL_NAME);
  }
} catch {
  authChannel = null;
}

export function purgeLegacyTokens() {
  try {
    ['accessToken', 'refreshToken'].forEach((key) => {
      sessionStorage.removeItem(key);
      localStorage.removeItem(key);
    });
  } catch {
    // Ignore storage access errors in restricted contexts.
  }
}

export function getAuthStorage() {
  try {
    if (sessionStorage.getItem(SESSION_HINT_KEY)) return sessionStorage;
    if (localStorage.getItem(SESSION_HINT_KEY)) return localStorage;
  } catch {
    // Ignore
  }
  return localStorage;
}

export function getAccessToken() {
  return inMemoryAccessToken;
}

export function setAccessToken(token) {
  inMemoryAccessToken = token || null;
}

export function hasSessionHint() {
  try {
    return Boolean(
      sessionStorage.getItem(SESSION_HINT_KEY) ||
      localStorage.getItem(SESSION_HINT_KEY)
    );
  } catch {
    return false;
  }
}

export function readStoredUserProfile() {
  try {
    const raw =
      sessionStorage.getItem(USER_PROFILE_KEY) ||
      localStorage.getItem(USER_PROFILE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function clearAllAuthStorage({ broadcast = true } = {}) {
  inMemoryAccessToken = null;
  try {
    ['accessToken', 'refreshToken', USER_PROFILE_KEY, SESSION_HINT_KEY].forEach((k) => {
      sessionStorage.removeItem(k);
      localStorage.removeItem(k);
    });
  } catch {
    // Ignore
  }
  if (broadcast && authChannel) {
    try {
      authChannel.postMessage({ type: 'logout', ts: Date.now() });
    } catch {
      // Ignore
    }
  }
}

export function persistAuth({ accessToken, user }, rememberMe = true) {
  purgeLegacyTokens();
  inMemoryAccessToken = accessToken || null;
  try {
    sessionStorage.removeItem(USER_PROFILE_KEY);
    sessionStorage.removeItem(SESSION_HINT_KEY);
    localStorage.removeItem(USER_PROFILE_KEY);
    localStorage.removeItem(SESSION_HINT_KEY);

    const store = rememberMe ? localStorage : sessionStorage;
    store.setItem(SESSION_HINT_KEY, '1');
    if (user) {
      store.setItem(USER_PROFILE_KEY, JSON.stringify(user));
    }
  } catch {
    // Ignore
  }
}

export function onAuthBroadcast(listener) {
  if (!authChannel || typeof listener !== 'function') return () => {};
  const handler = (event) => listener(event.data);
  authChannel.addEventListener('message', handler);
  return () => authChannel.removeEventListener('message', handler);
}
