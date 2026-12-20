import { HeartHandshake, ShieldAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { EmergencyNumbersLink } from '../ui/index.js';

export function SiteFooter() {
  const { t } = useTranslation();

  return (
    <footer className="site-footer">
      <div className="container site-footer__grid">
        <div className="notice-strip notice-strip--emergency">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <ShieldAlert size={24} color="var(--color-error)" aria-hidden="true" style={{ flexShrink: 0 }} />
            <strong>{t('footer.notEmergency')}</strong>
          </div>
          <EmergencyNumbersLink />
        </div>

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '1.25rem 2rem',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
            <span className="brand-logo__mark" style={{ width: '36px', height: '36px' }}>
              <HeartHandshake size={20} aria-hidden="true" />
            </span>
            <div>
              <strong style={{ display: 'block', color: 'var(--color-primary)', fontSize: '1.05rem' }}>
                {t('brand.name')}
              </strong>
              <span style={{ color: 'var(--color-text-muted)', fontSize: 'max(16px, 0.9rem)' }}>
                {t('footer.paymentNote')}
              </span>
            </div>
          </div>

          <nav className="site-footer__links" aria-label="Footer navigation">
            <Link to="/legal/terms">{t('legal.termsTitle')}</Link>
            <Link to="/legal/privacy">{t('legal.privacyTitle')}</Link>
            <Link to="/legal/volunteer-agreement">{t('legal.volunteerTitle')}</Link>
            <Link to="/privacy">{t('privacy.title')}</Link>
          </nav>
        </div>

        <div className="site-footer__meta">
          <span style={{ fontSize: 'max(16px, 0.9rem)' }}>{t('footer.rights')}</span>
        </div>
      </div>
    </footer>
  );
}
