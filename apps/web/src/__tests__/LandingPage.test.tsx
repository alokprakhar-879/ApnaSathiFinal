import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../i18n/index.js';
import { AppShell } from '../App.js';

describe('LandingPage', () => {
  beforeEach(async () => {
    localStorage.clear();
    await i18n.changeLanguage('en');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ authenticated: false, user: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );
  });

  it('renders hero, services, 5 steps, trust strip, and emergency notice without forbidden word', async () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/']}>
        <AppShell />
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole('heading', { name: "Be there for them, even when you can't." }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /request help/i }).length).toBeGreaterThanOrEqual(
      1,
    );
    expect(screen.getByRole('button', { name: /i'm a helper/i })).toBeInTheDocument();
    expect(screen.getByText('Ramesh Kulkarni')).toBeInTheDocument();
    expect(screen.getByText('ID & Police Verified')).toBeInTheDocument();

    expect(screen.getByRole('heading', { name: 'Errands' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Hospital visit' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Full day of help' })).toBeInTheDocument();

    expect(screen.getByText('Verified helpers')).toBeInTheDocument();
    expect(screen.getByText('OTP at the door')).toBeInTheDocument();
    expect(screen.getByText('Visit summary')).toBeInTheDocument();
    expect(
      screen.getAllByText(/Saathi is not an emergency service/i).length,
    ).toBeGreaterThanOrEqual(2);

    // Ensure the forbidden emergency acronym never appears anywhere in rendered DOM
    expect(container.textContent?.toUpperCase()).not.toContain('SOS');
  });

  it('switches entire landing page to Hindi via Menu cleanly', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/']}>
        <AppShell />
      </MemoryRouter>,
    );

    await user.click(await screen.findByRole('button', { name: 'Menu' }));
    const menuDialog = await screen.findByRole('dialog', { name: 'Menu & settings' });
    await user.click(within(menuDialog).getByRole('button', { name: 'हिंदी' }));

    expect(
      screen.getByRole('heading', { name: 'जब आप पास न हों, तब भी उनका साथ निभाएं।' }),
    ).toBeInTheDocument();
  });
});
