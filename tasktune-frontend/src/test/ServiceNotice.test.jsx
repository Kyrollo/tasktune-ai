import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import ServiceNotice from '../components/ServiceNotice';
import api from '../services/api';

it('displays quota headers and deferred feature codes through the API client', async () => {
  render(<ServiceNotice />);
  await api.get('/notifications', {
    adapter: async config => ({ config, status: 200, data: [], headers: { 'x-tasktune-quota-status': 'quota-warn-70' } }),
  });
  expect((await screen.findByRole('status')).textContent).toContain('70%');
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
  expect(screen.queryByRole('status')).toBeNull();
  await expect(api.get('/tasks/1/attachments', {
    adapter: async config => { throw { config, response: { status: 501, data: { error: 'FEATURE_DISABLED_ZERO_COST_PILOT' } } }; },
  })).rejects.toMatchObject({ response: { status: 501 } });
  expect((await screen.findByRole('status')).textContent).toContain('Attachments');
});
