import { useEffect, useRef, useState } from 'react';
import {
  CalendarCheck,
  Contrast,
  FileText,
  HeartHandshake,
  HelpCircle,
  Languages,
  LogOut,
  Menu,
  PhoneCall,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Type,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAccessibility, type TextScale } from '../../context/AccessibilityContext.js';
import { useAuth } from '../../context/AuthContext.js';
import { EmergencyNumbersSheet, Toast } from '../ui/index.js';

export function SiteHeader() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const { user, sessionNotice, clearSessionNotice, logout, logoutAll } = useAuth();
  const {
    textScale,
    setTextScale,
    highContrast,
    setHighContrast,
    language,
    setLanguage,
    emergencySheetOpen,
    setEmergencySheetOpen,
    bindAccountKey,
  } = useAccessibility();

  const [menuOpen, setMenuOpen] = useState(false);
  const menuBtnRef = useRef<HTMLButtonElement | null>(null);
  const phoneBtnRef = useRef<HTMLButtonElement | null>(null);
  const menuPanelRef = useRef<HTMLDivElement | null>(null);
  const wasMenuOpenRef = useRef(false);

  const isLanding = location.pathname === '/';

  // Sync preferences per account when user signs in/out
  useEffect(() => {
    bindAccountKey(user?.sub ?? null);
  }, [user?.sub, bindAccountKey]);

  const closeMenu = (restoreFocus = true) => {
    setMenuOpen(false);
    if (restoreFocus) {
      window.setTimeout(() => menuBtnRef.current?.focus(), 0);
    }
  };

  // Focus trap & Escape handling inside the Menu
  useEffect(() => {
    if (!menuOpen) {
      if (wasMenuOpenRef.current) {
        wasMenuOpenRef.current = false;
      }
      return;
    }
    wasMenuOpenRef.current = true;

    const panel = menuPanelRef.current;
    if (!panel) return;

    const getFocusable = () =>
      Array.from(
        panel.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );

    const focusables = getFocusable();
    focusables[0]?.focus();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeMenu(true);
        return;
      }
      if (e.key !== 'Tab') return;
      const items = getFocusable();
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [menuOpen]);

  const handleCloseEmergencySheet = () => {
    setEmergencySheetOpen(false);
    window.setTimeout(() => phoneBtnRef.current?.focus(), 0);
  };

  const textScaleOptions: Array<{ id: TextScale; label: string }> = [
    { id: 'normal', label: t('menu.textNormal') },
    { id: 'large', label: t('menu.textLarge') },
    { id: 'xlarge', label: t('menu.textXLarge') },
  ];

  return (
    <>
      <a href="#main-content" className="skip-link">
        {t('a11y.skipToMain')}
      </a>

      {/* Compact single-line sticky header (56-64px) */}
      <header className="compact-header">
        <div className="compact-header__inner">
          <Link to="/" className="brand-logo">
            <span className="brand-logo__mark">
              <HeartHandshake size={22} aria-hidden="true" />
            </span>
            <span className="brand-logo__text">{t('brand.name')}</span>
          </Link>

          <div className="compact-header__actions">
            {isLanding ? (
              <nav className="desktop-landing-nav" aria-label="Main navigation">
                <a className="site-nav__link" href="/#how-it-works">
                  {t('nav.howItWorks')}
                </a>
                <a className="site-nav__link" href="/#services">
                  {t('nav.services')}
                </a>
                <Link className="site-nav__link" to="/volunteer/dashboard">
                  {t('nav.becomeHelper')}
                </Link>
                <Link className="compact-header__cta" to="/book">
                  {t('nav.requestHelp')}
                </Link>
              </nav>
            ) : null}

            <button
              ref={phoneBtnRef}
              type="button"
              className="header-phone-btn"
              aria-label={t('emergency.linkLabel')}
              onClick={() => setEmergencySheetOpen(true)}
            >
              <PhoneCall size={22} aria-hidden="true" />
            </button>

            <button
              ref={menuBtnRef}
              type="button"
              className="header-menu-btn"
              aria-label={t('nav.menuLabel')}
              aria-expanded={menuOpen}
              aria-controls="saathi-nav-menu"
              onClick={() => setMenuOpen((prev) => !prev)}
            >
              <Menu size={22} aria-hidden="true" />
              <span className="header-menu-btn__label">{t('nav.menuLabel')}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Slide-in Side Sheet (mobile) / Dropdown Panel (desktop) */}
      {menuOpen ? (
        <div
          className="saathi-menu-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeMenu(true);
          }}
        >
          <div
            id="saathi-nav-menu"
            ref={menuPanelRef}
            className="saathi-menu-panel"
            role="dialog"
            aria-modal="true"
            aria-label={t('nav.menuTitle')}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '0.75rem',
              }}
            >
              <h2 style={{ margin: 0, fontSize: '1.25rem' }}>{t('nav.menuTitle')}</h2>
              <button
                type="button"
                className="tap-control"
                aria-label={t('a11y.close')}
                onClick={() => closeMenu(true)}
              >
                <X size={20} aria-hidden="true" />
              </button>
            </div>

            {/* a) Language segmented control */}
            <div className="menu-row">
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 700 }}>
                <Languages size={20} color="var(--color-primary)" aria-hidden="true" />
                <span>{t('menu.language')}</span>
              </div>
              <div className="segmented-control" role="group" aria-label={t('menu.language')}>
                <button
                  type="button"
                  className="segmented-control__btn"
                  aria-pressed={language === 'hi'}
                  onClick={() => setLanguage('hi', true)}
                >
                  हिंदी
                </button>
                <button
                  type="button"
                  className="segmented-control__btn"
                  aria-pressed={language === 'en'}
                  onClick={() => setLanguage('en', true)}
                >
                  English
                </button>
              </div>
            </div>

            {/* b) Larger text (Normal / Large / Extra large + live preview) */}
            <div className="menu-row">
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 700 }}>
                <Type size={20} color="var(--color-primary)" aria-hidden="true" />
                <span>{t('menu.textSize')}</span>
              </div>
              <div className="segmented-control" role="group" aria-label={t('menu.textSize')}>
                {textScaleOptions.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className="segmented-control__btn"
                    aria-pressed={textScale === opt.id}
                    onClick={() => setTextScale(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <p
                style={{
                  margin: 0,
                  color: 'var(--color-text-muted)',
                  fontSize: '1rem',
                }}
              >
                {t('menu.textPreview')}
              </p>
            </div>

            {/* c) High contrast on/off */}
            <div className="menu-row">
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 700 }}>
                <Contrast size={20} color="var(--color-primary)" aria-hidden="true" />
                <span>{t('menu.highContrast')}</span>
              </div>
              <div className="segmented-control" role="group" aria-label={t('menu.highContrast')}>
                <button
                  type="button"
                  className="segmented-control__btn"
                  aria-pressed={!highContrast}
                  onClick={() => setHighContrast(false)}
                >
                  {t('menu.off')}
                </button>
                <button
                  type="button"
                  className="segmented-control__btn"
                  aria-pressed={highContrast}
                  onClick={() => setHighContrast(true)}
                >
                  {t('menu.on')}
                </button>
              </div>
            </div>

            {/* d) Emergency numbers + "not an emergency service" notice */}
            <div className="menu-row" style={{ borderColor: 'var(--color-error)' }}>
              <button
                type="button"
                className="menu-link-row"
                style={{ borderColor: 'var(--color-error)', color: 'var(--color-error)' }}
                onClick={() => {
                  closeMenu(false);
                  setEmergencySheetOpen(true);
                }}
              >
                <PhoneCall size={20} aria-hidden="true" />
                <span>{t('emergency.linkLabel')}</span>
              </button>
              <p
                style={{
                  margin: 0,
                  fontSize: 'max(16px, 0.9rem)',
                  color: 'var(--color-text-muted)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.4rem',
                }}
              >
                <ShieldAlert size={16} color="var(--color-error)" aria-hidden="true" />
                <span>{t('emergency.notEmergencyNotice')}</span>
              </p>
            </div>

            {/* e) Navigation links */}
            <Link className="menu-link-row" to="/bookings" onClick={() => closeMenu(false)}>
              <CalendarCheck size={20} color="var(--color-primary)" aria-hidden="true" />
              <span>{t('nav.myBookings')}</span>
            </Link>
            <a className="menu-link-row" href="/#how-it-works" onClick={() => closeMenu(false)}>
              <HelpCircle size={20} color="var(--color-primary)" aria-hidden="true" />
              <span>{t('nav.howItWorks')}</span>
            </a>
            <Link className="menu-link-row" to="/privacy" onClick={() => closeMenu(false)}>
              <ShieldCheck size={20} color="var(--color-primary)" aria-hidden="true" />
              <span>{t('menu.help')}</span>
            </Link>
            <Link className="menu-link-row" to="/legal/terms" onClick={() => closeMenu(false)}>
              <FileText size={20} color="var(--color-primary)" aria-hidden="true" />
              <span>{t('menu.terms')}</span>
            </Link>
            <Link className="menu-link-row" to="/legal/privacy" onClick={() => closeMenu(false)}>
              <FileText size={20} color="var(--color-primary)" aria-hidden="true" />
              <span>{t('menu.privacy')}</span>
            </Link>

            {/* f) Log out controls (only when signed in) */}
            {user ? (
              <div style={{ display: 'grid', gap: '0.5rem', marginTop: '0.25rem' }}>
                <button
                  type="button"
                  className="menu-link-row"
                  onClick={() => {
                    closeMenu(false);
                    void logout().then(() => navigate('/', { replace: true }));
                  }}
                >
                  <LogOut size={20} color="var(--color-primary)" aria-hidden="true" />
                  <span>{t('postLogin.logoutDevice')}</span>
                </button>
                <button
                  type="button"
                  className="menu-link-row"
                  onClick={() => {
                    closeMenu(false);
                    void logoutAll().then(() => navigate('/login', { replace: true }));
                  }}
                >
                  <ShieldOff size={20} color="var(--color-error)" aria-hidden="true" />
                  <span>{t('postLogin.logoutEverywhere')}</span>
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      <EmergencyNumbersSheet open={emergencySheetOpen} onClose={handleCloseEmergencySheet} />

      {sessionNotice ? (
        <div className="container" style={{ marginTop: '1rem' }}>
          <Toast
            tone="warning"
            message={t('auth.sessionExpired')}
            onDismiss={clearSessionNotice}
          />
        </div>
      ) : null}
    </>
  );
}
