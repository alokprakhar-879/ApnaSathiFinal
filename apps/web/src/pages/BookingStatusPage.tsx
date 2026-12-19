import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  CheckCircle2,
  CheckSquare,
  Download,
  Flag,
  MessageSquare,
  PhoneCall,
  PhoneOff,
  Search,
  Share2,
  ShieldAlert,
  Square,
  Star,
  XCircle,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router-dom';
import {
  formatInrFromPaise,
  INDIA_DEFAULT_PRICING_CONFIG,
  type BookingLiveStatusView,
  type BookingStepId,
  type ChatMessageRecord,
  type SequentialDispatchState,
} from '@saathi/shared';
import {
  confirmCashPayment,
  confirmHelperAtDoor,
  createUpiTestOrder,
  disputeBillItem,
  fetchReceiptAndSummary,
  getVisitChat,
  getVisitDetails,
  sendVisitChat,
  submitProblemReport,
  submitVolunteerRating,
  type VisitDetailsPayload,
} from '../api/visitApi.js';
import {
  createFamilyShareLink,
  getBookingLiveStatus,
  getSharedStatusView,
} from '../api/volunteerApi.js';
import { Button, Card, StatusStepper, Toast } from '../components/ui/index.js';
import { useAccessibility } from '../context/AccessibilityContext.js';

function mapStatusToStep(status: BookingLiveStatusView['status']): BookingStepId {
  switch (status) {
    case 'DRAFT':
    case 'SEARCHING':
      return 'request';
    case 'ACCEPTED':
    case 'ON_THE_WAY':
      return 'match';
    case 'ARRIVED':
    case 'IN_PROGRESS':
      return 'confirm_otp';
    case 'COMPLETED':
      return 'home_safe';
    default:
      return 'request';
  }
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'SA';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
}

export function BookingStatusPage({ sharedMode = false }: { sharedMode?: boolean }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const params = useParams<{ id?: string; token?: string }>();
  const { setEmergencySheetOpen } = useAccessibility();
  const locale = i18n.language === 'hi' ? 'hi' : 'en';

  const [view, setView] = useState<BookingLiveStatusView | null>(null);
  const [dispatchState, setDispatchState] = useState<SequentialDispatchState | null>(null);
  const [details, setDetails] = useState<VisitDetailsPayload | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessageRecord[]>([]);
  const [chatText, setChatText] = useState('');
  const [reportText, setReportText] = useState('');
  const [stars, setStars] = useState(5);
  const [ratingComment, setRatingComment] = useState('');
  const [addFav, setAddFav] = useState(false);
  const [shareMsg, setShareMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [upiOrderInfo, setUpiOrderInfo] = useState<{ orderId: string; amountPaise: number } | null>(
    null,
  );

  const loadAll = useCallback(async () => {
    if (sharedMode && params.token) {
      const res = await getSharedStatusView(params.token);
      if (res.ok && res.data.statusView) {
        setView(res.data.statusView);
      } else {
        setErrorMsg(t('liveStatus.shareExpired'));
      }
      return;
    }

    if (params.id) {
      const [liveRes, detRes, chatRes] = await Promise.all([
        getBookingLiveStatus(params.id),
        getVisitDetails(params.id),
        getVisitChat(params.id),
      ]);
      if (liveRes.ok && liveRes.data.statusView) setView(liveRes.data.statusView);
      if (liveRes.ok && 'dispatchState' in liveRes.data) {
        setDispatchState(liveRes.data.dispatchState ?? null);
      }
      if (detRes.ok && detRes.data?.booking) setDetails(detRes.data);
      if (chatRes.ok && chatRes.data.messages) setChatMessages(chatRes.data.messages);
    }
  }, [params.id, params.token, sharedMode, t]);

  useEffect(() => {
    void loadAll();
    const poll = window.setInterval(() => void loadAll(), 4000);
    return () => window.clearInterval(poll);
  }, [loadAll]);

  const handleShare = async () => {
    if (!params.id) return;
    const res = await createFamilyShareLink(params.id);
    if (res.ok && res.data.sharePath) {
      const fullUrl = `${window.location.origin}${res.data.sharePath}`;
      setShareMsg(t('liveStatus.shareCopied', { link: fullUrl }));
    }
  };

  const handleDoorConfirm = async (confirmed: boolean) => {
    if (!params.id) return;
    await confirmHelperAtDoor(params.id, confirmed);
    await loadAll();
  };

  const handleStartUpiCheckout = async () => {
    if (!params.id) return;
    const res = await createUpiTestOrder(params.id);
    if (res.ok && res.data.order) {
      setUpiOrderInfo({
        orderId: res.data.order.orderId,
        amountPaise: res.data.order.amountPaise,
      });
    }
  };

  const handleConfirmCash = async () => {
    if (!params.id) return;
    await confirmCashPayment(params.id);
    await loadAll();
  };

  const handleSendChat = async (e: FormEvent) => {
    e.preventDefault();
    if (!params.id || !chatText.trim()) return;
    await sendVisitChat(params.id, chatText.trim());
    setChatText('');
    await loadAll();
  };

  if (errorMsg) {
    return (
      <main id="main-content" className="section">
        <div className="container" style={{ maxWidth: '640px' }}>
          <Toast tone="error" message={errorMsg} />
        </div>
      </main>
    );
  }

  const effectiveStatus = details?.booking.status ?? view?.status ?? 'SEARCHING';
  const hasAssigned = Boolean(view?.assignedVolunteer || details?.assignedVolunteer);
  const helperName =
    details?.assignedVolunteer?.name ?? view?.assignedVolunteer?.name ?? 'Helper';
  const etaMinutes = view?.assignedVolunteer?.etaMinutes ?? 10;
  const ratingValue = details?.assignedVolunteer?.rating ?? view?.assignedVolunteer?.rating ?? 4.9;
  const lastLocation = details?.assignedVolunteer?.lastLocation ?? view?.assignedVolunteer?.lastLocation;
  const estimatePaise =
    details?.breakdown?.finalTotalPaise ??
    (details?.booking.serviceType === 'errand'
      ? INDIA_DEFAULT_PRICING_CONFIG.errandFlatPaise
      : details?.booking.serviceType === 'fullday'
        ? INDIA_DEFAULT_PRICING_CONFIG.fullDayFlatPaise
        : details?.booking.serviceType === 'hospital'
          ? INDIA_DEFAULT_PRICING_CONFIG.hospitalBasePaise
          : undefined);
  const otpDigits = (details?.doorOtpForFamily?.code ?? '').padEnd(4, '•').slice(0, 4).split('');

  const doctorDone = Boolean(
    details?.visit.checklist.find((c) => c.id === 'doctor_visit_done')?.done,
  );
  const medicinesBought = Boolean(
    details?.visit.checklist.find((c) => c.id === 'medicines_bought')?.done,
  );
  const droppedHome = Boolean(
    details?.visit.checklist.find((c) => c.id === 'dropped_home')?.done,
  );

  return (
    <main id="main-content" className="section">
      <div className="container live-visit-shell">
        {/* Stylized Live Route Map Header (Image 2) */}
        <div className="route-map-banner" aria-label={t('liveStatus.mapCoords')}>
          <div className="route-map-banner__top">
            <button
              type="button"
              className="route-map-back-btn"
              aria-label={locale === 'hi' ? 'वापस' : 'Back'}
              onClick={() => navigate('/bookings')}
            >
              <ArrowLeft size={20} aria-hidden="true" />
            </button>

            {hasAssigned && effectiveStatus !== 'COMPLETED' ? (
              <span className="route-map-eta-pill">
                {locale === 'hi' ? `~${etaMinutes} मिनट दूर` : `${etaMinutes} min away`}
              </span>
            ) : (
              <span className="route-map-eta-pill">
                {t(`myBookings.status.${effectiveStatus}`)}
              </span>
            )}
          </div>

          <svg
            viewBox="0 0 800 220"
            width="100%"
            height="100%"
            preserveAspectRatio="xMidYMid slice"
            aria-hidden="true"
            style={{ display: 'block' }}
          >
            {/* Subtle city blocks */}
            <rect width="800" height="220" fill="#DFECE7" />
            <rect x="40" y="25" width="160" height="65" rx="8" fill="#CDE0D9" />
            <rect x="230" y="25" width="210" height="65" rx="8" fill="#CDE0D9" />
            <rect x="470" y="25" width="180" height="65" rx="8" fill="#CDE0D9" />
            <rect x="675" y="25" width="100" height="65" rx="8" fill="#CDE0D9" />
            <rect x="40" y="120" width="200" height="75" rx="8" fill="#CDE0D9" />
            <rect x="270" y="120" width="190" height="75" rx="8" fill="#CDE0D9" />
            <rect x="490" y="120" width="285" height="75" rx="8" fill="#CDE0D9" />

            {/* White road corridors */}
            <path d="M0 105 H800" stroke="#FFFFFF" strokeWidth="14" />
            <path d="M215 0 V220" stroke="#FFFFFF" strokeWidth="12" />
            <path d="M455 0 V220" stroke="#FFFFFF" strokeWidth="12" />
            <path d="M662 0 V220" stroke="#FFFFFF" strokeWidth="10" />

            {/* Active route line */}
            <path
              d="M140 165 L215 105 L455 105 L560 65 L662 65"
              fill="none"
              stroke="#0B4F44"
              strokeWidth="5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* Helper pin */}
            <circle cx="140" cy="165" r="18" fill="#0B4F44" stroke="#FFFFFF" strokeWidth="3" />
            <text
              x="140"
              y="170"
              textAnchor="middle"
              fill="#FFFFFF"
              fontSize="12"
              fontWeight="700"
              fontFamily="system-ui, sans-serif"
            >
              {hasAssigned ? initialsOf(helperName) : 'S'}
            </text>
            {/* Destination pin */}
            <circle cx="662" cy="65" r="11" fill="#F4B942" stroke="#073830" strokeWidth="3" />
          </svg>

          {lastLocation ? (
            <span className="route-map-coords tabular-nums">
              {lastLocation.lat.toFixed(4)}, {lastLocation.lng.toFixed(4)}
            </span>
          ) : null}
        </div>

        {/* Heading & Verified Helper Identity Card */}
        <div>
          <h1 style={{ marginBottom: '0.2rem', fontSize: 'clamp(1.65rem, 2.8vw, 2.2rem)' }}>
            {hasAssigned
              ? t('liveStatus.acceptedHeading', { name: helperName })
              : effectiveStatus === 'NO_VOLUNTEER_FOUND'
                ? t('liveStatus.noHelperTitle')
                : t('liveStatus.title')}
          </h1>
          <p style={{ margin: 0, color: 'var(--color-text-muted)', fontWeight: 700 }}>
            {details?.booking
              ? `${t(`booking.service.${details.booking.serviceType}.title`)} • ${details.booking.pickup.text}`
              : t('liveStatus.searchingHeading')}
          </p>
        </div>

        {shareMsg ? <Toast tone="success" message={shareMsg} onDismiss={() => setShareMsg(null)} /> : null}

        {hasAssigned ? (
          <Card style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '1rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.9rem' }}>
              <span className="helper-avatar" aria-hidden="true">
                {initialsOf(helperName)}
              </span>
              <div>
                <strong style={{ display: 'block', fontSize: '1.15rem' }}>{helperName}</strong>
                <span style={{ color: 'var(--color-text-muted)', fontWeight: 600 }}>
                  {t('liveStatus.ratingEta', { rating: ratingValue, eta: etaMinutes })}
                </span>
              </div>
            </div>
            <span className="saathi-pill-badge saathi-pill-badge--success">
              <BadgeCheck size={17} aria-hidden="true" />
              {t('liveStatus.verifiedBadge')}
            </span>
          </Card>
        ) : effectiveStatus === 'NO_VOLUNTEER_FOUND' ? (
          <Card highlight>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '0.5rem' }}>
              <XCircle size={26} color="#C00000" aria-hidden="true" />
              <h2 style={{ margin: 0 }}>{t('liveStatus.noHelperTitle')}</h2>
            </div>
            <p style={{ color: 'var(--color-text-muted)' }}>{t('liveStatus.noHelperBody')}</p>
            <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
              <Button variant="action" onClick={() => navigate('/book')}>
                {t('liveStatus.retryCta')}
              </Button>
              <Button variant="secondary" onClick={() => navigate('/book')}>
                {t('liveStatus.rescheduleCta')}
              </Button>
            </div>
          </Card>
        ) : (
          <Card style={{ textAlign: 'center', padding: '1.85rem 1.5rem' }}>
            <Search size={38} color="#0B4F44" aria-hidden="true" style={{ marginBottom: '0.6rem' }} />
            <h2 style={{ marginBottom: '0.35rem' }}>{t('liveStatus.searchingHeading')}</h2>
            <p style={{ color: 'var(--color-text-muted)', marginBottom: 0 }}>
              {dispatchState?.stage === 'ADMIN_HOLD'
                ? t('liveStatus.adminHoldNote')
                : dispatchState?.stage === 'OFFERING_VOLUNTEER' && dispatchState.currentOfferVolunteerName
                  ? t('liveStatus.offeringNearestNote', {
                      name: dispatchState.currentOfferVolunteerName,
                      distance: dispatchState.currentOfferDistanceKm ?? 0,
                    })
                  : t('liveStatus.searchingRadius', {
                      round: view?.searchRound ?? 1,
                      radius: view?.searchRadiusKm ?? 3,
                    })}
            </p>
          </Card>
        )}

        {/* Dark Emerald-Teal 4-Digit Door OTP Card (Image 2 signature element) */}
        {!sharedMode &&
        details?.doorOtpForFamily &&
        (effectiveStatus === 'SEARCHING' ||
          effectiveStatus === 'ACCEPTED' ||
          effectiveStatus === 'ON_THE_WAY' ||
          effectiveStatus === 'ARRIVED') ? (
          <section className="otp-dark-card" aria-label={t('liveStatus.bookingDoorCodeTitle')}>
            <p className="otp-dark-card__label" style={{ marginTop: 0 }}>
              {t('liveStatus.bookingDoorCodeTitle')}
            </p>
            <div className="otp-dark-tiles" aria-label={details.doorOtpForFamily.code}>
              {otpDigits.map((digit, idx) => (
                <div key={idx} className="otp-dark-tile">
                  {digit}
                </div>
              ))}
            </div>
            <p
              style={{
                marginTop: '0.9rem',
                marginBottom: 0,
                color: 'rgba(255, 255, 255, 0.82)',
                fontSize: 'max(16px, 0.88rem)',
              }}
            >
              {t('liveStatus.bookingDoorCodeBody')}
            </p>
          </section>
        ) : null}

        {/* Door handover confirm/reject when ARRIVED */}
        {!sharedMode && effectiveStatus === 'ARRIVED' ? (
          <Card highlight>
            <h2 style={{ marginBottom: '0.35rem' }}>{t('visit.door.heading')}</h2>
            <p style={{ fontWeight: 700, fontSize: '1.15rem', marginBottom: '0.85rem' }}>
              {helperName}
            </p>
            {details?.visit.flaggedForReview ? (
              <Toast tone="error" message={t('visit.door.blockedNotice')} />
            ) : !details?.doorOtpForFamily ? (
              <div style={{ display: 'flex', gap: '0.85rem', flexWrap: 'wrap' }}>
                <Button variant="primary" onClick={() => void handleDoorConfirm(true)}>
                  {t('visit.door.yesButton')}
                </Button>
                <Button variant="ghost" onClick={() => void handleDoorConfirm(false)}>
                  {t('visit.door.noButton')}
                </Button>
              </div>
            ) : (
              <p style={{ margin: 0, fontWeight: 700, color: 'var(--color-primary)' }}>
                {t('visit.door.otpPrompt')} {details.doorOtpForFamily.code}
              </p>
            )}
          </Card>
        ) : null}

        {/* Progress Stepper */}
        <StatusStepper
          currentStep={mapStatusToStep(effectiveStatus as BookingLiveStatusView['status'])}
        />

        {/* Quick Actions Bar (Call / Message / Report + Estimate) (Image 2) */}
        {!sharedMode && params.id ? (
          <div className="quick-actions-bar">
            <div className="round-action-group">
              <button type="button" className="round-action-btn" disabled title={t('visit.trust.maskedCallBtn')}>
                <span className="round-action-btn__circle round-action-btn__circle--primary">
                  <PhoneOff size={20} aria-hidden="true" />
                </span>
                <span>{locale === 'hi' ? 'कॉल' : 'Call'}</span>
              </button>
              <a href="#visit-chat-card" className="round-action-btn" style={{ textDecoration: 'none' }}>
                <span className="round-action-btn__circle">
                  <MessageSquare size={20} aria-hidden="true" />
                </span>
                <span>{locale === 'hi' ? 'संदेश' : 'Message'}</span>
              </a>
              <a href="#visit-report-card" className="round-action-btn" style={{ textDecoration: 'none' }}>
                <span className="round-action-btn__circle">
                  <Flag size={20} aria-hidden="true" />
                </span>
                <span>{locale === 'hi' ? 'रिपोर्ट' : 'Report'}</span>
              </a>
              <button type="button" className="round-action-btn" onClick={() => void handleShare()}>
                <span className="round-action-btn__circle">
                  <Share2 size={20} aria-hidden="true" />
                </span>
                <span>{locale === 'hi' ? 'शेयर' : 'Share'}</span>
              </button>
            </div>

            {estimatePaise !== undefined ? (
              <div style={{ textAlign: 'right' }}>
                <span style={{ display: 'block', color: 'var(--color-text-muted)', fontSize: 'max(16px, 0.85rem)', fontWeight: 700 }}>
                  {details?.booking.paymentMethod.toUpperCase() ?? 'Cash / UPI'}
                </span>
                <strong className="tabular-nums" style={{ fontSize: '1.45rem', color: 'var(--color-primary)' }}>
                  {formatInrFromPaise(estimatePaise, locale)}
                </strong>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Warm safety strip (Image 2) */}
        <div className="safety-strip">
          <ShieldAlert size={20} aria-hidden="true" style={{ flexShrink: 0, marginTop: '0.1rem' }} />
          <span>
            {locale === 'hi'
              ? 'सहयोगी कभी भी बैंक पिन या बैंक ओटीपी नहीं मांगते और कोई चिकित्सीय सलाह नहीं देते।'
              : 'Volunteers never ask for a bank PIN or banking OTP, and give no medical advice.'}
          </span>
        </div>

        {/* Checklist & Bills while IN_PROGRESS or COMPLETED */}
        {details && (effectiveStatus === 'IN_PROGRESS' || effectiveStatus === 'COMPLETED') ? (
          <>
            <Card>
              <h2>{t('visit.checklistTitle')}</h2>
              <div style={{ display: 'grid', gap: '0.55rem' }}>
                {details.visit.checklist.map((item) => (
                  <div key={item.id} style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', fontWeight: 700 }}>
                    {item.done ? <CheckSquare size={20} color="#0E6B47" /> : <Square size={20} color="#4A5F59" />}
                    <span>{t(item.labelKey)}</span>
                  </div>
                ))}
              </div>
            </Card>

            <Card>
              <h2>{t('visit.bills.title')}</h2>
              <p style={{ color: 'var(--color-warning)', fontWeight: 700 }}>
                {t('visit.bills.prescriptionReminder')}
              </p>
              {details.bills.length > 0 ? (
                <div style={{ display: 'grid', gap: '0.65rem' }}>
                  {details.bills.map((bill) => (
                    <div
                      key={bill.billId}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '0.75rem',
                        borderBottom: '1px solid var(--color-border)',
                        paddingBottom: '0.5rem',
                      }}
                    >
                      <span>
                        {bill.label} —{' '}
                        <strong className="tabular-nums">{formatInrFromPaise(bill.amountPaise, locale)}</strong>
                        {bill.disputed ? ` (${t('visit.bills.disputedBadge')})` : ''}
                      </span>
                      {!sharedMode && !bill.disputed && params.id ? (
                        <Button
                          variant="ghost"
                          onClick={() =>
                            void disputeBillItem(params.id!, bill.billId, 'Needs check').then(loadAll)
                          }
                        >
                          {t('visit.bills.disputeCta')}
                        </Button>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}
            </Card>
          </>
        ) : null}

        {/* Final breakdown, Payment & Receipt PDF + Summary when COMPLETED */}
        {!sharedMode && effectiveStatus === 'COMPLETED' && details?.breakdown ? (
          <Card highlight>
            <h2>{t('visit.final.title')}</h2>
            <dl style={{ display: 'grid', gap: '0.45rem', marginBottom: '1rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <dt>{t('visit.final.helperLabel')}</dt>
                <dd style={{ margin: 0, fontWeight: 700 }}>{details.breakdown.helperName}</dd>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <dt>{t('visit.final.serviceLabel')}</dt>
                <dd style={{ margin: 0, fontWeight: 700 }}>
                  {t(`booking.service.${details.breakdown.serviceType}.title`)}
                </dd>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <dt>{t('visit.final.doctorVisitLabel')}</dt>
                <dd style={{ margin: 0, fontWeight: 700 }}>
                  {doctorDone ? t('visit.final.done') : t('visit.final.pending')}
                </dd>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <dt>{t('visit.final.medicinesLabel')}</dt>
                <dd style={{ margin: 0, fontWeight: 700 }}>
                  {medicinesBought ? t('visit.final.yes') : t('visit.final.pending')}
                </dd>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <dt>{t('visit.final.droppedHomeLabel')}</dt>
                <dd style={{ margin: 0, fontWeight: 700 }}>
                  {droppedHome ? t('visit.final.yes') : t('visit.final.pending')}
                </dd>
              </div>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: '1.35rem',
                  borderTop: '2px solid var(--color-border)',
                  paddingTop: '0.55rem',
                }}
              >
                <dt style={{ fontWeight: 700 }}>{t('visit.final.totalLabel')}</dt>
                <dd className="tabular-nums" style={{ margin: 0, fontWeight: 700, color: 'var(--color-primary)' }}>
                  {formatInrFromPaise(details.breakdown.finalTotalPaise, locale)}
                </dd>
              </div>
            </dl>

            {details.payment?.status === 'PAID' ? (
              <div style={{ display: 'grid', gap: '1rem' }}>
                <span className="saathi-pill-badge saathi-pill-badge--success" style={{ width: 'fit-content' }}>
                  <CheckCircle2 size={18} aria-hidden="true" />
                  {t('visit.final.paidBadge')}
                </span>
                {details.summary ? (
                  <Card>
                    <h3>{t('visit.final.summaryTitle')}</h3>
                    <p style={{ margin: 0 }}>{details.summary.summaryText}</p>
                  </Card>
                ) : null}
                {details.receipt ? (
                  <a
                    className="saathi-btn saathi-btn--primary"
                    href={details.receipt.downloadUrl}
                    download={`saathi-receipt-${details.booking.id}.pdf`}
                  >
                    <Download size={20} aria-hidden="true" />
                    <span>{t('visit.final.downloadReceiptCta')}</span>
                  </a>
                ) : (
                  <Button
                    variant="primary"
                    onClick={() => params.id && void fetchReceiptAndSummary(params.id).then(loadAll)}
                  >
                    {t('visit.final.downloadReceiptCta')}
                  </Button>
                )}
              </div>
            ) : (
              <div style={{ display: 'flex', gap: '0.85rem', flexWrap: 'wrap' }}>
                <Button variant="action" onClick={() => void handleStartUpiCheckout()}>
                  {details.payment?.status === 'FAILED'
                    ? t('visit.final.retryPaymentCta')
                    : t('visit.final.payUpiCta')}
                </Button>
                <Button variant="secondary" onClick={() => void handleConfirmCash()}>
                  {t('visit.final.confirmCashClientCta')}
                </Button>
              </div>
            )}

            {upiOrderInfo ? (
              <Toast
                tone="info"
                message={`Razorpay Test Order ${upiOrderInfo.orderId} (${formatInrFromPaise(upiOrderInfo.amountPaise, locale)}) awaiting webhook confirmation.`}
              />
            ) : null}
          </Card>
        ) : null}

        {/* Rating + Favourites after COMPLETED */}
        {!sharedMode && effectiveStatus === 'COMPLETED' && params.id ? (
          <Card>
            <h2>{t('visit.trust.ratingTitle')}</h2>
            <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.75rem', flexWrap: 'wrap' }}>
              {[1, 2, 3, 4, 5].map((s) => (
                <button
                  key={s}
                  type="button"
                  className="tap-control"
                  aria-pressed={stars === s}
                  onClick={() => setStars(s)}
                >
                  <Star size={20} fill={s <= stars ? '#C25900' : 'none'} aria-hidden="true" />
                  <span>{s}</span>
                </button>
              ))}
            </div>
            <input
              className="saathi-input"
              type="text"
              value={ratingComment}
              onChange={(e) => setRatingComment(e.target.value)}
              placeholder="..."
              style={{ marginBottom: '0.75rem' }}
            />
            <label style={{ display: 'flex', gap: '0.6rem', alignItems: 'center', fontWeight: 700, marginBottom: '0.75rem' }}>
              <input
                type="checkbox"
                checked={addFav}
                onChange={(e) => setAddFav(e.target.checked)}
                style={{ width: 22, height: 22 }}
              />
              <span>{t('visit.trust.addFavourite')}</span>
            </label>
            <Button
              variant="primary"
              onClick={() =>
                void submitVolunteerRating(params.id!, stars, ratingComment, addFav).then(() =>
                  setShareMsg('Thank you for rating your helper!'),
                )
              }
            >
              {t('visit.trust.submitRatingCta')}
            </Button>
          </Card>
        ) : null}

        {/* In-app chat & Report */}
        {!sharedMode && params.id ? (
          <>
            <Card id="visit-chat-card">
              <h2 style={{ fontSize: '1.25rem' }}>{t('visit.trust.chatTitle')}</h2>
              <div style={{ display: 'grid', gap: '0.5rem', marginBottom: '0.75rem' }}>
                {chatMessages.map((m) => (
                  <div
                    key={m.messageId}
                    style={{
                      padding: '0.55rem 0.85rem',
                      borderRadius: '12px',
                      backgroundColor: 'var(--color-bg)',
                    }}
                  >
                    <strong>{m.senderLabel}: </strong>
                    <span>{m.text}</span>
                  </div>
                ))}
              </div>
              <form onSubmit={(e) => void handleSendChat(e)} style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                <input
                  className="saathi-input"
                  style={{ flex: 1, minWidth: '200px' }}
                  type="text"
                  placeholder={t('visit.trust.chatPlaceholder')}
                  value={chatText}
                  onChange={(e) => setChatText(e.target.value)}
                />
                <Button type="submit" variant="primary">
                  {t('visit.trust.sendChatCta')}
                </Button>
              </form>
            </Card>

            <Card id="visit-report-card">
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                <input
                  className="saathi-input"
                  style={{ flex: 1, minWidth: '200px' }}
                  type="text"
                  placeholder={t('visit.trust.reportPlaceholder')}
                  value={reportText}
                  onChange={(e) => setReportText(e.target.value)}
                />
                <Button
                  variant="ghost"
                  onClick={() =>
                    reportText.trim() &&
                    void submitProblemReport(params.id!, 'other', reportText.trim()).then(() => {
                      setReportText('');
                      setShareMsg('Report recorded.');
                    })
                  }
                >
                  {t('visit.trust.reportCta')}
                </Button>
              </div>
            </Card>
          </>
        ) : null}

        <button
          type="button"
          className="emergency-outline-pill"
          onClick={() => setEmergencySheetOpen(true)}
        >
          <PhoneCall size={20} aria-hidden="true" />
          <span>{t('emergency.linkLabel')} • 112 • 108</span>
        </button>
      </div>
    </main>
  );
}
