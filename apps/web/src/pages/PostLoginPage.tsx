import { useState } from 'react';
import { BadgeCheck, HeartHandshake, LogOut, ShieldOff, UserCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate } from 'react-router-dom';
import type { AuthIntent } from '@saathi/shared';
import { Button, Card, Toast } from '../components/ui/index.js';
import { useAuth } from '../context/AuthContext.js';

export function PostLoginPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user, loading, chooseIntent, logout, logoutAll } = useAuth();
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  if (!loading && !user) {
    return <Navigate to="/login" replace />;
  }

  const handleSelectIntent = async (intent: AuthIntent, label: string) => {
    setSaving(true);
    try {
      await chooseIntent(intent);
      setSavedNotice(t('postLogin.savedBanner', { role: label }));
      if (intent === 'need_help' || intent === 'book_for_parent') {
        navigate('/book');
      } else if (intent === 'want_to_help') {
        navigate('/volunteer/onboarding');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleLogoutDevice = async () => {
    await logout();
    navigate('/', { replace: true });
  };

  const handleLogoutEverywhere = async () => {
    await logoutAll();
    navigate('/login', { replace: true });
  };

  const roleCards: Array<{
    intent: AuthIntent;
    title: string;
    description: string;
    icon: JSX.Element;
    tone: string;
  }> = [
    {
      intent: 'need_help',
      title: t('postLogin.roles.needHelp.title'),
      description: t('postLogin.roles.needHelp.description'),
      icon: <UserCheck size={28} aria-hidden="true" />,
      tone: 'icon-medallion icon-medallion--teal',
    },
    {
      intent: 'book_for_parent',
      title: t('postLogin.roles.bookForParent.title'),
      description: t('postLogin.roles.bookForParent.description'),
      icon: <HeartHandshake size={28} aria-hidden="true" />,
      tone: 'icon-medallion icon-medallion--warm',
    },
    {
      intent: 'want_to_help',
      title: t('postLogin.roles.wantToHelp.title'),
      description: t('postLogin.roles.wantToHelp.description'),
      icon: <BadgeCheck size={28} aria-hidden="true" />,
      tone: 'icon-medallion icon-medallion--green',
    },
  ];

  return (
    <main id="main-content" className="section">
      <div className="container" style={{ maxWidth: '1040px' }}>
        <div className="section-header" style={{ marginBottom: '2rem' }}>
          <span className="section-header__eyebrow">
            {t('postLogin.greeting', { name: user?.name ?? '' })}
          </span>
          <h1 style={{ marginBottom: '0.5rem' }}>{t('postLogin.question')}</h1>
          <p style={{ color: 'var(--color-text-muted)', margin: 0 }}>{t('postLogin.subtitle')}</p>
        </div>

        {savedNotice ? (
          <div style={{ marginBottom: '1.5rem' }}>
            <Toast tone="success" message={savedNotice} onDismiss={() => setSavedNotice(null)} />
          </div>
        ) : null}

        <div className="cards-grid-3" style={{ marginBottom: '2rem' }}>
          {roleCards.map((item) => {
            const isSelected = user?.selectedIntent === item.intent;
            return (
              <Card
                key={item.intent}
                highlight={isSelected}
                className={isSelected ? 'service-tile-card service-tile-card--selected' : 'service-tile-card'}
              >
                <div>
                  <span className={item.tone} style={{ marginBottom: '1.1rem' }}>
                    {item.icon}
                  </span>
                  <h2 style={{ fontSize: '1.4rem', marginBottom: '0.45rem' }}>{item.title}</h2>
                  <p style={{ color: 'var(--color-text-muted)', margin: 0 }}>{item.description}</p>
                </div>

                <Button
                  variant={isSelected ? 'primary' : 'action'}
                  fullWidth
                  disabled={saving}
                  onClick={() => void handleSelectIntent(item.intent, item.title)}
                >
                  {item.title}
                </Button>
              </Card>
            );
          })}
        </div>

        <Card>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '1rem',
            }}
          >
            <h2 style={{ fontSize: '1.25rem', margin: 0 }}>
              {t('postLogin.accountActionsTitle')}
            </h2>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem' }}>
              <Button
                variant="secondary"
                icon={<LogOut size={20} />}
                onClick={() => void handleLogoutDevice()}
              >
                {t('postLogin.logoutDevice')}
              </Button>
              <Button
                variant="ghost"
                icon={<ShieldOff size={20} />}
                onClick={() => void handleLogoutEverywhere()}
              >
                {t('postLogin.logoutEverywhere')}
              </Button>
            </div>
          </div>
        </Card>
      </div>
    </main>
  );
}
