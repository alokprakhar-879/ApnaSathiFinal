import { Type } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAccessibility } from '../../context/AccessibilityContext.js';

export function LargerTextToggle() {
  const { t } = useTranslation();
  const { largeText, toggleLargeText } = useAccessibility();

  return (
    <button
      type="button"
      className="tap-control"
      onClick={toggleLargeText}
      aria-pressed={largeText}
      aria-label={t('a11y.largerText')}
    >
      <Type size={20} aria-hidden="true" />
      <span>{largeText ? t('a11y.largerTextOn') : t('a11y.largerTextOff')}</span>
    </button>
  );
}
