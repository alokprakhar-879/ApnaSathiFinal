import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../i18n/index.js';
import { AppShell } from '../App.js';

describe('Part 5 Admin Panel, Legal Drafts & Privacy UI', () => {
  beforeEach(async () => {
    localStorage.clear();
    await i18n.changeLanguage('en');
  });

  it('renders Legal Terms draft banner & insurance placeholder', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ authenticated: false, user: null }), { status: 200 })),
    );

    render(
      <MemoryRouter initialEntries={['/legal/terms']}>
        <AppShell />
      </MemoryRouter>,
    );

    expect(await screen.findByText('DRAFT, REQUIRES LEGAL REVIEW')).toBeInTheDocument();
    expect(screen.getByText(/Insurance & Liability \(Placeholder\)/i)).toBeInTheDocument();
  });

  it('renders Admin Verification Queue with Rekognition score and audited ID doc viewer', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/session')) {
        return new Response(JSON.stringify({ authenticated: true, user: { sub: 'admin-1', name: 'Admin', groups: ['admin'], authMethod: 'google' } }), { status: 200 });
      }
      if (url.endsWith('/admin/volunteers/pending')) {
        return new Response(
          JSON.stringify({
            queue: [
              {
                volunteer: {
                  volunteerId: 'v-pending-1',
                  name: 'Kavita Devi',
                  status: 'pending',
                  servicesOffered: ['errand'],
                  languages: ['hi'],
                },
                kyc: {
                  volunteerId: 'v-pending-1',
                  idDocumentS3Key: 'kyc/v-pending-1/id.jpg',
                  selfieS3Key: 'kyc/v-pending-1/selfie.jpg',
                  rekognition: { similarityScore: 95.2, suggestedPass: true },
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/admin/volunteers/v-pending-1/docs')) {
        return new Response(
          JSON.stringify({
            kyc: { volunteerId: 'v-pending-1' },
            idDocumentUrl: 'https://s3/id.jpg?presigned',
            selfieUrl: 'https://s3/selfie.jpg?presigned',
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/admin/volunteers/v-pending-1/decision')) {
        return new Response(JSON.stringify({ volunteer: { volunteerId: 'v-pending-1', status: 'verified' } }), { status: 200 });
      }
      if (url.endsWith('/admin/config')) {
        return new Response(
          JSON.stringify({
            pricing: { version: 1, config: { countryCode: 'IN', zone: 'default', errandFlatPaise: 8000 } },
            dispatch: { rounds: [] },
            emergencyNumbers: [],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter initialEntries={['/admin']}>
        <AppShell />
      </MemoryRouter>,
    );

    expect(await screen.findByText(/Kavita Devi \(PENDING\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Rekognition face similarity: 95.2%/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /View ID & Selfie/i }));
    expect(await screen.findByText(/Document access logged to AuditLog/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Approve \(Verify\)/i }));
    expect(await screen.findByText(/marked VERIFIED/i)).toBeInTheDocument();
  });

  it('renders Privacy & Health page with DPDP data export and account deletion', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/auth/session')) {
          return new Response(JSON.stringify({ authenticated: true, user: { sub: 'u1', name: 'Asha', groups: ['client'], authMethod: 'google' } }), { status: 200 });
        }
        if (url.endsWith('/privacy/delete-account')) {
          return new Response(
            JSON.stringify({
              deleted: true,
              retainedExceptions: ['Completed payment & tax receipt records are retained per statutory law.'],
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );

    render(
      <MemoryRouter initialEntries={['/privacy']}>
        <AppShell />
      </MemoryRouter>,
    );

    expect(await screen.findByRole('heading', { name: 'Privacy, Consent & Health Profile' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Delete my account and data/i }));
    const toast = await screen.findByRole('status');
    expect(toast).toHaveTextContent(/Completed payment & tax receipt records are retained/i);
  });
});
