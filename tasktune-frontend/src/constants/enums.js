export const ROLE_NAME_MAP = {
  0: 'Employee',
  1: 'Supervisor',
  2: 'Manager',
  3: 'HR',
  4: 'CEO',
  5: 'Admin',
};

export const ROLE_BYTE_MAP = {
  Employee: 0,
  Supervisor: 1,
  Manager: 2,
  HR: 3,
  CEO: 4,
  Admin: 5,
};

export const TASK_STATUS_LABELS = {
  0: 'Not Started',
  1: 'In Progress',
  2: 'Completed',
  3: 'In Review',
};

export const TASK_PRIORITY_LABELS = {
  0: 'Low',
  1: 'Medium',
  2: 'High',
  3: 'Critical',
};

export const PROJECT_STATUS_LABELS = {
  0: 'Planning',
  1: 'Active',
  2: 'Completed',
  3: 'On Hold',
};

export function normalizeRoleName(role) {
  if (typeof role === 'number') return ROLE_NAME_MAP[role] || 'Employee';
  if (typeof role === 'string' && role.trim()) {
    const num = Number(role);
    if (!Number.isNaN(num) && ROLE_NAME_MAP[num]) return ROLE_NAME_MAP[num];
    return role.trim();
  }
  return 'Employee';
}

export function formatBytes(bytes) {
  if (bytes === null || bytes === undefined) return 'Unlimited';
  const num = Number(bytes);
  if (!Number.isFinite(num) || num <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(num) / Math.log(1024)));
  const val = num / (1024 ** idx);
  return `${val >= 100 || idx === 0 ? Math.round(val) : val.toFixed(1)} ${units[idx]}`;
}

export function formatCurrencyCents(cents, currency = 'USD') {
  const amount = Number(cents || 0) / 100;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency || 'USD',
    }).format(amount);
  } catch {
    return `$${amount.toFixed(2)} ${currency || 'USD'}`;
  }
}
