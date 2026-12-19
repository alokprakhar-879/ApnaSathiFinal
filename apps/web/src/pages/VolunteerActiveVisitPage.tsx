import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  CheckSquare,
  Clock,
  Navigation,
  Receipt,
  ShieldAlert,
  Square,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router-dom';
import { formatInrFromPaise, type ChatMessageRecord } from '@saathi/shared';
import {
  addBillItem,
  advanceVisitStatus,
  getVisitChat,
  getVisitDetails,
  markCashReceived,
  presignBillUpload,
  sendVisitChat,
  submitProblemReport,
  updateChecklistItem,
  verifyDoorOtp,
  type VisitDetailsPayload,
} from '../api/visitApi.js';
import { Button, Card, EmergencyNumbersLink, OtpInput, Toast } from '../components/ui/index.js';

export function VolunteerActiveVisitPage() {
  const { t, i18n } = useTranslation();
  const { id: bookingId = '' } = useParams<{ id: string }>();
  const locale = i18n.language === 'hi' ? 'hi' : 'en';

  const [details, setDetails] = useState<VisitDetailsPayload | null>(null);
  const [otpInput, setOtpInput] = useState('');
  const [billLabel, setBillLabel] = useState('');
  const [billRupees, setBillRupees] = useState('');
  const [billFile, setBillFile] = useState<File | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessageRecord[]>([]);
  const [chatText, setChatText] = useState('');
  const [reportText, setReportText] = useState('');
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'error'; message: string } | null>(null);
  const [elapsedMinutes, setElapsedMinutes] = useState(0);

  const loadDetails = useCallback(async () => {
    if (!bookingId) return;
    const [d, c] = await Promise.all([getVisitDetails(bookingId), getVisitChat(bookingId)]);
    if (d.ok) setDetails(d.data);
    if (c.ok) setChatMessages(c.data.messages ?? []);
  }, [bookingId]);

  useEffect(() => {
    void loadDetails();
    const poll = window.setInterval(() => void loadDetails(), 5000);
    return () => window.clearInterval(poll);
  }, [loadDetails]);

  useEffect(() => {
    const startIso = details?.visit.startedAtIso;
    if (!startIso) return;
    const tick = () => {
      setElapsedMinutes(Math.max(0, Math.floor((Date.now() - Date.parse(startIso)) / 60_000)));
    };
    tick();
    const id = window.setInterval(tick, 15_000);
    return () => window.clearInterval(id);
  }, [details?.visit.startedAtIso]);

  const booking = details?.booking;
  const targetPoint = booking?.status === 'ON_THE_WAY' ? booking.pickup : (booking?.destination ?? booking?.pickup);
  const osmNavUrl = targetPoint
    ? `https://www.openstreetmap.org/?mlat=${targetPoint.lat}&mlon=${targetPoint.lng}#map=16/${targetPoint.lat}/${targetPoint.lng}`
    : '#';

  const handleAdvance = async (toStatus: 'ON_THE_WAY' | 'ARRIVED' | 'COMPLETED') => {
    setNotice(null);
    const res = await advanceVisitStatus(bookingId, toStatus);
    if (!res.ok) {
      setNotice({ tone: 'error', message: res.data.message ?? t('booking.errors.generic') });
      return;
    }
    await loadDetails();
  };

  const handleVerifyOtp = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    const res = await verifyDoorOtp(bookingId, otpInput);
    if (!res.ok) {
      const rem = res.data.remainingAttempts !== undefined ? ` (${res.data.remainingAttempts} left)` : '';
      const wait = res.data.retryAfterSeconds ? ` Wait ${res.data.retryAfterSeconds}s.` : '';
      setNotice({ tone: 'error', message: `${res.data.message ?? 'Invalid OTP'}${rem}${wait}` });
      return;
    }
    setOtpInput('');
    await loadDetails();
  };

  const handleAddBill = async (e: FormEvent) => {
    e.preventDefault();
    const rupeesNum = Number(billRupees);
    if (!billLabel.trim() || !Number.isFinite(rupeesNum) || rupeesNum <= 0) return;

    const contentType = (billFile?.type === 'image/png' || billFile?.type === 'image/webp'
      ? billFile.type
      : 'image/jpeg') as 'image/jpeg' | 'image/png' | 'image/webp';
    const sizeBytes = billFile?.size ?? 48_000;

    const presign = await presignBillUpload(bookingId, contentType, sizeBytes);
    if (!presign.ok) return;

    await addBillItem(bookingId, {
      label: billLabel.trim(),
      amountPaise: Math.round(rupeesNum * 100),
      s3Key: presign.data.s3Key,
      contentType,
      sizeBytes,
    });
    setBillLabel('');
    setBillRupees('');
    setBillFile(null);
    setNotice({ tone: 'success', message: 'Bill added with receipt.' });
    await loadDetails();
  };

  const handleSendChat = async (e: FormEvent) => {
    e.preventDefault();
    if (!chatText.trim()) return;
    await sendVisitChat(bookingId, chatText.trim());
    setChatText('');
    await loadDetails();
  };

  const handleReport = async () => {
    if (!reportText.trim()) return;
    await submitProblemReport(bookingId, 'other', reportText.trim());
    setReportText('');
    setNotice({ tone: 'info', message: 'Problem report submitted for support review.' });
  };

  return (
    <main id="main-content" className="section">
      <div className="container" style={{ maxWidth: '860px', display: 'grid', gap: '1.25rem' }}>
        <Card highlight>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem' }}>
            <div>
              <h1 style={{ marginBottom: '0.25rem' }}>
                {booking ? t(`booking.service.${booking.serviceType}.title`) : 'Visit'} ({booking?.status ?? '...'})
              </h1>
              <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>
                {booking?.pickup.text}
                {booking?.destination ? ` → ${booking.destination.text}` : ''}
              </p>
            </div>
            <a className="saathi-btn saathi-btn--primary" href={osmNavUrl} target="_blank" rel="noreferrer">
              <Navigation size={20} aria-hidden="true" />
              <span>{t('visit.volunteer.navigateCta')}</span>
            </a>
          </div>
          {details?.visit.startedAtIso ? (
            <p style={{ marginTop: '0.75rem', marginBottom: 0, fontWeight: 700, color: 'var(--color-primary)' }}>
              <Clock size={18} aria-hidden="true" style={{ verticalAlign: 'middle', marginRight: '0.35rem' }} />
              {elapsedMinutes} min
            </p>
          ) : null}
        </Card>

        {/* Emergency notice for volunteers */}
        <Card style={{ borderColor: 'var(--color-error)', backgroundColor: 'var(--color-error-bg)' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem' }}>
            <span style={{ fontWeight: 700, color: 'var(--color-error)', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <ShieldAlert size={22} aria-hidden="true" />
              {t('visit.volunteer.emergencyBanner')}
            </span>
            <EmergencyNumbersLink />
          </div>
        </Card>

        {notice ? <Toast tone={notice.tone} message={notice.message} onDismiss={() => setNotice(null)} /> : null}

        {/* Status controls */}
        {booking?.status === 'ACCEPTED' ? (
          <Button variant="action" fullWidth onClick={() => void handleAdvance('ON_THE_WAY')}>
            {t('visit.volunteer.onTheWayCta')}
          </Button>
        ) : null}

        {booking?.status === 'ON_THE_WAY' ? (
          <Button variant="action" fullWidth onClick={() => void handleAdvance('ARRIVED')}>
            {t('visit.volunteer.arrivedCta')}
          </Button>
        ) : null}

        {booking?.status === 'ARRIVED' ? (
          <Card>
            <h2>{t('visit.door.enterOtpHeading')}</h2>
            <form onSubmit={(e) => void handleVerifyOtp(e)} style={{ display: 'grid', gap: '1rem' }}>
              <OtpInput value={otpInput} onChange={setOtpInput} groupLabel={t('visit.door.enterOtpHeading')} />
              <Button type="submit" variant="action" fullWidth disabled={otpInput.length !== 4}>
                {t('visit.door.verifyOtpCta')}
              </Button>
            </form>
          </Card>
        ) : null}

        {booking?.status === 'IN_PROGRESS' ? (
          <>
            {/* Checklist */}
            <Card>
              <h2>{t('visit.checklistTitle')}</h2>
              <div style={{ display: 'grid', gap: '0.65rem' }}>
                {details?.visit.checklist.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="tap-control"
                    style={{ justifyContent: 'flex-start' }}
                    onClick={() => void updateChecklistItem(bookingId, item.id, !item.done).then(loadDetails)}
                  >
                    {item.done ? <CheckSquare size={22} aria-hidden="true" /> : <Square size={22} aria-hidden="true" />}
                    <span>{t(item.labelKey)}</span>
                  </button>
                ))}
              </div>
            </Card>

            {/* Add Bill + Receipt Photo */}
            <Card>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
                <Receipt size={22} color="#0F4C5C" aria-hidden="true" />
                <h2 style={{ margin: 0 }}>{t('visit.bills.addBillTitle')}</h2>
              </div>
              <p style={{ color: 'var(--color-warning)', fontWeight: 700 }}>
                {t('visit.bills.prescriptionReminder')}
              </p>
              <form onSubmit={(e) => void handleAddBill(e)} style={{ display: 'grid', gap: '0.75rem' }}>
                <input
                  className="saathi-input"
                  type="text"
                  placeholder={t('visit.bills.labelPlaceholder')}
                  value={billLabel}
                  onChange={(e) => setBillLabel(e.target.value)}
                  required
                />
                <input
                  className="saathi-input"
                  type="number"
                  min={1}
                  placeholder={t('visit.bills.amountPlaceholder')}
                  value={billRupees}
                  onChange={(e) => setBillRupees(e.target.value)}
                  required
                />
                <label style={{ fontWeight: 700 }}>
                  {t('visit.bills.photoLabel')}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => setBillFile(e.target.files?.[0] ?? null)}
                    style={{ display: 'block', marginTop: '0.35rem' }}
                  />
                </label>
                <Button type="submit" variant="secondary">
                  {t('visit.bills.addBillCta')}
                </Button>
              </form>
              {details?.bills.length ? (
                <ul style={{ marginTop: '1rem', paddingLeft: '1.25rem' }}>
                  {details.bills.map((b) => (
                    <li key={b.billId}>
                      {b.label} — <strong>{formatInrFromPaise(b.amountPaise, locale)}</strong>
                    </li>
                  ))}
                </ul>
              ) : null}
            </Card>

            <Button variant="action" fullWidth onClick={() => void handleAdvance('COMPLETED')}>
              {t('visit.volunteer.completeCta')}
            </Button>
          </>
        ) : null}

        {booking?.status === 'COMPLETED' && details?.breakdown ? (
          <Card highlight>
            <h2>
              {t('visit.final.totalLabel')}: {formatInrFromPaise(details.breakdown.finalTotalPaise, locale)}
            </h2>
            {booking.paymentMethod === 'cash' && details.payment?.status !== 'PAID' ? (
              <Button variant="action" onClick={() => void markCashReceived(bookingId).then(loadDetails)}>
                {t('visit.final.payCashVolunteerCta')}
              </Button>
            ) : null}
          </Card>
        ) : null}

        {/* In-app Chat (no phone numbers) */}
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
          <form onSubmit={(e) => void handleSendChat(e)} style={{ display: 'flex', gap: '0.5rem' }}>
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
        </Card>

        {/* Report problem */}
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
            <Button variant="ghost" onClick={() => void handleReport()}>
              {t('visit.trust.reportCta')}
            </Button>
          </div>
        </Card>
      </div>
    </main>
  );
}
