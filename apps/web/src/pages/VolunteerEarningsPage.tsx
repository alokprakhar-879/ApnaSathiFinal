import { useEffect, useState } from 'react';
import { IndianRupee } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatInrFromPaise } from '@saathi/shared';
import { getVolunteerEarnings } from '../api/visitApi.js';
import { Card } from '../components/ui/index.js';

export function VolunteerEarningsPage() {
  const { t, i18n } = useTranslation();
  const locale = i18n.language === 'hi' ? 'hi' : 'en';
  const [data, setData] = useState<{
    cashTotalPaise: number;
    onlineTotalPaise: number;
    weeklyTotalPaise: number;
    monthlyTotalPaise: number;
    bookings: Array<{ bookingId: string; method: 'cash' | 'upi'; amountPaise: number; paidAtIso: string }>;
  } | null>(null);

  useEffect(() => {
    void getVolunteerEarnings().then((res) => {
      if (res.ok) setData(res.data);
    });
  }, []);

  return (
    <main id="main-content" className="section">
      <div className="container" style={{ maxWidth: '880px', display: 'grid', gap: '1.25rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
          <span className="icon-medallion icon-medallion--teal" style={{ width: '50px', height: '50px' }}>
            <IndianRupee size={26} aria-hidden="true" />
          </span>
          <h1 style={{ margin: 0 }}>{t('visit.earnings.title')}</h1>
        </div>

        <div className="cards-grid-3">
          <Card>
            <p style={{ color: 'var(--color-text-muted)', marginBottom: '0.4rem', fontWeight: 700 }}>
              {t('visit.earnings.cashTotal')}
            </p>
            <strong className="tabular-nums" style={{ fontSize: '1.85rem', color: 'var(--color-primary)' }}>
              {formatInrFromPaise(data?.cashTotalPaise ?? 0, locale)}
            </strong>
          </Card>
          <Card>
            <p style={{ color: 'var(--color-text-muted)', marginBottom: '0.4rem', fontWeight: 700 }}>
              {t('visit.earnings.onlineTotal')}
            </p>
            <strong className="tabular-nums" style={{ fontSize: '1.85rem', color: 'var(--color-primary)' }}>
              {formatInrFromPaise(data?.onlineTotalPaise ?? 0, locale)}
            </strong>
          </Card>
          <Card highlight>
            <p style={{ color: 'var(--color-text-muted)', marginBottom: '0.4rem', fontWeight: 700 }}>
              {t('visit.earnings.weeklyTotal')} / {t('visit.earnings.monthlyTotal')}
            </p>
            <strong className="tabular-nums" style={{ fontSize: '1.45rem', color: 'var(--color-primary)' }}>
              {formatInrFromPaise(data?.weeklyTotalPaise ?? 0, locale)} /{' '}
              {formatInrFromPaise(data?.monthlyTotalPaise ?? 0, locale)}
            </strong>
          </Card>
        </div>

        <Card>
          <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>{t('visit.earnings.payoutNote')}</p>
        </Card>
      </div>
    </main>
  );
}
