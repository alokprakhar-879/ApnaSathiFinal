import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../i18n/index.js';
import { AppShell } from '../App.js';

describe('Booking Flow & My Bookings (Part 2)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
  });

  it(
    'walks from Who is this for -> Service -> Location -> When -> Dark PriceCard -> Looking for a helper nearby',
    async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/session')) {
        return new Response(
          JSON.stringify({
            authenticated: true,
            user: { sub: 'u1', name: 'Meera', groups: ['family'], authMethod: 'google' },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/elders')) {
        return new Response(
          JSON.stringify({
            elders: [{ elderId: 'e1', ownerUserId: 'u1', displayName: 'Maa', age: 72, preferredLanguage: 'hi' }],
          }),
          { status: 200 },
        );
      }
      if (url.includes('/location/suggest')) {
        return new Response(
          JSON.stringify({
            suggestions: [
              { text: 'PMCH Hospital, Patna', lat: 25.6209, lng: 85.1617, geohash: 'tugn2r7', source: 'cache' },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/bookings/estimate')) {
        return new Response(
          JSON.stringify({
            estimate: {
              currency: 'INR',
              serviceType: 'hospital',
              estimatedDurationMinutes: 120,
              basePaise: 20000,
              extraHoursCount: 0,
              extraHoursPaise: 0,
              distanceKm: 0,
              distancePaise: 0,
              waitingMinutes: 0,
              waitingPaise: 0,
              surchargePaise: 0,
              subtotalPaise: 20000,
              commissionBasisPoints: 0,
              commissionPaise: 0,
              totalPaise: 20000,
              receiptsExtraNoteKey: 'pricing.receiptsExtraNote',
            },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/bookings')) {
        return new Response(
          JSON.stringify({
            booking: {
              id: 'bk-test-123',
              createdBy: 'u1',
              forWhom: 'elder',
              elderId: 'e1',
              elderName: 'Maa',
              serviceType: 'hospital',
              pickup: { text: 'Kankarbagh, Patna', lat: 25.5941, lng: 85.1376, geohash: 'tugn0b4' },
              destination: { text: 'PMCH Hospital, Patna', lat: 25.6209, lng: 85.1617, geohash: 'tugn2r7' },
              scheduledMode: 'scheduled',
              status: 'DRAFT',
              priceEstimate: { totalPaise: 20000 },
              currency: 'INR',
              paymentMethod: 'cash',
              version: 1,
              createdAtIso: '2026-12-18T10:00:00Z',
              updatedAtIso: '2026-12-18T10:00:00Z',
            },
          }),
          { status: 201 },
        );
      }
      if (url.endsWith('/bookings/bk-test-123/request')) {
        return new Response(
          JSON.stringify({
            booking: { id: 'bk-test-123', status: 'SEARCHING', version: 2 },
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter initialEntries={['/book']}>
        <AppShell />
      </MemoryRouter>,
    );

    // Step 1: Who is this for
    expect(await screen.findByRole('heading', { name: 'Who is this for?' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /continue/i }));

    // Step 2: Service type
    expect(await screen.findByRole('heading', { name: 'What help is needed?' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /continue/i }));

    // Step 3: Location
    expect(await screen.findByRole('heading', { name: 'Where should the helper come?' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Pickup address'), 'Kankarbagh');
    await user.type(screen.getByLabelText('Destination address'), 'PMCH');
    await user.click(screen.getByRole('button', { name: /continue/i }));

    // Step 4: When
    expect(await screen.findByRole('heading', { name: 'When do you need help?' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /continue/i }));

    // Step 5: Dark PriceCard Estimate
    expect(await screen.findByRole('heading', { name: 'Check your upfront estimate' })).toBeInTheDocument();
    expect(screen.getByText('₹200')).toBeInTheDocument();
    expect(screen.getByText(/Medicines and other bills are extra/i)).toBeInTheDocument();
    expect(screen.getByText(/Pay by cash or UPI after the visit/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Request helper' }));

    // Step 6: Live booking status screen (Part 3)
    expect(await screen.findByRole('heading', { name: 'Looking for a helper nearby' })).toBeInTheDocument();
  },
  15000,
  );

  it('auto-offers friendly geolocation prompt on pickup, reverse-geocodes coordinates, shows draggable pin + geohash', async () => {
    const user = userEvent.setup();
    const getCurrentPositionMock = vi.fn((success: PositionCallback) => {
      success({
        coords: {
          latitude: 25.5941,
          longitude: 85.1376,
          accuracy: 10,
          altitude: null,
          altitudeAccuracy: null,
          heading: null,
          speed: null,
          toJSON: () => ({}),
        },
        timestamp: Date.now(),
        toJSON: () => ({}),
      } as GeolocationPosition);
    });
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: getCurrentPositionMock },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/auth/session')) {
          return new Response(JSON.stringify({ authenticated: true, user: { sub: 'u1', name: 'Meera', groups: ['family'], authMethod: 'google' } }), { status: 200 });
        }
        if (url.endsWith('/elders')) {
          return new Response(JSON.stringify({ elders: [{ elderId: 'e1', ownerUserId: 'u1', displayName: 'Maa', age: 72, preferredLanguage: 'hi' }] }), { status: 200 });
        }
        if (url.endsWith('/location/reverse')) {
          const parsed = JSON.parse(String(init?.body ?? '{}')) as { lat: number; lng: number };
          return new Response(
            JSON.stringify({
              location: {
                text: `Near Kankarbagh Main Road, Patna (${parsed.lat.toFixed(4)})`,
                lat: parsed.lat,
                lng: parsed.lng,
                geohash: 'tus9977',
                source: 'amazon_location',
              },
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/bookings/estimate')) {
          return new Response(JSON.stringify({ estimate: { totalPaise: 20000, basePaise: 20000, extraHoursCount: 0, extraHoursPaise: 0, distanceKm: 0, distancePaise: 0, waitingMinutes: 0, waitingPaise: 0, surchargePaise: 0, subtotalPaise: 20000, commissionBasisPoints: 0, commissionPaise: 0, currency: 'INR', serviceType: 'hospital', estimatedDurationMinutes: 120, receiptsExtraNoteKey: 'pricing.receiptsExtraNote' } }), { status: 200 });
        }
        return new Response('{}', { status: 200 });
      }),
    );

    render(
      <MemoryRouter initialEntries={['/book']}>
        <AppShell />
      </MemoryRouter>,
    );

    // Step 1 -> Step 2 -> Step 3
    await user.click(await screen.findByRole('button', { name: /continue/i }));
    await user.click(await screen.findByRole('button', { name: /continue/i }));

    // Friendly explanation auto-offered BEFORE calling browser geolocation
    expect(await screen.findByText('May we use your current location?')).toBeInTheDocument();
    expect(getCurrentPositionMock).not.toHaveBeenCalled();

    // Large "Use my current location" button is visible
    expect(screen.getByRole('button', { name: /use my current location/i })).toBeInTheDocument();

    // User allows -> geolocation called with high accuracy & timeout -> reverse geocoded -> draggable pin shown
    await user.click(screen.getByRole('button', { name: /allow & find my location/i }));
    expect(getCurrentPositionMock).toHaveBeenCalledWith(
      expect.any(Function),
      expect.any(Function),
      expect.objectContaining({ enableHighAccuracy: true, timeout: 10000 }),
    );

    expect(await screen.findByDisplayValue(/Near Kankarbagh Main Road, Patna/i)).toBeInTheDocument();
    expect(screen.getByTestId('interactive-pin-map')).toBeInTheDocument();
    expect(screen.getByText(/tus9977/)).toBeInTheDocument();

    // Fine-tuning pin updates coordinates via reverse geocode
    await user.click(screen.getByRole('button', { name: /move pin north/i }));
    expect(await screen.findByDisplayValue(/25\.5956/)).toBeInTheDocument();
  });
});
