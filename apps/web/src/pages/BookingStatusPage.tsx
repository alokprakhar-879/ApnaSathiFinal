import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  BadgeCheck,
  CheckCircle2,
  CheckSquare,
  Download,
  MapPin,
  PhoneOff,
  Search,
  Share2,
  Square,
  Star,
  XCircle,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router-dom';
import {
  formatInrFromPaise,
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
import { Button, Card, OtpInput, StatusStepper, Toast } from '../components/ui/index.js';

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

export function BookingStatusPage({ sharedMode = false }: { sharedMode?: boolean }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const params = useParams<{ id?: string; token?: string }>();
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
  const helperName =
    details?.assignedVolunteer?.name ?? view?.assignedVolunteer?.name ?? 'Helper';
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
      <div className="container" style={{ maxWidth: '860px', display: 'grid', gap: '1.25rem' }}>
        <h1>{t('liveStatus.title')}</h1>

        {shareMsg ? <Toast tone="success" message={shareMsg} onDismiss={() => setShareMsg(null)} /> : null}

        <StatusStepper
          currentStep={mapStatusToStep(effectiveStatus as BookingLiveStatusView['status'])}
        />

        {/* Unique 4-digit booking verification code generated at booking time */}
        {!sharedMode &&
        details?.doorOtpForFamily &&
        (effectiveStatus === 'SEARCHING' ||
          effectiveStatus === 'ACCEPTED' ||
          effectiveStatus === 'ON_THE_WAY') ? (
          <Card highlight>
            <h2 style={{ marginBottom: '0.35rem' }}>{t('liveStatus.bookingDoorCodeTitle')}</h2>
            <p style={{ color: 'var(--color-text-muted)', marginBottom: '1rem' }}>
              {t('liveStatus.bookingDoorCodeBody')}
            </p>
            <OtpInput
              value={details.doorOtpForFamily.code}
              onChange={() => {}}
              readOnly
              groupLabel={t('liveStatus.bookingDoorCodeTitle')}
            />
          </Card>
        ) : null}

        {/* Door handover screen when ARRIVED */}
        {!sharedMode && effectiveStatus === 'ARRIVED' ? (
          <Card highlight>
            <h2>{t('visit.door.heading')}</h2>
            <p style={{ fontWeight: 700, fontSize: '1.2rem' }}>{helperName}</p>
            {details?.visit.flaggedForReview ? (
              <Toast tone="error" message={t('visit.door.blockedNotice')} />
            ) : details?.doorOtpForFamily ? (
              <div style={{ display: 'grid', gap: '1rem' }}>
                <p style={{ fontWeight: 700, margin: 0 }}>{t('visit.door.otpPrompt')}</p>
                <OtpInput
                  value={details.doorOtpForFamily.code}
                  onChange={() => {}}
                  readOnly
                  groupLabel={t('visit.door.otpPrompt')}
                />
              </div>
            ) : (
              <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
                <Button variant="action" onClick={() => void handleDoorConfirm(true)}>
                  {t('visit.door.yesButton')}
                </Button>
                <Button variant="ghost" onClick={() => void handleDoorConfirm(false)}>
                  {t('visit.door.noButton')}
                </Button>
              </div>
            )}
          </Card>
        ) : null}

        {/* Status cards */}
        {effectiveStatus === 'NO_VOLUNTEER_FOUND' ? (
          <Card highlight>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '0.5rem' }}>
              <XCircle size={28} color="#B3261E" aria-hidden="true" />
              <h2 style={{ margin: 0 }}>{t('liveStatus.noHelperTitle')}</h2>
            </div>
            <p style={{ color: 'var(--color-text-muted)' }}>{t('liveStatus.noHelperBody')}</p>
            <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
              <Button variant="action" onClick={() => navigate('/book')}>
                {t('liveStatus.retryCta')}
              </Button>
              <Button variant="secondary" onClick={() => navigate('/book')}>
                {t('liveStatus.rescheduleCta')}
              </Button>
            </div>
          </Card>
        ) : view?.assignedVolunteer || details?.assignedVolunteer ? (
          <Card highlight>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '0.75rem',
                marginBottom: '0.75rem',
              }}
            >
              <h2 style={{ margin: 0 }}>
                {t('liveStatus.acceptedHeading', { name: helperName })}
              </h2>
              <span className="saathi-pill-badge saathi-pill-badge--success">
                <BadgeCheck size={18} aria-hidden="true" />
                {t('liveStatus.verifiedBadge')}
              </span>
            </div>
            <p style={{ fontWeight: 700, color: 'var(--color-primary)', marginBottom: '0.5rem' }}>
              {t('liveStatus.ratingEta', {
                rating: details?.assignedVolunteer?.rating ?? view?.assignedVolunteer?.rating ?? 4.9,
                eta: view?.assignedVolunteer?.etaMinutes ?? 10,
              })}
            </p>
            {(details?.assignedVolunteer?.lastLocation ?? view?.assignedVolunteer?.lastLocation) ? (
              <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>
                <MapPin size={18} aria-hidden="true" style={{ verticalAlign: 'middle', marginRight: '0.35rem' }} />
                {t('liveStatus.mapCoords')}:{' '}
                {(details?.assignedVolunteer?.lastLocation ?? view?.assignedVolunteer?.lastLocation)!.lat.toFixed(4)},{' '}
                {(details?.assignedVolunteer?.lastLocation ?? view?.assignedVolunteer?.lastLocation)!.lng.toFixed(4)}
              </p>
            ) : null}
          </Card>
        ) : (
          <Card highlight style={{ textAlign: 'center', padding: '2rem 1.5rem' }}>
            <Search size={42} color="#0F4C5C" aria-hidden="true" style={{ marginBottom: '0.75rem' }} />
            <h2>{t('liveStatus.searchingHeading')}</h2>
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

        {/* Checklist & Bills while IN_PROGRESS or COMPLETED */}
        {details && (effectiveStatus === 'IN_PROGRESS' || effectiveStatus === 'COMPLETED') ? (
          <>
            <Card>
              <h2>{t('visit.checklistTitle')}</h2>
              <div style={{ display: 'grid', gap: '0.5rem' }}>
                {details.visit.checklist.map((item) => (
                  <div key={item.id} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 700 }}>
                    {item.done ? <CheckSquare size={20} color="#1B6B3A" /> : <Square size={20} color="#3F545C" />}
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
                        {bill.label} — <strong>{formatInrFromPaise(bill.amountPaise, locale)}</strong>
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

        {/* Final breakdown, Payment & Receipt PDF + Bedrock Summary when COMPLETED */}
        {!sharedMode && effectiveStatus === 'COMPLETED' && details?.breakdown ? (
          <Card highlight>
            <h2>{t('visit.final.title')}</h2>
            <dl style={{ display: 'grid', gap: '0.4rem', marginBottom: '1rem' }}>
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
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '1.35rem', borderTop: '2px solid var(--color-border)', paddingTop: '0.5rem' }}>
                <dt style={{ fontWeight: 700 }}>{t('visit.final.totalLabel')}</dt>
                <dd style={{ margin: 0, fontWeight: 700, color: 'var(--color-primary)' }}>
                  {formatInrFromPaise(details.breakdown.finalTotalPaise, locale)}
                </dd>
              </div>
            </dl>

            {details.payment?.status === 'PAID' ? (
              <div style={{ display: 'grid', gap: '1rem' }}>
                <span className="saathi-pill-badge saathi-pill-badge--success">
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
              <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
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
            <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.75rem' }}>
              {[1, 2, 3, 4, 5].map((s) => (
                <button
                  key={s}
                  type="button"
                  className="tap-control"
                  aria-pressed={stars === s}
                  onClick={() => setStars(s)}
                >
                  <Star size={20} fill={s <= stars ? '#A64B00' : 'none'} aria-hidden="true" />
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
              <input type="checkbox" checked={addFav} onChange={(e) => setAddFav(e.target.checked)} style={{ width: 22, height: 22 }} />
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

        {/* In-app chat + Masked call stub + Share + Report */}
        {!sharedMode && params.id ? (
          <>
            <Card>
              <h2>{t('visit.trust.chatTitle')}</h2>
              <div style={{ display: 'grid', gap: '0.5rem', marginBottom: '0.75rem' }}>
                {chatMessages.map((m) => (
                  <div key={m.messageId} style={{ padding: '0.5rem 0.75rem', borderRadius: '10px', backgroundColor: 'var(--color-bg)' }}>
                    <strong>{m.senderLabel}: </strong>
                    <span>{m.text}</span>
                  </div>
                ))}
              </div>
              <form onSubmit={(e) => void handleSendChat(e)} style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.75rem' }}>
                <input
                  className="saathi-input"
                  type="text"
                  placeholder={t('visit.trust.chatPlaceholder')}
                  value={chatText}
                  onChange={(e) => setChatText(e.target.value)}
                />
                <Button type="submit" variant="primary">
                  {t('visit.trust.sendChatCta')}
                </Button>
              </form>
              <Button variant="ghost" disabled icon={<PhoneOff size={20} />}>
                {t('visit.trust.maskedCallBtn')}
              </Button>
            </Card>

            <Button variant="secondary" icon={<Share2 size={20} />} onClick={() => void handleShare()}>
              {t('liveStatus.shareCta')}
            </Button>

            <Card>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                <input
                  className="saathi-input"
                  style={{ flex: 1 }}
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
      </div>
    </main>
  );
}
