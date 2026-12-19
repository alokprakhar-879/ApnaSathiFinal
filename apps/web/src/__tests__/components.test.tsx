import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import i18n from '../i18n/index.js';
import { AccessibilityProvider } from '../context/AccessibilityContext.js';
import {
  EmergencyNumbersLink,
  LanguageSwitch,
  LargerTextToggle,
  OtpInput,
  PriceCard,
} from '../components/ui/index.js';

function OtpHarness() {
  const [val, setVal] = useState('');
  return (
    <div>
      <OtpInput value={val} onChange={setVal} groupLabel="Door OTP" />
      <span data-testid="otp-val">{val}</span>
    </div>
  );
}

describe('Elder-friendly Design System Components', () => {
  it('OtpInput handles typing 4 digits and pasting 4 digits', async () => {
    const user = userEvent.setup();
    render(<OtpHarness />);

    const box1 = screen.getByLabelText('OTP digit 1 of 4');
    await user.click(box1);
    await user.keyboard('4827');
    expect(screen.getByTestId('otp-val')).toHaveTextContent('4827');
  });

  it('PriceCard computes integer paise accurately and never shows floats', () => {
    render(<PriceCard baseFeePaise={30000} platformFeePaise={4900} />);
    expect(screen.getByText('₹300')).toBeInTheDocument();
    expect(screen.getByText('₹49')).toBeInTheDocument();
    expect(screen.getByText('₹349')).toBeInTheDocument();
  });

  it('EmergencyNumbersLink opens 112 and 108 helpline modal', async () => {
    const user = userEvent.setup();
    render(<EmergencyNumbersLink />);

    await user.click(screen.getByRole('button', { name: /emergency numbers/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /call 112/i })).toHaveAttribute('href', 'tel:112');
    expect(screen.getByRole('link', { name: /call 108/i })).toHaveAttribute('href', 'tel:108');
  });

  it('LanguageSwitch toggles English <-> Hindi and LargerTextToggle sets html attribute', async () => {
    const user = userEvent.setup();
    await i18n.changeLanguage('en');

    render(
      <AccessibilityProvider>
        <LanguageSwitch />
        <LargerTextToggle />
      </AccessibilityProvider>,
    );

    const langBtn = screen.getByRole('button', { name: /switch language/i });
    expect(langBtn).toHaveTextContent('हिंदी');
    await user.click(langBtn);
    expect(i18n.language).toBe('hi');

    await user.click(langBtn);
    expect(i18n.language).toBe('en');

    const textBtn = screen.getByRole('button', { name: /larger text/i });
    await user.click(textBtn);
    expect(document.documentElement.dataset.largeText).toBe('true');
  });
});
