import { describe, expect, it } from 'vitest';
import {
  ROLE_NAME_MAP,
  TASK_STATUS_LABELS,
  TASK_PRIORITY_LABELS,
  formatBytes,
  formatCurrencyCents,
} from '../constants/enums';

describe('domain enums and formatters', () => {
  it('maps task status bytes identically to the backend TaskService enum', () => {
    expect(TASK_STATUS_LABELS[0]).toBe('Not Started');
    expect(TASK_STATUS_LABELS[1]).toBe('In Progress');
    expect(TASK_STATUS_LABELS[2]).toBe('Completed');
    expect(TASK_STATUS_LABELS[3]).toBe('In Review');
  });

  it('maps roles and priorities cleanly', () => {
    expect(ROLE_NAME_MAP[4]).toBe('CEO');
    expect(ROLE_NAME_MAP[5]).toBe('Admin');
    expect(TASK_PRIORITY_LABELS[3]).toBe('Critical');
  });

  it('formats byte sizes and currency cents accurately', () => {
    expect(formatBytes(null)).toBe('Unlimited');
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB');
    expect(formatCurrencyCents(19900, 'USD')).toBe('$199.00');
  });
});
