import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BadgeCheck,
  CalendarDays,
  ChevronRight,
  ClipboardCheck,
  HeartPulse,
  KeyRound,
  Languages,
  PhoneCall,
  Pill,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Stethoscope,
  Sun,
  UserCheck,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  BOOKING_STEPS,
  formatInrFromPaise,
  INDIA_DEFAULT_PRICING_CONFIG,
  SAATHI_SERVICES,
  type BookingRecord,
  type ServiceCategory,
} from '@saathi/shared';
import { listMyBookings } from '../api/bookingApi.js';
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
import { useAuth } from '../context/AuthContext.js';

export function LandingPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { languageChosen, setLanguage, setEmergencySheetOpen } = useAccessibility();
  const [selectedService, setSelectedService] = useState<ServiceCategory>('hospital_visit');
  const [audience, setAudience] = useState<'self' | 'parent'>('parent');
  const [demoOtp, setDemoOtp] = useState('4729');
  const [activeBooking, setActiveBooking] = useState<BookingRecord | null>(null);

  const locale = i18n.language === 'hi' ? 'hi' : 'en';
  const activeServiceDef =
    SAATHI_SERVICES.find((s) => s.id === selectedService) ?? SAATHI_SERVICES[1]!;

  useEffect(() => {
    if (!user) {
      setActiveBooking(null);
      return;
    }
    let cancelled = false;
    void listMyBookings()
      .then((list) => {
        if (cancelled) return;
        const active = list.find(
          (b) =>
            b.status !== 'COMPLETED' &&
            b.status !== 'CANCELLED' &&
            b.status !== 'NO_VOLUNTEER_FOUND',
        );
        setActiveBooking(active ?? null);
      })
      .catch(() => {
        // Non-blocking on landing page
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  const mapCategoryToBookingService = (cat: ServiceCategory): 'errand' | 'hospital' | 'fullday' => {
    if (cat === 'errands') return 'errand';
    if (cat === 'full_day') return 'fullday';
    return 'hospital';
  };

  const openBooking = (
    targetRole: 'request' | 'volunteer' = 'request',
    serviceOverride?: ServiceCategory,
  ) => {
    if (targetRole === 'request') {
      const chosenSvc = mapCategoryToBookingService(serviceOverride ?? selectedService);
      const chosenFor = audience === 'self' ? 'self' : 'elder';
      try {
        sessionStorage.setItem(
          'saathi_booking_pref',
          JSON.stringify({ serviceType: chosenSvc, forWhom: chosenFor }),
        );
      } catch {
        // Ignore storage errors
      }
      if (user) {
        navigate(`/book?service=${chosenSvc}&for=${chosenFor}`);
        return;
      }
      navigate(`/login?role=request`);
      return;
    }
    if (user) {
      navigate('/volunteer/dashboard');
      return;
    }
    navigate(`/login?role=volunteer`);
  };

  return (
    <main id="main-content">
      {/* Top Action Banners + 4-Card Quick Services (Image 1 layout) */}
      <section className="section" style={{ paddingBottom: '1.25rem' }}>
        <div className="container">
          {/* Split Red Emergency Helplines + Deep Teal Book a Helper banners */}
          <div className="action-banner-row">
            <button
              type="button"
              className="action-banner action-banner--emergency"
              onClick={() => setEmergencySheetOpen(true)}
            >
              <div>
                <span className="action-banner__title">{t('emergency.linkLabel')}</span>
                <span className="action-banner__subtitle">
                  {t('emergency.notEmergencyNotice')} 112 / 108
                </span>
              </div>
              <span className="action-banner__icon" aria-hidden="true">
                <AlertTriangle size={30} />
              </span>
            </button>

            <button
              type="button"
              className="action-banner action-banner--book"
              onClick={() => openBooking('request')}
            >
              <div>
                <span className="action-banner__title">{t('nav.requestHelp')}</span>
                <span className="action-banner__subtitle">
                  {t('services.errands.title')}, {t('services.hospital.title')},{' '}
                  {t('services.fullDay.title')}
                </span>
              </div>
              <span className="action-banner__icon" aria-hidden="true">
                <UserCheck size={30} />
              </span>
            </button>
          </div>

          {/* 4-column Quick Service Cards with Real System Pricing */}
          <div className="quick-services-grid" role="region" aria-label={t('services.sectionTitle')}>
            <button
              type="button"
              className={`quick-service-card ${selectedService === 'errands' ? 'quick-service-card--selected' : ''}`}
              onClick={() => {
                setSelectedService('errands');
                openBooking('request', 'errands');
              }}
            >
              <div className="quick-service-card__top">
                <ShoppingBag size={26} aria-hidden="true" />
                <span className="quick-service-card__price">
                  {formatInrFromPaise(INDIA_DEFAULT_PRICING_CONFIG.errandFlatPaise, locale)} /{' '}
                  {locale === 'hi' ? 'ट्रिप' : 'trip'}
                </span>
              </div>
              <span className="quick-service-card__title">{t('services.errands.title')}</span>
              <p className="quick-service-card__desc">{t('services.errands.description')}</p>
            </button>

            <button
              type="button"
              className={`quick-service-card ${selectedService === 'hospital_visit' ? 'quick-service-card--selected' : ''}`}
              onClick={() => {
                setSelectedService('hospital_visit');
                openBooking('request', 'hospital_visit');
              }}
            >
              <div className="quick-service-card__top">
                <Stethoscope size={26} aria-hidden="true" />
                <span className="quick-service-card__price">
                  {formatInrFromPaise(INDIA_DEFAULT_PRICING_CONFIG.hospitalBasePaise, locale)} / 2h
                </span>
              </div>
              <span className="quick-service-card__title">{t('services.hospital.title')}</span>
              <p className="quick-service-card__desc">{t('services.hospital.description')}</p>
            </button>

            <button
              type="button"
              className={`quick-service-card ${selectedService === 'full_day' ? 'quick-service-card--selected' : ''}`}
              onClick={() => {
                setSelectedService('full_day');
                openBooking('request', 'full_day');
              }}
            >
              <div className="quick-service-card__top">
                <CalendarDays size={26} aria-hidden="true" />
                <span className="quick-service-card__price">
                  {formatInrFromPaise(INDIA_DEFAULT_PRICING_CONFIG.fullDayFlatPaise, locale)} / 8h
                </span>
              </div>
              <span className="quick-service-card__title">{t('services.fullDay.title')}</span>
              <p className="quick-service-card__desc">{t('services.fullDay.description')}</p>
            </button>

            <button
              type="button"
              className="quick-service-card quick-service-card--urgent"
              onClick={() => setEmergencySheetOpen(true)}
            >
              <div className="quick-service-card__top" style={{ color: 'var(--color-error)' }}>
                <HeartPulse size={26} aria-hidden="true" />
                <span
                  className="quick-service-card__price"
                  style={{ background: 'var(--color-error-bg)', color: 'var(--color-error)' }}
                >
                  112 / 108
                </span>
              </div>
              <span className="quick-service-card__title">{t('emergency.linkLabel')}</span>
              <p className="quick-service-card__desc">{t('emergency.notEmergencyNotice')}</p>
            </button>
          </div>

          {/* Active Visit & Status strip (Image 1) */}
          <div style={{ marginTop: '1.75rem' }}>
            <h2 style={{ fontSize: '1.35rem', marginBottom: '0.75rem' }}>
              {t('liveStatus.title')}
            </h2>
            {activeBooking ? (
              <div className="active-status-strip">
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.9rem' }}>
                  <span className="helper-avatar" aria-hidden="true">
                    {(activeBooking.elderName ?? 'SA').slice(0, 2).toUpperCase()}
                  </span>
                  <div>
                    <strong style={{ display: 'block', fontSize: '1.08rem' }}>
                      {t(`booking.service.${activeBooking.serviceType}.title`)}
                      {activeBooking.elderName ? ` • ${activeBooking.elderName}` : ''}
                    </strong>
                    <span style={{ color: 'var(--color-text-muted)' }}>
                      {activeBooking.pickup.text}
                    </span>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                  <span className="saathi-pill-badge saathi-pill-badge--success">
                    {t(`myBookings.status.${activeBooking.status}`)}
                  </span>
                  <Button
                    variant="primary"
                    icon={<ChevronRight size={18} />}
                    onClick={() => navigate(`/bookings/${activeBooking.id}`)}
                  >
                    {t('liveStatus.title')}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="active-status-strip">
                <div>
                  <strong style={{ display: 'block', fontSize: '1.08rem', marginBottom: '0.15rem' }}>
                    {locale === 'hi' ? 'अभी कोई सक्रिय विज़िट नहीं है' : 'No active visits right now'}
                  </strong>
                  <span style={{ color: 'var(--color-text-muted)' }}>
                    {locale === 'hi'
                      ? 'किराना, दवाइयां या अस्पताल के साथ के लिए सत्यापित सहयोगी बुक करें।'
                      : 'Need groceries, medicines, or hospital accompaniment? Book a verified local helper anytime.'}
                  </span>
                </div>
                <Button variant="primary" onClick={() => openBooking('request')}>
                  {t('hero.requestHelpCta')}
                </Button>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* First-visit language choice + one-time "not an emergency service" notice */}
      <div className="container" style={{ marginBottom: '0.5rem' }}>
        {!languageChosen ? (
          <div
            role="region"
            aria-label={t('langPrompt.title')}
            className="notice-strip notice-strip--warm"
            style={{ marginBottom: '1rem' }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
              <Languages size={24} color="#0B4F44" aria-hidden="true" style={{ flexShrink: 0 }} />
              <div>
                <strong style={{ display: 'block' }}>{t('langPrompt.title')}</strong>
                <span style={{ color: 'var(--color-text-muted)' }}>{t('langPrompt.subtitle')}</span>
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

      {/* Client Home Featured Section (Image 2 emerald greeting + pastel 2x2 + sample helper card) */}
      <section className="section" style={{ paddingTop: '1rem' }}>
        <div className="container client-hero-grid">
          <div className="emerald-greeting-card">
            <div>
              <p
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.45rem',
                  fontWeight: 700,
                  fontSize: 'max(16px, 0.88rem)',
                  color: '#F6C358',
                  marginBottom: '0.8rem',
                }}
              >
                <ShieldCheck size={18} aria-hidden="true" />
                <span>{t('hero.eyebrow')}</span>
              </p>

              <h1>{t('hero.title')}</h1>
              <p className="emerald-greeting-card__lead">{t('hero.subtitle')}</p>
            </div>

            <div style={{ display: 'grid', gap: '0.9rem' }}>
              <div
                className="audience-switch"
                role="group"
                aria-label={locale === 'hi' ? 'किसके लिए' : 'Booking for'}
              >
                <button
                  type="button"
                  className="audience-switch__btn"
                  aria-pressed={audience === 'self'}
                  onClick={() => setAudience('self')}
                >
                  {locale === 'hi' ? 'मेरे लिए' : 'For me'}
                </button>
                <button
                  type="button"
                  className="audience-switch__btn"
                  aria-pressed={audience === 'parent'}
                  onClick={() => setAudience('parent')}
                >
                  {locale === 'hi' ? 'माता-पिता के लिए' : 'For my parent'}
                </button>
              </div>

              <button
                type="button"
                className="amber-cta-bar"
                onClick={() => openBooking('request')}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
                  <span className="amber-cta-bar__icon" aria-hidden="true">
                    <Plus size={22} />
                  </span>
                  <div>
                    <strong style={{ display: 'block', fontSize: '1.12rem' }}>
                      {t('services.hospital.title')} •{' '}
                      {t('services.fromPrice', {
                        price: formatInrFromPaise(
                          INDIA_DEFAULT_PRICING_CONFIG.hospitalBasePaise,
                          locale,
                        ),
                      })}
                    </strong>
                    <span style={{ fontSize: 'max(16px, 0.88rem)', opacity: 0.82 }}>
                      {audience === 'parent'
                        ? locale === 'hi'
                          ? 'माता-पिता के लिए सुरक्षित साथ'
                          : 'Verified companion for your parents'
                        : locale === 'hi'
                          ? 'आपके लिए घर से अस्पताल तक साथ'
                          : 'Doorstep pickup to OPD & safe return'}
                    </span>
                  </div>
                </div>
                <ChevronRight size={24} aria-hidden="true" style={{ flexShrink: 0 }} />
              </button>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem' }}>
                <Button
                  variant="action"
                  icon={<UserCheck size={20} />}
                  onClick={() => openBooking('request')}
                >
                  {t('hero.requestHelpCta')}
                </Button>
                <button
                  type="button"
                  className="saathi-btn saathi-btn--on-dark-outline"
                  onClick={() => openBooking('volunteer')}
                >
                  <BadgeCheck size={20} aria-hidden="true" />
                  <span>{t('hero.helperCta')}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Right column: Pastel 2x2 quick tiles + Sample helper preview (Image 2) */}
          <div style={{ display: 'grid', gap: '1rem', alignContent: 'start' }}>
            <div className="pastel-grid-2x2">
              <button
                type="button"
                className="pastel-tile pastel-tile--pink"
                onClick={() => {
                  setSelectedService('errands');
                  openBooking('request', 'errands');
                }}
              >
                <Pill size={24} color="var(--color-error)" aria-hidden="true" />
                <div>
                  <strong style={{ display: 'block', fontSize: '1.05rem' }}>
                    {locale === 'hi' ? 'दवाई लाना' : 'Medicine pickup'}
                  </strong>
                  <span style={{ color: 'var(--color-text-muted)', fontSize: 'max(16px, 0.86rem)' }}>
                    {formatInrFromPaise(INDIA_DEFAULT_PRICING_CONFIG.errandFlatPaise, locale)}
                  </span>
                </div>
              </button>

              <button
                type="button"
                className="pastel-tile pastel-tile--blue"
                onClick={() => {
                  setSelectedService('errands');
                  openBooking('request', 'errands');
                }}
              >
                <ShoppingBag size={24} color="#175A9E" aria-hidden="true" />
                <div>
                  <strong style={{ display: 'block', fontSize: '1.05rem' }}>
                    {t('services.errands.title')}
                  </strong>
                  <span style={{ color: 'var(--color-text-muted)', fontSize: 'max(16px, 0.86rem)' }}>
                    {locale === 'hi' ? 'बाज़ार और किराना' : 'Groceries & local tasks'}
                  </span>
                </div>
              </button>

              <button
                type="button"
                className="pastel-tile pastel-tile--lavender"
                onClick={() => {
                  setSelectedService('full_day');
                  openBooking('request', 'full_day');
                }}
              >
                <BadgeCheck size={24} color="#5B3FA8" aria-hidden="true" />
                <div>
                  <strong style={{ display: 'block', fontSize: '1.05rem' }}>
                    {locale === 'hi' ? 'साथ और देखभाल' : 'Companionship'}
                  </strong>
                  <span style={{ color: 'var(--color-text-muted)', fontSize: 'max(16px, 0.86rem)' }}>
                    {locale === 'hi' ? 'घर या बाहर साथ' : 'Calm daytime support'}
                  </span>
                </div>
              </button>

              <button
                type="button"
                className="pastel-tile pastel-tile--mint"
                onClick={() => {
                  setSelectedService('full_day');
                  openBooking('request', 'full_day');
                }}
              >
                <Sun size={24} color="#0E6B47" aria-hidden="true" />
                <div>
                  <strong style={{ display: 'block', fontSize: '1.05rem' }}>
                    {t('services.fullDay.title')}
                  </strong>
                  <span style={{ color: 'var(--color-text-muted)', fontSize: 'max(16px, 0.86rem)' }}>
                    {formatInrFromPaise(INDIA_DEFAULT_PRICING_CONFIG.fullDayFlatPaise, locale)}
                  </span>
                </div>
              </button>
            </div>

            {/* Sample Helper Card (preserves test content cleanly) */}
            <Card aria-label={t('hero.sampleCard.heading')}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '0.75rem',
                  flexWrap: 'wrap',
                  marginBottom: '0.85rem',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem' }}>
                  <span className="helper-avatar" aria-hidden="true">
                    RK
                  </span>
                  <div>
                    <h2 style={{ fontSize: '1.2rem', margin: 0 }}>
                      {t('hero.sampleCard.helperName')}
                    </h2>
                    <span style={{ color: 'var(--color-text-muted)', fontSize: 'max(16px, 0.88rem)' }}>
                      {t('hero.sampleCard.serviceLabel')}
                    </span>
                  </div>
                </div>
                <span className="saathi-pill-badge saathi-pill-badge--success">
                  <BadgeCheck size={16} aria-hidden="true" />
                  {t('hero.sampleCard.verifiedBadge')}
                </span>
              </div>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '0.75rem',
                  background: 'var(--color-primary)',
                  color: '#FFFFFF',
                  padding: '0.85rem 1.1rem',
                  borderRadius: '14px',
                }}
              >
                <span style={{ fontWeight: 700, fontSize: 'max(16px, 0.9rem)', color: '#F6C358' }}>
                  {t('hero.sampleCard.estimateLabel')}
                </span>
                <strong className="tabular-nums" style={{ fontSize: '1.45rem' }}>
                  {formatInrFromPaise(34900, locale)}
                </strong>
              </div>
            </Card>

            <button
              type="button"
              className="emergency-outline-pill"
              onClick={() => setEmergencySheetOpen(true)}
            >
              <PhoneCall size={20} aria-hidden="true" />
              <span>{t('emergency.linkLabel')} • 112 • 108</span>
            </button>
          </div>
        </div>
      </section>

      {/* Services Section */}
      <section id="services" className="section section--alt">
        <div className="container">
          <div className="section-header">
            <span className="section-header__eyebrow">{t('nav.services')}</span>
            <h2 style={{ marginBottom: '0.5rem' }}>{t('services.sectionTitle')}</h2>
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
            <div style={{ display: 'grid', gap: '0.65rem' }}>
              <span
                className="saathi-pill-badge saathi-pill-badge--neutral"
                style={{ width: 'fit-content' }}
              >
                {t('services.selectedBadge')}
              </span>
              <h3 style={{ margin: 0, fontSize: '1.45rem' }}>{t(activeServiceDef.titleKey)}</h3>
              <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>
                {t(activeServiceDef.descriptionKey)}
              </p>
              <div style={{ marginTop: '0.25rem' }}>
                <Button
                  variant="primary"
                  icon={<ArrowRight size={20} />}
                  onClick={() => openBooking('request')}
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
            <h2 style={{ marginBottom: '0.5rem' }}>{t('steps.sectionTitle')}</h2>
            <p style={{ color: 'var(--color-text-muted)', marginBottom: 0 }}>
              {t('steps.sectionSubtitle')}
            </p>
          </div>

          <StatusStepper currentStep="confirm_otp" />

          <div className="steps-grid" style={{ marginTop: '1.25rem' }}>
            {BOOKING_STEPS.map((step, index) => {
              const keyBase = step.labelKey.replace('.title', '');
              return (
                <div key={step.id} className="step-card">
                  <span className="step-card__num" aria-hidden="true">
                    {index + 1}
                  </span>
                  <h3 style={{ fontSize: '1.1rem', margin: 0 }}>{t(step.labelKey)}</h3>
                  <p style={{ margin: 0, color: 'var(--color-text-muted)', fontSize: 'max(16px, 0.92rem)' }}>
                    {t(`${keyBase}.detail`)}
                  </p>
                </div>
              );
            })}
          </div>

          <div className="otp-showcase">
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.6rem' }}>
                <span className="icon-medallion icon-medallion--teal" style={{ width: '48px', height: '48px' }}>
                  <KeyRound size={24} aria-hidden="true" />
                </span>
                <h3 style={{ margin: 0, fontSize: '1.3rem' }}>{t('steps.otpDemoLabel')}</h3>
              </div>
              <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>
                {t('trust.otpDoor.description')}
              </p>
            </div>
            <div
              style={{
                background: 'var(--color-primary-deep)',
                borderRadius: '18px',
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
              <span className="icon-medallion icon-medallion--green" style={{ marginBottom: '0.9rem' }}>
                <BadgeCheck size={26} aria-hidden="true" />
              </span>
              <h3 style={{ marginBottom: '0.45rem' }}>{t('trust.verified.title')}</h3>
              <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>
                {t('trust.verified.description')}
              </p>
            </Card>
            <Card>
              <span className="icon-medallion icon-medallion--teal" style={{ marginBottom: '0.9rem' }}>
                <KeyRound size={26} aria-hidden="true" />
              </span>
              <h3 style={{ marginBottom: '0.45rem' }}>{t('trust.otpDoor.title')}</h3>
              <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>
                {t('trust.otpDoor.description')}
              </p>
            </Card>
            <Card>
              <span className="icon-medallion icon-medallion--warm" style={{ marginBottom: '0.9rem' }}>
                <ClipboardCheck size={26} aria-hidden="true" />
              </span>
              <h3 style={{ marginBottom: '0.45rem' }}>{t('trust.summary.title')}</h3>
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
              <Button variant="action" onClick={() => openBooking('request')}>
                {t('closing.primaryCta')}
              </Button>
              <button
                type="button"
                className="saathi-btn saathi-btn--on-dark-outline"
                onClick={() => openBooking('volunteer')}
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
