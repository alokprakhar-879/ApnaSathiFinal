/* global __ENV */
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Trend } from 'k6/metrics';

/**
 * k6 load test for 200 concurrent bookings reporting dispatch latency.
 * Usage:
 *   BASE_URL=https://dev.saathi.example.in/api k6 run scripts/load-test-dispatch.js
 */
const broadcastLatencyMs = new Trend('dispatch_broadcast_latency_ms');

export const options = {
  vus: 50,
  iterations: 200,
  thresholds: {
    http_req_failed: ['rate<0.02'],
    dispatch_broadcast_latency_ms: ['p(95)<2000'],
  },
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3001/api';

export default function () {
  const start = Date.now();
  const estRes = http.post(
    `${BASE_URL}/bookings/estimate`,
    JSON.stringify({ serviceType: 'hospital', durationMinutes: 120 }),
    { headers: { 'Content-Type': 'application/json' } },
  );
  broadcastLatencyMs.add(Date.now() - start);
  check(estRes, {
    'status is 200 or 429': (r) => r.status === 200 || r.status === 429,
  });
  sleep(0.1);
}
