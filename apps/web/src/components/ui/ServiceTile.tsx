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
      return <ShoppingBag size={30} color="#0F4C5C" aria-hidden="true" />;
    case 'hospital':
      return <HeartHandshake size={30} color="#0F4C5C" aria-hidden="true" />;
    case 'sun':
      return <Sun size={30} color="#0F4C5C" aria-hidden="true" />;
  }
}

export function ServiceTile({ service, selected = false, onSelect }: ServiceTileProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language === 'hi' ? 'hi' : 'en';
  const formattedPrice = formatInrFromPaise(service.startingPricePaise, locale);

  return (
    <Card
      highlight={selected}
      style={{
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        gap: '1rem',
      }}
    >
      <div>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: '0.75rem',
          }}
        >
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: '56px',
              height: '56px',
              borderRadius: '14px',
              backgroundColor: '#FBE9D6',
              border: '1.5px solid #9FB3BA',
            }}
          >
            {renderServiceIcon(service.iconName)}
          </span>

          {selected ? (
            <span className="saathi-pill-badge saathi-pill-badge--success">
              <CheckCircle2 size={18} aria-hidden="true" />
              {t('services.selectedBadge')}
            </span>
          ) : null}
        </div>

        <h3 style={{ marginBottom: '0.5rem' }}>{t(service.titleKey)}</h3>
        <p style={{ color: 'var(--color-text-muted)', marginBottom: '0.75rem' }}>
          {t(service.descriptionKey)}
        </p>
      </div>

      <div>
        <p style={{ fontWeight: 700, color: 'var(--color-primary)', marginBottom: '0.75rem' }}>
          {t(service.durationHintKey)} • {t('services.fromPrice', { price: formattedPrice })}
        </p>
        {onSelect ? (
          <Button
            variant={selected ? 'primary' : 'secondary'}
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
