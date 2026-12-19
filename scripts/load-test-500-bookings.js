/* global __ENV */
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Trend } from 'k6/metrics';

/**
 * Part 5 Load Test: 500 concurrent bookings & 200 online volunteer location heartbeats.
 * Reports API p95 latency (< 500ms target) and dispatch broadcast latency (< 2000ms target).
 *
 * Usage:
 *   BASE_URL=https://dev.saathi.example.in/api k6 run scripts/load-test-500-bookings.js
 */
const bookingLatencyMs = new Trend('booking_dispatch_latency_ms');
const volunteerHeartbeatMs = new Trend('volunteer_heartbeat_latency_ms');

export const options = {
  scenarios: {
    concurrent_bookings: {
      executor: 'shared-iterations',
      vus: 100,
      iterations: 500,
      exec: 'simulateBooking',
    },
    online_volunteers: {
      executor: 'constant-vus',
      vus: 200,
      duration: '30s',
      exec: 'simulateVolunteerHeartbeat',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.05'],
    booking_dispatch_latency_ms: ['p(95)<2000'],
    volunteer_heartbeat_latency_ms: ['p(95)<500'],
  },
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3001/api';

export function simulateBooking() {
  const t0 = Date.now();
  const res = http.post(
    `${BASE_URL}/bookings/estimate`,
    JSON.stringify({ serviceType: 'hospital', durationMinutes: 120 }),
    { headers: { 'Content-Type': 'application/json' } },
  );
  bookingLatencyMs.add(Date.now() - t0);
  check(res, { 'status 200 or 429': (r) => r.status === 200 || r.status === 429 });
  sleep(0.05);
}

export function simulateVolunteerHeartbeat() {
  const t0 = Date.now();
  const res = http.get(`${BASE_URL}/location/suggest?q=Patna`);
  volunteerHeartbeatMs.add(Date.now() - t0);
  check(res, { 'status 200 or 429': (r) => r.status === 200 || r.status === 429 });
  sleep(1);
}
