import { StrictMode } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../i18n/index.js';
import { AppShell } from '../App.js';

describe('Authentication Flow & Stay Logged In', () => {
  beforeEach(async () => {
    localStorage.clear();
    await i18n.changeLanguage('en');
  });

  it('completes OAuth callback into post-login role selection and never stores tokens in localStorage', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/session')) {
        return new Response(JSON.stringify({ authenticated: false, user: null }), { status: 200 });
      }
      if (url.endsWith('/auth/callback')) {
        return new Response(
          JSON.stringify({
            authenticated: true,
            expiresAtEpochSec: Math.floor(Date.now() / 1000) + 3600,
            user: {
              sub: 'user-1',
              name: 'Meera Sharma',
              groups: [],
              authMethod: 'google',
            },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/auth/intent')) {
        return new Response(
          JSON.stringify({
            authenticated: true,
            user: {
              sub: 'user-1',
              name: 'Meera Sharma',
              groups: ['family'],
              selectedIntent: 'book_for_parent',
              authMethod: 'google',
            },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/auth/logout-all')) {
        return new Response(JSON.stringify({ authenticated: false, user: null }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });

    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter initialEntries={['/auth/callback?code=abc123&state=xyz789']}>
        <AppShell />
      </MemoryRouter>,
    );

    expect(await screen.findByText(/Namaste, Meera Sharma/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'I need help' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Book for my parent' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'I want to help' })).toBeInTheDocument();

    // Verify localStorage has zero auth tokens (only optional UI prefs may exist)
    expect(localStorage.getItem('saathi_access')).toBeNull();
    expect(localStorage.getItem('saathi_refresh')).toBeNull();
    expect(JSON.stringify(localStorage)).not.toContain('token');

    await user.click(screen.getByRole('button', { name: 'Book for my parent' }));
    expect(await screen.findByText(/Who is this for\?/i)).toBeInTheDocument();

    // Navigate back to welcome to verify Log out everywhere
    await user.click(screen.getByRole('link', { name: /saathi/i }));
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/auth/intent'),
      expect.objectContaining({ method: 'POST', credentials: 'include' }),
    );
  });

  it('shows friendly session expired notice when backend returns 401 SESSION_REVOKED', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({ authenticated: false, user: null, errorCode: 'SESSION_REVOKED' }),
          { status: 401 },
        ),
      ),
    );

    render(
      <MemoryRouter initialEntries={['/']}>
        <AppShell />
      </MemoryRouter>,
    );

    expect(
      await screen.findByText(/Your session has expired or was signed out/i),
    ).toBeInTheDocument();
  });

  it('exchanges single-use OAuth code only once under React StrictMode and navigates to /welcome', async () => {
    let callbackCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/auth/session')) {
          return new Response(JSON.stringify({ authenticated: false, user: null }), { status: 200 });
        }
        if (url.endsWith('/auth/callback')) {
          callbackCalls += 1;
          if (callbackCalls > 1) {
            return new Response(JSON.stringify({ errorCode: 'INVALID_GRANT' }), { status: 400 });
          }
          return new Response(
            JSON.stringify({
              authenticated: true,
              expiresAtEpochSec: Math.floor(Date.now() / 1000) + 3600,
              user: {
                sub: 'google-strict-1',
                name: 'Ankit Kumar',
                groups: [],
                authMethod: 'google',
              },
            }),
            { status: 200 },
          );
        }
        return new Response('{}', { status: 200 });
      }),
    );

    render(
      <StrictMode>
        <MemoryRouter initialEntries={['/auth/callback?code=strict-once-code&state=strict-state']}>
          <AppShell />
        </MemoryRouter>
      </StrictMode>,
    );

    expect(await screen.findByText(/Namaste, Ankit Kumar/i)).toBeInTheDocument();
    expect(callbackCalls).toBe(1);
  });
});
