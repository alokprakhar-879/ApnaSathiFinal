import { useState } from 'react';
import {
  BadgeCheck,
  ClipboardCheck,
  KeyRound,
  Languages,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { BOOKING_STEPS, SAATHI_SERVICES, type ServiceCategory } from '@saathi/shared';
import {
  Button,
  Card,
  NotEmergencyNoticeCard,
  OtpInput,
  PriceCard,
  ServiceTile,
  StatusStepper,
} from '../components/ui/index.js';
import { useAccessibility } from '../context/AccessibilityContext.js';

export function LandingPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { languageChosen, setLanguage } = useAccessibility();
  const [selectedService, setSelectedService] = useState<ServiceCategory>('hospital_visit');
  const [demoOtp, setDemoOtp] = useState('4827');

  const activeServiceDef =
    SAATHI_SERVICES.find((s) => s.id === selectedService) ?? SAATHI_SERVICES[1]!;

  return (
    <main id="main-content">
      {/* Hero Section */}
      <section className="section">
        <div className="container hero-grid">
          <div>
            <p
              className="saathi-pill-badge saathi-pill-badge--success"
              style={{ marginBottom: '1rem' }}
            >
              <ShieldCheck size={18} aria-hidden="true" />
              <span>{t('hero.eyebrow')}</span>
            </p>

            <h1>{t('hero.title')}</h1>

            <p
              style={{
                fontSize: '1.15rem',
                color: 'var(--color-text-muted)',
                marginBottom: '1.75rem',
              }}
            >
              {t('hero.subtitle')}
            </p>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem' }}>
              <Button
                variant="action"
                icon={<UserCheck size={22} />}
                onClick={() => navigate('/login?role=request')}
              >
                {t('hero.requestHelpCta')}
              </Button>
              <Button
                variant="primary"
                icon={<BadgeCheck size={22} />}
                onClick={() => navigate('/login?role=volunteer')}
              >
                {t('hero.helperCta')}
              </Button>
            </div>
          </div>

          {/* Sample Helper Card */}
          <Card highlight aria-label={t('hero.sampleCard.heading')}>
            <p
              style={{
                fontWeight: 700,
                color: 'var(--color-primary)',
                marginBottom: '0.75rem',
              }}
            >
              {t('hero.sampleCard.heading')}
            </p>

            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '0.75rem',
                marginBottom: '1rem',
              }}
            >
              <div>
                <h2 style={{ fontSize: '1.45rem', marginBottom: '0.2rem' }}>
                  {t('hero.sampleCard.helperName')}
                </h2>
                <p style={{ margin: 0, color: 'var(--color-text-muted)', fontWeight: 600 }}>
                  {t('hero.sampleCard.serviceLabel')}
                </p>
              </div>
              <span className="saathi-pill-badge saathi-pill-badge--success">
                <BadgeCheck size={18} aria-hidden="true" />
                {t('hero.sampleCard.verifiedBadge')}
              </span>
            </div>

            <div style={{ marginBottom: '1rem' }}>
              <p style={{ fontWeight: 700, marginBottom: '0.5rem' }}>
                {t('hero.sampleCard.progressTitle')}
              </p>
              <StatusStepper currentStep="confirm_otp" compact />
            </div>

            <PriceCard
              title={t('hero.sampleCard.estimateLabel')}
              baseFeePaise={30000}
              platformFeePaise={4900}
            />
          </Card>
        </div>

        {/* First-visit language choice + one-time "not an emergency service" notice */}
        <div className="container" style={{ marginTop: '1.5rem' }}>
          {!languageChosen ? (
            <Card
              highlight
              role="region"
              aria-label={t('langPrompt.title')}
              style={{
                marginBottom: '1.25rem',
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '1rem',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                <Languages size={24} color="#0F4C5C" aria-hidden="true" />
                <div>
                  <strong style={{ display: 'block' }}>{t('langPrompt.title')}</strong>
                  <span style={{ color: 'var(--color-text-muted)' }}>{t('langPrompt.subtitle')}</span>
                </div>
              </div>
              <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                <Button variant="primary" onClick={() => setLanguage('hi', true)}>
                  हिंदी
                </Button>
                <Button variant="secondary" onClick={() => setLanguage('en', true)}>
                  English
                </Button>
              </div>
            </Card>
          ) : null}

          <NotEmergencyNoticeCard />
        </div>
      </section>

      {/* Services Section */}
      <section id="services" className="section section--alt">
        <div className="container">
          <div style={{ maxWidth: '700px', marginBottom: '2rem' }}>
            <h2>{t('services.sectionTitle')}</h2>
            <p style={{ color: 'var(--color-text-muted)' }}>{t('services.sectionSubtitle')}</p>
          </div>

          <div className="cards-grid-3">
            {SAATHI_SERVICES.map((service) => (
              <ServiceTile
                key={service.id}
                service={service}
                selected={selectedService === service.id}
                onSelect={(id) => setSelectedService(id)}
              />
            ))}
          </div>

          <div style={{ marginTop: '1.5rem', maxWidth: '480px' }}>
            <PriceCard
              baseFeePaise={activeServiceDef.startingPricePaise}
              platformFeePaise={0}
            />
          </div>
        </div>
      </section>

      {/* Five Steps Section */}
      <section id="how-it-works" className="section">
        <div className="container">
          <div style={{ maxWidth: '740px', marginBottom: '2rem' }}>
            <h2>{t('steps.sectionTitle')}</h2>
            <p style={{ color: 'var(--color-text-muted)' }}>{t('steps.sectionSubtitle')}</p>
          </div>

          <StatusStepper currentStep="confirm_otp" />

          <div className="steps-grid" style={{ marginTop: '1.5rem' }}>
            {BOOKING_STEPS.map((step) => {
              const keyBase = step.labelKey.replace('.title', '');
              return (
                <Card key={step.id}>
                  <h3 style={{ fontSize: '1.15rem', marginBottom: '0.5rem' }}>
                    {t(step.labelKey)}
                  </h3>
                  <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>
                    {t(`${keyBase}.detail`)}
                  </p>
                </Card>
              );
            })}
          </div>

          <Card style={{ marginTop: '1.75rem', maxWidth: '520px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '0.75rem' }}>
              <KeyRound size={24} color="#0F4C5C" aria-hidden="true" />
              <h3 style={{ margin: 0 }}>{t('steps.otpDemoLabel')}</h3>
            </div>
            <OtpInput
              value={demoOtp}
              onChange={setDemoOtp}
              groupLabel={t('steps.otpDemoLabel')}
            />
          </Card>
        </div>
      </section>

      {/* Trust Strip */}
      <section className="section section--alt">
        <div className="container">
          <h2>{t('trust.sectionTitle')}</h2>
          <div className="cards-grid-3" style={{ marginTop: '1.5rem' }}>
            <Card>
              <BadgeCheck size={32} color="#1B6B3A" aria-hidden="true" />
              <h3 style={{ marginTop: '0.75rem' }}>{t('trust.verified.title')}</h3>
              <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>
                {t('trust.verified.description')}
              </p>
            </Card>
            <Card>
              <KeyRound size={32} color="#0F4C5C" aria-hidden="true" />
              <h3 style={{ marginTop: '0.75rem' }}>{t('trust.otpDoor.title')}</h3>
              <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>
                {t('trust.otpDoor.description')}
              </p>
            </Card>
            <Card>
              <ClipboardCheck size={32} color="#A64B00" aria-hidden="true" />
              <h3 style={{ marginTop: '0.75rem' }}>{t('trust.summary.title')}</h3>
              <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>
                {t('trust.summary.description')}
              </p>
            </Card>
          </div>
        </div>
      </section>

      {/* Closing CTA */}
      <section id="become-helper" className="section">
        <div className="container">
          <Card highlight style={{ textAlign: 'center', padding: '2.5rem 1.5rem' }}>
            <h2>{t('closing.title')}</h2>
            <p
              style={{
                maxWidth: '640px',
                marginInline: 'auto',
                color: 'var(--color-text-muted)',
                marginBottom: '1.5rem',
              }}
            >
              {t('closing.subtitle')}
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '1rem' }}>
              <Button variant="action" onClick={() => navigate('/login?role=request')}>
                {t('closing.primaryCta')}
              </Button>
              <Button variant="primary" onClick={() => navigate('/login?role=volunteer')}>
                {t('closing.secondaryCta')}
              </Button>
            </div>
          </Card>
        </div>
      </section>
    </main>
  );
}
