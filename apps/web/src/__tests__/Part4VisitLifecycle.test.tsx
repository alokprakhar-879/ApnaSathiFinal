import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../i18n/index.js';
import { AppShell } from '../App.js';

describe('Part 4 Visit Lifecycle, Door OTP, Breakdown & Receipt UI', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('shows "Is this your helper?" on ARRIVED and reveals 4-digit OTP when tapping Yes', async () => {
    const user = userEvent.setup();
    let confirmed = false;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/auth/session')) {
          return new Response(JSON.stringify({ authenticated: true, user: { sub: 'u1', name: 'Asha', groups: ['client'], authMethod: 'google' } }), { status: 200 });
        }
        if (url.endsWith('/door-confirm')) {
          confirmed = true;
          return new Response(JSON.stringify({ confirmed: true, code: '4827', expiresAtMs: Date.now() + 600_000 }), { status: 200 });
        }
        if (url.endsWith('/visit-details')) {
          return new Response(
            JSON.stringify({
              booking: {
                id: 'bk-door-1',
                status: 'ARRIVED',
                serviceType: 'hospital',
                pickup: { text: 'Kankarbagh', lat: 25.59, lng: 85.13, geohash: 'tus9977' },
                paymentMethod: 'upi',
                version: 4,
              },
              assignedVolunteer: { volunteerId: 'v1', name: 'Ramesh Yadav', verifiedBadge: true, rating: 4.9 },
              visit: { bookingId: 'bk-door-1', checklist: [], flaggedForReview: false },
              bills: [],
              breakdown: null,
              payment: null,
              receipt: null,
              summary: null,
              doorOtpForFamily: confirmed ? { code: '4827', expiresAtMs: Date.now() + 600_000 } : null,
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/chat')) {
          return new Response(JSON.stringify({ messages: [] }), { status: 200 });
        }
        return new Response(JSON.stringify({ statusView: { bookingId: 'bk-door-1', status: 'ARRIVED', serviceType: 'hospital', pickupText: 'Kankarbagh', estimatedTotalPaise: 20000, currency: 'INR', updatedAtIso: '2026-12-18T10:00:00Z' } }), { status: 200 });
      }),
    );

    render(
      <MemoryRouter initialEntries={['/bookings/bk-door-1']}>
        <AppShell />
      </MemoryRouter>,
    );

    expect(await screen.findByRole('heading', { name: 'Is this your helper?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'No' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Yes, this is them' }));
    expect(await screen.findByLabelText('OTP digit 1 of 4')).toHaveValue('4');
    expect(screen.getByLabelText('OTP digit 4 of 4')).toHaveValue('7');
  });

  it('shows completed final breakdown, PAID receipt PDF download, Bedrock summary, and masked call stub', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/auth/session')) {
          return new Response(JSON.stringify({ authenticated: true, user: { sub: 'u1', name: 'Asha', groups: ['client'], authMethod: 'google' } }), { status: 200 });
        }
        if (url.endsWith('/visit-details')) {
          return new Response(
            JSON.stringify({
              booking: {
                id: 'bk-done-1',
                status: 'COMPLETED',
                serviceType: 'hospital',
                pickup: { text: 'Kankarbagh', lat: 25.59, lng: 85.13, geohash: 'tus9977' },
                paymentMethod: 'upi',
                version: 6,
              },
              assignedVolunteer: { volunteerId: 'v1', name: 'Ramesh Yadav', verifiedBadge: true, rating: 4.9 },
              visit: {
                bookingId: 'bk-done-1',
                flaggedForReview: false,
                checklist: [
                  { id: 'doctor_visit_done', labelKey: 'visit.checklist.doctor_visit_done', done: true },
                  { id: 'medicines_bought', labelKey: 'visit.checklist.medicines_bought', done: true },
                  { id: 'dropped_home', labelKey: 'visit.checklist.dropped_home', done: true },
                ],
              },
              bills: [],
              breakdown: {
                bookingId: 'bk-done-1',
                helperName: 'Ramesh Yadav',
                serviceType: 'hospital',
                actualDurationMinutes: 150,
                serviceEstimate: { totalPaise: 26000 },
                approvedBillsTotalPaise: 25000,
                disputedBillsCount: 0,
                finalTotalPaise: 51000,
                currency: 'INR',
                locked: true,
              },
              payment: { paymentId: 'p1', status: 'PAID', method: 'upi', amountPaise: 51000 },
              receipt: { receiptId: 'r1', downloadUrl: 'data:application/pdf;base64,JVBERi0xLjQ=', totalPaise: 51000 },
              summary: { summaryText: 'Ramesh Yadav completed the hospital visit smoothly.', language: 'en', source: 'fallback_template' },
              doorOtpForFamily: null,
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/chat')) {
          return new Response(JSON.stringify({ messages: [] }), { status: 200 });
        }
        return new Response(JSON.stringify({ statusView: { bookingId: 'bk-done-1', status: 'COMPLETED', serviceType: 'hospital', pickupText: 'Kankarbagh', estimatedTotalPaise: 51000, currency: 'INR', updatedAtIso: '2026-12-18T12:00:00Z' } }), { status: 200 });
      }),
    );

    render(
      <MemoryRouter initialEntries={['/bookings/bk-done-1']}>
        <AppShell />
      </MemoryRouter>,
    );

    expect(await screen.findByText('₹510')).toBeInTheDocument();
    expect(screen.getByText('Paid')).toBeInTheDocument();
    expect(screen.getByText(/Ramesh Yadav completed the hospital visit smoothly/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /download pdf receipt/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /call via app/i })).toBeDisabled();
  });
});
