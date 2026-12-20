import { Info } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAccessibility } from '../../context/AccessibilityContext.js';
import { Button } from './Button.js';

/**
 * One-time "Saathi is not an emergency service" notice shown on first visit
 * and at the start of onboarding until acknowledged ("I understand").
 */
export function NotEmergencyNoticeCard() {
  const { t } = useTranslation();
  const { emergencyAcknowledged, acknowledgeEmergencyNotice } = useAccessibility();

  if (emergencyAcknowledged) {
    return null;
  }

  return (
    <div
      role="region"
      aria-label={t('notices.oneTimeTitle')}
      className="notice-strip notice-strip--emergency"
      style={{ marginBottom: '1.25rem' }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.85rem', maxWidth: '72ch' }}>
        <Info
          size={24}
          color="var(--color-error)"
          aria-hidden="true"
          style={{ flexShrink: 0, marginTop: '0.15rem' }}
        />
        <div>
          <strong style={{ display: 'block', fontSize: '1.05rem', marginBottom: '0.15rem' }}>
            {t('notices.oneTimeTitle')}
          </strong>
          <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>{t('notices.oneTimeBody')}</p>
        </div>
      </div>
      <Button variant="primary" onClick={acknowledgeEmergencyNotice}>
        {t('notices.ackButton')}
      </Button>
    </div>
  );
}
