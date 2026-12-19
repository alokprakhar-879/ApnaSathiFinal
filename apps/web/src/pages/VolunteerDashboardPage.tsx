import { useEffect, useState } from 'react';
import {
  BadgeCheck,
  Clock,
  MapPin,
  Power,
  Radar,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  formatInrFromPaise,
  type IncomingRequestCard,
  type VolunteerExtendedRecord,
} from '@saathi/shared';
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

export function VolunteerDashboardPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const locale = i18n.language === 'hi' ? 'hi' : 'en';

  const [volunteer, setVolunteer] = useState<VolunteerExtendedRecord | null>(null);
  const [requests, setRequests] = useState<IncomingRequestCard[]>([]);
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
      setRequests((prev) => prev.filter((r) => r.bookingId !== evt.bookingId));
      setNotice({ tone: 'warning', message: t('volunteer.dashboard.alreadyTaken') });
    }
  });

  // Load initial profile & jobs
  useEffect(() => {
    void (async () => {
      const profile = await getMyVolunteerProfile();
      if (!profile.ok || !profile.data.volunteer) {
        navigate('/volunteer/onboarding', { replace: true });
        return;
      }
      setVolunteer(profile.data.volunteer);
      const jobsRes = await getVolunteerJobs();
      if (jobsRes.ok) setJobs(jobsRes.data.jobs ?? []);
    })();
  }, [navigate]);

  // Countdown tick + polling fallback every 5s when online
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

  // Location heartbeat every 20 seconds while online and tab is open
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

  return (
    <main id="main-content" className="section">
      <div className="container" style={{ maxWidth: '880px', display: 'grid', gap: '1.5rem' }}>
        <Card highlight={volunteer?.online}>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '1rem',
            }}
          >
            <div>
              <h1 style={{ marginBottom: '0.25rem' }}>{t('volunteer.dashboard.title')}</h1>
              {volunteer?.status === 'verified' ? (
                <span className="saathi-pill-badge saathi-pill-badge--success">
                  <BadgeCheck size={18} aria-hidden="true" />
                  {t('volunteer.dashboard.statusVerified')}
                </span>
              ) : (
                <span className="saathi-pill-badge saathi-pill-badge--warning">
                  <Clock size={18} aria-hidden="true" />
                  {t('volunteer.dashboard.statusPending')}
                </span>
              )}
            </div>

            <Button
              variant={volunteer?.online ? 'primary' : 'action'}
              icon={<Power size={22} />}
              disabled={volunteer?.status !== 'verified'}
              onClick={() => void handleToggleOnline()}
            >
              {volunteer?.online ? t('volunteer.dashboard.goOffline') : t('volunteer.dashboard.goOnline')}
            </Button>
          </div>

          <p style={{ marginTop: '1rem', marginBottom: 0, color: 'var(--color-text-muted)' }}>
            {t('volunteer.dashboard.trackingNote')}
          </p>
        </Card>

        {notice ? (
          <Toast tone={notice.tone} message={notice.message} onDismiss={() => setNotice(null)} />
        ) : null}

        <section>
          <h2>{t('volunteer.dashboard.incomingTitle')}</h2>
          {activeRequests.length === 0 ? (
            <Card>
              <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>
                <Radar size={20} aria-hidden="true" style={{ verticalAlign: 'middle', marginRight: '0.4rem' }} />
                {t('volunteer.dashboard.emptyState')}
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
                  <Card key={card.bookingId} highlight>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        marginBottom: '0.5rem',
                      }}
                    >
                      <h3 style={{ margin: 0 }}>{t(`booking.service.${card.serviceType}.title`)}</h3>
                      <span className="saathi-pill-badge saathi-pill-badge--warning">
                        <Clock size={18} aria-hidden="true" />
                        {t('volunteer.dashboard.countdownLabel', { seconds: secondsLeft })}
                      </span>
                    </div>
                    <p style={{ margin: '0.25rem 0', fontWeight: 700 }}>
                      <MapPin size={18} aria-hidden="true" style={{ verticalAlign: 'middle', marginRight: '0.3rem' }} />
                      {card.pickupText}
                      {card.destinationText ? ` → ${card.destinationText}` : ''}
                    </p>
                    <p style={{ margin: '0.25rem 0', color: 'var(--color-text-muted)' }}>
                      {t('volunteer.dashboard.distanceEta', {
                        km: card.distanceKm,
                        eta: card.etaMinutes,
                      })}
                    </p>
                    <p style={{ margin: '0.25rem 0 1rem', fontWeight: 700, color: 'var(--color-primary)' }}>
                      {t('volunteer.dashboard.earningLabel', {
                        amount: formatInrFromPaise(card.estimatedEarningPaise, locale),
                      })}
                    </p>
                    <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
                      <Button variant="action" style={{ flex: 1 }} onClick={() => void handleAccept(card)}>
                        {t('volunteer.dashboard.acceptCta')}
                      </Button>
                      <Button variant="ghost" onClick={() => void handleDecline(card.bookingId)}>
                        {t('volunteer.dashboard.declineCta')}
                      </Button>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </section>

        <section>
          <h2>{t('volunteer.dashboard.myJobsTitle')}</h2>
          {jobs.length === 0 ? (
            <Card>
              <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>{t('volunteer.dashboard.noActiveJobs')}</p>
            </Card>
          ) : (
            <div style={{ display: 'grid', gap: '1rem' }}>
              {jobs.map((job) => (
                <Card key={job.bookingId}>
                  <h3 style={{ marginBottom: '0.25rem' }}>{t(`booking.service.${job.serviceType}.title`)}</h3>
                  <p style={{ margin: '0 0 0.75rem', color: 'var(--color-text-muted)' }}>
                    {job.pickupText}
                    {job.destinationText ? ` → ${job.destinationText}` : ''}
                  </p>
                  <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                    <Button variant="action" onClick={() => navigate(`/volunteer/visit/${job.bookingId}`)}>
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
      </div>
    </main>
  );
}
