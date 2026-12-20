import { AlertTriangle, FileText } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { LEGAL_DOC_VERSIONS } from '@saathi/shared';
import { Card, Toast } from '../components/ui/index.js';

export function LegalDocumentPage({ docType }: { docType: 'terms' | 'privacy' | 'volunteer' }) {
  const { t } = useTranslation();

  const title =
    docType === 'terms'
      ? t('legal.termsTitle')
      : docType === 'privacy'
        ? t('legal.privacyTitle')
        : t('legal.volunteerTitle');

  const version =
    docType === 'terms'
      ? LEGAL_DOC_VERSIONS.terms
      : docType === 'privacy'
        ? LEGAL_DOC_VERSIONS.privacy
        : LEGAL_DOC_VERSIONS.volunteerAgreement;

  return (
    <main id="main-content" className="section">
      <div className="container" style={{ maxWidth: '820px', display: 'grid', gap: '1.25rem' }}>
        <Toast tone="warning" message={t('legal.draftBanner')} />

        <Card>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '0.5rem' }}>
            <FileText size={26} color="var(--color-primary)" aria-hidden="true" />
            <h1 style={{ margin: 0 }}>{title}</h1>
          </div>
          <p style={{ fontWeight: 700, color: 'var(--color-primary)' }}>
            {t('legal.versionLabel', { version })}
          </p>

          <p>
            Saathi (Apno Saath) connects elders and their families with verified local companions
            for errands, hospital accompaniment, and daytime assistance.{' '}
            <strong>{t('emergency.notEmergencyNotice')}</strong>
          </p>

          <ul>
            <li>Volunteers provide mobility, errands, and administrative companionship only.</li>
            <li>No medical diagnosis, no medicine dosage advice; prescription medicines require a valid prescription.</li>
            <li>Never share or request banking PINs, passwords, or banking OTPs.</li>
            <li>Pay per booking via Cash or UPI; bills for groceries/medicines require receipt photos.</li>
          </ul>
        </Card>

        <Card highlight>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.4rem' }}>
            <AlertTriangle size={22} color="#8A5A00" aria-hidden="true" />
            <h2 style={{ margin: 0, fontSize: '1.3rem' }}>{t('legal.insuranceTitle')}</h2>
          </div>
          <p style={{ margin: 0 }}>{t('legal.insuranceBody')}</p>
        </Card>
      </div>
    </main>
  );
}
