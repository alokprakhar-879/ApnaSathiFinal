import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../i18n/index.js';
import { AppShell } from '../App.js';

describe('Compact Header, Menu Focus Trap, Preferences & Emergency Sheet', () => {
  beforeEach(async () => {
    localStorage.clear();
    await i18n.changeLanguage('en');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ authenticated: false, user: null }), { status: 200 }),
      ),
    );
  });

  it('renders compact header without old orange utility strip and opens Emergency bottom sheet from phone icon', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <MemoryRouter initialEntries={['/']}>
        <AppShell />
      </MemoryRouter>,
    );

    expect(container.querySelector('.utility-strip')).toBeNull();
    expect(container.querySelector('.compact-header')).not.toBeNull();

    const header = container.querySelector('header.compact-header');
    expect(header).not.toBeNull();

    const phoneBtn = await within(header as HTMLElement).findByRole('button', {
      name: 'Emergency numbers',
    });
    await user.click(phoneBtn);

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Saathi is not an emergency service.');
    expect(screen.getByRole('link', { name: /call 112/i })).toHaveAttribute('href', 'tel:112');
    expect(screen.getByRole('link', { name: /call 108/i })).toHaveAttribute('href', 'tel:108');
    expect(screen.getByRole('link', { name: /call 0612-2300088/i })).toHaveAttribute(
      'href',
      'tel:06122300088',
    );
  });

  it('opens Menu, traps focus inside Menu, returns focus to Menu button on Escape, and persists language/text-size/contrast', async () => {
    const user = userEvent.setup();
    const { unmount } = render(
      <MemoryRouter initialEntries={['/']}>
        <AppShell />
      </MemoryRouter>,
    );

    const menuBtn = await screen.findByRole('button', { name: 'Menu' });
    expect(menuBtn).toHaveAttribute('aria-expanded', 'false');
    expect(menuBtn).toHaveAttribute('aria-controls', 'saathi-nav-menu');

    await user.click(menuBtn);
    expect(menuBtn).toHaveAttribute('aria-expanded', 'true');

    const menuDialog = await screen.findByRole('dialog', { name: 'Menu & settings' });
    expect(menuDialog).toBeInTheDocument();

    // First focusable element (Close button) gets focus automatically; Shift+Tab wraps to last element inside Menu
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(menuDialog.contains(document.activeElement)).toBe(true);

    // Change Text Size -> Extra large, High contrast -> On, Language -> हिंदी
    await user.click(within(menuDialog).getByRole('button', { name: 'Extra large' }));
    await user.click(within(menuDialog).getByRole('button', { name: 'On' }));
    await user.click(within(menuDialog).getByRole('button', { name: 'हिंदी' }));

    expect(document.documentElement.dataset.textScale).toBe('xlarge');
    expect(document.documentElement.dataset.highContrast).toBe('true');
    expect(document.documentElement.lang).toBe('hi');

    // Escape closes Menu and returns focus to Menu button
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'मेनू और सेटिंग्स' })).not.toBeInTheDocument();
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'मेनू' }));
    });

    // Unmount and remount -> settings persist from device storage
    unmount();
    render(
      <MemoryRouter initialEntries={['/']}>
        <AppShell />
      </MemoryRouter>,
    );
    expect(document.documentElement.dataset.textScale).toBe('xlarge');
    expect(document.documentElement.dataset.highContrast).toBe('true');
    expect(document.documentElement.lang).toBe('hi');
  });

  it('shows first-visit language prompt and one-time notice once until acknowledged', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/']}>
        <AppShell />
      </MemoryRouter>,
    );

    expect(await screen.findByRole('region', { name: 'Choose your language' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'English' }));
    expect(screen.queryByRole('region', { name: 'Choose your language' })).not.toBeInTheDocument();

    const noticeCard = screen.getByRole('region', { name: 'Important notice before you begin' });
    expect(noticeCard).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'I understand' }));
    expect(
      screen.queryByRole('region', { name: 'Important notice before you begin' }),
    ).not.toBeInTheDocument();
  });
});
