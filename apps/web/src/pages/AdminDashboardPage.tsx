import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ClipboardList,
  Eye,
  LayoutDashboard,
  MapPin,
  Search,
  Settings,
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

type AdminTab =
  | 'overview'
  | 'liveBookings'
  | 'verification'
  | 'reports'
  | 'config'
  | 'users'
  | 'analytics'
  | 'audit';

export function AdminDashboardPage() {
  const { t, i18n } = useTranslation();
  const locale = i18n.language === 'hi' ? 'hi' : 'en';

  const [tab, setTab] = useState<AdminTab>('overview');
  const [searchQuery, setSearchQuery] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [queue, setQueue] = useState<
    Array<{ volunteer: VolunteerExtendedRecord; kyc: VolunteerKycSubmission | null }>
  >([]);
  const [viewedDocs, setViewedDocs] = useState<
    Record<string, { idDocumentUrl: string; selfieUrl: string }>
  >({});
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
    const res = await adminDecideVolunteer(
      volId,
      decision,
      decision === 'REJECTED' ? reason : undefined,
    );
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

  const qLower = searchQuery.trim().toLowerCase();
  const filteredBookings = qLower
    ? bookings.filter(
        (b) =>
          b.id.toLowerCase().includes(qLower) ||
          b.pickup.text.toLowerCase().includes(qLower) ||
          b.serviceType.toLowerCase().includes(qLower) ||
          b.status.toLowerCase().includes(qLower),
      )
    : bookings;

  const filteredQueue = qLower
    ? queue.filter(
        ({ volunteer }) =>
          volunteer.name.toLowerCase().includes(qLower) ||
          volunteer.volunteerId.toLowerCase().includes(qLower),
      )
    : queue;

  const filteredVolunteers = qLower
    ? volunteers.filter(
        (v) =>
          v.name.toLowerCase().includes(qLower) ||
          v.status.toLowerCase().includes(qLower),
      )
    : volunteers;

  const onlineVolunteersCount = volunteers.filter((v) => v.online).length;

  const navItems: Array<{
    id: AdminTab;
    label: string;
    icon: JSX.Element;
    badge?: number;
  }> = [
    { id: 'overview', label: locale === 'hi' ? 'अवलोकन' : 'Overview', icon: <LayoutDashboard size={18} /> },
    { id: 'liveBookings', label: t('admin.tabs.liveBookings'), icon: <MapPin size={18} /> },
    {
      id: 'verification',
      label: t('admin.tabs.verification'),
      icon: <CheckCircle2 size={18} />,
      badge: queue.length,
    },
    { id: 'reports', label: t('admin.tabs.reports'), icon: <AlertTriangle size={18} /> },
    { id: 'config', label: t('admin.tabs.config'), icon: <Settings size={18} /> },
    { id: 'users', label: t('admin.tabs.users'), icon: <Users size={18} /> },
    { id: 'analytics', label: t('admin.tabs.analytics'), icon: <BarChart3 size={18} /> },
    { id: 'audit', label: t('admin.tabs.audit'), icon: <ClipboardList size={18} /> },
  ];

  // Map projection for stylized Live Bookings preview (Patna bounding region fallback)
  const plotBookings = filteredBookings.slice(0, 8);
  const projectPin = (lat: number, lng: number, index: number) => {
    const x = Math.max(8, Math.min(92, ((lng - 85.02) / 0.18) * 100 || 20 + ((index * 19) % 65)));
    const y = Math.max(12, Math.min(88, 100 - ((lat - 25.54) / 0.12) * 100 || 25 + ((index * 23) % 55)));
    return { x, y };
  };

  const activeTitle =
    tab === 'overview'
      ? locale === 'hi'
        ? 'अवलोकन'
        : 'Overview'
      : navItems.find((n) => n.id === tab)?.label ?? t('admin.title');

  return (
    <main id="main-content" className="admin-shell">
      {/* Left Sidebar (Image 2 Admin panel) */}
      <aside className="admin-sidebar" aria-label={t('admin.title')}>
        <div className="admin-sidebar__brand">
          <span
            className="brand-logo__mark"
            style={{ width: '34px', height: '34px', fontSize: '0.95rem', fontWeight: 700 }}
          >
            S
          </span>
          <span>{t('brand.name')} Admin</span>
        </div>

        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`admin-nav-btn ${tab === item.id ? 'admin-nav-btn--active' : ''}`}
            onClick={() => setTab(item.id)}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.6rem' }}>
              {item.icon}
              <span>{item.label}</span>
            </span>
            {item.badge !== undefined && item.badge > 0 ? (
              <span className="admin-count-badge">{item.badge}</span>
            ) : null}
          </button>
        ))}
      </aside>

      {/* Main Content Workspace */}
      <section className="admin-main">
        <div className="admin-topbar">
          <div>
            <h1 style={{ margin: 0, fontSize: 'clamp(1.6rem, 2.5vw, 2.15rem)' }}>{activeTitle}</h1>
            <p style={{ margin: 0, color: 'var(--color-text-muted)', fontSize: 'max(16px, 0.9rem)' }}>
              {t('admin.title')}
            </p>
          </div>

          <div className="admin-search">
            <Search size={18} className="admin-search__icon" aria-hidden="true" />
            <input
              className="saathi-input"
              type="search"
              placeholder={locale === 'hi' ? 'बुकिंग या सहयोगी खोजें...' : 'Search bookings or volunteers'}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
        </div>

        {notice ? <Toast tone="info" message={notice} onDismiss={() => setNotice(null)} /> : null}

        {/* OVERVIEW TAB (Image 2: 4 KPIs + Live map card + Verification queue card) */}
        {tab === 'overview' ? (
          <>
            <div className="kpi-grid-4">
              <div className="kpi-card">
                <div className="kpi-card__label">
                  {locale === 'hi' ? 'कुल अनुरोध' : 'Requests tracked'}
                </div>
                <div className="kpi-card__value">{analytics?.totalBookings ?? bookings.length}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-card__label">
                  {locale === 'hi' ? 'स्वीकृति दर' : 'Acceptance rate'}
                </div>
                <div className="kpi-card__value">
                  {analytics ? `${analytics.acceptanceRatePercent}%` : '—'}
                </div>
              </div>
              <div className="kpi-card">
                <div className="kpi-card__label">
                  {locale === 'hi' ? 'ऑनलाइन सहयोगी' : 'Volunteers online'}
                </div>
                <div className="kpi-card__value">{onlineVolunteersCount}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-card__label">
                  {locale === 'hi' ? 'सत्यापन लंबित' : 'Awaiting verification'}
                </div>
                <div className="kpi-card__value">{queue.length}</div>
              </div>
            </div>

            <div className="admin-overview-grid">
              {/* Live Bookings stylized map card */}
              <Card>
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '0.6rem',
                    marginBottom: '1rem',
                  }}
                >
                  <h2 style={{ margin: 0, fontSize: '1.25rem' }}>{t('admin.tabs.liveBookings')}</h2>
                  {alerts.length > 0 ? (
                    <span className="saathi-pill-badge saathi-pill-badge--warning">
                      {alerts.length} {locale === 'hi' ? 'ध्यान दें' : 'need attention'}
                    </span>
                  ) : (
                    <span className="saathi-pill-badge saathi-pill-badge--success">
                      {bookings.length} active
                    </span>
                  )}
                </div>

                <div className="admin-map-canvas">
                  <svg viewBox="0 0 600 260" width="100%" height="260" style={{ display: 'block' }}>
                    <rect width="600" height="260" fill="#E2ECE8" />
                    <rect x="20" y="18" width="170" height="90" rx="10" fill="#D2E2DC" />
                    <rect x="210" y="18" width="180" height="90" rx="10" fill="#D2E2DC" />
                    <rect x="410" y="18" width="170" height="90" rx="10" fill="#D2E2DC" />
                    <rect x="20" y="132" width="240" height="108" rx="10" fill="#D2E2DC" />
                    <rect x="280" y="132" width="140" height="108" rx="10" fill="#D2E2DC" />
                    <rect x="440" y="132" width="140" height="108" rx="10" fill="#D2E2DC" />
                    <path d="M0 120 H600" stroke="#FFFFFF" strokeWidth="14" />
                    <path d="M200 0 V260" stroke="#FFFFFF" strokeWidth="12" />
                    <path d="M400 0 V260" stroke="#FFFFFF" strokeWidth="10" />
                    {plotBookings.length > 0 ? (
                      plotBookings.map((b, i) => {
                        const { x, y } = projectPin(b.pickup.lat, b.pickup.lng, i);
                        const isAlert =
                          b.status === 'SEARCHING' || b.status === 'NO_VOLUNTEER_FOUND';
                        return (
                          <g key={b.id}>
                            <circle
                              cx={(x / 100) * 600}
                              cy={(y / 100) * 260}
                              r={10}
                              fill={isAlert ? '#E5A62B' : '#0B4F44'}
                              stroke="#FFFFFF"
                              strokeWidth="3"
                            />
                            <title>
                              {b.id} — {b.status} ({b.pickup.text})
                            </title>
                          </g>
                        );
                      })
                    ) : (
                      <>
                        <circle cx="155" cy="96" r="9" fill="#0B4F44" stroke="#FFFFFF" strokeWidth="3" />
                        <circle cx="320" cy="145" r="10" fill="#E5A62B" stroke="#FFFFFF" strokeWidth="3" />
                        <circle cx="465" cy="84" r="9" fill="#0B4F44" stroke="#FFFFFF" strokeWidth="3" />
                      </>
                    )}
                  </svg>
                </div>

                <div style={{ marginTop: '0.85rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                  <span style={{ color: 'var(--color-text-muted)', fontSize: 'max(16px, 0.88rem)' }}>
                    {bookings.length} {locale === 'hi' ? 'बुकिंग लोड हुईं' : 'bookings loaded'}
                  </span>
                  <Button variant="ghost" onClick={() => setTab('liveBookings')}>
                    {locale === 'hi' ? 'सभी देखें' : 'View all'}
                  </Button>
                </div>
              </Card>

              {/* Verification Queue compact card (Image 2) */}
              <Card>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '0.5rem',
                    marginBottom: '0.75rem',
                  }}
                >
                  <h2 style={{ margin: 0, fontSize: '1.25rem' }}>{t('admin.tabs.verification')}</h2>
                  <Button variant="ghost" onClick={() => setTab('verification')}>
                    {locale === 'hi' ? 'कतार खोलें' : 'Open queue'}
                  </Button>
                </div>

                {filteredQueue.length === 0 ? (
                  <p style={{ margin: '1rem 0', color: 'var(--color-text-muted)' }}>
                    No pending volunteer verifications right now.
                  </p>
                ) : (
                  <div>
                    {filteredQueue.slice(0, 4).map(({ volunteer, kyc }) => (
                      <div key={volunteer.volunteerId} className="admin-queue-row">
                        <div>
                          <strong style={{ display: 'block' }}>{volunteer.name}</strong>
                          <span style={{ color: 'var(--color-text-muted)', fontSize: 'max(16px, 0.85rem)' }}>
                            {volunteer.servicesOffered.join(', ')}
                            {kyc?.rekognition ? ` • ${kyc.rekognition.similarityScore}% match` : ''}
                          </span>
                        </div>
                        <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                          {kyc ? (
                            <Button
                              variant="ghost"
                              style={{ minHeight: '42px', padding: '0.35rem 0.75rem' }}
                              onClick={() => void handleViewDocs(volunteer.volunteerId)}
                            >
                              {locale === 'hi' ? 'आईडी देखें' : 'View ID'}
                            </Button>
                          ) : null}
                          <Button
                            variant="primary"
                            style={{ minHeight: '42px', padding: '0.35rem 0.85rem' }}
                            onClick={() => void handleDecision(volunteer.volunteerId, 'VERIFIED')}
                          >
                            {locale === 'hi' ? 'स्वीकृत' : 'Approve'}
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <p
                  style={{
                    marginTop: '1rem',
                    marginBottom: 0,
                    paddingTop: '0.75rem',
                    borderTop: '1px solid var(--color-border)',
                    color: 'var(--color-text-muted)',
                    fontSize: 'max(16px, 0.84rem)',
                  }}
                >
                  Every document view is written to the audit log.
                </p>
              </Card>
            </div>
          </>
        ) : null}

        {tab === 'verification' ? (
          <div style={{ display: 'grid', gap: '1rem' }}>
            {filteredQueue.length === 0 ? (
              <Card>
                <p style={{ margin: 0 }}>No pending volunteer verifications right now.</p>
              </Card>
            ) : (
              filteredQueue.map(({ volunteer, kyc }) => (
                <Card key={volunteer.volunteerId}>
                  <h2 style={{ marginBottom: '0.25rem' }}>
                    {volunteer.name} ({volunteer.status.toUpperCase()})
                  </h2>
                  <p style={{ color: 'var(--color-text-muted)' }}>
                    Services: {volunteer.servicesOffered.join(', ')} • Languages:{' '}
                    {volunteer.languages.join(', ')}
                  </p>
                  {kyc?.rekognition ? (
                    <p style={{ fontWeight: 700, color: 'var(--color-primary)' }}>
                      {t('admin.similarityLabel', { score: kyc.rekognition.similarityScore })}
                    </p>
                  ) : null}

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '0.75rem' }}>
                    {kyc ? (
                      <Button
                        variant="secondary"
                        icon={<Eye size={18} />}
                        onClick={() => void handleViewDocs(volunteer.volunteerId)}
                      >
                        {t('admin.viewDocsCta')}
                      </Button>
                    ) : null}
                    <Button
                      variant="primary"
                      onClick={() => void handleDecision(volunteer.volunteerId, 'VERIFIED')}
                    >
                      {t('admin.approveCta')}
                    </Button>
                  </div>

                  {viewedDocs[volunteer.volunteerId] ? (
                    <p style={{ fontSize: '0.9rem', color: 'var(--color-text-muted)' }}>
                      Presigned KYC Refs: {viewedDocs[volunteer.volunteerId]!.idDocumentUrl} |{' '}
                      {viewedDocs[volunteer.volunteerId]!.selfieUrl}
                    </p>
                  ) : null}

                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <input
                      className="saathi-input"
                      style={{ flex: 1, minWidth: '200px' }}
                      type="text"
                      placeholder={t('admin.rejectPlaceholder')}
                      value={rejectReason[volunteer.volunteerId] ?? ''}
                      onChange={(e) =>
                        setRejectReason((prev) => ({
                          ...prev,
                          [volunteer.volunteerId]: e.target.value,
                        }))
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
              <Toast
                tone="warning"
                message={`${alerts.length} unaccepted / NO_VOLUNTEER_FOUND bookings require attention.`}
              />
            ) : null}
            {filteredBookings.length === 0 ? (
              <Card>
                <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>No bookings match your search.</p>
              </Card>
            ) : (
              filteredBookings.map((b) => (
                <Card key={b.id} style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem' }}>
                  <div>
                    <strong>{b.id}</strong> — {b.serviceType}
                    <div style={{ color: 'var(--color-text-muted)', fontSize: 'max(16px, 0.9rem)' }}>
                      {b.pickup.text} ({b.pickup.lat.toFixed(4)}, {b.pickup.lng.toFixed(4)})
                    </div>
                  </div>
                  <span
                    className={`saathi-pill-badge ${
                      b.status === 'COMPLETED'
                        ? 'saathi-pill-badge--success'
                        : b.status === 'SEARCHING' || b.status === 'NO_VOLUNTEER_FOUND'
                          ? 'saathi-pill-badge--warning'
                          : 'saathi-pill-badge--neutral'
                    }`}
                  >
                    {b.status}
                  </span>
                </Card>
              ))
            )}
          </div>
        ) : null}

        {tab === 'reports' ? (
          <div style={{ display: 'grid', gap: '1rem' }}>
            {reportsData.reports.map((r) => (
              <Card key={r.reportId}>
                <strong>
                  Report ({r.category}) on {r.bookingId}:
                </strong>{' '}
                {r.description}
                <div style={{ marginTop: '0.75rem' }}>
                  <Button
                    variant="secondary"
                    onClick={() =>
                      void adminResolveCase(r.reportId, 'close_only', 'Reviewed & closed').then(
                        loadAll,
                      )
                    }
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
            {reportsData.reports.length === 0 &&
            reportsData.billDisputes.length === 0 &&
            reportsData.doorFlags.length === 0 ? (
              <Card>
                <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>No open reports or disputes.</p>
              </Card>
            ) : null}
          </div>
        ) : null}

        {tab === 'users' ? (
          <div style={{ display: 'grid', gap: '0.75rem' }}>
            {filteredVolunteers.map((v) => (
              <Card key={v.volunteerId} style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem' }}>
                <div>
                  <strong>{v.name}</strong>
                  <div style={{ color: 'var(--color-text-muted)', fontSize: 'max(16px, 0.88rem)' }}>
                    Rating {v.rating} • Accepted {v.stats.acceptedCount} / Cancelled{' '}
                    {v.stats.cancelledAfterAcceptCount}
                  </div>
                </div>
                <span
                  className={`saathi-pill-badge ${
                    v.status === 'verified' ? 'saathi-pill-badge--success' : 'saathi-pill-badge--warning'
                  }`}
                >
                  {v.status}
                </span>
              </Card>
            ))}
          </div>
        ) : null}

        {tab === 'config' && sysConfig ? (
          <Card style={{ maxWidth: '560px', display: 'grid', gap: '1rem' }}>
            <h2 style={{ margin: 0 }}>PricingConfig (Version {sysConfig.pricing.version})</h2>
            <label style={{ display: 'grid', gap: '0.4rem', fontWeight: 700 }}>
              Errand flat fee (INR)
              <input
                className="saathi-input"
                type="number"
                value={errandRupees}
                onChange={(e) => setErrandRupees(e.target.value)}
              />
            </label>
            <Button variant="primary" onClick={() => void handleSavePricing()}>
              {t('admin.savePricingCta')}
            </Button>
          </Card>
        ) : null}

        {tab === 'analytics' && analytics ? (
          <div className="cards-grid-3">
            <div className="kpi-card">
              <div className="kpi-card__label">Total bookings</div>
              <div className="kpi-card__value">{analytics.totalBookings}</div>
              <span style={{ color: 'var(--color-text-muted)' }}>
                {analytics.acceptanceRatePercent}% accepted
              </span>
            </div>
            <div className="kpi-card">
              <div className="kpi-card__label">Revenue</div>
              <div className="kpi-card__value">
                {formatInrFromPaise(analytics.totalRevenuePaise, locale)}
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-card__label">Avg rating / No-helper rate</div>
              <div className="kpi-card__value">{analytics.averageRating}</div>
              <span style={{ color: 'var(--color-text-muted)' }}>
                {analytics.noVolunteerFoundRatePercent}% no-helper
              </span>
            </div>
          </div>
        ) : null}

        {tab === 'audit' ? (
          <div style={{ display: 'grid', gap: '0.55rem' }}>
            {auditLogs.map((log) => (
              <Card key={log.auditId} style={{ padding: '0.9rem 1.2rem' }}>
                <code>{log.timestampIso}</code> — <strong>{log.action}</strong> by{' '}
                <code>{log.actorId}</code> ({log.entityType}:{log.entityId})
              </Card>
            ))}
          </div>
        ) : null}
      </section>
    </main>
  );
}
