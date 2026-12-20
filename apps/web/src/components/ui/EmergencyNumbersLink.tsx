import { useEffect, useState } from 'react';
import { PhoneCall, ShieldAlert, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { EMERGENCY_HELPLINES_CONFIG } from '@saathi/shared';
import { useOptionalAccessibility } from '../../context/AccessibilityContext.js';
import { Button } from './Button.js';
import { Card } from './Card.js';

export function EmergencyNumbersSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="saathi-bottom-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="emergency-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="saathi-bottom-sheet">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '1rem',
            marginBottom: '0.75rem',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            <ShieldAlert size={28} color="var(--color-error)" aria-hidden="true" />
            <h2 id="emergency-modal-title" style={{ margin: 0, fontSize: '1.35rem' }}>
              {t('emergency.modalTitle')}
            </h2>
          </div>
          <button
            type="button"
            className="tap-control"
            aria-label={t('a11y.close')}
            onClick={onClose}
          >
            <X size={22} aria-hidden="true" />
          </button>
        </div>

        <p
          style={{
            padding: '0.75rem 1rem',
            borderRadius: '12px',
            backgroundColor: 'var(--color-error-bg)',
            border: '1.5px solid var(--color-error)',
            color: 'var(--color-error)',
            fontWeight: 700,
            marginBottom: '0.75rem',
          }}
        >
          {t('emergency.notEmergencyNotice')}
        </p>

        <p style={{ color: 'var(--color-text-muted)', marginBottom: '1rem' }}>
          {t('emergency.modalBody')}
        </p>

        <div style={{ display: 'grid', gap: '0.75rem', marginBottom: '1rem' }}>
          {EMERGENCY_HELPLINES_CONFIG.map((item) => (
            <Card key={item.id} highlight>
              <h3 style={{ marginBottom: '0.25rem' }}>{t(item.labelKey)}</h3>
              <p style={{ marginBottom: '0.75rem', color: 'var(--color-text-muted)' }}>
                {t(item.descriptionKey)}
              </p>
              <a className="saathi-btn saathi-btn--action" href={item.telHref}>
                <PhoneCall size={20} aria-hidden="true" />
                <span>{t('emergency.callNow', { number: item.number })}</span>
              </a>
            </Card>
          ))}
        </div>

        <Button variant="secondary" fullWidth onClick={onClose}>
          {t('a11y.close')}
        </Button>
      </div>
    </div>
  );
}

/**
 * Footer/standalone Emergency numbers button that opens the bottom sheet.
 * Works both inside AccessibilityProvider and standalone in isolated component tests.
 */
export function EmergencyNumbersLink() {
  const { t } = useTranslation();
  const [localOpen, setLocalOpen] = useState(false);
  const sharedA11y = useOptionalAccessibility();
  const sharedSetOpen = sharedA11y?.setEmergencySheetOpen ?? null;

  return (
    <>
      <button
        type="button"
        className="tap-control"
        style={{
          borderColor: 'var(--color-error)',
          color: 'var(--color-error)',
        }}
        onClick={() => {
          if (sharedSetOpen) sharedSetOpen(true);
          else setLocalOpen(true);
        }}
      >
        <PhoneCall size={18} aria-hidden="true" />
        <span>{t('emergency.linkLabel')}</span>
      </button>

      {!sharedSetOpen ? (
        <EmergencyNumbersSheet open={localOpen} onClose={() => setLocalOpen(false)} />
      ) : null}
    </>
  );
}
