import { Info } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAccessibility } from '../../context/AccessibilityContext.js';
import { Button } from './Button.js';
import { Card } from './Card.js';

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
    <Card
      role="region"
      aria-label={t('notices.oneTimeTitle')}
      style={{
        borderColor: 'var(--color-error)',
        backgroundColor: 'var(--color-highlight)',
        marginBottom: '1.25rem',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', marginBottom: '0.85rem' }}>
        <Info size={24} color="#B3261E" aria-hidden="true" style={{ flexShrink: 0, marginTop: '0.15rem' }} />
        <div>
          <h2 style={{ fontSize: '1.2rem', marginBottom: '0.25rem' }}>{t('notices.oneTimeTitle')}</h2>
          <p style={{ margin: 0, color: 'var(--color-text)' }}>{t('notices.oneTimeBody')}</p>
        </div>
      </div>
      <Button variant="primary" onClick={acknowledgeEmergencyNotice}>
        {t('notices.ackButton')}
      </Button>
    </Card>
  );
}
