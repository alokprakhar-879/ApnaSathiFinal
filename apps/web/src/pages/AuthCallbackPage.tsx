import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { exchangeAuthCode } from '../api/authApi.js';
import { Button, Card, Toast } from '../components/ui/index.js';
import { useAuth } from '../context/AuthContext.js';

export function AuthCallbackPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { setSessionFromAuth } = useAuth();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const code = params.get('code');
    const state = params.get('state');
    if (!code || !state) {
      setFailed(true);
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const session = await exchangeAuthCode(code, state);
        if (cancelled || !session.user) return;
        setSessionFromAuth(session.user, session.expiresAtEpochSec);
        navigate('/welcome', { replace: true });
      } catch {
        if (!cancelled) {
          setFailed(true);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [params, navigate, setSessionFromAuth]);

  return (
    <main id="main-content" className="section">
      <div className="container" style={{ maxWidth: '540px' }}>
        <Card>
          {!failed ? (
            <p style={{ fontWeight: 700, margin: 0 }}>{t('auth.callbackLoading')}</p>
          ) : (
            <div style={{ display: 'grid', gap: '1rem' }}>
              <Toast tone="error" message={t('auth.callbackError')} />
              <Button variant="action" fullWidth onClick={() => navigate('/login')}>
                {t('nav.signIn')}
              </Button>
            </div>
          )}
        </Card>
      </div>
    </main>
  );
}
