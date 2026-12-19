import { useEffect, useState } from 'react';
import {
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
      return { className: 'saathi-pill-badge saathi-pill-badge--success', icon: <CheckCircle2 size={18} aria-hidden="true" /> };
    case 'CANCELLED':
    case 'NO_VOLUNTEER_FOUND':
      return {
        className: 'saathi-pill-badge',
        style: {
          backgroundColor: 'var(--color-error-bg)',
          color: 'var(--color-error)',
          border: '1.5px solid var(--color-error)',
        },
        icon: <XCircle size={18} aria-hidden="true" />,
      };
    case 'SEARCHING':
      return { className: 'saathi-pill-badge saathi-pill-badge--warning', icon: <Search size={18} aria-hidden="true" /> };
    default:
      return { className: 'saathi-pill-badge saathi-pill-badge--warning', icon: <Clock size={18} aria-hidden="true" /> };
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
      <div className="container" style={{ maxWidth: '900px' }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '1rem',
            marginBottom: '1.5rem',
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
            <p style={{ margin: 0 }}>…</p>
          </Card>
        ) : bookings.length === 0 ? (
          <Card>
            <p style={{ marginBottom: '1rem' }}>{t('myBookings.empty')}</p>
            <Button variant="action" onClick={() => navigate('/book')}>
              {t('myBookings.newBookingCta')}
            </Button>
          </Card>
        ) : (
          <div style={{ display: 'grid', gap: '1rem' }}>
            {bookings.map((booking) => {
              const badge = statusBadgeProps(booking.status);
              const canCancel = CANCELLABLE_STATUSES.includes(booking.status);
              return (
                <Card key={booking.id}>
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '0.75rem',
                      marginBottom: '0.75rem',
                    }}
                  >
                    <div>
                      <h2 style={{ fontSize: '1.35rem', marginBottom: '0.2rem' }}>
                        {t(`booking.service.${booking.serviceType}.title`)}
                        {booking.elderName ? ` • ${booking.elderName}` : ''}
                      </h2>
                      <p style={{ margin: 0, color: 'var(--color-text-muted)', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                        <MapPin size={18} aria-hidden="true" />
                        <span>{booking.pickup.text}</span>
                      </p>
                    </div>
                    <span className={badge.className} style={badge.style}>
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
                    }}
                  >
                    <strong style={{ color: 'var(--color-primary)', fontSize: '1.2rem' }}>
                      {formatInrFromPaise(booking.priceEstimate.totalPaise, locale)} ({booking.paymentMethod.toUpperCase()})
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
