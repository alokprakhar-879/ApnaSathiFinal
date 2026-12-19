import { useEffect, useState } from 'react';
import {
  BadgeCheck,
  Clock,
  IndianRupee,
  Radar,
  ShieldAlert,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  formatInrFromPaise,
  type IncomingRequestCard,
  type VolunteerExtendedRecord,
} from '@saathi/shared';
import { getVolunteerEarnings } from '../api/visitApi.js';
import {
  acceptBooking,
  declineBooking,
  getMyVolunteerProfile,
  getVolunteerJobs,
  pollIncomingRequests,
  sendVolunteerLocation,
  toggleVolunteerOnline,
  volunteerCancelBooking,
} from '../api/volunteerApi.js';
import { Button, Card, Toast } from '../components/ui/index.js';
import { useRealtimeSocket } from '../hooks/useRealtimeSocket.js';

function CountdownRing({ secondsLeft, totalSeconds = 30 }: { secondsLeft: number; totalSeconds?: number }) {
  const radius = 25;
  const circumference = 2 * Math.PI * radius;
  const ratio = Math.max(0, Math.min(1, secondsLeft / Math.max(1, totalSeconds)));
  const dashOffset = circumference * (1 - ratio);

  return (
    <div className="countdown-ring" aria-label={`${secondsLeft}s remaining`}>
      <svg width="62" height="62" viewBox="0 0 62 62" style={{ transform: 'rotate(-90deg)' }}>
        <circle cx="31" cy="31" r={radius} fill="none" stroke="#EDE7DB" strokeWidth="5" />
        <circle
          cx="31"
          cy="31"
          r={radius}
          fill="none"
          stroke={secondsLeft <= 10 ? '#C00000' : '#E5A62B'}
          strokeWidth="5"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
        />
      </svg>
      <span className="countdown-ring__label">
        0:{String(secondsLeft).padStart(2, '0')}
      </span>
    </div>
  );
}

export function VolunteerDashboardPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const locale = i18n.language === 'hi' ? 'hi' : 'en';

  const [volunteer, setVolunteer] = useState<VolunteerExtendedRecord | null>(null);
  const [requests, setRequests] = useState<IncomingRequestCard[]>([]);
  const [takenItems, setTakenItems] = useState<Array<{ bookingId: string; serviceType: string; distanceKm: number }>>([]);
  const [earnings, setEarnings] = useState<{ cashTotalPaise: number; onlineTotalPaise: number; bookingsCount: number }>({
    cashTotalPaise: 0,
    onlineTotalPaise: 0,
    bookingsCount: 0,
  });
  const [jobs, setJobs] = useState<
    Array<{
      bookingId: string;
      serviceType: string;
      status: string;
      pickupText: string;
      destinationText?: string;
      estimatedEarningPaise: number;
    }>
  >([]);
  const [notice, setNotice] = useState<{ tone: 'success' | 'warning' | 'error' | 'info'; message: string } | null>(null);
  const [nowMs, setNowMs] = useState(Date.now());

  useRealtimeSocket(import.meta.env.VITE_WS_URL as string | undefined, (evt) => {
    if (evt.type === 'NEW_REQUEST') {
      const card = evt.payload as IncomingRequestCard;
      setRequests((prev) => [card, ...prev.filter((r) => r.bookingId !== card.bookingId)]);
    } else if (evt.type === 'REQUEST_TAKEN') {
      const taken = requests.find((r) => r.bookingId === evt.bookingId);
      if (taken) {
        setTakenItems((prev) => [
          { bookingId: taken.bookingId, serviceType: taken.serviceType, distanceKm: taken.distanceKm },
          ...prev.slice(0, 2),
        ]);
      }
      setRequests((prev) => prev.filter((r) => r.bookingId !== evt.bookingId));
      setNotice({ tone: 'warning', message: t('volunteer.dashboard.alreadyTaken') });
    }
  });

  useEffect(() => {
    void (async () => {
      const profile = await getMyVolunteerProfile();
      if (!profile.ok || !profile.data.volunteer) {
        navigate('/volunteer/onboarding', { replace: true });
        return;
      }
      setVolunteer(profile.data.volunteer);
      const [jobsRes, earnRes] = await Promise.all([getVolunteerJobs(), getVolunteerEarnings()]);
      if (jobsRes.ok) setJobs(jobsRes.data.jobs ?? []);
      if (earnRes.ok) {
        setEarnings({
          cashTotalPaise: earnRes.data.cashTotalPaise ?? 0,
          onlineTotalPaise: earnRes.data.onlineTotalPaise ?? 0,
          bookingsCount: earnRes.data.bookings?.length ?? 0,
        });
      }
    })();
  }, [navigate]);

  useEffect(() => {
    const tick = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, []);

  useEffect(() => {
    if (!volunteer?.online) return;
    const poll = window.setInterval(async () => {
      const res = await pollIncomingRequests();
      if (res.ok) setRequests(res.data.requests ?? []);
    }, 5000);
    return () => window.clearInterval(poll);
  }, [volunteer?.online]);

  useEffect(() => {
    if (!volunteer?.online) return;
    const sendLoc = () => {
      if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
          (pos) => void sendVolunteerLocation(pos.coords.latitude, pos.coords.longitude),
          () => void sendVolunteerLocation(25.5955, 85.1412, 'Patna (fallback)'),
        );
      } else {
        void sendVolunteerLocation(25.5955, 85.1412, 'Patna (fallback)');
      }
    };
    sendLoc();
    const id = window.setInterval(sendLoc, 20_000);
    return () => window.clearInterval(id);
  }, [volunteer?.online]);

  const handleToggleOnline = async () => {
    if (!volunteer) return;
    setNotice(null);
    const res = await toggleVolunteerOnline(!volunteer.online);
    if (!res.ok) {
      setNotice({ tone: 'error', message: res.data.message ?? t('volunteer.dashboard.statusPending') });
      return;
    }
    if (res.data.volunteer) setVolunteer(res.data.volunteer);
  };

  const handleAccept = async (card: IncomingRequestCard) => {
    const res = await acceptBooking(card.bookingId);
    setRequests((prev) => prev.filter((r) => r.bookingId !== card.bookingId));
    if (res.status === 409) {
      setTakenItems((prev) => [
        { bookingId: card.bookingId, serviceType: card.serviceType, distanceKm: card.distanceKm },
        ...prev.slice(0, 2),
      ]);
      setNotice({ tone: 'warning', message: t('volunteer.dashboard.alreadyTaken') });
      return;
    }
    if (res.ok) {
      setNotice({ tone: 'success', message: `${card.pickupText} — Accepted!` });
      const jobsRes = await getVolunteerJobs();
      if (jobsRes.ok) setJobs(jobsRes.data.jobs ?? []);
    }
  };

  const handleDecline = async (bookingId: string) => {
    await declineBooking(bookingId);
    setRequests((prev) => prev.filter((r) => r.bookingId !== bookingId));
  };

  const handleVolunteerCancel = async (bookingId: string) => {
    await volunteerCancelBooking(bookingId);
    const jobsRes = await getVolunteerJobs();
    if (jobsRes.ok) setJobs(jobsRes.data.jobs ?? []);
  };

  const activeRequests = requests.filter((r) => Date.parse(r.expiresAtIso) > nowMs);
  const totalEarningsPaise = earnings.cashTotalPaise + earnings.onlineTotalPaise;
  const firstName = volunteer?.name?.split(' ')[0] ?? t('volunteer.dashboard.title');

  return (
    <main id="main-content" className="section">
      <div className="container" style={{ maxWidth: '860px', display: 'grid', gap: '1.35rem' }}>
        {/* Deep Emerald-Teal Volunteer Header Card (Image 2) */}
        <section className="volunteer-emerald-header">
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: '1rem' }}>
            <div>
              <span style={{ color: 'rgba(255,255,255,0.78)', fontWeight: 700, fontSize: 'max(16px, 0.88rem)' }}>
                {locale === 'hi' ? 'सहयोगी डैशबोर्ड' : 'Volunteer'}
              </span>
              <h1>{locale === 'hi' ? `नमस्ते, ${firstName}` : `Hello, ${firstName}`}</h1>
              {volunteer?.status === 'verified' ? (
                <span
                  className="saathi-pill-badge"
                  style={{
                    background: 'rgba(255,255,255,0.14)',
                    color: '#FFFFFF',
                    border: '1px solid rgba(255,255,255,0.28)',
                  }}
                >
                  <BadgeCheck size={17} aria-hidden="true" />
                  {t('volunteer.dashboard.statusVerified')}
                </span>
              ) : (
                <span className="saathi-pill-badge saathi-pill-badge--warning">
                  <Clock size={17} aria-hidden="true" />
                  {t('volunteer.dashboard.statusPending')}
                </span>
              )}
            </div>

            <button
              type="button"
              className={`online-pill-switch ${volunteer?.online ? 'online-pill-switch--on' : ''}`}
              disabled={volunteer?.status !== 'verified'}
              aria-pressed={Boolean(volunteer?.online)}
              onClick={() => void handleToggleOnline()}
            >
              <span>
                {volunteer?.online ? t('volunteer.dashboard.goOffline') : t('volunteer.dashboard.goOnline')}
              </span>
              <span className="online-pill-switch__dot" aria-hidden="true" />
            </button>
          </div>

          <div className="volunteer-earnings-row">
            <div>
              <span style={{ display: 'block', color: 'rgba(255,255,255,0.8)', fontSize: 'max(16px, 0.88rem)', fontWeight: 700 }}>
                {t('visit.earnings.title')}
              </span>
              <strong
                className="tabular-nums"
                style={{ fontSize: 'clamp(1.85rem, 3.2vw, 2.4rem)', color: '#F6C358', lineHeight: 1.15 }}
              >
                {formatInrFromPaise(totalEarningsPaise, locale)}
              </strong>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
              <span className="volunteer-stat-chip">
                {earnings.bookingsCount} {locale === 'hi' ? 'विज़िट' : 'visits'}
              </span>
              <span className="volunteer-stat-chip">
                {formatInrFromPaise(earnings.cashTotalPaise, locale)} {locale === 'hi' ? 'नकद' : 'cash'}
              </span>
              <button
                type="button"
                className="volunteer-stat-chip"
                style={{ border: '1px solid rgba(255,255,255,0.3)', cursor: 'pointer', fontFamily: 'inherit' }}
                onClick={() => navigate('/volunteer/earnings')}
              >
                <IndianRupee size={15} aria-hidden="true" style={{ verticalAlign: 'middle', marginRight: '0.2rem' }} />
                {locale === 'hi' ? 'विवरण' : 'Details'}
              </button>
            </div>
          </div>

          <p style={{ margin: 0, color: 'rgba(255,255,255,0.74)', fontSize: 'max(16px, 0.86rem)' }}>
            {t('volunteer.dashboard.trackingNote')}
          </p>
        </section>

        {notice ? (
          <Toast tone={notice.tone} message={notice.message} onDismiss={() => setNotice(null)} />
        ) : null}

        {/* Incoming Requests */}
        <section>
          <h2 style={{ fontSize: '1.3rem', marginBottom: '0.85rem' }}>
            {t('volunteer.dashboard.incomingTitle')}
          </h2>

          {activeRequests.length === 0 ? (
            <Card>
              <p style={{ margin: 0, color: 'var(--color-text-muted)', display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
                <Radar size={22} color="#0B4F44" aria-hidden="true" style={{ flexShrink: 0 }} />
                <span>{t('volunteer.dashboard.emptyState')}</span>
              </p>
            </Card>
          ) : (
            <div style={{ display: 'grid', gap: '1rem' }}>
              {activeRequests.map((card) => {
                const secondsLeft = Math.max(
                  0,
                  Math.ceil((Date.parse(card.expiresAtIso) - nowMs) / 1000),
                );
                return (
                  <Card key={card.bookingId} style={{ boxShadow: 'var(--shadow-elevated)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem' }}>
                      <div>
                        <span style={{ color: 'var(--color-text-muted)', fontSize: 'max(16px, 0.86rem)', fontWeight: 700 }}>
                          {locale === 'hi' ? 'पास में नया अनुरोध' : 'New request nearby'}
                        </span>
                        <h3 style={{ margin: '0.15rem 0 0', fontSize: '1.35rem' }}>
                          {t(`booking.service.${card.serviceType}.title`)}
                        </h3>
                      </div>
                      <CountdownRing secondsLeft={secondsLeft} />
                    </div>

                    <div className="route-connector">
                      <div className="route-connector__item">
                        <span style={{ display: 'block', fontSize: 'max(16px, 0.84rem)', color: 'var(--color-text-muted)' }}>
                          {locale === 'hi' ? 'पिकअप' : 'Pickup'}
                        </span>
                        <strong>{card.pickupText}</strong>
                      </div>
                      {card.destinationText ? (
                        <div className="route-connector__item route-connector__item--dest">
                          <span style={{ display: 'block', fontSize: 'max(16px, 0.84rem)', color: 'var(--color-text-muted)' }}>
                            {locale === 'hi' ? 'गंतव्य' : 'Destination'}
                          </span>
                          <strong>{card.destinationText}</strong>
                        </div>
                      ) : null}
                    </div>

                    <div className="chip-row">
                      <span className="soft-chip">
                        {t('volunteer.dashboard.distanceEta', {
                          km: card.distanceKm,
                          eta: card.etaMinutes,
                        })}
                      </span>
                      <span className="soft-chip soft-chip--teal">
                        {t('volunteer.dashboard.earningLabel', {
                          amount: formatInrFromPaise(card.estimatedEarningPaise, locale),
                        })}
                      </span>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '0.7fr 1.3fr', gap: '0.75rem' }}>
                      <Button variant="ghost" onClick={() => void handleDecline(card.bookingId)}>
                        {t('volunteer.dashboard.declineCta')}
                      </Button>
                      <Button variant="primary" onClick={() => void handleAccept(card)}>
                        {t('volunteer.dashboard.acceptCta')}
                      </Button>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}

          {takenItems.length > 0 ? (
            <div style={{ display: 'grid', gap: '0.65rem', marginTop: '0.85rem' }}>
              {takenItems.map((item) => (
                <Card
                  key={item.bookingId}
                  style={{
                    padding: '1rem 1.25rem',
                    opacity: 0.78,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '0.75rem',
                  }}
                >
                  <div>
                    <strong style={{ display: 'block' }}>{t(`booking.service.${item.serviceType}.title`)}</strong>
                    <span style={{ color: 'var(--color-text-muted)', fontSize: 'max(16px, 0.86rem)' }}>
                      {item.distanceKm} km away
                    </span>
                  </div>
                  <span className="soft-chip">{locale === 'hi' ? 'स्वीकारा जा चुका' : 'Already taken'}</span>
                </Card>
              ))}
            </div>
          ) : null}
        </section>

        {/* Active Jobs */}
        <section>
          <h2 style={{ fontSize: '1.3rem', marginBottom: '0.85rem' }}>
            {t('volunteer.dashboard.myJobsTitle')}
          </h2>
          {jobs.length === 0 ? (
            <Card>
              <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>
                {t('volunteer.dashboard.noActiveJobs')}
              </p>
            </Card>
          ) : (
            <div style={{ display: 'grid', gap: '1rem' }}>
              {jobs.map((job) => (
                <Card key={job.bookingId}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '0.75rem', marginBottom: '0.5rem' }}>
                    <h3 style={{ margin: 0 }}>{t(`booking.service.${job.serviceType}.title`)}</h3>
                    <strong className="tabular-nums" style={{ color: 'var(--color-primary)' }}>
                      {formatInrFromPaise(job.estimatedEarningPaise, locale)}
                    </strong>
                  </div>
                  <p style={{ margin: '0 0 1rem', color: 'var(--color-text-muted)' }}>
                    {job.pickupText}
                    {job.destinationText ? ` → ${job.destinationText}` : ''}
                  </p>
                  <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                    <Button variant="primary" onClick={() => navigate(`/volunteer/visit/${job.bookingId}`)}>
                      {t('visit.volunteer.openActiveVisit')}
                    </Button>
                    <Button variant="ghost" onClick={() => void handleVolunteerCancel(job.bookingId)}>
                      {t('volunteer.dashboard.cancelJobCta')}
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </section>

        {/* Warm reminder strip (Image 2) */}
        <div className="safety-strip">
          <ShieldAlert size={20} aria-hidden="true" style={{ flexShrink: 0, marginTop: '0.1rem' }} />
          <span>{t('visit.volunteer.emergencyBanner')}</span>
        </div>
      </div>
    </main>
  );
}
