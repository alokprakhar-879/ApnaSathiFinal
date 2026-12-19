import { ShieldAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { EmergencyNumbersLink } from '../ui/index.js';

export function SiteFooter() {
  const { t } = useTranslation();

  return (
    <footer
      style={{
        backgroundColor: 'var(--color-surface)',
        borderTop: '2px solid var(--color-border)',
        padding: '2.5rem 0',
        marginTop: '2rem',
      }}
    >
      <div
        className="container"
        style={{
          display: 'grid',
          gap: '1.25rem',
        }}
      >
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '1rem',
            padding: '1rem 1.25rem',
            borderRadius: '16px',
            backgroundColor: 'var(--color-highlight)',
            border: '2px solid var(--color-error)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
            <ShieldAlert size={24} color="#B3261E" aria-hidden="true" />
            <strong>{t('footer.notEmergency')}</strong>
          </div>
          <EmergencyNumbersLink />
        </div>

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            gap: '0.75rem',
            color: 'var(--color-text-muted)',
          }}
        >
          <span>{t('footer.rights')}</span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem' }}>
            <Link to="/legal/terms">{t('legal.termsTitle')}</Link>
            <Link to="/legal/privacy">{t('legal.privacyTitle')}</Link>
            <Link to="/legal/volunteer-agreement">{t('legal.volunteerTitle')}</Link>
            <Link to="/privacy">{t('privacy.title')}</Link>
          </div>
          <strong>{t('footer.paymentNote')}</strong>
        </div>
      </div>
    </footer>
  );
}
