import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  HeartHandshake,
  LocateFixed,
  MapPin,
  Search,
  ShoppingBag,
  Sun,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  calculatePriceEstimate,
  encodeGeohash,
  INDIA_DEFAULT_PRICING_CONFIG,
  PATNA_SAMPLE_PLACES,
  type BookingRecord,
  type BookingServiceType,
  type ElderProfile,
  type GeoPoint,
  type PaymentMethod,
  type PriceBreakdownResult,
  type VisitReason,
} from '@saathi/shared';
import {
  createBookingDraft,
  createElder,
  fetchPriceEstimate,
  listElders,
  requestHelperForBooking,
  reverseGeocodeLocation,
  suggestLocations,
  type PlaceSuggestion,
} from '../api/bookingApi.js';
import { Button, Card, InteractivePinMap, NotEmergencyNoticeCard, PriceCard, Toast } from '../components/ui/index.js';
import { getCurrentPositionReliable } from '../hooks/getCurrentPositionReliable.js';

type WizardStep = 1 | 2 | 3 | 4 | 5 | 6;

function defaultTomorrowDateString(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d.toISOString().slice(0, 10);
}

export function BookingFlowPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [step, setStep] = useState<WizardStep>(1);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Read initial preference from query params or landing-page sessionStorage
  const readInitialPref = () => {
    const qSvc = searchParams.get('service');
    const qFor = searchParams.get('for');
    let storedSvc: string | undefined;
    let storedFor: string | undefined;
    try {
      const raw = sessionStorage.getItem('saathi_booking_pref');
      if (raw) {
        const parsed = JSON.parse(raw) as { serviceType?: string; forWhom?: string };
        storedSvc = parsed.serviceType;
        storedFor = parsed.forWhom;
        sessionStorage.removeItem('saathi_booking_pref');
      }
    } catch {
      // Ignore storage errors
    }
    const rawSvc = qSvc ?? storedSvc;
    const rawFor = qFor ?? storedFor;
    const validSvc: BookingServiceType =
      rawSvc === 'errand' || rawSvc === 'hospital' || rawSvc === 'fullday' ? rawSvc : 'hospital';
    const validFor: 'self' | 'elder' = rawFor === 'self' || rawFor === 'elder' ? rawFor : 'elder';
    return { validSvc, validFor };
  };

  const [initialPref] = useState(readInitialPref);

  // Step 1: Who is this for?
  const [forWhom, setForWhom] = useState<'self' | 'elder'>(initialPref.validFor);
  const [elders, setElders] = useState<ElderProfile[]>([]);
  const [selectedElderId, setSelectedElderId] = useState<string>('');
  const [newElderName, setNewElderName] = useState('');
  const [newElderAge, setNewElderAge] = useState('');

  // Step 2: Service type & duration
  const [serviceType, setServiceType] = useState<BookingServiceType>(initialPref.validSvc);
  const [durationHours, setDurationHours] = useState<number>(2);

  // Step 3: Pickup & destination + current-location prompt
  const [pickupQuery, setPickupQuery] = useState('');
  const [pickupPoint, setPickupPoint] = useState<GeoPoint | null>(null);
  const [pickupSuggestions, setPickupSuggestions] = useState<PlaceSuggestion[]>([]);
  const [showLocationPrompt, setShowLocationPrompt] = useState(false);
  const [hasOfferedLocation, setHasOfferedLocation] = useState(false);
  const [locatingCurrent, setLocatingCurrent] = useState(false);
  const [geoConsentAccepted, setGeoConsentAccepted] = useState(false);

  const [destQuery, setDestQuery] = useState('');
  const [destPoint, setDestPoint] = useState<GeoPoint | null>(null);
  const [destSuggestions, setDestSuggestions] = useState<PlaceSuggestion[]>([]);

  // Step 4: When + optional reason
  const [scheduledMode, setScheduledMode] = useState<'now' | 'scheduled'>('scheduled');
  const [scheduledDate, setScheduledDate] = useState<string>(defaultTomorrowDateString());
  const [scheduledTime, setScheduledTime] = useState<string>('10:00');
  const [reasonForVisit, setReasonForVisit] = useState<VisitReason>('check_up');
  const [notes, setNotes] = useState('');

  // Step 5: Estimate & payment
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [estimate, setEstimate] = useState<PriceBreakdownResult>(() =>
    calculatePriceEstimate(INDIA_DEFAULT_PRICING_CONFIG, {
      serviceType: 'hospital',
      durationMinutes: 120,
    }),
  );

  // Step 6: Searching placeholder
  const [createdBooking, setCreatedBooking] = useState<BookingRecord | null>(null);

  useEffect(() => {
    void (async () => {
      const list = await listElders();
      setElders(list);
      if (list[0]) {
        setSelectedElderId(list[0].elderId);
      }
    })();
  }, []);

  useEffect(() => {
    const durationMinutes =
      serviceType === 'errand'
        ? 60
        : serviceType === 'fullday'
          ? 480
          : Math.max(120, durationHours * 60);

    // Local preview immediately + server-confirmed pricing estimate
    setEstimate(
      calculatePriceEstimate(INDIA_DEFAULT_PRICING_CONFIG, {
        serviceType,
        durationMinutes,
      }),
    );

    let cancelled = false;
    void (async () => {
      const serverEstimate = await fetchPriceEstimate({ serviceType, durationMinutes });
      if (!cancelled && serverEstimate) {
        setEstimate(serverEstimate);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [serviceType, durationHours]);

  // Auto-offer current location the first time the pickup screen opens
  useEffect(() => {
    if (step === 3 && !hasOfferedLocation && !pickupQuery.trim()) {
      setHasOfferedLocation(true);
      setShowLocationPrompt(true);
    }
  }, [step, hasOfferedLocation, pickupQuery]);

  const applyReverseGeocodedPoint = async (lat: number, lng: number) => {
    const fallbackHash = encodeGeohash(lat, lng, 7);
    const resolved = await reverseGeocodeLocation(lat, lng);
    const text =
      resolved?.text ?? `Pinned location (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
    const geohash = resolved?.geohash ?? fallbackHash;
    setPickupQuery(text);
    setPickupPoint({ text, lat, lng, geohash });
    setPickupSuggestions([]);
  };

  const runBrowserGeolocation = () => {
    setErrorMsg(null);
    setLocatingCurrent(true);
    void (async () => {
      try {
        const result = await getCurrentPositionReliable();
        if (!result.ok) {
          if (result.reason === 'denied') {
            setErrorMsg(t('booking.location.geoDeniedError'));
          } else if (result.reason === 'timeout') {
            setErrorMsg(t('booking.location.geoTimeoutError'));
          } else if (result.reason === 'insecure_context') {
            setErrorMsg('Location only works on HTTPS or localhost. Please type your pickup address.');
          } else {
            setErrorMsg(t('booking.location.geoUnsupportedError'));
          }
          return;
        }
        await applyReverseGeocodedPoint(result.lat, result.lng);
      } finally {
        setLocatingCurrent(false);
      }
    })();
  };

  const handleUseCurrentLocationClick = () => {
    setErrorMsg(null);
    if (!geoConsentAccepted) {
      setShowLocationPrompt(true);
      return;
    }
    runBrowserGeolocation();
  };

  const handleAllowLocationPrompt = () => {
    setGeoConsentAccepted(true);
    setShowLocationPrompt(false);
    runBrowserGeolocation();
  };

  const handleSearchPickup = async (q: string) => {
    setPickupQuery(q);
    if (pickupPoint) {
      // Preserve pinned coordinates & geohash while letting user edit text freely
      setPickupPoint({ ...pickupPoint, text: q });
    }
    if (q.trim().length < 2) {
      setPickupSuggestions([]);
      return;
    }
    const items = await suggestLocations(q);
    if (items.length > 0) {
      setPickupSuggestions(items);
    } else {
      setPickupSuggestions(
        PATNA_SAMPLE_PLACES.filter((p) => p.text.toLowerCase().includes(q.toLowerCase())).map(
          (p) => ({
            ...p,
            geohash: encodeGeohash(p.lat, p.lng, 7),
            source: 'local_fallback',
          }),
        ),
      );
    }
  };

  const handleSearchDest = async (q: string) => {
    setDestQuery(q);
    if (q.trim().length < 2) {
      setDestSuggestions([]);
      return;
    }
    const items = await suggestLocations(q);
    if (items.length > 0) {
      setDestSuggestions(items);
    } else {
      setDestSuggestions(
        PATNA_SAMPLE_PLACES.filter((p) => p.text.toLowerCase().includes(q.toLowerCase())).map(
          (p) => ({
            ...p,
            geohash: encodeGeohash(p.lat, p.lng, 7),
            source: 'local_fallback',
          }),
        ),
      );
    }
  };

  const handleAddElder = async () => {
    if (newElderName.trim().length < 2) return;
    setErrorMsg(null);
    const parsedAge = newElderAge ? Number(newElderAge) : undefined;
    const res = await createElder({
      displayName: newElderName.trim(),
      age: Number.isFinite(parsedAge) ? parsedAge : undefined,
      preferredLanguage: i18n.language === 'hi' ? 'hi' : 'en',
    });
    if (res.ok && res.elder) {
      setElders((prev) => [...prev, res.elder!]);
      setSelectedElderId(res.elder.elderId);
      setNewElderName('');
      setNewElderAge('');
    } else {
      // Allow local offline flow preview gracefully
      setErrorMsg(res.message ?? t('booking.errors.generic'));
    }
  };

  const goNext = () => {
    setErrorMsg(null);
    if (step === 1 && forWhom === 'elder' && !selectedElderId) {
      setErrorMsg(t('booking.errors.missingElder'));
      return;
    }
    if (step === 3) {
      if (!pickupQuery.trim()) {
        setErrorMsg(t('booking.errors.missingPickup'));
        return;
      }
      if (!pickupPoint) {
        const fallback = PATNA_SAMPLE_PLACES[0]!;
        setPickupPoint({
          text: pickupQuery.trim(),
          lat: fallback.lat,
          lng: fallback.lng,
          geohash: encodeGeohash(fallback.lat, fallback.lng, 7),
        });
      }
      if (serviceType === 'hospital' && !destQuery.trim()) {
        setErrorMsg(t('booking.errors.missingDestination'));
        return;
      }
      if (destQuery.trim() && !destPoint) {
        const fallback = PATNA_SAMPLE_PLACES[1]!;
        setDestPoint({
          text: destQuery.trim(),
          lat: fallback.lat,
          lng: fallback.lng,
          geohash: encodeGeohash(fallback.lat, fallback.lng, 7),
        });
      }
    }
    setStep((prev) => Math.min(6, prev + 1) as WizardStep);
  };

  const handleRequestHelper = async () => {
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const pickup: GeoPoint = pickupPoint ?? {
        text: pickupQuery.trim(),
        lat: 25.5941,
        lng: 85.1376,
        geohash: encodeGeohash(25.5941, 85.1376, 7),
      };
      const destination: GeoPoint | undefined = destQuery.trim()
        ? (destPoint ?? {
            text: destQuery.trim(),
            lat: 25.6209,
            lng: 85.1617,
            geohash: encodeGeohash(25.6209, 85.1617, 7),
          })
        : undefined;

      const scheduledForIso =
        scheduledMode === 'scheduled'
          ? new Date(`${scheduledDate}T${scheduledTime}:00`).toISOString()
          : undefined;

      const durationMinutes =
        serviceType === 'errand'
          ? 60
          : serviceType === 'fullday'
            ? 480
            : Math.max(120, durationHours * 60);

      const draftRes = await createBookingDraft({
        forWhom,
        elderId: forWhom === 'elder' ? selectedElderId : undefined,
        serviceType,
        pickup,
        destination,
        scheduledMode,
        scheduledForIso,
        durationMinutes,
        reasonForVisit: serviceType === 'hospital' ? reasonForVisit : undefined,
        notes: notes.trim() || undefined,
        paymentMethod,
      });

      if (!draftRes.ok || !draftRes.booking) {
        setErrorMsg(draftRes.message ?? t('booking.errors.generic'));
        return;
      }

      const reqRes = await requestHelperForBooking(draftRes.booking.id);
      if (!reqRes.ok || !reqRes.booking) {
        setErrorMsg(reqRes.message ?? t('booking.errors.generic'));
        return;
      }

      setCreatedBooking(reqRes.booking);
      navigate(`/bookings/${reqRes.booking.id}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main id="main-content" className="section">
      <div className="container" style={{ maxWidth: '820px' }}>
        {step < 6 ? (
          <div style={{ marginBottom: '1.35rem' }}>
            <NotEmergencyNoticeCard />
            <div className="wizard-progress" aria-hidden="true">
              {[1, 2, 3, 4, 5].map((seg) => (
                <span
                  key={seg}
                  className={`wizard-progress__seg ${
                    seg < step
                      ? 'wizard-progress__seg--done'
                      : seg === step
                        ? 'wizard-progress__seg--active'
                        : ''
                  }`}
                />
              ))}
            </div>
            <p style={{ fontWeight: 700, color: 'var(--color-primary)', marginBottom: '0.2rem' }}>
              {t('booking.stepProgress', { current: step, total: 5 })}
            </p>
            <h1 style={{ marginBottom: 0 }}>{t('booking.title')}</h1>
          </div>
        ) : null}

        {errorMsg ? (
          <div style={{ marginBottom: '1rem' }}>
            <Toast tone="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} />
          </div>
        ) : null}

        {/* STEP 1: Who is this for? */}
        {step === 1 ? (
          <Card>
            <h2>{t('booking.who.heading')}</h2>
            <div style={{ display: 'grid', gap: '1rem', marginBottom: '1.5rem' }}>
              <button
                type="button"
                className="wizard-choice-btn"
                onClick={() => setForWhom('self')}
                aria-pressed={forWhom === 'self'}
              >
                <span className="icon-medallion icon-medallion--teal">
                  <UserCheck size={26} aria-hidden="true" />
                </span>
                <div>
                  <div style={{ fontWeight: 700, fontSize: '1.15rem' }}>{t('booking.who.self')}</div>
                  <div style={{ color: 'var(--color-text-muted)' }}>{t('booking.who.selfDesc')}</div>
                </div>
              </button>

              <button
                type="button"
                className="wizard-choice-btn"
                onClick={() => setForWhom('elder')}
                aria-pressed={forWhom === 'elder'}
              >
                <span className="icon-medallion icon-medallion--warm">
                  <HeartHandshake size={26} aria-hidden="true" />
                </span>
                <div>
                  <div style={{ fontWeight: 700, fontSize: '1.15rem' }}>{t('booking.who.parent')}</div>
                  <div style={{ color: 'var(--color-text-muted)' }}>{t('booking.who.parentDesc')}</div>
                </div>
              </button>
            </div>

            {forWhom === 'elder' ? (
              <div style={{ display: 'grid', gap: '1rem', marginBottom: '1.5rem' }}>
                {elders.length > 0 ? (
                  <div>
                    <label htmlFor="elder-select" style={{ display: 'block', fontWeight: 700, marginBottom: '0.4rem' }}>
                      {t('booking.who.selectElder')}
                    </label>
                    <select
                      id="elder-select"
                      className="saathi-input"
                      value={selectedElderId}
                      onChange={(e) => setSelectedElderId(e.target.value)}
                    >
                      {elders.map((el) => (
                        <option key={el.elderId} value={el.elderId}>
                          {el.displayName}
                          {el.age ? ` (${el.age})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}

                <Card highlight>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem' }}>
                    <UserPlus size={22} color="var(--color-primary)" aria-hidden="true" />
                    <h3 style={{ margin: 0 }}>{t('booking.who.addElderTitle')}</h3>
                  </div>
                  <div style={{ display: 'grid', gap: '0.75rem' }}>
                    <input
                      className="saathi-input"
                      type="text"
                      placeholder={t('booking.who.elderNameLabel')}
                      value={newElderName}
                      onChange={(e) => setNewElderName(e.target.value)}
                    />
                    <input
                      className="saathi-input"
                      type="number"
                      min={40}
                      max={120}
                      placeholder={t('booking.who.elderAgeLabel')}
                      value={newElderAge}
                      onChange={(e) => setNewElderAge(e.target.value)}
                    />
                    <Button variant="secondary" onClick={() => void handleAddElder()}>
                      {t('booking.who.addElderCta')}
                    </Button>
                  </div>
                </Card>
              </div>
            ) : null}

            <Button variant="action" fullWidth icon={<ArrowRight size={22} />} onClick={goNext}>
              {t('booking.next')}
            </Button>
          </Card>
        ) : null}

        {/* STEP 2: Service type */}
        {step === 2 ? (
          <Card>
            <h2>{t('booking.service.heading')}</h2>
            <div style={{ display: 'grid', gap: '1rem', marginBottom: '1.5rem' }}>
              {(
                [
                  { id: 'errand', icon: <ShoppingBag size={30} color="var(--color-primary)" /> },
                  { id: 'hospital', icon: <HeartHandshake size={30} color="var(--color-action)" /> },
                  { id: 'fullday', icon: <Sun size={30} color="var(--color-success)" /> },
                ] as const
              ).map((item) => {
                const selected = serviceType === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`saathi-card ${selected ? 'saathi-card--highlight' : ''}`}
                    style={{ textAlign: 'left', cursor: 'pointer', display: 'flex', gap: '1rem', alignItems: 'center' }}
                    onClick={() => setServiceType(item.id)}
                    aria-pressed={selected}
                  >
                    <span aria-hidden="true">{item.icon}</span>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '1.2rem' }}>
                        {t(`booking.service.${item.id}.title`)}
                      </div>
                      <div style={{ color: 'var(--color-text-muted)' }}>
                        {t(`booking.service.${item.id}.description`)}
                      </div>
                      <div style={{ fontWeight: 700, color: 'var(--color-primary)', marginTop: '0.25rem' }}>
                        {t(`booking.service.${item.id}.price`)}
                      </div>
                    </div>
                  </button>
                );
              })}

              {serviceType === 'hospital' ? (
                <div>
                  <label htmlFor="hospital-hours" style={{ display: 'block', fontWeight: 700, marginBottom: '0.4rem' }}>
                    {t('booking.service.durationLabel')}
                  </label>
                  <select
                    id="hospital-hours"
                    className="saathi-input"
                    value={durationHours}
                    onChange={(e) => setDurationHours(Number(e.target.value))}
                  >
                    {[2, 3, 4, 5, 6].map((h) => (
                      <option key={h} value={h}>
                        {h} hrs
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
            </div>

            <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
              <Button variant="secondary" icon={<ArrowLeft size={20} />} onClick={() => setStep(1)}>
                {t('booking.back')}
              </Button>
              <Button
                variant="action"
                icon={<ArrowRight size={22} />}
                onClick={goNext}
                style={{ flex: 1 }}
              >
                {t('booking.next')}
              </Button>
            </div>
          </Card>
        ) : null}

        {/* STEP 3: Pickup & destination with autocomplete + Use my current location + draggable map pin */}
        {step === 3 ? (
          <Card>
            <h2>{t('booking.location.heading')}</h2>
            <div style={{ display: 'grid', gap: '1.25rem', marginBottom: '1.5rem' }}>
              {showLocationPrompt ? (
                <Card highlight role="region" aria-label={t('booking.location.permissionPromptTitle')}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.4rem' }}>
                    <LocateFixed size={22} color="var(--color-primary)" aria-hidden="true" />
                    <h3 style={{ margin: 0, fontSize: '1.15rem' }}>
                      {t('booking.location.permissionPromptTitle')}
                    </h3>
                  </div>
                  <p style={{ margin: '0 0 0.85rem', color: 'var(--color-text-muted)' }}>
                    {t('booking.location.permissionPromptBody')}
                  </p>
                  <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                    <Button variant="primary" onClick={handleAllowLocationPrompt}>
                      {t('booking.location.permissionAllowCta')}
                    </Button>
                    <Button variant="ghost" onClick={() => setShowLocationPrompt(false)}>
                      {t('booking.location.permissionSkipCta')}
                    </Button>
                  </div>
                </Card>
              ) : null}

              <div>
                <div style={{ marginBottom: '0.75rem' }}>
                  <Button
                    variant="primary"
                    fullWidth
                    icon={<LocateFixed size={22} />}
                    disabled={locatingCurrent}
                    onClick={handleUseCurrentLocationClick}
                  >
                    {locatingCurrent
                      ? t('booking.location.locating')
                      : t('booking.location.useCurrentLocationCta')}
                  </Button>
                </div>

                <label htmlFor="pickup-input" style={{ display: 'block', fontWeight: 700, marginBottom: '0.4rem' }}>
                  {t('booking.location.pickupLabel')}
                </label>
                <input
                  id="pickup-input"
                  className="saathi-input"
                  type="text"
                  value={pickupQuery}
                  placeholder={t('booking.location.pickupPlaceholder')}
                  onChange={(e) => void handleSearchPickup(e.target.value)}
                />
                {pickupSuggestions.length > 0 ? (
                  <div
                    role="listbox"
                    aria-label={t('booking.location.suggestionsLabel')}
                    style={{ display: 'grid', gap: '0.5rem', marginTop: '0.5rem' }}
                  >
                    {pickupSuggestions.map((s) => (
                      <button
                        key={`${s.text}-${s.geohash}`}
                        type="button"
                        className="tap-control"
                        style={{ justifyContent: 'flex-start', textAlign: 'left' }}
                        onClick={() => {
                          setPickupQuery(s.text);
                          setPickupPoint({
                            text: s.text,
                            lat: s.lat,
                            lng: s.lng,
                            geohash: s.geohash,
                          });
                          setPickupSuggestions([]);
                        }}
                      >
                        <MapPin size={18} aria-hidden="true" />
                        <span>{s.text}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
                {pickupPoint ? (
                  <InteractivePinMap
                    lat={pickupPoint.lat}
                    lng={pickupPoint.lng}
                    geohash={pickupPoint.geohash}
                    onPinMoved={(nextLat, nextLng) => {
                      void applyReverseGeocodedPoint(nextLat, nextLng);
                    }}
                  />
                ) : null}
              </div>

              <div>
                <label htmlFor="dest-input" style={{ display: 'block', fontWeight: 700, marginBottom: '0.4rem' }}>
                  {serviceType === 'errand'
                    ? t('booking.location.destOptionalLabel')
                    : t('booking.location.destLabel')}
                </label>
                <input
                  id="dest-input"
                  className="saathi-input"
                  type="text"
                  value={destQuery}
                  placeholder={t('booking.location.destPlaceholder')}
                  onChange={(e) => void handleSearchDest(e.target.value)}
                />
                {destSuggestions.length > 0 ? (
                  <div style={{ display: 'grid', gap: '0.5rem', marginTop: '0.5rem' }}>
                    {destSuggestions.map((s) => (
                      <button
                        key={`${s.text}-${s.geohash}`}
                        type="button"
                        className="tap-control"
                        style={{ justifyContent: 'flex-start', textAlign: 'left' }}
                        onClick={() => {
                          setDestQuery(s.text);
                          setDestPoint({
                            text: s.text,
                            lat: s.lat,
                            lng: s.lng,
                            geohash: s.geohash,
                          });
                          setDestSuggestions([]);
                        }}
                      >
                        <MapPin size={18} aria-hidden="true" />
                        <span>{s.text}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
                {destPoint ? (
                  <p style={{ margin: '0.4rem 0 0', color: 'var(--color-success)', fontWeight: 700 }}>
                    {t('booking.location.mapPinLabel')}: {destPoint.lat.toFixed(4)}, {destPoint.lng.toFixed(4)} ({destPoint.geohash})
                  </p>
                ) : null}
              </div>
            </div>

            <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
              <Button variant="secondary" icon={<ArrowLeft size={20} />} onClick={() => setStep(2)}>
                {t('booking.back')}
              </Button>
              <Button
                variant="action"
                icon={<ArrowRight size={22} />}
                onClick={goNext}
                style={{ flex: 1 }}
              >
                {t('booking.next')}
              </Button>
            </div>
          </Card>
        ) : null}

        {/* STEP 4: When + Reason */}
        {step === 4 ? (
          <Card>
            <h2>{t('booking.when.heading')}</h2>
            <div style={{ display: 'grid', gap: '1rem', marginBottom: '1.25rem' }}>
              <div style={{ display: 'grid', gap: '0.75rem', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
                <button
                  type="button"
                  className={`saathi-card ${scheduledMode === 'now' ? 'saathi-card--highlight' : ''}`}
                  style={{ textAlign: 'left', cursor: 'pointer' }}
                  onClick={() => setScheduledMode('now')}
                >
                  <div style={{ fontWeight: 700 }}>{t('booking.when.now')}</div>
                  <div style={{ color: 'var(--color-text-muted)' }}>{t('booking.when.nowDesc')}</div>
                </button>
                <button
                  type="button"
                  className={`saathi-card ${scheduledMode === 'scheduled' ? 'saathi-card--highlight' : ''}`}
                  style={{ textAlign: 'left', cursor: 'pointer' }}
                  onClick={() => setScheduledMode('scheduled')}
                >
                  <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <CalendarClock size={20} aria-hidden="true" />
                    {t('booking.when.scheduled')}
                  </div>
                  <div style={{ color: 'var(--color-text-muted)' }}>{t('booking.when.scheduledDesc')}</div>
                </button>
              </div>

              {scheduledMode === 'scheduled' ? (
                <div style={{ display: 'grid', gap: '1rem', gridTemplateColumns: '1fr 1fr' }}>
                  <div>
                    <label htmlFor="visit-date" style={{ display: 'block', fontWeight: 700, marginBottom: '0.35rem' }}>
                      {t('booking.when.dateLabel')}
                    </label>
                    <input
                      id="visit-date"
                      className="saathi-input"
                      type="date"
                      value={scheduledDate}
                      onChange={(e) => setScheduledDate(e.target.value)}
                    />
                  </div>
                  <div>
                    <label htmlFor="visit-time" style={{ display: 'block', fontWeight: 700, marginBottom: '0.35rem' }}>
                      {t('booking.when.timeLabel')}
                    </label>
                    <input
                      id="visit-time"
                      className="saathi-input"
                      type="time"
                      value={scheduledTime}
                      onChange={(e) => setScheduledTime(e.target.value)}
                    />
                  </div>
                </div>
              ) : null}

              {serviceType === 'hospital' ? (
                <div>
                  <label htmlFor="visit-reason" style={{ display: 'block', fontWeight: 700, marginBottom: '0.35rem' }}>
                    {t('booking.when.reasonLabel')}
                  </label>
                  <select
                    id="visit-reason"
                    className="saathi-input"
                    value={reasonForVisit}
                    onChange={(e) => setReasonForVisit(e.target.value as VisitReason)}
                  >
                    <option value="check_up">{t('booking.when.reasons.check_up')}</option>
                    <option value="dialysis">{t('booking.when.reasons.dialysis')}</option>
                    <option value="physiotherapy">{t('booking.when.reasons.physiotherapy')}</option>
                    <option value="other">{t('booking.when.reasons.other')}</option>
                  </select>
                </div>
              ) : null}

              <div>
                <label htmlFor="visit-notes" style={{ display: 'block', fontWeight: 700, marginBottom: '0.35rem' }}>
                  {t('booking.when.notesLabel')}
                </label>
                <input
                  id="visit-notes"
                  className="saathi-input"
                  type="text"
                  placeholder={t('booking.when.notesPlaceholder')}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>
            </div>

            <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
              <Button variant="secondary" icon={<ArrowLeft size={20} />} onClick={() => setStep(3)}>
                {t('booking.back')}
              </Button>
              <Button
                variant="action"
                icon={<ArrowRight size={22} />}
                onClick={goNext}
                style={{ flex: 1 }}
              >
                {t('booking.next')}
              </Button>
            </div>
          </Card>
        ) : null}

        {/* STEP 5: Dark PriceCard estimate + big orange "Request helper" */}
        {step === 5 ? (
          <div style={{ display: 'grid', gap: '1.25rem' }}>
            <h2>{t('booking.estimate.heading')}</h2>

            <PriceCard variant="dark" expandable breakdown={estimate} />

            <Card>
              <p style={{ fontWeight: 700, marginBottom: '0.75rem' }}>
                {t('booking.estimate.paymentLabel')}
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem' }}>
                <Button
                  variant={paymentMethod === 'cash' ? 'primary' : 'secondary'}
                  onClick={() => setPaymentMethod('cash')}
                >
                  {t('booking.estimate.cash')}
                </Button>
                <Button
                  variant={paymentMethod === 'upi' ? 'primary' : 'secondary'}
                  onClick={() => setPaymentMethod('upi')}
                >
                  {t('booking.estimate.upi')}
                </Button>
              </div>
            </Card>

            <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
              <Button variant="secondary" icon={<ArrowLeft size={20} />} onClick={() => setStep(4)}>
                {t('booking.back')}
              </Button>
              <Button
                variant="action"
                disabled={submitting}
                onClick={() => void handleRequestHelper()}
                style={{ flex: 1 }}
              >
                {submitting ? t('booking.estimate.submitting') : t('booking.estimate.requestHelperCta')}
              </Button>
            </div>
            <p
              style={{
                margin: 0,
                textAlign: 'center',
                color: 'var(--color-text-muted)',
                fontWeight: 700,
              }}
            >
              {t('notices.bookingInline')}
            </p>
          </div>
        ) : null}

        {/* STEP 6: Calm "Looking for a helper nearby" screen */}
        {step === 6 ? (
          <Card highlight style={{ textAlign: 'center', padding: '2.5rem 1.5rem' }}>
            <Search size={48} color="var(--color-primary)" aria-hidden="true" style={{ marginBottom: '1rem' }} />
            <h1>{t('booking.searching.heading')}</h1>
            <p style={{ color: 'var(--color-text-muted)', maxWidth: '580px', marginInline: 'auto' }}>
              {t('booking.searching.body')}
            </p>
            {createdBooking ? (
              <p style={{ fontWeight: 700, color: 'var(--color-primary)' }}>
                {t('booking.searching.bookingRef', { id: createdBooking.id })}
              </p>
            ) : null}
            <p style={{ color: 'var(--color-text-muted)' }}>
              <CheckCircle2 size={18} aria-hidden="true" style={{ verticalAlign: 'middle', marginRight: '0.35rem' }} />
              {t('booking.searching.part3Note')}
            </p>
            <div style={{ marginTop: '1.5rem' }}>
              <Button variant="primary" onClick={() => navigate('/bookings')}>
                {t('booking.searching.viewMyBookings')}
              </Button>
            </div>
          </Card>
        ) : null}
      </div>
    </main>
  );
}
