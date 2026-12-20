import { useEffect, useState } from 'react';
import {
  BadgeCheck,
  ChevronRight,
  Languages,
  Loader2,
  LocateFixed,
  MapPin,
  PhoneCall,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  calculatePriceEstimate,
  encodeGeohash,
  formatInrFromPaise,
  INDIA_DEFAULT_PRICING_CONFIG,
  PATNA_SAMPLE_PLACES,
  type BookingRecord,
  type BookingServiceType,
  type GeoPoint,
  type PriceBreakdownResult,
} from '@saathi/shared';
import {
  createBookingDraft,
  fetchPriceEstimate,
  listElders,
  listMyBookings,
  requestHelperForBooking,
  reverseGeocodeLocation,
  suggestLocations,
  type PlaceSuggestion,
} from '../api/bookingApi.js';
import { Button, NotEmergencyNoticeCard, Toast } from '../components/ui/index.js';
import { useAccessibility } from '../context/AccessibilityContext.js';
import { useAuth } from '../context/AuthContext.js';
import { getCurrentPositionReliable } from '../hooks/getCurrentPositionReliable.js';

export function LandingPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { languageChosen, setLanguage, setEmergencySheetOpen } = useAccessibility();
  const locale = i18n.language === 'hi' ? 'hi' : 'en';

  // Uber-style instant booking state right on home screen
  const [audience, setAudience] = useState<'elder' | 'self'>('elder');
  const [serviceType, setServiceType] = useState<BookingServiceType>('hospital');
  const [durationHours, setDurationHours] = useState<number>(2);
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'upi'>('cash');

  const [pickupQuery, setPickupQuery] = useState('');
  const [pickupPoint, setPickupPoint] = useState<GeoPoint | null>(null);
  const [pickupSuggestions, setPickupSuggestions] = useState<PlaceSuggestion[]>([]);
  const [locating, setLocating] = useState(false);

  const [destQuery, setDestQuery] = useState('');
  const [destPoint, setDestPoint] = useState<GeoPoint | null>(null);
  const [destSuggestions, setDestSuggestions] = useState<PlaceSuggestion[]>([]);

  const [estimate, setEstimate] = useState<PriceBreakdownResult>(() =>
    calculatePriceEstimate(INDIA_DEFAULT_PRICING_CONFIG, {
      serviceType: 'hospital',
      durationMinutes: 120,
    }),
  );
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeBooking, setActiveBooking] = useState<BookingRecord | null>(null);

  // Live price estimate (local instant preview + server confirm)
  useEffect(() => {
    const durationMinutes =
      serviceType === 'errand' ? 60 : serviceType === 'fullday' ? 480 : Math.max(120, durationHours * 60);
    setEstimate(calculatePriceEstimate(INDIA_DEFAULT_PRICING_CONFIG, { serviceType, durationMinutes }));
    let cancelled = false;
    void fetchPriceEstimate({ serviceType, durationMinutes }).then((serverEst) => {
      if (!cancelled && serverEst) setEstimate(serverEst);
    });
    return () => {
      cancelled = true;
    };
  }, [serviceType, durationHours]);

  // Check active visit for signed-in users
  useEffect(() => {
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
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [user]);

  const searchPlaces = async (q: string): Promise<PlaceSuggestion[]> => {
    if (q.trim().length < 2) return [];
    const items = await suggestLocations(q);
    if (items.length > 0) return items;
    return PATNA_SAMPLE_PLACES.filter((p) =>
      p.text.toLowerCase().includes(q.toLowerCase()),
    ).map((p) => ({
      ...p,
      geohash: encodeGeohash(p.lat, p.lng, 7),
      source: 'local_fallback',
    }));
  };

  const handlePickupInput = async (val: string) => {
    setPickupQuery(val);
    setPickupPoint(null);
    setErrorMsg(null);
    setPickupSuggestions(await searchPlaces(val));
  };

  const handleDestInput = async (val: string) => {
    setDestQuery(val);
    setDestPoint(null);
    setErrorMsg(null);
    setDestSuggestions(await searchPlaces(val));
  };

  const handleUseGps = async () => {
    setLocating(true);
    setErrorMsg(null);
    try {
      const result = await getCurrentPositionReliable();
      if (!result.ok) {
        if (result.reason === 'denied') {
          setErrorMsg(t('booking.location.geoDeniedError'));
        } else if (result.reason === 'timeout') {
          setErrorMsg(t('booking.location.geoTimeoutError'));
        } else if (result.reason === 'insecure_context') {
          setErrorMsg(
            locale === 'hi'
              ? 'लोकेशन केवल HTTPS या localhost पर काम करती है। कृपया पता लिखें।'
              : 'Location only works on HTTPS or localhost. Please type your pickup address.',
          );
        } else {
          setErrorMsg(t('booking.location.geoUnsupportedError'));
        }
        return;
      }

      const { lat, lng } = result;
      const resolved = await reverseGeocodeLocation(lat, lng);
      const text = resolved?.text ?? `Pinned location (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
      const geohash = resolved?.geohash ?? encodeGeohash(lat, lng, 7);
      setPickupQuery(text);
      setPickupPoint({ text, lat, lng, geohash });
      setPickupSuggestions([]);
    } finally {
      setLocating(false);
    }
  };

  // Direct Uber-style booking right from the home page!
  const handleInstantRequest = async () => {
    setErrorMsg(null);

    if (!pickupQuery.trim()) {
      // Save chosen service/audience and open the full wizard cleanly
      try {
        sessionStorage.setItem(
          'saathi_booking_pref',
          JSON.stringify({ serviceType, forWhom: audience }),
        );
      } catch {}
      navigate(`/book?service=${serviceType}&for=${audience}`);
      return;
    }

    if (serviceType === 'hospital' && !destQuery.trim()) {
      setErrorMsg(t('booking.errors.missingDestination'));
      return;
    }

    setSubmitting(true);
    try {
      const pickup: GeoPoint = pickupPoint ?? {
        text: pickupQuery.trim(),
        lat: PATNA_SAMPLE_PLACES[0]!.lat,
        lng: PATNA_SAMPLE_PLACES[0]!.lng,
        geohash: encodeGeohash(PATNA_SAMPLE_PLACES[0]!.lat, PATNA_SAMPLE_PLACES[0]!.lng, 7),
      };
      const destination: GeoPoint | undefined = destQuery.trim()
        ? (destPoint ?? {
            text: destQuery.trim(),
            lat: PATNA_SAMPLE_PLACES[1]!.lat,
            lng: PATNA_SAMPLE_PLACES[1]!.lng,
            geohash: encodeGeohash(PATNA_SAMPLE_PLACES[1]!.lat, PATNA_SAMPLE_PLACES[1]!.lng, 7),
          })
        : undefined;
      const durationMinutes =
        serviceType === 'errand' ? 60 : serviceType === 'fullday' ? 480 : Math.max(120, durationHours * 60);

      let chosenElderId: string | undefined;
      let effectiveForWhom: 'self' | 'elder' = audience;
      if (audience === 'elder') {
        const elders = await listElders();
        if (elders[0]?.elderId) {
          chosenElderId = elders[0].elderId;
        } else {
          effectiveForWhom = 'self';
        }
      }

      const draft = await createBookingDraft({
        forWhom: effectiveForWhom,
        elderId: chosenElderId,
        serviceType,
        pickup,
        destination,
        scheduledMode: 'now',
        durationMinutes,
        paymentMethod,
      });

      if (!draft.ok || !draft.booking) {
        setErrorMsg(draft.message ?? t('booking.errors.generic'));
        return;
      }

      const requested = await requestHelperForBooking(draft.booking.id);
      if (!requested.ok || !requested.booking) {
        setErrorMsg(requested.message ?? t('booking.errors.generic'));
        return;
      }

      navigate(`/bookings/${requested.booking.id}`);
    } catch {
      setErrorMsg(t('booking.errors.generic'));
    } finally {
      setSubmitting(false);
    }
  };

  const serviceOptions: Array<{
    id: BookingServiceType;
    title: string;
    pricePaise: number;
  }> = [
    { id: 'errand', title: t('services.errands.title'), pricePaise: INDIA_DEFAULT_PRICING_CONFIG.errandFlatPaise },
    { id: 'hospital', title: t('services.hospital.title'), pricePaise: INDIA_DEFAULT_PRICING_CONFIG.hospitalBasePaise },
    { id: 'fullday', title: t('services.fullDay.title'), pricePaise: INDIA_DEFAULT_PRICING_CONFIG.fullDayFlatPaise },
  ];

  return (
    <main id="main-content">
      {/* Main Split Hero — Classical Serif + Uber-style Instant Booking */}
      <section className="uber-hero">
        <div className="container">
          {!languageChosen ? (
            <div
              role="region"
              aria-label={t('langPrompt.title')}
              className="notice-strip notice-strip--warm"
              style={{ marginBottom: '1.25rem' }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                <Languages size={22} color="var(--color-primary)" aria-hidden="true" />
                <strong>{t('langPrompt.title')}</strong>
              </div>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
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

          <div className="uber-hero__grid">
            {/* LEFT: Classical Headline + Direct Working Booking Widget */}
            <div>
              <span className="uber-hero__eyebrow">{t('brand.subtitle')} • Patna</span>
              <h1 style={{ marginBottom: '0.8rem' }}>{t('hero.title')}</h1>
              <p className="uber-hero__subtitle">{t('hero.subtitle')}</p>

              <div id="services" className="uber-widget" role="region" aria-label={t('booking.title')}>
                <div
                  className="uber-audience-tabs"
                  role="group"
                  aria-label={locale === 'hi' ? 'किसके लिए' : 'Booking for'}
                >
                  <button
                    type="button"
                    className="uber-audience-tab"
                    aria-pressed={audience === 'elder'}
                    onClick={() => setAudience('elder')}
                  >
                    {locale === 'hi' ? 'माता-पिता के लिए' : 'For my parent'}
                  </button>
                  <button
                    type="button"
                    className="uber-audience-tab"
                    aria-pressed={audience === 'self'}
                    onClick={() => setAudience('self')}
                  >
                    {locale === 'hi' ? 'मेरे लिए' : 'For me'}
                  </button>
                </div>

                <div className="uber-service-row" role="group" aria-label={t('services.sectionTitle')}>
                  {serviceOptions.map((svc) => (
                    <button
                      key={svc.id}
                      type="button"
                      className="uber-service-chip"
                      aria-pressed={serviceType === svc.id}
                      onClick={() => setServiceType(svc.id)}
                    >
                      <span className="uber-service-chip__name">{svc.title}</span>
                      <span className="uber-service-chip__price">
                        {formatInrFromPaise(svc.pricePaise, locale)}
                      </span>
                    </button>
                  ))}
                </div>

                <div className="uber-route-stack">
                  <div className="uber-input-wrap">
                    <span className="uber-input-dot" aria-hidden="true" />
                    <input
                      type="text"
                      className="uber-input-field"
                      placeholder={locale === 'hi' ? 'पिकअप पता लिखें (उदा. कंकड़बाग)' : 'Pickup location (e.g. Kankarbagh)'}
                      aria-label={locale === 'hi' ? 'पिकअप पता' : 'Pickup location'}
                      value={pickupQuery}
                      onChange={(e) => void handlePickupInput(e.target.value)}
                    />
                    <button
                      type="button"
                      className="uber-input-gps-btn"
                      aria-label={
                        locating
                          ? locale === 'hi'
                            ? 'लोकेशन खोजी जा रही है'
                            : 'Finding your location'
                          : locale === 'hi'
                            ? 'मेरा वर्तमान स्थान'
                            : 'Use current location'
                      }
                      title={locale === 'hi' ? 'मेरा वर्तमान स्थान' : 'Use current location'}
                      onClick={() => void handleUseGps()}
                      disabled={locating}
                    >
                      {locating ? (
                        <Loader2 size={20} className="saathi-spin" aria-hidden="true" />
                      ) : (
                        <LocateFixed size={20} aria-hidden="true" />
                      )}
                    </button>
                    {pickupSuggestions.length > 0 ? (
                      <div className="uber-suggestions" role="listbox">
                        {pickupSuggestions.map((item) => (
                          <button
                            key={item.text}
                            type="button"
                            className="uber-suggestion-btn"
                            onClick={() => {
                              setPickupQuery(item.text);
                              setPickupPoint(item);
                              setPickupSuggestions([]);
                            }}
                          >
                            <MapPin size={16} color="var(--color-primary)" aria-hidden="true" />
                            <span>{item.text}</span>
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>

                  {serviceType === 'hospital' || destQuery ? (
                    <div className="uber-input-wrap">
                      <span className="uber-input-dot uber-input-dot--dest" aria-hidden="true" />
                      <input
                        type="text"
                        className="uber-input-field"
                        placeholder={locale === 'hi' ? 'अस्पताल या गंतव्य (उदा. PMCH)' : 'Hospital or destination (e.g. PMCH)'}
                        aria-label={locale === 'hi' ? 'गंतव्य' : 'Destination'}
                        value={destQuery}
                        onChange={(e) => void handleDestInput(e.target.value)}
                      />
                      {destSuggestions.length > 0 ? (
                        <div className="uber-suggestions" role="listbox">
                          {destSuggestions.map((item) => (
                            <button
                              key={item.text}
                              type="button"
                              className="uber-suggestion-btn"
                              onClick={() => {
                                setDestQuery(item.text);
                                setDestPoint(item);
                                setDestSuggestions([]);
                              }}
                            >
                              <MapPin size={16} color="var(--color-amber)" aria-hidden="true" />
                              <span>{item.text}</span>
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                {serviceType === 'hospital' ? (
                  <div className="uber-duration-row">
                    <span style={{ color: 'var(--color-text-muted)', fontSize: 'max(16px, 0.88rem)', fontWeight: 700, marginRight: '0.25rem' }}>
                      {locale === 'hi' ? 'समय:' : 'Duration:'}
                    </span>
                    {[2, 3, 4].map((hrs) => (
                      <button
                        key={hrs}
                        type="button"
                        className="uber-dur-pill"
                        aria-pressed={durationHours === hrs}
                        onClick={() => setDurationHours(hrs)}
                      >
                        {hrs}h
                      </button>
                    ))}
                  </div>
                ) : null}

                <div className="uber-price-line">
                  <div>
                    <span style={{ display: 'block', fontSize: 'max(16px, 0.84rem)', color: 'var(--color-text-muted)', fontWeight: 700 }}>
                      {locale === 'hi' ? 'अनुमानित शुल्क • विज़िट के बाद भुगतान' : 'Upfront estimate • Pay after visit'}
                    </span>
                    <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.25rem' }}>
                      <button
                        type="button"
                        className="uber-dur-pill"
                        style={{ minHeight: '32px', padding: '0.15rem 0.65rem' }}
                        aria-pressed={paymentMethod === 'cash'}
                        onClick={() => setPaymentMethod('cash')}
                      >
                        {locale === 'hi' ? 'नकद' : 'Cash'}
                      </button>
                      <button
                        type="button"
                        className="uber-dur-pill"
                        style={{ minHeight: '32px', padding: '0.15rem 0.65rem' }}
                        aria-pressed={paymentMethod === 'upi'}
                        onClick={() => setPaymentMethod('upi')}
                      >
                        UPI
                      </button>
                    </div>
                  </div>
                  <strong className="tabular-nums" style={{ fontSize: '1.65rem', color: 'var(--color-primary)' }}>
                    {formatInrFromPaise(estimate.totalPaise, locale)}
                  </strong>
                </div>

                {errorMsg ? (
                  <Toast tone="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} />
                ) : null}

                <Button
                  variant="primary"
                  fullWidth
                  disabled={submitting}
                  onClick={() => void handleInstantRequest()}
                >
                  {submitting
                    ? t('booking.estimate.submitting')
                    : `${t('hero.requestHelpCta')} • ${formatInrFromPaise(estimate.totalPaise, locale)}`}
                </Button>
              </div>

              <div className="uber-helper-links">
                <button
                  type="button"
                  className="uber-text-link"
                  onClick={() => navigate(user ? '/volunteer/dashboard' : '/login?role=volunteer')}
                >
                  {t('hero.helperCta')}
                </button>
                <button
                  type="button"
                  className="uber-text-link uber-text-link--emergency"
                  onClick={() => setEmergencySheetOpen(true)}
                >
                  <PhoneCall size={16} aria-hidden="true" style={{ verticalAlign: 'middle', marginRight: '0.3rem' }} />
                  {t('emergency.linkLabel')} (112 / 108)
                </button>
              </div>
            </div>

            {/* RIGHT: Clean Classical Service-Zone Map + Verified Helper Preview */}
            <aside className="uber-map-card" aria-label={t('hero.sampleCard.heading')}>
              <svg
                viewBox="0 0 640 520"
                width="100%"
                height="100%"
                preserveAspectRatio="xMidYMid slice"
                aria-hidden="true"
                style={{ position: 'absolute', inset: 0 }}
              >
                <rect width="640" height="520" fill="#E6ECE7" />
                <rect x="28" y="34" width="165" height="108" rx="12" fill="#D5E2DA" />
                <rect x="220" y="34" width="190" height="108" rx="12" fill="#D5E2DA" />
                <rect x="436" y="34" width="176" height="108" rx="12" fill="#D5E2DA" />
                <rect x="28" y="170" width="225" height="132" rx="12" fill="#D5E2DA" />
                <rect x="280" y="170" width="165" height="132" rx="12" fill="#D5E2DA" />
                <rect x="472" y="170" width="140" height="132" rx="12" fill="#D5E2DA" />
                <rect x="28" y="330" width="195" height="150" rx="12" fill="#D5E2DA" />
                <rect x="250" y="330" width="362" height="150" rx="12" fill="#D5E2DA" />

                {/* Clean ivory arterial roads */}
                <path d="M0 156 H640" stroke="#FAF8F3" strokeWidth="16" />
                <path d="M0 316 H640" stroke="#FAF8F3" strokeWidth="14" />
                <path d="M206 0 V520" stroke="#FAF8F3" strokeWidth="14" />
                <path d="M458 0 V520" stroke="#FAF8F3" strokeWidth="12" />

                {/* Highlighted route */}
                <path
                  d="M150 265 L206 265 L206 156 L458 156 L510 112"
                  fill="none"
                  stroke="#0B4F44"
                  strokeWidth="5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />

                {/* Nearby verified helper dots */}
                <circle cx="150" cy="265" r="10" fill="#0B4F44" stroke="#FFFFFF" strokeWidth="3.5" />
                <circle cx="330" cy="156" r="7" fill="#0B4F44" stroke="#FFFFFF" strokeWidth="2.5" opacity="0.7" />
                <circle cx="290" cy="316" r="7" fill="#0B4F44" stroke="#FFFFFF" strokeWidth="2.5" opacity="0.7" />
                <circle cx="510" cy="112" r="11" fill="#C6922B" stroke="#073830" strokeWidth="3" />
              </svg>

              <div className="uber-map-floating-card">
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem' }}>
                  <span className="helper-avatar" aria-hidden="true">
                    RK
                  </span>
                  <div>
                    <strong style={{ display: 'block', fontSize: '1.08rem' }}>
                      {t('hero.sampleCard.helperName')}
                    </strong>
                    <span style={{ color: 'var(--color-text-muted)', fontSize: 'max(16px, 0.86rem)' }}>
                      {t('hero.sampleCard.serviceLabel')}
                    </span>
                  </div>
                </div>
                <span className="saathi-pill-badge saathi-pill-badge--success">
                  <BadgeCheck size={16} aria-hidden="true" />
                  {t('hero.sampleCard.verifiedBadge')}
                </span>
              </div>
            </aside>
          </div>
        </div>
      </section>

      {/* Active Visit strip — shown cleanly only when you have a live booking */}
      {activeBooking ? (
        <section style={{ padding: '0 0 2rem' }}>
          <div className="container">
            <div className="active-status-strip">
              <div>
                <strong style={{ display: 'block', fontSize: '1.08rem' }}>
                  {t('liveStatus.title')}: {t(`booking.service.${activeBooking.serviceType}.title`)}
                </strong>
                <span style={{ color: 'var(--color-text-muted)' }}>{activeBooking.pickup.text}</span>
              </div>
              <Button
                variant="primary"
                icon={<ChevronRight size={18} />}
                onClick={() => navigate(`/bookings/${activeBooking.id}`)}
              >
                {t('myBookings.status.' + activeBooking.status)}
              </Button>
            </div>
          </div>
        </section>
      ) : null}

      {/* Minimal Classical 3-Pillar Section — ONLY required trust details */}
      <section id="how-it-works" className="classical-section">
        <div className="container">
          <div style={{ maxWidth: '640px', marginBottom: '2rem' }}>
            <h2 style={{ marginBottom: '0.45rem' }}>{t('trust.sectionTitle')}</h2>
            <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>
              {t('emergency.notEmergencyNotice')} {t('footer.paymentNote')}
            </p>
          </div>

          <div className="classical-pillars">
            <div className="classical-pillar">
              <span className="classical-pillar__num">01</span>
              <h3 style={{ marginBottom: '0.4rem' }}>{t('trust.verified.title')}</h3>
              <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>
                {t('trust.verified.description')}
              </p>
            </div>
            <div className="classical-pillar">
              <span className="classical-pillar__num">02</span>
              <h3 style={{ marginBottom: '0.4rem' }}>{t('trust.otpDoor.title')}</h3>
              <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>
                {t('trust.otpDoor.description')}
              </p>
            </div>
            <div className="classical-pillar">
              <span className="classical-pillar__num">03</span>
              <h3 style={{ marginBottom: '0.4rem' }}>{t('trust.summary.title')}</h3>
              <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>
                {t('trust.summary.description')}
              </p>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
