import { useEffect, useState } from 'react';
import {
  CalendarCheck,
  CheckCircle2,
  Clock,
  MapPin,
  Search,
  XCircle,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { formatInrFromPaise, type BookingRecord, type BookingStatus } from '@saathi/shared';
import { cancelBooking, listMyBookings } from '../api/bookingApi.js';
import { Button, Card, Toast } from '../components/ui/index.js';

function statusBadgeProps(status: BookingStatus) {
  switch (status) {
    case 'COMPLETED':
      return {
        className: 'saathi-pill-badge saathi-pill-badge--success',
        icon: <CheckCircle2 size={18} aria-hidden="true" />,
      };
    case 'CANCELLED':
    case 'NO_VOLUNTEER_FOUND':
      return {
        className: 'saathi-pill-badge saathi-pill-badge--error',
        icon: <XCircle size={18} aria-hidden="true" />,
      };
    case 'SEARCHING':
      return {
        className: 'saathi-pill-badge saathi-pill-badge--warning',
        icon: <Search size={18} aria-hidden="true" />,
      };
    default:
      return {
        className: 'saathi-pill-badge saathi-pill-badge--warning',
        icon: <Clock size={18} aria-hidden="true" />,
      };
  }
}

const CANCELLABLE_STATUSES: BookingStatus[] = ['DRAFT', 'SEARCHING', 'ACCEPTED', 'ON_THE_WAY', 'ARRIVED'];

export function MyBookingsPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const locale = i18n.language === 'hi' ? 'hi' : 'en';

  const [bookings, setBookings] = useState<BookingRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      setLoading(true);
      try {
        const list = await listMyBookings();
        setBookings(list);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const handleCancel = async (bookingId: string) => {
    setBusyId(bookingId);
    setNotice(null);
    try {
      const res = await cancelBooking(bookingId, 'Cancelled by user');
      if (res.ok && res.booking) {
        setBookings((prev) => prev.map((b) => (b.id === bookingId ? res.booking! : b)));
      } else {
        setNotice(res.message ?? t('booking.errors.generic'));
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <main id="main-content" className="section">
      <div className="container" style={{ maxWidth: '940px' }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '1rem',
            marginBottom: '2rem',
          }}
        >
          <div>
            <h1 style={{ marginBottom: '0.25rem' }}>{t('myBookings.title')}</h1>
            <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>{t('myBookings.subtitle')}</p>
          </div>
          <Button variant="action" onClick={() => navigate('/book')}>
            {t('myBookings.newBookingCta')}
          </Button>
        </div>

        {notice ? (
          <div style={{ marginBottom: '1rem' }}>
            <Toast tone="error" message={notice} onDismiss={() => setNotice(null)} />
          </div>
        ) : null}

        {loading ? (
          <Card>
            <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>…</p>
          </Card>
        ) : bookings.length === 0 ? (
          <Card style={{ textAlign: 'center', padding: '3rem 1.5rem' }}>
            <span
              className="icon-medallion icon-medallion--teal"
              style={{ margin: '0 auto 1rem' }}
            >
              <CalendarCheck size={28} aria-hidden="true" />
            </span>
            <p style={{ marginBottom: '1.25rem', color: 'var(--color-text-muted)' }}>
              {t('myBookings.empty')}
            </p>
            <Button variant="action" onClick={() => navigate('/book')}>
              {t('myBookings.newBookingCta')}
            </Button>
          </Card>
        ) : (
          <div style={{ display: 'grid', gap: '1.15rem' }}>
            {bookings.map((booking) => {
              const badge = statusBadgeProps(booking.status);
              const canCancel = CANCELLABLE_STATUSES.includes(booking.status);
              return (
                <Card key={booking.id}>
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'flex-start',
                      justifyContent: 'space-between',
                      gap: '0.85rem',
                      marginBottom: '1rem',
                    }}
                  >
                    <div>
                      <h2 style={{ fontSize: '1.35rem', marginBottom: '0.3rem' }}>
                        {t(`booking.service.${booking.serviceType}.title`)}
                        {booking.elderName ? ` • ${booking.elderName}` : ''}
                      </h2>
                      <p
                        style={{
                          margin: 0,
                          color: 'var(--color-text-muted)',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '0.4rem',
                        }}
                      >
                        <MapPin size={18} aria-hidden="true" />
                        <span>{booking.pickup.text}</span>
                      </p>
                    </div>
                    <span className={badge.className}>
                      {badge.icon}
                      <span>{t(`myBookings.status.${booking.status}`)}</span>
                    </span>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '1rem',
                      paddingTop: '1rem',
                      borderTop: '1px solid var(--color-border)',
                    }}
                  >
                    <strong className="tabular-nums" style={{ color: 'var(--color-primary)', fontSize: '1.22rem' }}>
                      {formatInrFromPaise(booking.priceEstimate.totalPaise, locale)}{' '}
                      <span style={{ color: 'var(--color-text-muted)', fontSize: '0.95rem' }}>
                        ({booking.paymentMethod.toUpperCase()})
                      </span>
                    </strong>
                    {canCancel ? (
                      <Button
                        variant="ghost"
                        disabled={busyId === booking.id}
                        onClick={() => void handleCancel(booking.id)}
                      >
                        {busyId === booking.id ? t('myBookings.cancelling') : t('myBookings.cancelCta')}
                      </Button>
                    ) : null}
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
}
