import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface ToastProps {
  tone?: ToastTone;
  message: string;
  onDismiss?: () => void;
}

function toneIcon(tone: ToastTone) {
  switch (tone) {
    case 'success':
      return <CheckCircle2 size={22} aria-hidden="true" />;
    case 'warning':
      return <AlertTriangle size={22} aria-hidden="true" />;
    case 'error':
      return <XCircle size={22} aria-hidden="true" />;
    case 'info':
      return <Info size={22} aria-hidden="true" />;
  }
}

export function Toast({ tone = 'info', message, onDismiss }: ToastProps) {
  const { t } = useTranslation();

  return (
    <div
      className={`saathi-alert saathi-alert--${tone}`}
      role={tone === 'error' || tone === 'warning' ? 'alert' : 'status'}
      aria-live="polite"
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.65rem' }}>
        <span style={{ flexShrink: 0, marginTop: '0.15rem' }}>{toneIcon(tone)}</span>
        <span style={{ fontWeight: 700 }}>{message}</span>
      </div>
      {onDismiss ? (
        <button
          type="button"
          className="tap-control"
          style={{ borderColor: 'currentColor', color: 'currentColor' }}
          aria-label={t('a11y.close')}
          onClick={onDismiss}
        >
          <X size={20} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
