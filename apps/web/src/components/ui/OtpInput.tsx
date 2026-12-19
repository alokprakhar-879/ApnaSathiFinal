import { useRef, type ClipboardEvent, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

export interface OtpInputProps {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  readOnly?: boolean;
  groupLabel: string;
}

export function OtpInput({
  value,
  onChange,
  disabled = false,
  readOnly = false,
  groupLabel,
}: OtpInputProps) {
  const { t } = useTranslation();
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const digits = Array.from({ length: 4 }, (_, i) => value[i] ?? '');

  const setDigitAt = (index: number, char: string) => {
    const arr = [...digits];
    arr[index] = char;
    onChange(arr.join('').slice(0, 4));
  };

  const handleKeyDown = (index: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (readOnly || disabled) return;
    if (e.key === 'Backspace') {
      if (digits[index]) {
        setDigitAt(index, '');
      } else if (index > 0) {
        setDigitAt(index - 1, '');
        refs.current[index - 1]?.focus();
      }
      e.preventDefault();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      refs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < 3) {
      refs.current[index + 1]?.focus();
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    if (readOnly || disabled) return;
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 4);
    if (pasted.length > 0) {
      e.preventDefault();
      onChange(pasted);
      const focusIdx = Math.min(3, pasted.length);
      refs.current[focusIdx]?.focus();
    }
  };

  return (
    <div className="otp-group" role="group" aria-label={groupLabel}>
      {digits.map((digit, index) => (
        <input
          key={index}
          ref={(el) => {
            refs.current[index] = el;
          }}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={1}
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          aria-label={t('a11y.otpDigit', { index: index + 1 })}
          className="otp-box"
          value={digit}
          disabled={disabled}
          readOnly={readOnly}
          onKeyDown={(e) => handleKeyDown(index, e)}
          onPaste={handlePaste}
          onChange={(e) => {
            if (readOnly || disabled) return;
            const cleaned = e.target.value.replace(/\D/g, '');
            const nextChar = cleaned.slice(-1);
            setDigitAt(index, nextChar);
            if (nextChar && index < 3) {
              refs.current[index + 1]?.focus();
            }
          }}
        />
      ))}
    </div>
  );
}
