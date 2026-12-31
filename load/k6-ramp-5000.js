import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

const BASE_URL = __ENV.API_BASE_URL || 'http://localhost:5000/api';
const LOAD_EMAIL = __ENV.LOAD_EMAIL || '';
const LOAD_PASSWORD = __ENV.LOAD_PASSWORD || '';
if (!LOAD_EMAIL || !LOAD_PASSWORD) {
  throw new Error('LOAD_EMAIL and LOAD_PASSWORD environment variables are required (no hardcoded demo credentials).');
}

const apiErrors = new Rate('api_errors');
const dashboardLatency = new Trend('dashboard_latency');

export const options = {
  stages: [
    { duration: '1m', target: 500 },
    { duration: '2m', target: 2500 },
    { duration: '3m', target: 5000 },
    { duration: '2m', target: 5000 },
    { duration: '1m', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.005'],
    http_req_duration: ['p(95)<300'],
    api_errors: ['rate<0.005'],
  },
};

export function setup() {
  const loginRes = http.post(
    `${BASE_URL}/auth/login`,
    JSON.stringify({ email: LOAD_EMAIL, password: LOAD_PASSWORD }),
    { headers: { 'Content-Type': 'application/json' } }
  );
  check(loginRes, { 'setup login succeeded': (r) => r.status === 200 });
  const body = loginRes.json();
  return { accessToken: body?.accessToken || '' };
}

export default function (data) {
  const headers = {
    Authorization: `Bearer ${data.accessToken}`,
    'Content-Type': 'application/json',
  };

  const healthRes = http.get(`${BASE_URL}/health`);
  check(healthRes, { 'health 200': (r) => r.status === 200 });

  const tasksRes = http.get(`${BASE_URL}/tasks?page=1&pageSize=20`, { headers });
  const projectsRes = http.get(`${BASE_URL}/projects`, { headers });
  const kbRes = http.get(`${BASE_URL}/knowledge/collections`, { headers });

  dashboardLatency.add(tasksRes.timings.duration);
  const ok =
    tasksRes.status === 200 &&
    projectsRes.status === 200 &&
    (kbRes.status === 200 || kbRes.status === 403);
  apiErrors.add(!ok);

  check(tasksRes, { 'tasks 200': (r) => r.status === 200 });
  check(projectsRes, { 'projects 200': (r) => r.status === 200 });

  sleep(1);
}
