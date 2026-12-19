import { CheckCircle2, HeartHandshake, ShoppingBag, Sun } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatInrFromPaise, type ServiceDefinition } from '@saathi/shared';
import { Button } from './Button.js';
import { Card } from './Card.js';

export interface ServiceTileProps {
  service: ServiceDefinition;
  selected?: boolean;
  onSelect?: (serviceId: ServiceDefinition['id']) => void;
}

function renderServiceIcon(iconName: ServiceDefinition['iconName']) {
  switch (iconName) {
    case 'shopping-bag':
      return <ShoppingBag size={28} aria-hidden="true" />;
    case 'hospital':
      return <HeartHandshake size={28} aria-hidden="true" />;
    case 'sun':
      return <Sun size={28} aria-hidden="true" />;
  }
}

function medallionTone(iconName: ServiceDefinition['iconName']): string {
  switch (iconName) {
    case 'shopping-bag':
      return 'icon-medallion icon-medallion--teal';
    case 'hospital':
      return 'icon-medallion icon-medallion--warm';
    case 'sun':
      return 'icon-medallion icon-medallion--green';
  }
}

export function ServiceTile({ service, selected = false, onSelect }: ServiceTileProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language === 'hi' ? 'hi' : 'en';
  const formattedPrice = formatInrFromPaise(service.startingPricePaise, locale);

  return (
    <Card
      className={
        selected
          ? 'service-tile-card service-tile-card--selected'
          : 'service-tile-card'
      }
    >
      <div>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.75rem',
            marginBottom: '1.15rem',
          }}
        >
          <span className={medallionTone(service.iconName)}>
            {renderServiceIcon(service.iconName)}
          </span>

          {selected ? (
            <span className="saathi-pill-badge saathi-pill-badge--success">
              <CheckCircle2 size={18} aria-hidden="true" />
              {t('services.selectedBadge')}
            </span>
          ) : null}
        </div>

        <h3 style={{ marginBottom: '0.45rem', fontSize: '1.35rem' }}>{t(service.titleKey)}</h3>
        <p style={{ color: 'var(--color-text-muted)', marginBottom: 0 }}>
          {t(service.descriptionKey)}
        </p>
      </div>

      <div
        style={{
          paddingTop: '1rem',
          borderTop: '1px solid var(--color-border)',
          display: 'grid',
          gap: '0.9rem',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'baseline',
            justifyContent: 'space-between',
            gap: '0.75rem',
            flexWrap: 'wrap',
          }}
        >
          <span style={{ color: 'var(--color-text-muted)', fontWeight: 700, fontSize: 'max(16px, 0.92rem)' }}>
            {t(service.durationHintKey)}
          </span>
          <strong
            className="tabular-nums"
            style={{ color: 'var(--color-primary)', fontSize: '1.15rem' }}
          >
            {t('services.fromPrice', { price: formattedPrice })}
          </strong>
        </div>
        {onSelect ? (
          <Button
            variant={selected ? 'action' : 'secondary'}
            fullWidth
            onClick={() => onSelect(service.id)}
            aria-pressed={selected}
          >
            {t('services.selectCta')}
          </Button>
        ) : null}
      </div>
    </Card>
  );
}
