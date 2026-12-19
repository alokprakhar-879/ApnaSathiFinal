import { useState } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  ClipboardCheck,
  KeyRound,
  Languages,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  BOOKING_STEPS,
  formatInrFromPaise,
  SAATHI_SERVICES,
  type ServiceCategory,
} from '@saathi/shared';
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
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { languageChosen, setLanguage } = useAccessibility();
  const [selectedService, setSelectedService] = useState<ServiceCategory>('hospital_visit');
  const [demoOtp, setDemoOtp] = useState('4827');
  const locale = i18n.language === 'hi' ? 'hi' : 'en';

  const activeServiceDef =
    SAATHI_SERVICES.find((s) => s.id === selectedService) ?? SAATHI_SERVICES[1]!;

  return (
    <main id="main-content">
      {/* Hero Section */}
      <section className="hero-section">
        <div className="container hero-grid">
          <div>
            <p
              className="saathi-pill-badge saathi-pill-badge--success"
              style={{ marginBottom: '1.25rem' }}
            >
              <ShieldCheck size={18} aria-hidden="true" />
              <span>{t('hero.eyebrow')}</span>
            </p>

            <h1 style={{ marginBottom: '1.15rem' }}>{t('hero.title')}</h1>

            <p className="hero-lead">{t('hero.subtitle')}</p>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.9rem' }}>
              <Button
                variant="action"
                icon={<UserCheck size={22} />}
                onClick={() => navigate('/login?role=request')}
              >
                {t('hero.requestHelpCta')}
              </Button>
              <Button
                variant="secondary"
                icon={<BadgeCheck size={22} />}
                onClick={() => navigate('/login?role=volunteer')}
              >
                {t('hero.helperCta')}
              </Button>
            </div>

            <div className="hero-trust-row">
              <span className="hero-trust-item">
                <BadgeCheck size={20} color="#166534" aria-hidden="true" />
                {t('trust.verified.title')}
              </span>
              <span className="hero-trust-item">
                <KeyRound size={20} color="#0F4C5C" aria-hidden="true" />
                {t('trust.otpDoor.title')}
              </span>
              <span className="hero-trust-item">
                <ClipboardCheck size={20} color="#A64B00" aria-hidden="true" />
                {t('trust.summary.title')}
              </span>
            </div>
          </div>

          {/* Sample Helper Card — sleek, zero nested box clutter */}
          <aside className="hero-preview-card" aria-label={t('hero.sampleCard.heading')}>
            <div className="hero-preview-card__top">
              <span
                style={{
                  fontWeight: 700,
                  color: 'var(--color-primary)',
                  fontSize: 'max(16px, 0.92rem)',
                }}
              >
                {t('hero.sampleCard.heading')}
              </span>
              <span className="saathi-pill-badge saathi-pill-badge--success">
                <BadgeCheck size={17} aria-hidden="true" />
                {t('hero.sampleCard.verifiedBadge')}
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.95rem' }}>
              <span className="helper-avatar" aria-hidden="true">
                RK
              </span>
              <div>
                <h2 style={{ fontSize: '1.35rem', marginBottom: '0.15rem' }}>
                  {t('hero.sampleCard.helperName')}
                </h2>
                <p style={{ margin: 0, color: 'var(--color-text-muted)', fontWeight: 600 }}>
                  {t('hero.sampleCard.serviceLabel')}
                </p>
              </div>
            </div>

            <div className="hero-preview-card__progress">
              <p
                style={{
                  fontWeight: 700,
                  fontSize: 'max(16px, 0.92rem)',
                  marginBottom: '0.65rem',
                  color: 'var(--color-text)',
                }}
              >
                {t('hero.sampleCard.progressTitle')}
              </p>
              <StatusStepper currentStep="confirm_otp" compact />
            </div>

            <div className="hero-preview-card__price">
              <div>
                <span
                  style={{
                    display: 'block',
                    fontSize: 'max(16px, 0.88rem)',
                    color: '#FBE4C8',
                    fontWeight: 700,
                  }}
                >
                  {t('hero.sampleCard.estimateLabel')}
                </span>
                <span style={{ fontSize: 'max(16px, 0.86rem)', color: 'rgba(255,255,255,0.86)' }}>
                  {t('pricing.payAfterVisit')}
                </span>
              </div>
              <strong className="tabular-nums" style={{ fontSize: '1.9rem', lineHeight: 1 }}>
                {formatInrFromPaise(34900, locale)}
              </strong>
            </div>
          </aside>
        </div>

        {/* First-visit language choice + one-time "not an emergency service" notice */}
        <div className="container" style={{ marginTop: '2rem' }}>
          {!languageChosen ? (
            <div
              role="region"
              aria-label={t('langPrompt.title')}
              className="notice-strip notice-strip--warm"
              style={{ marginBottom: '1rem' }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                <Languages size={24} color="#0F4C5C" aria-hidden="true" style={{ flexShrink: 0 }} />
                <div>
                  <strong style={{ display: 'block' }}>{t('langPrompt.title')}</strong>
                  <span style={{ color: 'var(--color-text-muted)' }}>
                    {t('langPrompt.subtitle')}
                  </span>
                </div>
              </div>
              <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap' }}>
                <Button variant="primary" onClick={() => setLanguage('hi', true)}>
                  हिंदी
                </Button>
                <Button variant="secondary" onClick={() => setLanguage('en', true)}>
                  English
                </Button>
              </div>
            </div>
          ) : null}

          <NotEmergencyNoticeCard />
        </div>
      </section>

      {/* Services Section */}
      <section id="services" className="section section--alt">
        <div className="container">
          <div className="section-header">
            <span className="section-header__eyebrow">{t('nav.services')}</span>
            <h2 style={{ marginBottom: '0.65rem' }}>{t('services.sectionTitle')}</h2>
            <p style={{ color: 'var(--color-text-muted)', marginBottom: 0 }}>
              {t('services.sectionSubtitle')}
            </p>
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

          <div className="estimate-summary-bar">
            <div style={{ display: 'grid', gap: '0.75rem' }}>
              <span className="saathi-pill-badge saathi-pill-badge--neutral" style={{ width: 'fit-content' }}>
                {t('services.selectedBadge')}
              </span>
              <h3 style={{ margin: 0, fontSize: '1.5rem' }}>{t(activeServiceDef.titleKey)}</h3>
              <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>
                {t(activeServiceDef.descriptionKey)}
              </p>
              <div style={{ marginTop: '0.25rem' }}>
                <Button
                  variant="action"
                  icon={<ArrowRight size={20} />}
                  onClick={() => navigate('/login?role=request')}
                >
                  {t('hero.requestHelpCta')}
                </Button>
              </div>
            </div>

            <PriceCard baseFeePaise={activeServiceDef.startingPricePaise} platformFeePaise={0} />
          </div>
        </div>
      </section>

      {/* Five Steps Section */}
      <section id="how-it-works" className="section">
        <div className="container">
          <div className="section-header">
            <span className="section-header__eyebrow">{t('nav.howItWorks')}</span>
            <h2 style={{ marginBottom: '0.65rem' }}>{t('steps.sectionTitle')}</h2>
            <p style={{ color: 'var(--color-text-muted)', marginBottom: 0 }}>
              {t('steps.sectionSubtitle')}
            </p>
          </div>

          <div className="steps-grid">
            {BOOKING_STEPS.map((step, index) => {
              const keyBase = step.labelKey.replace('.title', '');
              return (
                <div key={step.id} className="step-card">
                  <span className="step-card__num" aria-hidden="true">
                    {index + 1}
                  </span>
                  <h3 style={{ fontSize: '1.12rem', margin: 0 }}>{t(step.labelKey)}</h3>
                  <p style={{ margin: 0, color: 'var(--color-text-muted)', fontSize: 'max(16px, 0.94rem)' }}>
                    {t(`${keyBase}.detail`)}
                  </p>
                </div>
              );
            })}
          </div>

          <div className="otp-showcase">
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.65rem' }}>
                <span className="icon-medallion icon-medallion--teal" style={{ width: '48px', height: '48px' }}>
                  <KeyRound size={24} aria-hidden="true" />
                </span>
                <h3 style={{ margin: 0, fontSize: '1.35rem' }}>{t('steps.otpDemoLabel')}</h3>
              </div>
              <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>
                {t('trust.otpDoor.description')}
              </p>
            </div>
            <div
              style={{
                background: 'var(--color-surface-soft)',
                border: '1px solid var(--color-border)',
                borderRadius: '16px',
                padding: '1.35rem 1rem',
              }}
            >
              <OtpInput
                value={demoOtp}
                onChange={setDemoOtp}
                groupLabel={t('steps.otpDemoLabel')}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Trust Strip */}
      <section className="section section--alt">
        <div className="container">
          <div className="section-header">
            <h2 style={{ marginBottom: 0 }}>{t('trust.sectionTitle')}</h2>
          </div>
          <div className="cards-grid-3">
            <Card>
              <span className="icon-medallion icon-medallion--green" style={{ marginBottom: '1rem' }}>
                <BadgeCheck size={28} aria-hidden="true" />
              </span>
              <h3 style={{ marginBottom: '0.5rem' }}>{t('trust.verified.title')}</h3>
              <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>
                {t('trust.verified.description')}
              </p>
            </Card>
            <Card>
              <span className="icon-medallion icon-medallion--teal" style={{ marginBottom: '1rem' }}>
                <KeyRound size={28} aria-hidden="true" />
              </span>
              <h3 style={{ marginBottom: '0.5rem' }}>{t('trust.otpDoor.title')}</h3>
              <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>
                {t('trust.otpDoor.description')}
              </p>
            </Card>
            <Card>
              <span className="icon-medallion icon-medallion--warm" style={{ marginBottom: '1rem' }}>
                <ClipboardCheck size={28} aria-hidden="true" />
              </span>
              <h3 style={{ marginBottom: '0.5rem' }}>{t('trust.summary.title')}</h3>
              <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>
                {t('trust.summary.description')}
              </p>
            </Card>
          </div>
        </div>
      </section>

      {/* Closing CTA Banner */}
      <section id="become-helper" className="section">
        <div className="container">
          <div className="closing-banner">
            <h2>{t('closing.title')}</h2>
            <p>{t('closing.subtitle')}</p>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '1rem' }}>
              <Button variant="action" onClick={() => navigate('/login?role=request')}>
                {t('closing.primaryCta')}
              </Button>
              <button
                type="button"
                className="saathi-btn saathi-btn--on-dark-outline"
                onClick={() => navigate('/login?role=volunteer')}
              >
                {t('closing.secondaryCta')}
              </button>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
