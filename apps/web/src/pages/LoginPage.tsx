import { useState, type FormEvent } from 'react';
import { Lock, LogIn, Phone, ShieldCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  fetchGoogleLoginUrl,
  startPhoneOtp,
  verifyPhoneOtp,
} from '../api/authApi.js';
import { Button, Card, NotEmergencyNoticeCard, OtpInput, Toast } from '../components/ui/index.js';
import { useAuth } from '../context/AuthContext.js';

export function LoginPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { setSessionFromAuth } = useAuth();

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showPhoneFlow, setShowPhoneFlow] = useState(false);
  const [phoneNumber, setPhoneNumber] = useState('+91');
  const [otpId, setOtpId] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [devHint, setDevHint] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetchGoogleLoginUrl();
      if (res.retryAfterSeconds) {
        setErrorMsg(t('auth.rateLimited', { seconds: res.retryAfterSeconds }));
        return;
      }
      window.location.assign(res.url);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      setErrorMsg(
        msg && msg !== 'Failed to start sign-in' ? msg : t('auth.callbackError'),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleStartPhoneOtp = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await startPhoneOtp(phoneNumber.trim());
      if (!res.ok) {
        setErrorMsg(
          res.retryAfterSeconds
            ? t('auth.rateLimited', { seconds: res.retryAfterSeconds })
            : t('auth.callbackError'),
        );
        return;
      }
      setOtpId(res.otpId ?? null);
      setDevHint(res.devOtpPreview ?? null);
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyPhoneOtp = async (e: FormEvent) => {
    e.preventDefault();
    if (!otpId) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await verifyPhoneOtp(otpId, phoneNumber.trim(), otpCode);
      if (!res.ok || !res.session?.user) {
        setErrorMsg(
          res.retryAfterSeconds
            ? t('auth.rateLimited', { seconds: res.retryAfterSeconds })
            : t('auth.callbackError'),
        );
        return;
      }
      setSessionFromAuth(res.session.user, res.session.expiresAtEpochSec);
      navigate('/welcome', { replace: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <main id="main-content" className="section">
      <div className="container auth-page-shell">
        <NotEmergencyNoticeCard />
        <Card style={{ padding: '2.25rem 2rem', boxShadow: 'var(--shadow-elevated)' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem', marginBottom: '1.5rem' }}>
            <span className="icon-medallion icon-medallion--teal">
              <ShieldCheck size={28} aria-hidden="true" />
            </span>
            <h1 style={{ margin: 0, fontSize: '1.9rem' }}>{t('auth.loginTitle')}</h1>
            <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>
              {t('auth.loginSubtitle')}
            </p>
          </div>

          {errorMsg ? (
            <div style={{ marginBottom: '1.15rem' }}>
              <Toast tone="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} />
            </div>
          ) : null}

          <Button
            variant="action"
            fullWidth
            icon={<LogIn size={22} />}
            disabled={busy}
            onClick={() => void handleGoogleSignIn()}
          >
            {t('auth.googleCta')}
          </Button>

          <div className="divider-text">{t('auth.orDivider')}</div>

          {!showPhoneFlow ? (
            <Button
              variant="secondary"
              fullWidth
              icon={<Phone size={20} />}
              onClick={() => setShowPhoneFlow(true)}
            >
              {t('auth.phoneCta')}
            </Button>
          ) : !otpId ? (
            <form onSubmit={(e) => void handleStartPhoneOtp(e)} style={{ display: 'grid', gap: '1rem' }}>
              <div>
                <label
                  htmlFor="saathi-phone-input"
                  style={{ display: 'block', fontWeight: 700, marginBottom: '0.45rem' }}
                >
                  {t('auth.phoneLabel')}
                </label>
                <input
                  id="saathi-phone-input"
                  className="saathi-input"
                  type="tel"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  placeholder={t('auth.phonePlaceholder')}
                  required
                />
              </div>
              <Button type="submit" variant="primary" fullWidth disabled={busy}>
                {t('auth.sendOtpCta')}
              </Button>
            </form>
          ) : (
            <form onSubmit={(e) => void handleVerifyPhoneOtp(e)} style={{ display: 'grid', gap: '1.1rem' }}>
              <p style={{ fontWeight: 700, margin: 0 }}>
                {t('auth.enterOtpPrompt', { phone: phoneNumber })}
              </p>
              {devHint ? (
                <Toast tone="info" message={t('auth.devOtpHint', { code: devHint })} />
              ) : null}
              <OtpInput
                value={otpCode}
                onChange={setOtpCode}
                groupLabel={t('auth.enterOtpPrompt', { phone: phoneNumber })}
              />
              <Button
                type="submit"
                variant="primary"
                fullWidth
                disabled={busy || otpCode.length !== 4}
              >
                {t('auth.verifyOtpCta')}
              </Button>
            </form>
          )}

          <p
            style={{
              marginTop: '1.5rem',
              marginBottom: 0,
              paddingTop: '1.1rem',
              borderTop: '1px solid var(--color-border)',
              display: 'flex',
              alignItems: 'flex-start',
              gap: '0.55rem',
              color: 'var(--color-text-muted)',
              fontSize: 'max(16px, 0.9rem)',
            }}
          >
            <Lock size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: '0.15rem' }} />
            <span>{t('auth.staySignedInNote')}</span>
          </p>
        </Card>
      </div>
    </main>
  );
}
