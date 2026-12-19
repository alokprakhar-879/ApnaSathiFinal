import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ClipboardList,
  Eye,
  MapPin,
  Settings,
  ShieldAlert,
  Users,
  XCircle,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  formatInrFromPaise,
  type AdminAnalyticsSnapshot,
  type AdminSystemConfig,
  type AuditLogEntry,
  type BookingRecord,
  type VolunteerExtendedRecord,
  type VolunteerKycSubmission,
} from '@saathi/shared';
import {
  adminDecideVolunteer,
  adminGetAnalytics,
  adminGetAuditLogs,
  adminGetConfig,
  adminListLiveBookings,
  adminListPendingVolunteers,
  adminListReports,
  adminListVolunteers,
  adminResolveCase,
  adminUpdatePricing,
  adminViewVolunteerDocs,
} from '../api/adminPrivacyApi.js';
import { Button, Card, Toast } from '../components/ui/index.js';

type AdminTab = 'verification' | 'liveBookings' | 'reports' | 'users' | 'config' | 'analytics' | 'audit';

export function AdminDashboardPage() {
  const { t, i18n } = useTranslation();
  const locale = i18n.language === 'hi' ? 'hi' : 'en';

  const [tab, setTab] = useState<AdminTab>('verification');
  const [notice, setNotice] = useState<string | null>(null);
  const [queue, setQueue] = useState<Array<{ volunteer: VolunteerExtendedRecord; kyc: VolunteerKycSubmission | null }>>([]);
  const [viewedDocs, setViewedDocs] = useState<Record<string, { idDocumentUrl: string; selfieUrl: string }>>({});
  const [rejectReason, setRejectReason] = useState<Record<string, string>>({});
  const [bookings, setBookings] = useState<BookingRecord[]>([]);
  const [alerts, setAlerts] = useState<BookingRecord[]>([]);
  const [reportsData, setReportsData] = useState<{
    reports: Array<{ reportId: string; bookingId: string; category: string; description: string }>;
    billDisputes: Array<{ billId: string; bookingId: string; label: string; disputeReason?: string }>;
    doorFlags: Array<{ bookingId: string; flagReason?: string }>;
  }>({ reports: [], billDisputes: [], doorFlags: [] });
  const [volunteers, setVolunteers] = useState<VolunteerExtendedRecord[]>([]);
  const [sysConfig, setSysConfig] = useState<AdminSystemConfig | null>(null);
  const [errandRupees, setErrandRupees] = useState('80');
  const [analytics, setAnalytics] = useState<AdminAnalyticsSnapshot | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);

  const loadAll = useCallback(async () => {
    const [q, lb, rep, us, cfg, an, aud] = await Promise.all([
      adminListPendingVolunteers(),
      adminListLiveBookings(),
      adminListReports(),
      adminListVolunteers(),
      adminGetConfig(),
      adminGetAnalytics(),
      adminGetAuditLogs(),
    ]);
    if (q.ok && q.data.queue) setQueue(q.data.queue);
    if (lb.ok) {
      setBookings(lb.data.bookings ?? []);
      setAlerts(lb.data.alerts ?? []);
    }
    if (rep.ok) {
      setReportsData({
        reports: rep.data.reports ?? [],
        billDisputes: rep.data.billDisputes ?? [],
        doorFlags: rep.data.doorFlags ?? [],
      });
    }
    if (us.ok && us.data.volunteers) setVolunteers(us.data.volunteers);
    if (cfg.ok) {
      setSysConfig(cfg.data);
      setErrandRupees(String(cfg.data.pricing.config.errandFlatPaise / 100));
    }
    if (an.ok && an.data.analytics) setAnalytics(an.data.analytics);
    if (aud.ok && aud.data.auditLogs) setAuditLogs(aud.data.auditLogs);
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleViewDocs = async (volId: string) => {
    const res = await adminViewVolunteerDocs(volId);
    if (res.ok) {
      setViewedDocs((prev) => ({
        ...prev,
        [volId]: { idDocumentUrl: res.data.idDocumentUrl, selfieUrl: res.data.selfieUrl },
      }));
      setNotice('Document access logged to AuditLog.');
      await loadAll();
    }
  };

  const handleDecision = async (volId: string, decision: 'VERIFIED' | 'REJECTED') => {
    const reason = rejectReason[volId] ?? 'Document unclear';
    const res = await adminDecideVolunteer(volId, decision, decision === 'REJECTED' ? reason : undefined);
    if (res.ok) {
      setNotice(`Volunteer ${volId} marked ${decision}`);
      await loadAll();
    }
  };

  const handleSavePricing = async () => {
    if (!sysConfig) return;
    const p = sysConfig.pricing.config;
    await adminUpdatePricing({
      countryCode: p.countryCode,
      zone: p.zone,
      errandFlatPaise: Math.round(Number(errandRupees) * 100),
      hospitalBasePaise: p.hospitalBasePaise,
      hospitalBaseHours: p.hospitalBaseHours,
      hospitalExtraHourPaise: p.hospitalExtraHourPaise,
      fullDayFlatPaise: p.fullDayFlatPaise,
      fullDayMaxHours: p.fullDayMaxHours,
      commissionBasisPoints: p.commissionBasisPoints,
    });
    setNotice('PricingConfig version saved & audited.');
    await loadAll();
  };

  return (
    <main id="main-content" className="section">
      <div className="container" style={{ display: 'grid', gap: '1.25rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
          <span className="icon-medallion icon-medallion--teal" style={{ width: '50px', height: '50px' }}>
            <ShieldAlert size={26} aria-hidden="true" />
          </span>
          <h1 style={{ margin: 0 }}>{t('admin.title')}</h1>
        </div>

        {notice ? <Toast tone="info" message={notice} onDismiss={() => setNotice(null)} /> : null}

        <div className="admin-tabs-bar">
          {(
            [
              ['verification', t('admin.tabs.verification'), <CheckCircle2 size={18} />],
              ['liveBookings', t('admin.tabs.liveBookings'), <MapPin size={18} />],
              ['reports', t('admin.tabs.reports'), <AlertTriangle size={18} />],
              ['users', t('admin.tabs.users'), <Users size={18} />],
              ['config', t('admin.tabs.config'), <Settings size={18} />],
              ['analytics', t('admin.tabs.analytics'), <BarChart3 size={18} />],
              ['audit', t('admin.tabs.audit'), <ClipboardList size={18} />],
            ] as const
          ).map(([id, label, icon]) => (
            <Button
              key={id}
              variant={tab === id ? 'primary' : 'ghost'}
              style={tab === id ? undefined : { borderColor: 'transparent' }}
              icon={icon}
              onClick={() => setTab(id)}
            >
              {label}
            </Button>
          ))}
        </div>

        {tab === 'verification' ? (
          <div style={{ display: 'grid', gap: '1rem' }}>
            {queue.length === 0 ? (
              <Card>
                <p style={{ margin: 0 }}>No pending volunteer verifications right now.</p>
              </Card>
            ) : (
              queue.map(({ volunteer, kyc }) => (
                <Card key={volunteer.volunteerId}>
                  <h2 style={{ marginBottom: '0.25rem' }}>
                    {volunteer.name} ({volunteer.status.toUpperCase()})
                  </h2>
                  <p style={{ color: 'var(--color-text-muted)' }}>
                    Services: {volunteer.servicesOffered.join(', ')} • Languages: {volunteer.languages.join(', ')}
                  </p>
                  {kyc?.rekognition ? (
                    <p style={{ fontWeight: 700, color: 'var(--color-primary)' }}>
                      {t('admin.similarityLabel', { score: kyc.rekognition.similarityScore })}
                    </p>
                  ) : null}

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '0.75rem' }}>
                    {kyc ? (
                      <Button variant="secondary" icon={<Eye size={18} />} onClick={() => void handleViewDocs(volunteer.volunteerId)}>
                        {t('admin.viewDocsCta')}
                      </Button>
                    ) : null}
                    <Button variant="action" onClick={() => void handleDecision(volunteer.volunteerId, 'VERIFIED')}>
                      {t('admin.approveCta')}
                    </Button>
                  </div>

                  {viewedDocs[volunteer.volunteerId] ? (
                    <p style={{ fontSize: '0.9rem', color: 'var(--color-text-muted)' }}>
                      Presigned KYC Refs: {viewedDocs[volunteer.volunteerId]!.idDocumentUrl} | {viewedDocs[volunteer.volunteerId]!.selfieUrl}
                    </p>
                  ) : null}

                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <input
                      className="saathi-input"
                      style={{ flex: 1 }}
                      type="text"
                      placeholder={t('admin.rejectPlaceholder')}
                      value={rejectReason[volunteer.volunteerId] ?? ''}
                      onChange={(e) =>
                        setRejectReason((prev) => ({ ...prev, [volunteer.volunteerId]: e.target.value }))
                      }
                    />
                    <Button
                      variant="ghost"
                      icon={<XCircle size={18} />}
                      onClick={() => void handleDecision(volunteer.volunteerId, 'REJECTED')}
                    >
                      {t('admin.rejectCta')}
                    </Button>
                  </div>
                </Card>
              ))
            )}
          </div>
        ) : null}

        {tab === 'liveBookings' ? (
          <div style={{ display: 'grid', gap: '1rem' }}>
            {alerts.length > 0 ? (
              <Toast tone="warning" message={`${alerts.length} unaccepted / NO_VOLUNTEER_FOUND bookings require attention.`} />
            ) : null}
            {bookings.map((b) => (
              <Card key={b.id}>
                <strong>{b.id}</strong> — {b.serviceType} • <span>{b.status}</span> • {b.pickup.text} ({b.pickup.lat.toFixed(4)}, {b.pickup.lng.toFixed(4)})
              </Card>
            ))}
          </div>
        ) : null}

        {tab === 'reports' ? (
          <div style={{ display: 'grid', gap: '1rem' }}>
            {reportsData.reports.map((r) => (
              <Card key={r.reportId}>
                <strong>Report ({r.category}) on {r.bookingId}:</strong> {r.description}
                <div style={{ marginTop: '0.5rem' }}>
                  <Button
                    variant="secondary"
                    onClick={() => void adminResolveCase(r.reportId, 'close_only', 'Reviewed & closed').then(loadAll)}
                  >
                    Close case
                  </Button>
                </div>
              </Card>
            ))}
            {reportsData.billDisputes.map((d) => (
              <Card key={d.billId}>
                <strong>Bill Dispute on {d.bookingId}:</strong> {d.label} — {d.disputeReason}
              </Card>
            ))}
            {reportsData.doorFlags.map((f) => (
              <Card key={f.bookingId} highlight>
                <strong>Door Rejection Flag ({f.bookingId}):</strong> {f.flagReason}
              </Card>
            ))}
          </div>
        ) : null}

        {tab === 'users' ? (
          <div style={{ display: 'grid', gap: '0.75rem' }}>
            {volunteers.map((v) => (
              <Card key={v.volunteerId}>
                <strong>{v.name}</strong> ({v.status}) • Rating {v.rating} • Accepted {v.stats.acceptedCount} / Cancelled {v.stats.cancelledAfterAcceptCount}
              </Card>
            ))}
          </div>
        ) : null}

        {tab === 'config' && sysConfig ? (
          <Card>
            <h2>PricingConfig (Version {sysConfig.pricing.version})</h2>
            <label style={{ display: 'block', fontWeight: 700, marginBottom: '0.5rem' }}>
              Errand flat fee (INR)
              <input
                className="saathi-input"
                type="number"
                value={errandRupees}
                onChange={(e) => setErrandRupees(e.target.value)}
              />
            </label>
            <Button variant="action" onClick={() => void handleSavePricing()}>
              {t('admin.savePricingCta')}
            </Button>
          </Card>
        ) : null}

        {tab === 'analytics' && analytics ? (
          <div className="cards-grid-3">
            <Card>
              <strong>Total bookings:</strong> {analytics.totalBookings} ({analytics.acceptanceRatePercent}% accepted)
            </Card>
            <Card>
              <strong>Revenue:</strong> {formatInrFromPaise(analytics.totalRevenuePaise, locale)}
            </Card>
            <Card>
              <strong>Avg rating / No-helper rate:</strong> {analytics.averageRating} / {analytics.noVolunteerFoundRatePercent}%
            </Card>
          </div>
        ) : null}

        {tab === 'audit' ? (
          <div style={{ display: 'grid', gap: '0.5rem' }}>
            {auditLogs.map((log) => (
              <Card key={log.auditId}>
                <code>{log.timestampIso}</code> — <strong>{log.action}</strong> by <code>{log.actorId}</code> ({log.entityType}:{log.entityId})
              </Card>
            ))}
          </div>
        ) : null}
      </div>
    </main>
  );
}
