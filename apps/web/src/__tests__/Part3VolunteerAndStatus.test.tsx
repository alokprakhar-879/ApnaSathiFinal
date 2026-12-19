import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../i18n/index.js';
import { AppShell } from '../App.js';

describe('Part 3 Volunteer Dashboard & Live Booking Status', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('shows accepted helper card with verified badge, ETA, and family share button on /bookings/:id', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/auth/session')) {
          return new Response(JSON.stringify({ authenticated: true, user: { sub: 'u1', name: 'Meera', groups: ['family'], authMethod: 'google' } }), { status: 200 });
        }
        if (url.endsWith('/bookings/bk-1/live-status')) {
          return new Response(
            JSON.stringify({
              statusView: {
                bookingId: 'bk-1',
                status: 'ACCEPTED',
                serviceType: 'hospital',
                pickupText: 'Kankarbagh, Patna',
                assignedVolunteer: {
                  volunteerId: 'v1',
                  name: 'Ramesh Yadav',
                  verifiedBadge: true,
                  rating: 4.9,
                  etaMinutes: 10,
                  lastLocation: { text: 'Patna', lat: 25.5955, lng: 85.1412, geohash: 'tus9977' },
                },
                estimatedTotalPaise: 20000,
                currency: 'INR',
                updatedAtIso: '2026-12-18T10:00:00Z',
              },
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/bookings/bk-1/share')) {
          return new Response(
            JSON.stringify({ token: 'tok123', sharePath: '/share/tok123', expiresAtIso: '2026-12-19T10:00:00Z' }),
            { status: 201 },
          );
        }
        return new Response('{}', { status: 200 });
      }),
    );

    render(
      <MemoryRouter initialEntries={['/bookings/bk-1']}>
        <AppShell />
      </MemoryRouter>,
    );

    expect(await screen.findByText(/Ramesh Yadav accepted/i)).toBeInTheDocument();
    expect(screen.getByText(/ID & Police Verified/i)).toBeInTheDocument();
    expect(screen.getByText(/ETA ~10 min/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /share status with family/i }));
    expect(await screen.findByText(/\/share\/tok123/i)).toBeInTheDocument();
  });
});
