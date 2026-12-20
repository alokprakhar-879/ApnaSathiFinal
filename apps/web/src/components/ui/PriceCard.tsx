import { useState } from 'react';
import { ChevronDown, ChevronUp, IndianRupee, Receipt } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  addPaise,
  formatInrFromPaise,
  toPaise,
  type PriceBreakdownResult,
} from '@saathi/shared';
import { Card } from './Card.js';

export interface PriceCardProps {
  baseFeePaise?: number;
  platformFeePaise?: number;
  breakdown?: PriceBreakdownResult;
  title?: string;
  variant?: 'light' | 'dark';
  expandable?: boolean;
}

export function PriceCard({
  baseFeePaise = 0,
  platformFeePaise = 0,
  breakdown,
  title,
  variant = 'light',
  expandable = false,
}: PriceCardProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language === 'hi' ? 'hi' : 'en';
  const [expanded, setExpanded] = useState(!expandable);

  const isDark = variant === 'dark';
  const textColor = isDark ? '#FFFFFF' : 'var(--color-text)';
  const mutedColor = isDark ? '#FBE9D6' : 'var(--color-text-muted)';
  const dividerColor = isDark ? 'rgba(255,255,255,0.35)' : 'var(--color-border)';

  const total = breakdown
    ? breakdown.totalPaise
    : addPaise(toPaise(baseFeePaise), toPaise(platformFeePaise));

  return (
    <Card
      style={
        isDark
          ? {
              backgroundColor: 'var(--color-primary)',
              color: '#FFFFFF',
              borderColor: 'var(--color-primary)',
            }
          : undefined
      }
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
        <IndianRupee size={24} color={isDark ? '#FBE9D6' : 'var(--color-primary)'} aria-hidden="true" />
        <h3 style={{ margin: 0, color: textColor }}>{title ?? t('priceCard.title')}</h3>
      </div>

      {/* Prominent total */}
      <div
        style={{
          display: 'flex',
          alignItems: 'baseline',
          justifyContent: 'space-between',
          gap: '1rem',
          paddingBottom: '0.75rem',
          borderBottom: `2px solid ${dividerColor}`,
          marginBottom: '0.85rem',
        }}
      >
        <span style={{ fontWeight: 700, color: mutedColor }}>{t('pricing.total')}</span>
        <span
          className="tabular-nums"
          style={{
            fontSize: isDark ? '2.25rem' : '1.5rem',
            fontWeight: 700,
            color: textColor,
          }}
        >
          {formatInrFromPaise(total, locale)}
        </span>
      </div>

      {expandable ? (
        <button
          type="button"
          className="tap-control"
          style={
            isDark
              ? {
                  backgroundColor: 'transparent',
                  borderColor: '#FBE9D6',
                  color: '#FFFFFF',
                  marginBottom: expanded ? '0.85rem' : '0.65rem',
                }
              : { marginBottom: expanded ? '0.85rem' : '0.65rem' }
          }
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
        >
          {expanded ? <ChevronUp size={20} aria-hidden="true" /> : <ChevronDown size={20} aria-hidden="true" />}
          <span>{expanded ? t('pricing.hideBreakdown') : t('pricing.showBreakdown')}</span>
        </button>
      ) : null}

      {expanded ? (
        <dl style={{ margin: 0, display: 'grid', gap: '0.5rem', marginBottom: '0.85rem' }}>
          {breakdown ? (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem' }}>
                <dt style={{ color: mutedColor }}>{t('pricing.base')}</dt>
                <dd style={{ margin: 0, fontWeight: 700, color: textColor }}>
                  {formatInrFromPaise(breakdown.basePaise, locale)}
                </dd>
              </div>
              {breakdown.extraHoursCount > 0 ? (
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem' }}>
                  <dt style={{ color: mutedColor }}>
                    {t('pricing.extraHours', { count: breakdown.extraHoursCount })}
                  </dt>
                  <dd style={{ margin: 0, fontWeight: 700, color: textColor }}>
                    {formatInrFromPaise(breakdown.extraHoursPaise, locale)}
                  </dd>
                </div>
              ) : null}
              {breakdown.distancePaise > 0 ? (
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem' }}>
                  <dt style={{ color: mutedColor }}>
                    {t('pricing.distance', { km: breakdown.distanceKm })}
                  </dt>
                  <dd style={{ margin: 0, fontWeight: 700, color: textColor }}>
                    {formatInrFromPaise(breakdown.distancePaise, locale)}
                  </dd>
                </div>
              ) : null}
              {breakdown.waitingPaise > 0 ? (
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem' }}>
                  <dt style={{ color: mutedColor }}>
                    {t('pricing.waiting', { minutes: breakdown.waitingMinutes })}
                  </dt>
                  <dd style={{ margin: 0, fontWeight: 700, color: textColor }}>
                    {formatInrFromPaise(breakdown.waitingPaise, locale)}
                  </dd>
                </div>
              ) : null}
              {breakdown.surchargePaise > 0 ? (
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem' }}>
                  <dt style={{ color: mutedColor }}>{t('pricing.surcharge')}</dt>
                  <dd style={{ margin: 0, fontWeight: 700, color: textColor }}>
                    {formatInrFromPaise(breakdown.surchargePaise, locale)}
                  </dd>
                </div>
              ) : null}
              {breakdown.commissionPaise > 0 ? (
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem' }}>
                  <dt style={{ color: mutedColor }}>
                    {t('pricing.commission', { percent: breakdown.commissionBasisPoints / 100 })}
                  </dt>
                  <dd style={{ margin: 0, fontWeight: 700, color: textColor }}>
                    {formatInrFromPaise(breakdown.commissionPaise, locale)}
                  </dd>
                </div>
              ) : null}
            </>
          ) : (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem' }}>
                <dt style={{ color: mutedColor }}>{t('priceCard.baseFee')}</dt>
                <dd style={{ margin: 0, fontWeight: 700, color: textColor }}>
                  {formatInrFromPaise(toPaise(baseFeePaise), locale)}
                </dd>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem' }}>
                <dt style={{ color: mutedColor }}>{t('priceCard.platformFee')}</dt>
                <dd style={{ margin: 0, fontWeight: 700, color: textColor }}>
                  {formatInrFromPaise(toPaise(platformFeePaise), locale)}
                </dd>
              </div>
            </>
          )}
        </dl>
      ) : null}

      <p
        style={{
          margin: 0,
          marginBottom: '0.5rem',
          fontWeight: 700,
          color: textColor,
        }}
      >
        {t('pricing.payAfterVisit')}
      </p>

      <p
        style={{
          margin: 0,
          display: 'flex',
          alignItems: 'flex-start',
          gap: '0.45rem',
          color: mutedColor,
          fontSize: 'max(16px, 0.92rem)',
        }}
      >
        <Receipt size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: '0.2rem' }} />
        <span>{t('pricing.receiptsExtraNote')}</span>
      </p>
    </Card>
  );
}
